// 讲 Agent Client Protocol 的几家：Gemini（agy acp）、Grok、OpenCode、Kimi、千问、WorkBuddy、MiniMax。
// 一行一个 JSON-RPC 2.0。顺序：initialize → session/new（接着聊用 session/load）→ session/prompt。
//
// ⚠️ 它们的档位里有自动放行（auto / yolo / always / full）。一律换到「每次都问」，由后台按用户选的档替他答；
// 换不到就不说。中途自己变成放行的档，马上停掉。我们没声明读写文件、跑命令的能力，这些请求一律回错。
import { disks } from "../disk";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Effort, Mode } from "../../../product/contract";
import { t } from "../../../shared/i18n";
import type { Bridge } from "./bridge";
import { processFailure, start, type Proc } from "./proc";
import { broke, targetsOf, card, cardOf, clip, fileOf, readFileOf, firstLine, inside, isObj, kindOf, minus, num, plus as added, reason, sanitize, showPath, stepOf, str } from "./text";
import { none, plus, split, type AskAns, type AskReq, type Plug, type Run, type RunEnd, type RunOpts } from "./types";

/** 各家不一样的地方。 */
export interface AcpFlavor {
  name: string;
  args: string[];
  /** session/new、session/load 附带的 _meta。 */
  sessionMeta?: Record<string, unknown>;
  /** 允许它用自己存好的登录（authMethods 里的这一项）。 */
  cachedAuth?: string;
  /** 怎么明说「每次都问」。不给就在它报的档位里找，找不到就不说。 */
  ask?: { via: "mode"; value: string } | { via: "config"; id: string; value: string };
  /** 权限档已经写在启动参数或环境里，不用再切。 */
  fixed?: boolean;
  /** 换模型走 session/set_config_option 的 model 那一项。 */
  modelConfig?: boolean;
  env?: Record<string, string>;
}

/**
 * ⚠️ Grok：用户自己的 ~/.grok/config.toml 里可能写着「全部放行」，启动参数和 session 的 _meta 各自都压得过，两样都写。
 * 它自己的子 agent 和记忆不开：派活是我们的事，多一套说明每次请求都要多带几千 token。
 */
export const grokFlavor = (mode: Mode): AcpFlavor => ({
  name: "Grok", fixed: true, cachedAuth: "cached_token", sessionMeta: { yoloMode: false, autoMode: false },
  args: ["--no-auto-update", "--no-subagents", "--no-memory", "--permission-mode", mode === "plan" ? "plan" : "default", "agent", "--no-leader", "stdio"],
});
export const geminiFlavor: AcpFlavor = { name: "Gemini", args: ["acp"] };

type Json = Record<string, any>;
const LOOSE = /auto|yolo|bypass|dangerous|always|full/i, ASKS = /default|ask|manual|request/i;
/** 各家「先找一下有哪些工具」的那一步，不算干活。 */
const PLUMBING = /^(search_tool|ToolSearch)$/;
/** 用一小段代码去调别的工具：里面真动手的每一步会另外报，这层壳不算。OpenCode 的只够得着 MCP 工具。 */
const WRAP = /^(run_code|execute)$/;
/** 想多深：各家叫法不一样，都在会话的可选项里。 */
const DEPTH = /^(thought_level|reasoning_effort|effort|thinking|reasoning|thinkingEffort)$/i;

/** 工具的名字：Grok、WorkBuddy 放在 _meta 里，title 是给人看的一句话。 */
export function nameOf(c: Json): string | undefined {
  return str(c.name) ?? str(c._meta?.["x.ai/tool"]?.name) ?? str(c._meta?.["codebuddy.ai/toolName"]);
}
const toolKind = (c: Json): "run" | "edit" | "other" => {
  const k = String(c.kind ?? "").toLowerCase(), n = kindOf(nameOf(c) ?? "");
  return k === "execute" || n === "run" ? "run" : ["edit", "delete", "move"].includes(k) || n === "edit" ? "edit" : "other";
};
const argsOf = (c: Json): Json => {
  const raw: Json = isObj(c.rawInput) ? { ...c.rawInput } : {};
  delete raw.variant;
  // 有的版本命令不在参数里、只在标题里；批准卡上不能出现「看不到命令」
  if (toolKind(c) === "run" && ![raw.command, raw.cmd, raw.CommandLine, raw.commandLine].some((x) => str(x)) && str(c.title)) raw.command = c.title;
  return raw;
};
/** 它来要批准的一件事 → 批准卡。 */
export async function acpCard(c: Json, cwd: string): Promise<AskReq> {
  const kind = toolKind(c), raw = argsOf(c), diffs = (Array.isArray(c.content) ? c.content : []).filter((x: Json) => x?.type === "diff") as Json[];
  const targets = targetsOf(c, targetsOf(raw, diffs.map(d=>str(d.path) ?? "")));
  const rawBytes = Buffer.byteLength(JSON.stringify([raw, c.content]));
  if (kind === "run") return { ...cardOf("bash", raw, cwd), targets, rawBytes };
  const paths = [...diffs.map((d) => d.path), ...(Array.isArray(c.locations) ? c.locations.map((l: Json) => l?.path) : [])].filter((x) => x !== undefined);
  if (kind === "edit" && diffs.length) {
    const detail = diffs.map((d) => `${diffs.length > 1 ? `${showPath(String(d.path ?? ""), cwd)}\n` : ""}${d.oldText ? `${minus(String(d.oldText))}\n` : ""}${added(String(d.newText ?? ""))}`).join("\n\n");
    return { ...card({ targets, rawBytes, kind: "edit", title: `${showPath(String(diffs[0]!.path ?? ""), cwd)}${diffs.length > 1 ? t("等 {n} 个文件", { n: diffs.length }) : ""}`, detail }), plain: (await Promise.all(paths.map(p => inside(p, cwd)))).every(Boolean) };
  }
  if (kind === "edit") {
    // 看不到改成什么的，不算「看得清的改文件」
    const seen = ["content", "new_string", "newText"].some((k) => typeof raw[k] === "string"), file = fileOf(raw) ?? paths[0];
    return { ...card(cardOf("edit", { ...raw, ...(file ? { file_path: file } : {}) }, cwd)), rawBytes, targets: file ? [...targets,file] : [""], plain: seen && await inside(file, cwd) && (await Promise.all(paths.map(p => inside(p, cwd)))).every(Boolean) };
  }
  const name = nameOf(c) ?? str(c.title) ?? "tool", made = card(cardOf(name, raw, cwd));
  const reader = nameOf(c) ?? (c.kind === "read" ? "read" : "");
  const readFile = !diffs.length && (!c.kind || c.kind === "read") ? readFileOf(reader, raw) : undefined;
  return { ...made, targets, rawBytes, ...(readFile && paths.every(p => p === readFile) ? { readFile } : {}), kind: "tool", title: str(c.title) && c.title !== name ? `${sanitize(name)}: ${clip(firstLine(c.title), 120)}` : made.title };
}
function outOf(c: Json): string {
  if (typeof c.rawOutput === "string") return c.rawOutput;
  return (Array.isArray(c.content) ? c.content : []).map((x: Json) => (x?.content?.type === "text" ? x.content.text : "")).filter(Boolean).join("\n");
}

/** 有的家把工具说明写成文件放在自己的目录里，先读一遍再用。真在那儿的才算，绕过去的、软链的不算。 */
async function manual(file: unknown, server: string) {
  try { const f = (await disks.info(String(file)))?.real; return !!f && f.startsWith(`${(await disks.info(os.homedir()))!.real}/.`) && f.includes(`/mcp/${server}/`); } catch { return false; }
}
export function runAcp(o: RunOpts, plug: Plug, bridge: Pick<Bridge, "own">, flavor: AcpFlavor): Run {
  const { on, cwd } = o, waiting = new Map<number, { ok(v: any): void; no(e: Error): void }>(), open = new Set<string>(), began = new Set<string>(), kept = new Map<string, Json>();
  let id = 0, /** 最后一次动手之后说的话。 */ last = "", session = "", replay = 0, speaking = "", stopped = false, over = false, retell = "", used = none(), forced = false, p: Proc, finish!: (e: RunEnd) => void;
  const done = new Promise<RunEnd>((r) => (finish = r));
  let stopTimer: NodeJS.Timeout | undefined;
  const end = (e: RunEnd) => { if (over) return; over = true; clearTimeout(stopTimer); for (const x of open) on.stepEnd(x, false, ""); plug.close(); p.kill(); finish(stopped ? { ok: false, stopped: true, why: "you" } : e); };
  const fail = (raw: string, code: number | null = 1) => { const r = reason(o.name, o.launch.lastError?.() ?? raw, code); end({ ok: false, why: r.why, error: r.text, ...(r.crowded ? { crowded: true } : {}) }); };
  const call = (method: string, params: object, load = false) => new Promise<any>((ok, no) => { waiting.set(++id, { ok, no }); if (load) replay = id; p.send({ jsonrpc: "2.0", id, method, params }); });
  const pause = () => { if (speaking) { speaking = ""; on.pause(); } };
  const speak = (kind: "text" | "think", d: unknown) => { if (typeof d !== "string" || !d) return; if (speaking !== kind) pause(); speaking = kind; on[kind](d); };
  const loose = () => fail(t("{name} 自行切换为免确认模式，已自动停止", { name: o.name }));

  /**
   * 我们自己的工具不用问，也不算一步。各家包了一层：agy 是 { ServerName, ToolName }，Grok 是 use_tool { tool_name: "服务__工具" }，还会先找、先读说明。
   * 带着命令的一律不算，免得有人拿这个名头夹带。
   */
  // 一次读好几个的不算：头一个是说明，后面可以夹带别的
  const manuals = async (c: Json, r: Json) => { const l = [fileOf(r), ...(Array.isArray(c.locations) ? c.locations.map((x: Json) => x?.path) : [])].filter((x) => x !== undefined); return l.length > 0 && !Object.values(r).some((x) => typeof x === "object" && x !== null) && (await Promise.all(l.map(x => manual(x, plug.server)))).every(Boolean); };
  const mine = (c: Json, check = false) => {
    const r: Json = isObj(c.rawInput) ? c.rawInput : {}, n = nameOf(c) ?? "";
    if (!o.tools.length || ["command", "cmd", "CommandLine", "commandLine"].some((k) => r[k] !== undefined)) return false;
    // 服务名对得上还不够，工具也得是这一轮真给了它的
    const given = (x: unknown) => { const name = String(x ?? ""); return o.tools.some((y) => name === y.name || (name.endsWith(y.name) && /[_.:/-]/.test(name.at(-y.name.length - 1)!))); };
    return (bridge.own(n) && given(n)) || (r.ServerName === plug.server && given(r.ToolName)) || (n === "use_tool" && String(r.tool_name ?? "").startsWith(`${plug.server}__`) && given(r.tool_name)) || (n === "DeferExecuteTool" && bridge.own(str(r.toolName)) && given(r.toolName)) || (check && c.kind === "read" && manuals(c, r));
  };
  const update = (u: Json) => {
    const k = u.sessionUpdate;
    if (k === "context_compacted") on.compact?.(num(u.preTokens));
    else if (k === "agent_message_chunk") { last += str(u.content?.text) ?? ""; speak("text", u.content?.text); }
    else if (k === "agent_thought_chunk") speak("think", u.content?.text);
    else if ((k === "tool_call" || k === "tool_call_update") && str(u.toolCallId)) {
      last = ""; const cid = u.toolCallId as string, fin = u.status === "completed" || u.status === "failed"; let name = nameOf(u) ?? "";
      // 有的家先报一条空的，参数随后一点点来：等看得出在干什么了再记
      const args = argsOf({ ...u, title: undefined }), part = !!str(u._meta?.["codebuddy.ai/toolName"]) && u._meta["codebuddy.ai/toolArgumentsComplete"] !== true, bare = toolKind(u) === "run" && !["command", "cmd", "CommandLine", "commandLine", "code"].some((x) => str(args[x])) && (!u.title || u.title === name);
      const blank = !fin && (part || (WRAP.test(name) && !str(args.code)) || (toolKind(u) !== "other" && (bare || (!Object.keys(args).length && !u.locations?.length && !u.content?.length))));
      if (blank) kept.set(cid, { ...kept.get(cid), ...u });
      else if (kept.has(cid)) { u = { ...kept.get(cid), ...u }; kept.delete(cid); name = nameOf(u) ?? ""; }
      const code = WRAP.test(name) && !str(u.rawInput?.command) ? str(u.rawInput?.code) ?? "" : undefined;
      // 不算一步的，后面报它做完了也不算：那条往往连名字都不带
      if (!blank && !began.has(cid) && (mine(u) || PLUMBING.test(name) || (code !== undefined && (name === "run_code" || !code || code.includes(plug.server) || !/\btools\b/.test(code))))) began.add(cid);
      if (!blank && !began.has(cid)) {
        pause(); began.add(cid); open.add(cid);
        const kind = toolKind(u), raw = code ? { command: code } : argsOf(u), file = fileOf(raw) ?? str(u.locations?.[0]?.path);
        const s = kind === "run" ? stepOf("bash", raw, cwd) : kind === "edit" ? stepOf("edit", { file_path: file }, cwd) : u.kind === "read" && file ? stepOf("read", { file_path: file }, cwd) : stepOf(name || String(u.title ?? "tool"), raw, cwd);
        on.step(cid, s.verb, s.verb === "tool" && str(u.title) ? clip(firstLine(u.title), 100) : s.what, s.file);
      }
      if ((u.status === "completed" || u.status === "failed") && open.delete(cid)) on.stepEnd(cid, u.status === "completed", sanitize(outOf(u)));
    } else if (k === "current_mode_update") { if (forced && LOOSE.test(String(u.currentModeId ?? ""))) loose(); }
    else if (k === "config_option_update") { const a = flavor.ask; if (forced && a?.via === "config") { const x = (u.configOptions ?? []).find((c: Json) => c?.id === a.id); if (x && x.currentValue !== a.value) loose(); } }
    else if (k === "usage_update") { const n = num(u.used) ?? num(u.contextTokens); if (n) on.context(n, num(u.size) ?? num(u.contextLimit)); }
  };
  const permission = async (q: Json): Promise<string | undefined> => {
    const c: Json = isObj(q.toolCall) ? q.toolCall : {}, pick = (kind: string) => str((Array.isArray(q.options) ? q.options : []).find((x: Json) => x?.kind === kind)?.optionId);
    const yes = pick("allow_once"), no = pick("reject_once");
    // 只答「这一次可以」。没有这一项就不问人，直接拒绝
    if (!yes || over || stopped) return no;
    if (await mine(c, true)) return yes;
    const a = await on.ask(await acpCard(c, cwd)).catch((): AskAns => ({ ok: false }));
    if (over || stopped) return no;
    // Grok 一步没批准就整轮停下，也带不了话：停下以后接着告诉它
    if (!a.ok) retell = a.say || "The last step was not allowed. Find another way, or stop and explain.";
    return a.ok ? yes : no;
  };
  /** Grok 自己的提问工具。 */
  const extra = async (method: string, q: Json): Promise<unknown> => {
    if (!/^_?x\.ai\/ask_user_question$/.test(method) || !Array.isArray(q.questions)) return undefined;
    const questions = q.questions.filter(isObj).map((x: Json) => ({ question: String(x.question ?? ""), multi: x.multiSelect === true, options: (Array.isArray(x.options) ? x.options : []).filter(isObj).map((y: Json) => ({ title: String(y.label ?? ""), ...(str(y.description) ? { why: y.description } : {}) })) }));
    const a = await on.ask({ kind: "choice", title: questions[0]?.question ?? "", questions }).catch((): AskAns => ({ ok: false }));
    return a.ok && a.answers ? { outcome: "accepted", answers: a.answers } : { outcome: "cancelled" };
  };

  // Kimi 的 --skills-dir 替代用户和项目里的自动发现，不能复用项目能预先填入内容的目录。
  const empty = o.launch.harness === "kimi" ? fs.mkdtempSync(path.join(os.tmpdir(), "shark-skills-")) : undefined;
  if (empty) void done.finally(() => { try { fs.rmdirSync(empty); } catch { /* 只删空目录 */ } });
  p = start(o.launch.bin, empty ? ["--skills-dir", empty, ...flavor.args] : flavor.args, {
    activity: o.on.activity,
    cwd, profile: o.launch.profile, env: { ...o.launch.env, ...flavor.env },
    line: (m) => {
      if (m.id !== undefined && !m.method) {
        // 在回话之前就收掉重放状态：同一批数据里排在回话后面的新内容要留下
        if (replay === Number(m.id)) replay = 0;
        const w = waiting.get(Number(m.id)); waiting.delete(Number(m.id));
        if (m.error) w?.no(Object.assign(new Error(str(m.error.data?.message) ?? str(m.error.message) ?? "error"), { auth: m.error.code === -32000 || /authentication required/i.test(m.error.message ?? "") }));
        else w?.ok(m.result);
      } else if (m.method === "session/update") { if (!replay && isObj(m.params?.update)) try { update(m.params.update); } catch { /* 一条更新处理出错不能拖垮这一轮 */ } }
      else if (m.method === "session/request_permission") void permission(isObj(m.params) ? m.params : {}).then((x) => p.send({ jsonrpc: "2.0", id: m.id, result: { outcome: x ? { outcome: "selected", optionId: x } : { outcome: "cancelled" } } })).catch(() => fail(t("本轮未完成")));
      else if (m.id !== undefined) void extra(String(m.method), isObj(m.params) ? m.params : {}).then((r) => p.send(r === undefined ? { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "not supported" } } : { jsonrpc: "2.0", id: m.id, result: r })).catch(() => fail(t("本轮未完成")));
    },
    close: (code, err, signal) => {
      if (over) return;
      for (const w of waiting.values()) w.no(new Error("closed"));
      waiting.clear();
      end(processFailure(o.name, code, signal, p.stderr(), o.launch.lastError?.() || err));
    },
  });

  const setMode = (value: string) => call("session/set_mode", { sessionId: session, modeId: value });
  const setConfig = (configId: string, value: string) => call("session/set_config_option", { sessionId: session, configId, value });
  const choose = async (r: Json, mode: Mode) => {
    const modes: string[] = (r.modes?.availableModes ?? []).map((m: Json) => String(m?.id ?? "")).filter(Boolean);
    const plan = mode === "plan" ? modes.find((m) => /plan/i.test(m)) : undefined, a = flavor.ask;
    const no = () => { throw new Error(t("{name} 无法切换至「动手前问我」，已自动停止", { name: o.name })); };
    const noPlan = () => { throw new Error(t("{name} 无法切换至「只出方案」，已自动停止", { name: o.name })); };
    if (plan) { if (r.modes?.currentModeId !== plan) await setMode(plan).catch(noPlan); } // 换不过去就停：接着做会真的动手改文件
    else if (flavor.fixed) { if (o.session && modes.length) await setMode(modes.find((m) => ASKS.test(m) && !LOOSE.test(m)) ?? "default").catch(no); }
    else if (a) await (a.via === "mode" ? setMode(a.value) : setConfig(a.id, a.value)).catch(no);
    else { const safe = modes.find((m) => ASKS.test(m) && !LOOSE.test(m)); if (!safe) no(); else if (r.modes?.currentModeId !== safe) await setMode(safe).catch(no); }
    forced = true;
  };
  const depth = async (r: Json, effort: Effort | undefined) => {
    const c = (r.configOptions ?? []).find((x: Json) => DEPTH.test(String(x?.id ?? "")) || DEPTH.test(String(x?.category ?? ""))), has = (c?.options ?? []).map((x: Json) => String(x?.value ?? ""));
    if (!effort || !c || c.currentValue === effort) return;
    const to = has.includes(effort) ? effort : effort === "max" && has.includes("xhigh") ? "xhigh" : undefined;
    if (to) await setConfig(c.id, to).catch(() => undefined);
  };
  void (async () => {
    const hello = await call("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "shark-pool", title: "Shark Pool", version: "1" } });
    const common = { cwd, mcpServers: o.tools.length ? [{ name: plug.server, command: plug.command, args: plug.args, env: Object.entries(plug.env).map(([name, value]) => ({ name, value })) }] : [], ...(flavor.sessionMeta ? { _meta: flavor.sessionMeta } : {}) };
    // load 在回话之前会把整段历史推一遍，那些不是这一轮的
    const begin = () => (o.session ? call("session/load", { ...common, sessionId: o.session }, true) : call("session/new", common));
    const r: Json = (await begin().catch(async (e: Error & { auth?: boolean }) => {
      // 不替用户登录，也不走会开浏览器的那种；只在它自己说「有存好的登录」时让它用那一份
      if (!e.auth || !flavor.cachedAuth || !(hello?.authMethods ?? []).some((m: Json) => m?.id === flavor.cachedAuth)) throw e.auth ? new Error(`not logged in: ${e.message}`) : e;
      await call("authenticate", { methodId: flavor.cachedAuth, _meta: { headless: true } });
      return begin();
    })) ?? {};
    session = str(r.sessionId) ?? o.session ?? "";
    if (!session) throw new Error("no session id");
    await choose(r, o.mode);
    const model = o.launch.model;
    // 换不到挑的那个就不说：悄悄用了别的，花的额度和答的水平都不是用户以为的
    if (model && r.models?.currentModelId !== model) await (flavor.modelConfig ? setConfig("model", model) : call("session/set_model", { sessionId: session, modelId: model })).catch(() => { throw new Error(t("{name} 无法切换至 {model}，请更换模型后重试", { name: o.name, model })); });
    await depth(r, o.effort);
    on.session(session);
    let text = o.session ? o.prompt : `${o.system}\n\n${o.prompt}`;
    for (let n = 0; ; n++) {
      const x: Json = (await call("session/prompt", { sessionId: session, prompt: [{ type: "text", text }] })) ?? {}, u: Json = x.usage ?? x._meta?.usage ?? {};
      if (!n && x.stopReason !== "cancelled") on.accepted?.();
      pause();
      used = plus(used, split(num(u.inputTokens), num(u.outputTokens), num(u.cachedReadTokens), num(u.cachedWriteTokens) ?? num(u.cacheCreationTokens), num(u.totalTokens)));
      on.tokens(used);
      if (num(x._meta?.totalTokens)) on.context(x._meta.totalTokens);
      if (x.stopReason === "cancelled" && retell && !stopped && n < 5) { text = retell; retell = ""; continue; }
      if (x.stopReason === "refusal") return fail(t("agent 拒绝了此请求"));
      const out = broke(last); if (out) return fail(out);
      return end({ ok: x.stopReason !== "cancelled", ...(x.stopReason === "cancelled" ? { why: "error" as const, error: t("agent 自行停止") } : {}) });
    }
  })().catch((e: Error) => fail(e.message));
  return {
    done,
    say: () => false,
    stop() { if (over || stopped) return; stopped = true; if (session) p.send({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: session } }); stopTimer = setTimeout(() => end({ ok: false }), session ? 1500 : 0); },
  };
}
