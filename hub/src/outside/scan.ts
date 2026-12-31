import { constants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Outside } from "../../../shared/contract";
import { message, ms, parse, query, text, type Row, type Line } from "./history";
import { Protocol, protocol } from "./protocol";
import { validId, type RunCommand } from "./desktop";
import { grokMeta, grokPrompt } from "./grok";
import { records } from "./records";
import { dbSessions, legacySession } from "./zcode";

export interface Session extends Outside { replay?: Line[]; file: string; model?: string; /** 只有 Claude：这一轮还没说完 */ open?: boolean }
const DONE = new Set(["end_turn", "stop_sequence", "max_tokens", "refusal"]);
/** Claude 这一轮说完没有：最后一句是它说完的，或者是用户打断的，就是停着。实测过它的记录：停着的那段末尾是 assistant(end_turn)，后面只跟几条不带消息的记账行。 */
function unfinished(rows: Row[]) {
  const last = rows.findLast(r => (r.type === "assistant" || r.type === "user") && r.message && !r.isMeta && !r.isSidechain);
  if (!last) return false;
  return last.type === "assistant" ? !DONE.has(last.message.stop_reason) : !/\[Request interrupted by user/.test(JSON.stringify(last.message.content ?? ""));
}
const entries = (dir: string) => fs.readdir(dir, { withFileTypes: true }).catch(() => []);
async function* files(dir: string, depth: number, suffix: string): AsyncGenerator<string> {
  for (const e of await entries(dir)) {
    const file = path.join(dir, e.name);
    if (depth && e.isDirectory()) yield* files(file, depth - 1, suffix);
    if (!depth && e.isFile() && e.name.endsWith(suffix)) yield file;
  }
}
async function sample(file: string, tail = false) {
  const fd = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await fd.stat(), size = 65536;
    const read = async (pos: number) => {
      const buf = Buffer.alloc(size);
      const n = await fd.read(buf, 0, size, pos);
      return buf.toString("utf8", 0, n.bytesRead).split("\n").map(parse);
    };
    const rows = await read(0);
    if (tail && stat.size > size) rows.push(...await read(stat.size - size));
    return { rows, at: stat.mtimeMs };
  } finally { await fd.close(); }
}
const prompt = (who: string, rows: Row[]) => rows.map(r => message(who, r)).find(x => x?.t === "me")?.text;
export const titleOf = (title: unknown, first: unknown) => text(title) || [...text(first).replace(/\s+/g, " ")].slice(0, 40).join("");

async function workbuddy(root: string, cwd: string, add: (s: Session) => void) {
  for await (const file of files(root, 1, ".jsonl")) {
    const id = path.basename(file, ".jsonl");
    const part = await sample(file, true).catch(() => undefined);
    if (!part) continue;
    const rows = part.rows.filter(r => !r.sessionId || r.sessionId === id);
    if (rows.find(r => r.cwd)?.cwd !== cwd) continue;
    add({ who: "workbuddy", file, id, at: part.at, title: titleOf("", prompt("workbuddy", rows)) });
  }
}

async function zcode(db: string, legacy: string, cwd: string, add: (s: Session) => void) {
  const seen = new Set<string>();
  if (await fs.stat(db).catch(() => undefined)) try {
    for (const r of dbSessions(db, cwd)) { seen.add(r.id); add({ who: "zcode", ...r }); }
  } catch { /* 库在被写或表结构变了：只读不到，不列 */ }
  // 旧版的会话文件：会话库里已经有的不重复列
  for await (const file of files(legacy, 0, ".json")) {
    const id = path.basename(file, ".json");
    if (seen.has(id) || !validId(id)) continue;
    const r = legacySession(file, id, cwd);
    if (r) add({ who: "zcode", ...r });
  }
}

// 主会话中也可能夹有侧链回复，按首条用户消息判断会话归属。
const claudeNonInteractive = (rows: Row[]) => (rows.find(r => r.type === "user") ?? rows.find(r => r.message))?.isSidechain ||
  rows.some(r => r.isNonInteractive || r.isPrintMode || /^(sdk-|print$|non-interactive$)/.test(r.entrypoint || r.entryPoint));

async function claude(root: string, cwd: string, add: (s: Session) => void, owned: Set<string>) {
  for await (const file of files(root, 1, ".jsonl")) {
    const id = path.basename(file, ".jsonl");
    if (id.startsWith("agent-")) continue;
    const part = await sample(file, true).catch(() => undefined);
    if (!part) continue;
    const rows = part.rows.filter(r => !r.sessionId || r.sessionId === id);
    if (rows.find(r => r.cwd)?.cwd !== cwd || !owned.has(id) && claudeNonInteractive(rows)) continue;
    const custom = rows.findLast(r => r.customTitle)?.customTitle, ai = rows.findLast(r => r.aiTitle)?.aiTitle;
    add({ who: "claude", file, id, at: part.at, title: titleOf(custom || ai, prompt("claude", rows)), model: text(rows.findLast(r => r.message?.model)?.message.model), open: unfinished(rows) });
  }
}

async function claudeFolders(root: string, since: number, add: (cwd: string, at: number) => void) {
  for await (const file of files(root, 1, ".jsonl")) {
    const id = path.basename(file, ".jsonl");
    if (id.startsWith("agent-") || !validId(id)) continue;
    const st = await fs.lstat(file).catch(() => undefined);
    if (!st?.isFile() || st.mtimeMs < since) continue;
    const part = await sample(file, true).catch(() => undefined);
    if (!part || part.at < since) continue;
    const rows = part.rows.filter(r => !r.sessionId || r.sessionId === id);
    if (claudeNonInteractive(rows)) continue;
    const cwd = text(rows.find(r => r.cwd)?.cwd);
    const custom = rows.findLast(r => r.customTitle)?.customTitle, ai = rows.findLast(r => r.aiTitle)?.aiTitle;
    if (cwd && titleOf(custom || ai, prompt("claude", rows))) add(cwd, part.at);
  }
}
function grokRoots(e: NodeJS.ProcessEnv, home: string) {
  const root = e.SHARK_GROK_ROOT || path.join(e.SHARK_GROK_HOME || path.join(home, ".grok"), "sessions");
  return { root, host: e.SHARK_GROK_AGENT_HOST || path.join(path.dirname(root), "agent-host") };
}

async function firstPrompt(file: string, size: number) {
  const fd = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stream = fd.createReadStream({ autoClose: false, end: size - 1 });
    // 开头可能有很长的环境说明，按完整行找到第一句，避免截断标题。
    for await (const { row } of records(stream, { pos: 0 }, 0)) {
      const title = titleOf("", grokPrompt(row));
      if (title) return title;
    }
    return "";
  } finally { await fd.close(); }
}

async function* transcripts(host: string, owned: Set<string>, cwd?: string, since = 0, check = disks.directories()) {
  const resolveReal = resolver(check);
  const target = cwd && await resolveReal(cwd);
  const projects = path.join(host, "projects");
  for (const project of await entries(projects)) {
    if (!project.isDirectory()) continue;
    const dir = path.join(projects, project.name, "agent-transcripts");
    if (!(await fs.lstat(dir).catch(() => undefined))?.isDirectory()) continue;
    for (const entry of await entries(dir)) {
      const id = entry.name;
      if (!entry.isDirectory() || id === "subagents" || !validId(id)) continue;
      const file = path.join(dir, id, id + ".jsonl");
      try {
        const stat = await fs.lstat(file);
        if (!stat.isFile() || !stat.size || stat.mtimeMs < since) continue;
        const meta = await grokMeta(host, id);
        const paths: string[] = Array.isArray(meta?.workspacePaths)
          ? meta.workspacePaths.filter((x: unknown) => typeof x === "string" && path.isAbsolute(x) && !x.includes("\0")) : [];
        // 目录名可能完全丢失中文，只有已接管的编号允许缺少路径。
        if (!owned.has(id)) {
          if (!paths.length || meta?.isArchived) continue;
          const marker = path.join(host, "sessions", id, "grok-headless");
          const headless = await fs.lstat(marker).then(() => true, e => e.code !== "ENOENT");
          if (headless) continue;
        }
        if (target && paths.length && !(await Promise.all(paths.map(resolveReal))).includes(target)) continue;
        const title = text(meta?.title) || await firstPrompt(file, stat.size);
        if (title || owned.has(id)) yield { row: { who: "grok", id, file, title, at: stat.mtimeMs }, paths };
      } catch { /* 写入过程中可能被移走 */ }
    }
  }
}

async function grok({ root, host }: ReturnType<typeof grokRoots>, cwd: string, add: (s: Session) => void, owned: Set<string>, check?: DirectoryCheck) {
  const sessions = new Map<string, { row: Session; written: number }>();
  function keep(row: Session, written: number) {
    if (!row.title && !owned.has(row.id)) return;
    const previous = sessions.get(row.id);
    if (!previous || written > previous.written) sessions.set(row.id, { row, written });
  }
  for await (const file of files(root, 2, "summary.json")) {
    const dir = path.dirname(file), id = path.basename(dir);
    if (path.basename(file) !== "summary.json" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) continue;
    try {
      const r = parse(await fs.readFile(file, "utf8"));
      if (r.info?.cwd !== cwd || (r.info.id && r.info.id !== id) || !owned.has(id) && (r.session_kind || r.is_non_interactive)) continue;
      const ctx = path.join(dir, "prompt_context.json");
      if (!owned.has(id) && (!(await fs.lstat(ctx)).isFile() || parse(await fs.readFile(ctx, "utf8")).is_non_interactive !== false)) continue;
      const updates = path.join(dir, "updates.jsonl");
      const title = text(r.generated_title) || text(r.session_summary);
      const first = title || await sample(updates).then(x => prompt("grok", x.rows)).catch(() => "");
      const updated = await fs.lstat(updates).catch(() => undefined);
      keep({ who: "grok", id, file: updates, title: titleOf(title.split("\n")[0], first), model: text(r.current_model_id),
        at: Math.max(updated?.mtimeMs ?? 0, ms(r.last_active_at) || ms(r.updated_at)) || ms(r.created_at) || (await fs.stat(file)).mtimeMs }, updated?.mtimeMs ?? 0);
    } catch { /* 跳过坏记录 */ }
  }
  for await (const { row } of transcripts(host, owned, cwd, 0, check)) keep(row, row.at);
  for (const { row } of sessions.values()) add(row);
}

async function grokFolders({ root, host }: ReturnType<typeof grokRoots>, since: number, add: (cwd: string, at: number) => void) {
  for await (const file of files(root, 2, "summary.json")) {
    const dir = path.dirname(file), id = path.basename(dir);
    if (path.basename(file) !== "summary.json" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) continue;
    try {
      const r = parse(await fs.readFile(file, "utf8"));
      const cwd = text(r.info?.cwd);
      if (!cwd || (r.info?.id && r.info.id !== id) || r.session_kind || r.is_non_interactive) continue;
      const ctx = path.join(dir, "prompt_context.json");
      if (!(await fs.lstat(ctx)).isFile() || parse(await fs.readFile(ctx, "utf8")).is_non_interactive !== false) continue;
      const updates = path.join(dir, "updates.jsonl");
      const updated = await fs.lstat(updates).catch(() => undefined);
      const at = Math.max(updated?.mtimeMs ?? 0, ms(r.last_active_at) || ms(r.updated_at)) || ms(r.created_at) || (await fs.stat(file)).mtimeMs;
      if (at < since) continue;
      const title = text(r.generated_title) || text(r.session_summary);
      const first = title || await sample(updates).then(x => prompt("grok", x.rows)).catch(() => "");
      if (titleOf(title.split("\n")[0], first)) add(cwd, at);
    } catch { /* 跳过坏记录 */ }
  }
  for await (const { row, paths } of transcripts(host, new Set(), undefined, since)) {
    for (const cwd of paths) add(cwd, row.at);
  }
}

const codexInteractive = (r: Row) => !Number(r.archived) && !r.parent_thread_id &&
  r.originator !== "codex_exec" && r.source !== "exec" && !/subagent/i.test(JSON.stringify(r.source) ?? "") && r.thread_source !== "shark-pool";

async function codex(home: string, cwd: string, add: (s: Session) => void, owned: Set<string>) {
  const root = path.join(home, "sessions");
  const valid = (r: Row) => r.cwd === cwd && validId(text(r.id)) && (owned.has(r.id) || codexInteractive(r));
  let index: Row[] | undefined;
  try { index = query(path.join(home, "state_5.sqlite"), "SELECT * FROM threads WHERE cwd=?", cwd).filter(valid); } catch { /* 旧版回退到文件 */ }
  const missing = new Map<string, Row>();
  for (const r of index ?? []) {
    const p = path.resolve(root, text(r.rollout_path));
    // 不按数据库里任意路径读文件，只取本家 sessions 下的 rollout。
    if (p.startsWith(root + path.sep) && /^rollout-.*\.jsonl$/.test(path.basename(p))) {
      // 本机实测：隔几天的记录它自己压成 .jsonl.zst，索引里的路径还写 .jsonl；也有索引还在、文件已经清掉的。读不到的接不了，不列。
      const there = async (f: string) => (await fs.lstat(f).catch(() => undefined))?.isFile();
      const file = await there(p) ? p : await there(p + ".zst") ? p + ".zst" : undefined;
      if (!file) continue;
      const part = file === p && (!r.title || !r.model) ? await sample(p).catch(() => undefined) : undefined;
      add({ who: "codex", id: r.id, file, title: titleOf(r.title, r.first_user_message || prompt("codex", part?.rows ?? [])),
        at: ms(r.updated_at_ms) || ms(r.updated_at) || ms(r.created_at) || part?.at || 0, model: text(r.model || part?.rows.find(x => x.type === "turn_context")?.payload?.model) });
    } else missing.set(r.id, r);
  }
  if (index && !missing.size) return;
  for (const depth of [3, 0]) for await (const file of files(root, depth, ".jsonl")) {
    if (!path.basename(file).startsWith("rollout-")) continue;
    const part = await sample(file).catch(() => undefined);
    const meta = part?.rows.find(r => r.type === "session_meta")?.payload;
    if (!part || !meta || !valid(meta) || (index && !missing.has(meta.id))) continue;
    const r = missing.get(meta.id) ?? meta;
    missing.delete(meta.id);
    add({ who: "codex", file, id: meta.id, title: titleOf(r.title, r.first_user_message || prompt("codex", part.rows)),
      at: ms(r.updated_at_ms) || ms(r.updated_at) || part.at, model: text(r.model || part.rows.find(x => x.type === "turn_context")?.payload?.model) });
  }
}

function codexFolders(home: string, since: number, add: (cwd: string, at: number) => void) {
  const file = path.join(home, "state_5.sqlite");
  try {
    const live = query(file, "PRAGMA table_info(threads)").some(c => c.name === "archived") ? " WHERE archived=0 OR archived IS NULL" : "";
    for (const r of query(file, "SELECT * FROM threads" + live)) {
      if (!validId(text(r.id)) || !codexInteractive(r)) continue;
      const cwd = text(r.cwd), at = ms(r.updated_at_ms) || ms(r.updated_at) || ms(r.created_at) || 0;
      if (cwd && at >= since) add(cwd, at);
    }
  } catch { /* 没装或索引库损坏 */ }
}

function opencode(file: string, cwd: string, add: (s: Session) => void) {
  // 归档了的不列：别的工具派活用 `opencode run --archived`，本机实测一个文件夹里 74 段全是这种，接进来就是一屏不是用户自己开的对话。
  // 老版本的库没有这一列，先看有没有。
  const live = query(file, "PRAGMA table_info(session_v2)").some(c => c.name === "time_archived") ? " AND time_archived IS NULL" : "";
  for (const r of query(file, "SELECT * FROM session_v2 WHERE directory=? AND (parent_id IS NULL OR parent_id='')" + live, cwd)) {
    let first;
    if (!text(r.title)) try { first = parse(query(file, "SELECT data FROM session_message WHERE session_id=? AND type='user' ORDER BY seq LIMIT 1", r.id)[0]?.data).text; } catch { /* 只有索引 */ }
    add({ who: "opencode", file, id: r.id, title: titleOf(r.title, first), at: r.time_updated || r.time_created || 0, model: text(parse(r.model).id) });
  }
}

function opencodeFolders(file: string, since: number, add: (cwd: string, at: number) => void) {
  try {
    const live = query(file, "PRAGMA table_info(session_v2)").some(c => c.name === "time_archived") ? " AND time_archived IS NULL" : "";
    for (const r of query(file, "SELECT directory, MAX(time_updated) AS at FROM session_v2 WHERE (parent_id IS NULL OR parent_id='')" + live + " AND time_updated>=? GROUP BY directory", since)) {
      const cwd = text(r.directory), at = Number(r.at) || 0;
      if (cwd && at >= since) add(cwd, at);
    }
  } catch { /* 跳过坏库 */ }
}

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
import { disks, type DirectoryCheck } from "../disk";
const resolver = (check: DirectoryCheck) => async (dir: string) => await check(dir) ?? path.resolve(dir);

interface Filter {
  check?: DirectoryCheck;
  owned?: Set<string>;
  accept?: (id: string, at: number) => boolean;
  deferTitles?: boolean;
}

export class Scanner {
  private cache = new Map<string, { until: number; rows: Session[] }>();
  constructor(private env: NodeJS.ProcessEnv, private run: RunCommand, readonly acp?: Protocol, private dataDir?: string) {}
  /** 列出这一家最近有交互式对话的文件夹（只做能分清「用户自己开的」那四家）。 */
  async folders(who: string, since: number, check = disks.directories()): Promise<{ cwd: string; at: number }[]> {
    const e = this.env, home = e.HOME || os.homedir();
    const raw = new Map<string, number>();
    const add = (cwd: string, at: number) => {
      if (!cwd || !Number.isFinite(at) || at < since) return;
      const prev = raw.get(cwd);
      if (prev === undefined || at > prev) raw.set(cwd, at);
    };
    if (who === "claude") await claudeFolders(e.SHARK_CLAUDE_ROOT || path.join(home, ".claude/projects"), since, add);
    else if (who === "codex") codexFolders(e.SHARK_CODEX_HOME || path.join(home, ".codex"), since, add);
    else if (who === "grok") await grokFolders(grokRoots(e, home), since, add);
    else if (who === "opencode") {
      const file = e.SHARK_OPENCODE_DB || path.join(home, ".local/share/opencode/opencode.db");
      if (await fs.stat(file).catch(() => undefined)) opencodeFolders(file, since, add);
    } else return [];
    if (!raw.size) return [];
    const resolveReal = resolver(check);
    const realHome = await resolveReal(home);
    const library = await resolveReal(path.join(realHome, "Library"));
    const sharkDirs = [...new Set(await Promise.all([this.dataDir, e.SHARK_HOME, path.join(home, ".sharkpool")].filter((d): d is string => !!d).map(resolveReal)))];
    const tempCandidates = ["/tmp", "/private/tmp", "/var/folders", "/private/var/folders", os.tmpdir()];
    const tempDirs = [...new Set([...tempCandidates.map(d => path.resolve(d)), ...await Promise.all(tempCandidates.map(resolveReal))])];
    const out = new Map<string, number>();
    for (const [cwd, at] of raw) {
      if (!path.isAbsolute(cwd)) continue;
      const real = await check(cwd);
      if (!real) continue;
      if (real === realHome || inside(real, library) || sharkDirs.some(d => inside(real, d))) continue;
      const underHome = real.startsWith(realHome + path.sep);
      if (underHome && path.relative(realHome, real).split(path.sep).some(part => part.startsWith("."))) continue;
      // 正式环境下主目录不在临时目录里；测试里 HOME 指到临时目录时，允许主目录下的测试项目，但主目录之外的临时目录照旧排除。
      if (tempDirs.some(t => inside(real, t) && !(underHome && inside(realHome, t)))) continue;
      const prev = out.get(real);
      if (prev === undefined || at > prev) out.set(real, at);
    }
    return [...out.entries()].map(([cwd, at]) => ({ cwd, at })).sort((a, b) => b.at - a.at);
  }
  async scan(cwd: string, fresh = false, who?: string, filter: Filter = {}) {
    const { owned = new Set<string>(), accept, deferTitles } = filter;
    if (who && protocol.has(who) && this.acp) {
      const rows: Session[] = [];
      for (const r of await this.acp.list(who, cwd)) {
        if (!owned.has(r.id) && accept && !accept(r.id, r.at)) continue;
        const busy = r.at > Date.now() - 120000;
        if (!deferTitles && !r.title && !owned.has(r.id)) {
          r.replay ??= await this.acp.load(who, cwd, r.id).catch(() => []);
          r.title = titleOf("", r.replay.find(x => x.t === "me")?.text);
          if (!r.title) continue;
        }
        rows.push({ ...r, busy, replay: owned.has(r.id) ? undefined : r.replay });
        if (!deferTitles && rows.length >= 30) break;
      }
      return rows;
    }
    const key = JSON.stringify([cwd, who]);
    const cached = this.cache.get(key);
    // Grok 已接管的非交互、归档会话不在普通列表缓存里。
    const needOwned = owned.size && (!who || who === "grok");
    if (!fresh && !needOwned && cached && cached.until > Date.now()) return cached.rows;
    const e = this.env, home = e.HOME || os.homedir(), rows: Session[] = [];
    // 没有标题、也读不到用户说的第一句的，是开了没说话的空对话（本机实测 Grok 有不少），不列。
    const add = (s: Session) => { if (typeof s.id === "string" && validId(s.id) && Number.isFinite(s.at) && (s.title || owned.has(s.id))) rows.push(s); };
    const scans: Record<string, () => Promise<void>> = {
      claude: () => claude(e.SHARK_CLAUDE_ROOT || path.join(home, ".claude/projects"), cwd, add, owned),
      codex: () => codex(e.SHARK_CODEX_HOME || path.join(home, ".codex"), cwd, add, owned),
      grok: () => grok(grokRoots(e, home), cwd, add, owned, filter.check),
      workbuddy: () => workbuddy(e.SHARK_CODEBUDDY_ROOT || path.join(home, ".codebuddy/projects"), cwd, add),
      zcode: () => zcode(e.SHARK_ZCODE_DB || path.join(home, ".zcode/cli/db/db.sqlite"), e.SHARK_ZCODE_SESSIONS || path.join(home, ".zcode/agent/sessions"), cwd, add),
      opencode: async () => {
        const file = e.SHARK_OPENCODE_DB || path.join(home, ".local/share/opencode/opencode.db");
        if (await fs.stat(file).catch(() => undefined)) opencode(file, cwd, add);
      },
    };
    if (who) {
      if (Object.hasOwn(scans, who)) await scans[who]();
    } else await Promise.allSettled(Object.values(scans).map(scan => scan()));
    const ps = rows.some(s => s.who === "claude") ? await this.run("/bin/ps", ["-axo", "args="]).catch(() => "") : "";
    const held = new Set(Array.from((ps ?? "").matchAll(/(?:^|\s)--(?:resume|session-id)(?:=| +)(\S+)/g), m => m[1]));
    // Claude 桌面端每开一段就留一个带会话号的进程，停着也不退：光凭进程在不在分不出「正在回复」和「开着没动」。
    // 所以再看记录里这一轮说完没有：没说完、又有进程带着（或半小时内还在写，终端里新开的那种参数里没有会话号）才算正在回复。
    // 停着的可以接过来接着说；那边之后要按 ⌘R 才看得到这边写的，界面上有说明。
    const now = Date.now();
    for (const s of rows) if (s.who === "claude" ? s.open && (held.has(s.id) || s.at > now - 30 * 60000) : s.at > now - 120000) s.busy = true;
    rows.sort((a, b) => b.at - a.at);
    for (const [dir, entry] of this.cache) if (entry.until <= Date.now()) this.cache.delete(dir);
    if (fresh) this.cache.delete(JSON.stringify([cwd, null]));
    if (!owned.size) this.cache.set(key, { until: Date.now() + 10000, rows });
    return rows;
  }
}
