import { createHash } from "node:crypto";
import fs, { type FileHandle } from "node:fs/promises";
import path from "node:path";
import { call, result, type Line } from "./events";
import { parse, records, text, type Row } from "./records";

export async function grokMeta(host: string, id: string) {
  const file = path.join(host, "sessions", id, "meta.json");
  try {
    if (!(await fs.lstat(file)).isFile()) return;
    const meta = parse(await fs.readFile(file, "utf8"));
    if (meta.sessionId && meta.sessionId !== id) return;
    return meta;
  } catch { return; }
}

export function grokPrompt(row: Row) {
  if (row.role !== "user" || row.message?.synthetic_reason) return "";
  const content = row.message?.content;
  const raw = Array.isArray(content) ? content.map(b => {
    if (b?.type === "text") return text(b.text);
    if (b?.type === "image" || b?.type === "image_url") return "[image]";
    return "";
  }).filter(Boolean).join("\n") : text(content);
  const query = /<user_query>([\s\S]*?)<\/user_query>/.exec(raw);
  if (query) return query[1].trim();
  if (raw.startsWith("<user_info>")) return "";
  return raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
}

export function grokLines(row: Row, offset: number, pending: Set<string>): Line[] {
  const lines: Line[] = [];
  const content = row.message?.content;
  const blocks = Array.isArray(content) ? content : [{ type: "text", text: content }];
  for (const b of blocks) {
    if (b?.type !== "tool_result") continue;
    const id = text(b.tool_use_id);
    if (!id) continue;
    pending.delete(id);
    lines.push(result(0, id, b.content, b.is_error === true));
  }
  const prompt = grokPrompt(row);
  // Grok 继续说话后，未写结果的步骤也已结束。迟到的结果仍按原编号覆盖空输出。
  if (prompt || row.role === "assistant" || row.type === "turn_ended") {
    for (const id of pending) lines.push(result(0, id, ""));
    pending.clear();
  }
  if (prompt) lines.push({ t: "me", at: 0, text: prompt });
  if (row.role !== "assistant") return lines;
  for (const [i, b] of blocks.entries()) {
    if (b?.type === "text") {
      const value = text(b.text).replace(/(?:^|\n+)\[REDACTED\]$/, "").trim();
      if (value) lines.push({ t: "say", at: 0, text: value });
    } else if (b?.type === "thinking" && text(b.thinking)) {
      lines.push({ t: "think", at: 0, text: text(b.thinking) });
    } else if (b?.type === "tool_use") {
      const id = text(b.id) || `grok-${offset}-${i}`;
      const name = text(b.name);
      const args = typeof b.input === "string" ? parse(b.input) : b.input ?? {};
      const action = name === "StrReplace" || name === "Delete" ? "Edit"
        : name === "List" || name === "LS" ? "Read" : name;
      const step = call(0, id, action, args, text(args.target_directory ?? args.glob_pattern ?? args.search_term));
      if (step.t === "call") {
        step.name = name;
        // Grok 的 Task 不是 Claude 的子会话。
        if (name === "Task" || name === "Agent") delete step.assignment;
      }
      lines.push(step);
      pending.add(id);
    }
  }
  return lines;
}

export interface GrokCursor {
  pending: string[];
  time: number;
  source?: string;
  prompt?: string;
  turns?: number;
  answer?: string;
}

export const grokDigest = (value: string) => createHash("sha256").update(value.trim()).digest("hex");

// 旧游标没有文件标识，先用池中已保存的最后一轮补齐。游标不保存对话原文。
export function grokAnchor(thread: { t: string; text?: string; at: number }[], old?: GrokCursor): GrokCursor {
  const prompts = thread.filter(x => x.t === "me");
  const last = prompts.at(-1);
  const promptIndex = last ? thread.lastIndexOf(last) : -1;
  const answer = thread.findLast((x, i) => x.t === "say" && i > promptIndex);
  return {
    pending: old?.pending ?? [], time: Math.max(old?.time ?? 0, thread.at(-1)?.at ?? 0),
    turns: prompts.length, prompt: last?.text && grokDigest(last.text),
    answer: answer?.text && grokDigest(answer.text),
  };
}

// 换文件时只在新文件里定位。完整迁移按提问序号和摘要对齐，只有增量时从头读。
export async function grokStart(fd: FileHandle, size: number, old: GrokCursor | undefined, pos: number) {
  if (!size || !pos) return 0;
  // 提前停止遍历不能关闭文件，后面还要从同一份快照读正文。
  async function* chunks() {
    let at = 0;
    while (at < size) {
      const buffer = Buffer.allocUnsafe(Math.min(65536, size - at));
      const { bytesRead } = await fd.read(buffer, 0, buffer.length, at);
      if (!bytesRead) return;
      at += bytesRead;
      yield buffer.subarray(0, bytesRead);
    }
  }
  let turns = 0, matched = false, start = 0;
  for await (const { row, offset, next } of records(chunks(), { pos: 0 }, 0)) {
    if (!old?.prompt) {
      // 没有可用的对话记录时，老字节游标只能在完整行边界续读。
      if (old?.source) return 0;
      if (next === pos || next === pos + 1 && offset < pos) return next;
      if (next > pos) return 0;
      continue;
    }
    const update = row.params?.update;
    const prompt = update ? update.sessionUpdate === "user_message_chunk" && !update._meta?.hideFromScrollback && text(update.content?.text)
      : grokPrompt(row);
    if (prompt) {
      if (matched) return offset;
      turns++;
      if (grokDigest(prompt) !== old.prompt || old.turns && turns !== old.turns) continue;
      if (!old.answer) return next;
      matched = true;
    }
    if (matched) {
      start = next;
      const answer = update?.sessionUpdate === "agent_message_chunk" ? text(update.content?.text)
        : row.role === "assistant" ? grokLines(row, offset, new Set()).filter(x => x.t === "say").map(x => x.text).join("") : "";
      if (answer && grokDigest(answer) === old.answer) return next;
    }
  }
  return start;
}

export async function grokTimes(file: string, lines: Line[], modified: number, birth: number, previous?: number) {
  if (!lines.length) return previous ?? 0;
  const end = Math.floor(modified);
  let first = end - lines.length + 1;
  if (previous !== undefined) first = Math.max(first, Math.floor(previous) + 1);
  else if (lines.length > 1) {
    const dir = path.dirname(file);
    const meta = path.basename(path.dirname(dir)) === "agent-transcripts"
      ? await grokMeta(path.resolve(dir, "../../../.."), path.basename(dir)) : undefined;
    const created = meta?.createdAtMs;
    if (Number.isFinite(created) && created > 0 && created <= end) first = created;
    else if (birth > 0) first = Math.min(first, Math.floor(birth));
  }
  const span = previous === undefined ? end - first : Math.max(lines.length - 1, end - first);
  for (let i = 0; i < lines.length; i++) lines[i].at = first + Math.floor(i * span / Math.max(1, lines.length - 1));
  return lines.at(-1)!.at;
}
