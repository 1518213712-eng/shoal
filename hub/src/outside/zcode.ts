// 读 ZCode（智谱）在本机留下的会话：只读，不写、不改。
// 现行：~/.zcode/cli/db/db.sqlite（表 session / message / part，建表语句见官方仓库
//   apps/zcode-cli/packages/adapters/src/storage/session-store/schema.baseline.sql；message.data、part.data 是 JSON）。
// 旧版：~/.zcode/agent/sessions/<id>.json，顶层 { messages, model, cwd, createdAt, updatedAt }。
// message.data 里的 role、part.data 里的 type/text/tool/state 是照官方源码里的读写代码推的，本机没装 ZCode，没拿真数据核对过；读不出的一律跳过，不编。
import fs from "node:fs";
import { call, result, type Line } from "./events";
import { ms, parse, query, text, type Row } from "./records";

export interface Found { id: string; file: string; title: string; at: number; model: string }

const has = (file: string, table: string, column: string) => query(file, `PRAGMA table_info(${table})`).some(c => c.name === column);
const clip = (s: string) => [...s.replace(/\s+/g, " ")].slice(0, 40).join("");

/** 会话库里这个项目目录下的会话（不含子会话、已删除、已归档的）。 */
export function dbSessions(file: string, cwd: string): Found[] {
  const live = ["time_deleted", "time_archived"].filter(c => has(file, "session", c)).map(c => ` AND ${c} IS NULL`).join("");
  // task_type 不是 interactive 的（后台任务）不列；老库没有这一列就不筛。
  const kind = has(file, "session", "task_type") ? " AND task_type='interactive'" : "";
  const rows = query(file, "SELECT * FROM session WHERE directory=? AND (parent_id IS NULL OR parent_id='')" + live + kind, cwd);
  return rows.map(r => {
    // 标题还是占位的（title_source 为 default）就用用户说的第一句。
    const given = r.title_source === "default" ? "" : text(r.title);
    const title = given ? clip(given) : clip(dbLines(file, r.id, -1, 1).lines.find(l => l.t === "me")?.text ?? "");
    return { id: String(r.id), file, title, at: ms(r.time_updated) || ms(r.time_created), model: modelOf(file, String(r.id)) };
  });
}

function modelOf(file: string, id: string): string {
  try {
    for (const r of query(file, "SELECT data FROM message WHERE session_id=? ORDER BY sequence DESC, time_created DESC LIMIT 6", id)) {
      const d = parse(r.data);
      const m = text(d.modelID ?? d.model?.modelID ?? d.modelSelection?.modelId);
      if (m) return m;
    }
  } catch { /* 只有索引 */ }
  return "";
}

/** 旧版的会话文件：项目目录对得上才算。 */
export function legacySession(file: string, id: string, cwd: string): Found | undefined {
  let data: Row;
  try { data = JSON.parse(fs.readFileSync(file, "utf8")); } catch { return; }
  if (text(data.cwd ?? data.workspace?.cwd) !== cwd) return;
  const title = clip(legacyLines(data).find(l => l.t === "me")?.text ?? "");
  return { id, file, title, at: ms(data.updatedAt) || ms(data.createdAt), model: text(data.model) };
}

const body = (v: unknown): string =>
  typeof v === "string" ? v.trim() : Array.isArray(v) ? v.map(b => text(b?.type === "text" || !b?.type ? b?.text ?? b : "")).filter(Boolean).join("\n") : "";

/** 旧版 messages 的每一条是 { role, content }，content 是字符串或文字块的数组。 */
export function legacyLines(data: Row): Line[] {
  const at = ms(data.updatedAt) || ms(data.createdAt);
  const out: Line[] = [];
  for (const m of Array.isArray(data.messages) ? data.messages : []) {
    const value = body(m?.content ?? m?.text);
    if (!value || (m?.role !== "user" && m?.role !== "assistant")) continue;
    out.push({ t: m.role === "user" ? "me" : "say", at: ms(m.createdAt ?? m.timestamp) || at, text: value });
  }
  return out;
}

/**
 * 从会话库里读 start 之后改过的消息和它们的部分。游标是消息或部分的最后更新时间：
 * 工具跑完会原地改那一条，所以不能只看消息的创建时间。
 */
export function dbLines(file: string, id: string, start: number, limit = 0): { lines: Line[]; pos: number } {
  const lines: Line[] = [];
  let pos = start;
  const rows = query(file, `SELECT MAX(m.time_updated,COALESCE(p.time_updated,0)) AS stamp, m.id AS mid, m.data AS mdata, m.time_created AS made, p.id AS pid, p.data AS pdata
    FROM message m LEFT JOIN part p ON p.message_id=m.id
    WHERE m.session_id=? AND MAX(m.time_updated,COALESCE(p.time_updated,0))>?
    ORDER BY m.sequence IS NULL, m.sequence, m.time_created, m.rowid, p.sequence IS NULL, p.sequence, p.time_created, p.id` + (limit ? " LIMIT " + (limit * 20) : ""), id, start);
  for (const r of rows) {
    const role = parse(r.mdata).role, p = parse(r.pdata), at = ms(r.made), key = text(p.callID ?? p.id) || String(r.pid ?? r.mid);
    pos = Math.max(pos, Number(r.stamp) || 0);
    if (p.type === "compaction") lines.push({ t: "compact", at, text: "" });
    else if (p.type === "tool" && text(p.tool ?? p.name)) {
      const state = p.state ?? {};
      lines.push(call(at, key, text(p.tool ?? p.name), state.input ?? {}));
      if (["completed", "error", "failed"].includes(state.status))
        lines.push(result(at, key, state.output ?? state.error, state.status !== "completed"));
    } else if (p.type === "text" && text(p.text) && !p.synthetic && !p.ignored) {
      if (role === "user") lines.push({ t: "me", at, text: text(p.text) });
      else if (role === "assistant") lines.push({ t: "say", at, text: text(p.text), part: key });
    } else if (p.type === "reasoning" && role === "assistant" && text(p.text)) lines.push({ t: "think", at, text: text(p.text), part: key });
    if (limit && lines.length >= limit) break;
  }
  return { lines, pos };
}

/** 现在的最新更新时间（游标起点）。 */
export function dbEnd(file: string, id: string): number {
  return Number(query(file, `SELECT MAX(MAX(m.time_updated,COALESCE(p.time_updated,0))) AS pos FROM message m
    LEFT JOIN part p ON p.message_id=m.id WHERE m.session_id=?`, id)[0]?.pos) || -1;
}
