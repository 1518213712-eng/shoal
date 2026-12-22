import { createHash } from "node:crypto";
import { openUsage, UsageReader, type RequestUsage, type UsageMark } from "./usage";
import fs from "node:fs";
import zlib from "node:zlib";
import { ms, parse, query, records, text, type Row } from "./records";
import { call, details, result, type Line } from "./events";
import { dbEnd, dbLines, legacyLines } from "./zcode";
export { ms, parse, query, text, type Row } from "./records";
export type { Line } from "./events";
export function message(who: string, row: Row): Line | undefined {
  let role, value;
  let at = ms(row.timestamp);
  if (who === "workbuddy") {
    if (row.type !== "message" || !Array.isArray(row.content)) return;
    role = row.role;
    value = row.content.filter((b: Row) => ["input_text", "output_text"].includes(b?.type));
    at = Number(row.timestamp) || 0;
  } else if (who === "grok") {
    const u = row.params?.update;
    if (u?._meta?.hideFromScrollback) return;
    role = u?.sessionUpdate === "user_message_chunk" ? "user" : u?.sessionUpdate === "agent_message_chunk" ? "assistant" : "";
    value = u?.content?.text;
  } else if (who === "codex") {
    const p = row.payload;
    if (row.type === "event_msg" && p?.type === "item_completed") {
      role = p.item?.type === "UserMessage" ? "user" : p.item?.type === "AgentMessage" ? "assistant" : "";
      value = Array.isArray(p.item?.content) ? p.item.content.map((part: Row) => text(part?.text)).join("\n") : "";
      at = ms(p.completed_at_ms) || at;
    } else if (row.type === "event_msg") {
      role = p?.type === "user_message" ? "user" : p?.type === "agent_message" ? "assistant" : "";
      value = p?.message;
    } else if (row.type === "response_item" && p?.type === "message") {
      role = p.role; value = p.content;
    }
  } else {
    if (row.isCompactSummary || row.isMeta || row.isSidechain || (row.origin?.kind && row.origin.kind !== "human")) return;
    role = row.type; value = row.message?.content;
    if (row.attachment?.type === "queued_command" && row.attachment.commandMode === "prompt") {
      if (row.attachment.origin?.kind && row.attachment.origin.kind !== "human") return;
      role = "user"; value = row.attachment.prompt;
    }
  }
  if (role !== "user" && role !== "assistant") return;
  if (Array.isArray(value)) {
    if (value.some(b => b?.type === "tool_result")) return;
    value = value.filter(b => ["text", "input_text", "output_text"].includes(b?.type)).map(b => text(b.text)).join("\n");
  }
  const body = text(value);
  if (!body || /^(?:\[Request interrupted by user|Caveat: The messages below|This session is being continued from a previous conversation|# AGENTS\.md instructions for |<(?:bash-(?:input|stdout|stderr)>|environment_context|system-reminder|local-command-|command-name|task-notification|permissions instructions|turn_aborted))/.test(body)) return;
  return { t: role === "user" ? "me" : "say", at, text: body };
}

// 结果只更新原来的步骤或活。连续步骤、连续派活各占主线一条。
function recent(lines: Line[]) {
  let count = 0, start = 0, last = "";
  for (let i = lines.length - 1; i >= 0; i--) {
    const x = lines[i];
    if (x.t === "result") continue;
    const group = x.t === "call" && x.assignment ? "team" : x.t === "think" || x.t === "call" ? "steps" : "";
    if (!group || group !== last) count++;
    if (count === 4001 && !start) start = i + 1;
    last = group;
  }
  return { lines: lines.slice(start).map(x => ({ ...x, text: x.text.slice(0, 40000) })), skipped: Math.max(0, count - 4000) };
}
export const limit = (lines: Line[]) => recent(lines).lines;

export async function history(who: string, file: string, id: string) {
  return (await readHistory(who, file, id)).lines;
}

export interface HistorySettings { model?: string; effort?: import("../../../product/contract").Effort; fast?: boolean }
export interface Cursor { pair?: { source: string; hash: string }; open?: boolean; compact?: string; usage?: UsageMark; settings?: HistorySettings; kind: "bytes" | "time" | "count"; pos: number; at?: number; loaded?: number }
export interface Batch { modified?: number; usage?: RequestUsage[]; settings?: HistorySettings; lines: Line[]; skipped: number; cursor: Cursor }

export function counted(lines: Line[], previous?: Cursor, total = lines.length): Batch {
  const n = previous && previous.kind !== "count" ? 0 : Math.max(0, total - (previous?.pos ?? 0));
  return { ...recent(lines.slice(Math.max(0, lines.length - n))), cursor: { kind: "count", pos: total } };
}

export async function readHistory(who: string, file: string, id: string, previous?: Cursor, endOnly = false, baseline = previous?.usage): Promise<Batch> {
  const supported = who === "claude" || who === "codex";
  const mark: UsageMark = { pos: 0, ...baseline };
  const lines: Line[] = [];
  if (who === "zcode") {
    // 旧版是一个 JSON 文件，整份重读后按条数接着；现行是 SQLite 会话库，按最后更新时间接着。
    if (file.endsWith(".json")) {
      const raw = await fs.promises.readFile(file, "utf8").catch(() => "");
      const all = legacyLines(parse(raw));
      return endOnly ? { lines, skipped: 0, cursor: { kind: "count", pos: all.length } } : counted(all, previous);
    }
    const start = previous?.kind === "time" ? previous.pos : -1;
    if (endOnly) return { lines, skipped: 0, cursor: { kind: "time", pos: dbEnd(file, id) } };
    const got = dbLines(file, id, start);
    return { ...counted(got.lines), cursor: { kind: "time", pos: got.pos } };
  }
  if (who === "opencode") {
    const start = previous?.pos ?? -1;
    const usage = openUsage(file, id, mark);
    // 新版会原地补写工具结果，不能只看消息的创建时间。
    const updated = query(file, "PRAGMA table_info(session_part)").some(x => x.name === "time_updated");
    const clock = updated ? "MAX(m.time_created,COALESCE(p.time_updated,0))" : "m.time_created";
    if (endOnly) {
      const pos = query(file, `SELECT MAX(${clock}) AS pos FROM session_message m
        LEFT JOIN session_part p ON p.message_id=m.id WHERE m.session_id=?`, id)[0]?.pos ?? -1;
      return { lines, skipped: 0, usage, cursor: { kind: "time", pos, usage: mark } };
    }
    const rows = query(file, `SELECT ${clock} AS stamp,m.id,m.type,m.time_created,m.data,p.data AS part,p.type AS kind,p.ordinal
      FROM session_message m LEFT JOIN session_part p ON p.message_id=m.id
      WHERE m.session_id=? AND ${clock}>?
      ORDER BY m.seq,p.ordinal`, id, start);
    let last, pos = start, open = previous?.open;
    for (const r of rows) {
      const at = r.time_created, p = parse(r.part) ?? {}, id = text(p.id || p.callID) || r.id + "-" + r.ordinal;
      pos = Math.max(pos, r.stamp);
      if (r.type === "idle") open = false;
      else if (r.type === "user" || r.type === "assistant") open = true;
      if (r.kind === "compaction" || r.type === "compaction" && last !== r.id) lines.push({ t: "compact", at, text: "" });
      else if (r.type === "user" && last !== r.id) {
        const value = text(parse(r.data).text || p.text);
        if (value && at > start) lines.push({ t: "me", at, text: value });
      } else if (r.kind === "tool" && (p.name || p.tool)) {
        const state = p.state ?? {};
        lines.push(call(at, id, text(p.name || p.tool), state.input ?? {}));
        if (["completed", "error", "failed"].includes(state.status))
          lines.push(result(at, id, state.output ?? state.content ?? state.error, state.status !== "completed"));
      } else if (r.type === "assistant" && ["text", "reasoning"].includes(r.kind) && text(p.text))
        lines.push({ t: r.kind === "text" ? "say" : "think", at, text: text(p.text), part: r.id + "-" + r.ordinal });
      last = r.id;
    }
    return { ...counted(lines), usage, cursor: { kind: "time", pos, open, usage: mark } };
  }
  const packed = file.endsWith(".zst");
  const fd = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const { size, mtimeMs } = await fd.stat();
    if (packed && baseline && previous?.kind === "count" && previous.at === mtimeMs) return { lines, skipped: 0, cursor: previous };
    // 老会话首次补算从头取用量，文字仍从原游标开始。
    const textStart = endOnly || (previous && previous.kind !== "bytes") ? size : previous?.pos ?? 0;
    const start = packed ? 0 : supported ? Math.min(textStart, mark.pos) : textStart;
    const cursor: Cursor = { kind: "bytes", pos: size, pair: previous?.pair, open: previous?.open, compact: previous?.compact };
    if (supported) cursor.usage = mark;
    if (!size || start >= size) return { modified: mtimeMs, lines, skipped: 0, cursor };
    const usage = supported ? new UsageReader(mark) : undefined;
    // 固定本次读取的末尾，避免读到追加的文字却没算进游标。
    const stream = fd.createReadStream({ start, end: size - 1, autoClose: false });
    const input = packed ? stream.pipe(zlib.createZstdDecompress()) : stream;
    stream.once("error", e => input.destroy(e));

    const assigned = new Set<string>();
    const primary = new Set<string>(), fallback = new Set<Line>();
    let settings: HistorySettings | undefined;
    const updateSettings = (model?: unknown, effort?: unknown, speed?: unknown) => {
      const next: HistorySettings = { ...(settings ?? {}) };
      const name = text(model), level = text(effort), tier = text(speed);
      if (name) next.model = name;
      if (["low", "medium", "high", "xhigh", "max", "ultra", "persistent"].includes(level))
        next.effort = level as HistorySettings["effort"];
      if (tier === "fast" || tier === "priority") next.fast = true;
      else if (tier === "standard") next.fast = false;
      if (next.model || next.effort || next.fast !== undefined) settings = next;
    };
    let dropped = 0, nextTrim = 5000, firstMessage = true;

    try {
      for await (const { row: r, offset, next } of records(input, cursor, packed, start)) {
        const fresh = offset >= mark.pos;
        if (supported) mark.pos = Math.max(mark.pos, next);
        if ((who === "claude" || who === "workbuddy") && r.sessionId && r.sessionId !== id) continue;
        if (fresh) usage?.add(who, r);
        if (who === "codex") {
          const p = r.payload ?? {};
          if (r.type === "turn_context") updateSettings(p.model, p.effort, p.service_tier);
          if (r.type === "event_msg" && p.type === "thread_settings_applied") {
            const x = p.thread_settings ?? {};
            updateSettings(x.model, x.reasoning_effort, x.service_tier);
          }
        } else if (who === "claude") {
          const output = r.params?.output_config?.effort ?? r.message?.output_config?.effort;
          const speed = r.message?.usage?.speed ?? r.usage?.speed ?? r.params?.speed ?? r.speed ?? r.service_tier;
          updateSettings(r.message?.model ?? r.params?.model ?? r.model, r.effort ?? output, speed);
        }
        if (!packed && offset < textStart) continue;
        const extra = details(who, r);
        const line = extra ? undefined : message(who, r);
        const list = extra ?? (line ? [line] : []);
        if (who === "claude" && !r.isSidechain) {
          if (list.some(x => x.t === "cut")) cursor.open = false;
          else if (r.type === "assistant" && r.message) {
            const reason = r.message.stop_reason;
            cursor.open = reason ? !["end_turn", "stop_sequence", "max_tokens", "refusal"].includes(reason)
              : list.some(x => x.t === "call" || x.t === "think") || reason === null;
          }
          else if (list.some(x => x.t === "me" || x.t === "result" && !x.notification)) cursor.open = true;
        } else if (who === "codex") {
          const kind = r.payload?.type;
          if (["task_complete", "turn_aborted", "turn_complete"].includes(kind)) cursor.open = false;
          else if (kind === "task_started" || list.some(x => x.t === "me" || x.t === "call" || x.t === "say")) cursor.open = true;
          if (list[0]?.t === "compact") {
            const source = r.type === "compacted" ? "row" : "event";
            if (cursor.compact && cursor.compact !== source) { delete cursor.compact; continue; }
            cursor.compact = source;
          } else if (list.length) delete cursor.compact;
        }
        for (const x of list) {
          // 两种记录可能分两次落盘，只留摘要跨游标配对，不把正文存进游标。
          if (who === "codex" && (x.t === "me" || x.t === "say")) {
            const hash = createHash("sha256").update(x.t + x.text).digest("hex");
            const paired = cursor.pair?.hash === hash && cursor.pair.source !== r.type;
            cursor.pair = paired ? undefined : { hash, source: r.type };
            const duplicate = firstMessage && paired;
            firstMessage = false;
            if (duplicate) continue;
            if (r.type === "event_msg") primary.add(x.t);
            else fallback.add(x);
          }
          if (x.t === "result" && !previous && !assigned.has(x.id)) x.text = x.text.slice(0, 2000);
          if (x.t === "call" && x.assignment) assigned.add(x.id);
          x.text = x.text.slice(0, 40000);
          lines.push(x);
          // 避免长记录里的早期工具输出一直留在内存中。
          if (!packed && who !== "codex" && lines.length >= nextTrim) {
            const batch = recent(lines);
            dropped += batch.skipped;
            if (batch.skipped) lines.splice(0, lines.length - batch.lines.length);
            nextTrim = lines.length + Math.max(1000, lines.length >> 1);
          }
        }
      }
    } finally { stream.destroy(); input.destroy(); }
    const merged = fallback.size ? lines.filter(x => !fallback.has(x) || !primary.has(x.t)) : lines;
    const result = counted(merged, packed ? previous : undefined);
    result.skipped += dropped;
    result.modified = mtimeMs;
    if (!packed) result.cursor = cursor; else result.cursor.at = mtimeMs;
    if (settings) { result.settings = settings; result.cursor.settings = settings; }
    if (usage) {
      if (!packed) mark.pos = Math.max(mark.pos, cursor.pos);
      result.cursor.usage = mark;
      result.usage = usage.finish();
    }
    return result;
  } finally { await fd.close(); }
}
