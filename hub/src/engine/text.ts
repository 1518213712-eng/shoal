// 各家的工具调用 → 界面上的一步、一张批准卡；各家的报错 → 断在这里的原因和一句人话。
// 安全上的要点：命令和参数要原样给人看。控制字符、Unicode 方向控制符必须先处理掉，
// 不让「看起来是这条命令、实际是另一条」出现在批准卡上。
import { stripVTControlCharacters } from "node:util";
import { disks } from "../disk";
import path from "node:path";
import type { Ask, Verb, Why } from "../../../shared/contract";
import { t } from "../../../product/i18n";

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
export const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

const BIDI = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
/** 去掉看不见的控制符；方向控制符转成看得见的标记。 */
export const sanitize = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[\u2028\u2029]/g, "\n").replace(CONTROLS, "").replace(BIDI, (c) => `⟦U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟧`);
export const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);
export const firstLine = (s: string) => sanitize(s).split("\n").map((l) => l.trim()).find(Boolean) ?? "";
export function pretty(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v === "string") return sanitize(v);
  try { return sanitize(JSON.stringify(v, null, 2)); } catch { return ""; }
}

/** 项目里的写相对路径，外面的写全路径并注明。 */
export function showPath(file: string, cwd: string): string {
  const clean = sanitize(file), abs = path.resolve(cwd, file), rel = path.relative(cwd, abs);
  if (!rel) return path.basename(abs);
  return rel.startsWith("..") || path.isAbsolute(rel) ? t("{path}（项目外）", { path: sanitize(abs) }) : clean.startsWith("/") ? sanitize(rel) : clean;
}

const RUN = new Set(["bash", "shell", "execute", "exec_command", "local_shell", "run_command", "run_shell_command", "run_terminal_command", "run_terminal_cmd"]);
const EDIT = new Set(["edit", "write", "multiedit", "notebookedit", "str_replace_editor", "apply_patch", "search_replace", "write_file", "write_to_file", "replace", "edit_file", "create_file", "patch", "delete", "move"]);
const READ = new Set(["read", "notebookread", "read_file", "view_file", "list_dir", "ls", "list_directory", "read_many_files"]);
const SEARCH = new Set(["grep", "glob", "search", "grep_search", "find_by_name", "codebase_search", "file_search", "search_file_content"]);
const WEB = new Set(["websearch", "webfetch", "web_search", "web_fetch", "fetch", "google_web_search", "search_web", "read_url_content"]);

const FILE_KEYS = ["file_path", "filePath", "path", "file", "target_file", "AbsolutePath", "TargetFile", "absolute_path", "notebook_path", "DirectoryPath"];
export function fileOf(a: Record<string, unknown>): string | undefined {
  for (const k of FILE_KEYS) if (typeof a[k] === "string" && a[k]) return a[k] as string;
  return undefined;
}
/** 只认单文件读取，不给目录、批量读取或附带命令的请求放行。 */
export function readFileOf(tool: string, a: Record<string, unknown>): string | undefined {
  if (!/^(read|notebookread|read_file|view_file)$/i.test(tool)) return;
  const file = fileOf(a);
  if (!file || !path.isAbsolute(file)) return;
  const keys = Object.keys(a).filter(k => !/^(offset|limit|pages|start_line|end_line|StartLine|EndLine|line_count|cell_id)$/.test(k));
  if (keys.length === 1 && FILE_KEYS.includes(keys[0]!)) return file;
}
const commandOf = (a: Record<string, unknown>) => str(a.command) ?? str(a.cmd) ?? str(a.CommandLine) ?? str(a.commandLine) ?? "";
export function kindOf(tool: string): "run" | "edit" | "read" | "search" | "web" | "tool" {
  const n = tool.toLowerCase();
  return RUN.has(n) ? "run" : EDIT.has(n) ? "edit" : READ.has(n) ? "read" : SEARCH.has(n) ? "search" : WEB.has(n) ? "web" : "tool";
}

/** Claude 的工作流：一段脚本，名字和说明写在开头的 meta 里；也可能只给一个存好的名字。 */
export const FLOW = "Workflow";
export function flowOf(a: Record<string, unknown>): { title: string; why?: string } {
  const script = (str(a.script) ?? "").slice(0, 4000);
  const meta = (key: string) => new RegExp(`\\b${key}\\s*:\\s*(["'\`])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`).exec(script)?.[2]?.replace(/\\(.)/g, "$1");
  const name = clip(firstLine(str(a.name) ?? meta("name") ?? ""), 60), why = clip(firstLine(meta("description") ?? ""), 200);
  return { title: name ? t("工作流：{name}", { name }) : t("工作流"), ...(why ? { why } : {}) };
}

/** 一步：动词 + 对象。file 是它改的文件，数「改了几个文件」用。 */
export function stepOf(tool: string, input: unknown, cwd: string): { verb: Verb; what: string; file?: string } {
  const a = isObj(input) ? input : {}, kind = kindOf(tool), file = fileOf(a);
  if (kind === "run") return { verb: "run", what: clip(firstLine(commandOf(a)) || tool, 160) };
  if (kind === "edit" || kind === "read") return { verb: kind, what: file ? showPath(file, cwd) : tool, ...(kind === "edit" && file ? { file: path.resolve(cwd, file) } : {}) };
  if (kind === "search" || kind === "web") return { verb: kind, what: clip(firstLine(str(a.pattern) ?? str(a.query) ?? str(a.Query) ?? str(a.url) ?? str(a.Url) ?? file ?? tool), 120) };
  if (tool === FLOW) return { verb: "tool", what: flowOf(a).title };
  return { verb: "tool", what: clip(firstLine(tool), 80) };
}

/** 只认结构化字段。路径缺失或格式不对时不能退回工作目录授权。 */
export function targetsOf(a: Record<string, unknown>, additional: string[] = []): string[] {
  const paths = [...additional], dirs: string[] = [];
  for (const [k,v] of Object.entries(a)) {
    if (v == null) continue;
    if (/^(cwd|workdir|working_?dir(?:ectory)?)$/i.test(k)) {
      dirs.push(str(v) ?? "");
    } else if (FILE_KEYS.includes(k) || /^(directory|directory_path|grantRoot|root|writable_?roots|write_?roots|(?:source|destination|move|old|new|from|to)_?path|from|to|destination|source|paths|files|file_?paths)$/i.test(k)) {
      for (const item of Array.isArray(v) ? v : [v]) paths.push(str(item) ?? "");
    }
    if (k === "fileSystem" || k === "file_system") {
      if (!isObj(v)) paths.push("");
      else for (const [key,list] of Object.entries(v)) {
        if (list == null) continue;
        if (!["read","write"].includes(key) || !Array.isArray(list)) paths.push("");
        else paths.push(...list.map(x=>str(x) ?? ""));
      }
    }
    if (["permissions","additionalPermissions","edits","changes","locations","commandActions"].includes(k))
      for (const item of Array.isArray(v) ? v : [v]) if (isObj(item)) paths.push(...targetsOf(item));
  }
  if (!dirs.length) return paths;
  // 相对路径按请求声明的目录解释。保留 ..，交给范围核对拒绝有歧义的路径。
  return [...dirs, ...paths.map(file => {
    if (!file || path.isAbsolute(file)) return file;
    if (dirs.length !== 1 || file.startsWith("~")) return "";
    return dirs[0] + path.sep + file;
  })];
}

export interface Card { targets?: string[]; rawBytes?: number; cut?: number; kind: "run" | "edit" | "tool"; title: string; detail?: string; extra?: string; why?: string }
/** 没单独展示的参数附在后面：批准卡上不能有看不到的东西。 */
function rest(a: Record<string, unknown>, shown: string[]): string | undefined {
  const left = Object.fromEntries(Object.entries(a).filter(([k, v]) => !shown.includes(k) && v !== undefined && v !== null && v !== false && v !== ""));
  return Object.keys(left).length ? pretty(left) : undefined;
}
export function cardOf(tool: string, input: unknown, cwd: string): Card {
  const a = isObj(input) ? input : {};
  const c = render(tool, a, cwd), targets = targetsOf(a);
  if (c.kind === "edit" && !fileOf(a)) targets.push("");
  return card({ ...c, targets, rawBytes: Buffer.byteLength(JSON.stringify(a)) });
}

function render(tool: string, input: unknown, cwd: string): Card {
  const a = isObj(input) ? input : {}, kind = kindOf(tool);
  if (kind === "run") {
    const command = commandOf(a), here = ["cwd", "workdir", "Cwd"].filter((k) => a[k] === cwd);
    const extra = rest(a, ["command", "cmd", "CommandLine", "commandLine", "description", "timeout", ...here]);
    return { kind: "run", title: sanitize(command) || t("（命令内容不可见）"), ...(extra ? { extra } : {}), ...(str(a.description) ? { why: sanitize(str(a.description)!) } : {}) };
  }
  if (kind === "edit") {
    const file = fileOf(a), was = str(a.old_string) ?? str(a.oldText), to = str(a.new_string) ?? str(a.newText) ?? str(a.content) ?? str(a.new_source);
    const detail = was !== undefined ? `${minus(was)}\n${plus(to ?? "")}` : to !== undefined ? plus(to) : pretty(a.edits ?? a.changes ?? a);
    const extra = rest(a, ["file_path", "filePath", "path", "file", "old_string", "oldText", "new_string", "newText", "content", "new_source", "edits", "changes"]);
    return { kind: "edit", title: file ? showPath(file, cwd) : t("（未指定文件）"), ...(detail ? { detail } : {}), ...(extra ? { extra } : {}) };
  }
  if (tool === FLOW) {
    // 脚本单独摊开给人看：塞在 JSON 里换行全成了 \n，没法读
    const script = str(a.script), extra = rest(a, ["script"]);
    return { kind: "tool", ...flowOf(a), ...(script ? { detail: sanitize(script) } : {}), ...(extra ? { extra } : {}) };
  }
  const detail = Object.keys(a).length ? pretty(a) : undefined;
  return { kind: "tool", title: clip(firstLine(tool) || t("工具"), 120), ...(detail ? { detail } : {}) };
}
const lines = (s: string, m: string) => sanitize(s).split("\n").map((l) => `${m} ${l}`).join("\n");
/** 改动一律写成加减号开头的行，界面按这个上色。 */
export const minus = (s: string) => lines(s, "-");
export const plus = (s: string) => lines(s, "+");
/** 选项原文就是回复值。放不下就整项省去，避免回答被截短的选项。 */
export function question(title: string, options: NonNullable<Ask["options"]>) {
  const body = card({kind:"tool",title});
  let left = 256 * 1024 - Buffer.byteLength(body.title), cut = body.cut ?? 0;
  const shown = options.filter(o => {
    const text = o.title + (o.why ?? "");
    left -= Buffer.byteLength(text);
    if (left >= 0) return true;
    cut += Array.from(text).length;
    return false;
  });
  return { title:body.title, ...(shown.length ? {options:shown} : {}), ...(cut ? {cut} : {}) };
}

/** 按 UTF-8 总字节数分配空间，避免切开一个字符。 */
export function card(c: Card): Card {
  const out = { ...c };
  let left = 256 * 1024;
  for (const key of ["title","detail","extra","why"] as const) {
    const value = c[key];
    if (!value) continue;
    const size = Buffer.byteLength(value);
    if (size <= left) { left -= size; continue; }
    let end = 0;
    for (const ch of value) {
      left -= Buffer.byteLength(ch);
      if (left < 0) break;
      end += ch.length;
    }
    out[key] = value.slice(0,end);
    out.cut = (out.cut ?? 0) + Array.from(value.slice(end)).length;
    left = 0;
  }
  return out;
}

/** 软链指到哪儿就算哪儿；文件还没有的，看它在哪个已有的目录里。 */
/** 是不是「改项目里的文件」。.git、.claude 这些改了会影响工具自己的行为，不算。 */
export async function inside(file: unknown, cwd: string) {
  if (typeof file !== "string" || !file) return false;
  const abs = path.resolve(cwd, file);
  if (!abs.startsWith(cwd + path.sep)) return false;
  const [root, to] = await Promise.all([disks.resolve(cwd), disks.resolve(abs)]).catch(() => ["", ""]);
  if (!root || !to) return false;
  if (!abs.startsWith(cwd + path.sep) || !to.startsWith(root + path.sep)) return false;
  return ![path.relative(cwd, abs), path.relative(root, to)].some((p) => p.split(path.sep).some((s) => s.startsWith(".")));
}

// 先于「没登录」判断：有的家把「套餐里没有这一项」也报成认证失败（Kimi 就是），照着去重新登录是白忙
const PLAN = /subscription does(n't| not) (have|include) access|upgrade your plan|not (included|available) in your (current )?(plan|subscription)|(plan|subscription) (has |is )?(expired|ended|inactive|cancell?ed)|requires? an? (active|paid) (plan|subscription)|no active subscription/i;
const AUTH = /failed to authenticate|session expired|not logged in|please run \/login|invalid api key|authentication_error|authentication required|oauth token|token (has )?expired|unauthorized|\b401\b|login required|no credentials|credential.*expired/i;
const QUOTA = /usage limit|rate limit|rate_limit|\b429\b|limit reached|hit your .*limit|quota|too many requests|insufficient_quota|credits? balance|out of credits|resource_exhausted/i;
const NET = /enotfound|econnrefused|econnreset|etimedout|epipe|network|fetch failed|stream disconnected|socket hang up|connection (error|closed|reset)|dns|offline/i;
/** 有的命令行额度没了照样报正常结束，只在最后留一句「⚠ …balance is too low」（Antigravity，2026-12-19 撞到的）。只认单独一句带警示号的，正文里谈到额度的不算。 */
export const broke = (last: string) => { const s = last.trim(); return /^⚠/.test(s) && s.length < 300 && !s.includes("\n") && QUOTA.test(s) ? s : undefined; };
// 起不了新进程。后一种是主程序起来了，接批准的小进程没起来。
const CROWDED = /\b(?:spawn|fork)\b[^\n]*(?:\bE(?:AGAIN|MFILE|NFILE)\b|temporarily unavailable)|fork failed|MCP tool mcp__pool_\w+__approve\b[^\n]*not found/i;
// 「failed to record rollout items: thread … not found」是 Codex 平时就有的日志，不算
const GONE = /\bno (?:conversation|session|rollout|thread)\b|\b(?:conversation|session|rollout|thread)\b[^\n]{0,80}(?:not found|does(?: not|n['’]t) exist|no longer exists)|\b(?:unknown|invalid) (?:conversation|session|thread)\b/i;
/** 那一家明确说这段会话没了。别的错都可能只是一时的，不能因此丢掉整段会话。 */
export const sessionGone = (e: { error?: string; detail?: string }) =>
  `${e.error ?? ""}\n${e.detail ?? ""}`.split("\n").some((l) => GONE.test(l) && !/failed to record rollout items/i.test(l));
/** 各家的报错 → 为什么断的，和一句给人看的话。 */
export function reason(name: string, raw: string, code: number | null = 1, diagnostic = false): { why: Why; text: string; crowded?: true } {
  const s = sanitize(stripVTControlCharacters(raw)).split("\n").filter(line =>
    !/^\s*\[?\d{4}-\d\d-\d\d[T ].*\b(?:TRACE|DEBUG|INFO|WARN|ERROR)\b|^\s*ERROR\s+[\w-]+::/i.test(line)
  ).join("\n");
  if (CROWDED.test(s)) return { why: "net", crowded: true, text: t("这台电脑的进程名额用完了，{name} 启动不了，请关掉一些程序后再继续", { name }) };
  if (PLAN.test(s)) return { why: "plan", text: t("{name} 当前套餐不支持此项，请前往服务商处续费或升级", { name }) };
  if (AUTH.test(s)) return { why: "login", text: t("{name} 登录已过期，请重新登录后继续", { name }) };
  if (QUOTA.test(s)) return { why: "quota", text: t("{name} 额度已用尽", { name }) };
  if (/overloaded|\b(?:529|50[0234])\b|service unavailable|server (?:is )?busy/i.test(s)) return { why: "net", text: t("{name} 服务繁忙，请稍后重试", { name }) };
  if (NET.test(s)) return { why: "net", text: t("无法连接 {name}，请检查网络后重试", { name }) };
  const last = !diagnostic && s.trim().split("\n").map((l) => l.trim()).filter(Boolean).at(-1);
  return { why: "error", text: last ? clip(`${name}: ${last}`, 200) : t("{name} 意外退出（{code}）", { name, code: code ?? "-" }) };
}
