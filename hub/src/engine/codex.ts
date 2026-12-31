// Codex：`codex app-server`，标准输入输出上一行一个 JSON-RPC（不带 jsonrpc 字段）。
// 顺序：initialize → initialized → thread/start（或 resume）→ turn/start；期间收 item/* 通知，要批准时它发请求过来。
// 字段照 0.178 的 `codex app-server generate-ts` 和真机实测。
//
// ⚠️ 用户自己的 ~/.codex/config.toml 可能写着「从不询问 + 不进沙箱」。这里一律写明审批和沙箱，不跟那份走。
import { setTimeout as delay } from "node:timers/promises";
import { codexTier } from "../../../product/speed";
import { codexOnly, type Mode, type Tokens } from "../../../product/contract";
import { t } from "../../../product/i18n";
import { processFailure, start, type Proc } from "./proc";
import { codexMcpStatus, codexMcpVersion, MCP_CHECK_MS, MCP_POLL_MS, mcpRejected } from "./strictMcp";
import { targetsOf, cardOf, card, clip, firstLine, inside, isObj, minus, num, plus as added, pretty, reason, sanitize, showPath, stepOf, str, type Card } from "./text";
import { INTERNAL, none, plus, type AskAns, type AskReq, type Plug, type Run, type RunEnd, type RunOpts } from "./types";

type Json = Record<string, any>;
export function codexPolicy(mode: Mode): { approvalPolicy: "untrusted" | "on-request" | "never"; sandbox: "read-only" | "workspace-write" | "danger-full-access" } {
  if (mode === "bypass") return { approvalPolicy: "never", sandbox: "danger-full-access" };
  // 只出方案：沙箱只读，never 在这里是「不许升级」，不是「不用问」
  if (mode === "plan") return { approvalPolicy: "never", sandbox: "read-only" };
  if (mode === "edits") return { approvalPolicy: "on-request", sandbox: "workspace-write" };
  return { approvalPolicy: "untrusted", sandbox: "workspace-write" };
}
/** 报上来的命令都包着一层 `/bin/zsh -lc '…'`。一眼能拆开的才拆，拆不准就原样给人看。 */
export function unwrap(command: string): string {
  const m = /^(?:\/bin\/|\/usr\/bin\/)?(?:zsh|bash|sh) -l?c ((?:'[^']*'|"(?:[^"\\$`]|\\["\\$`])*"|[A-Za-z0-9_./:=@%+-])+)$/.exec(command);
  // 单引号里原样；双引号里只认这四个转义，碰到没转义的 $ 和反引号上面就对不上了，原样给人看
  return m ? m[1]!.replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g, (_, a?: string, b?: string) => a ?? b!.replace(/\\(["\\$`])/g, "$1")) : command;
}

const COMMAND = ["kind", "threadId", "turnId", "itemId", "startedAtMs", "approvalId", "environmentId", "reason", "networkApprovalContext", "command", "cwd", "commandActions", "proposedExecpolicyAmendment", "proposedNetworkPolicyAmendments", "availableDecisions"];
const CHANGE = ["threadId", "turnId", "itemId", "startedAtMs", "reason", "grantRoot"];
/** 我们不认识的、有值的字段：可能会改变效果，摆出来。 */
const unknown = (p: Json, known: string[]) => { const r = Object.entries(p).filter(([k, v]) => !known.includes(k) && v !== null && v !== undefined && v !== false); return r.length ? pretty(Object.fromEntries(r)) : undefined; };

interface Asked { files?: string[]; req: AskReq; reply(a: AskAns): unknown }
/** 它要批准的一件事 → 批准卡。看不懂的返回 undefined，调用方回绝。改文件的请求自己不带改动内容，从之前报过的 item 里取。 */
export function codexAsk(method: string, p: Json, item: Json | undefined, cwd: string): Asked | undefined {
  const why = str(p.reason) ? { why: sanitize(p.reason) } : {};
  const wrap = (c: Card, paths: string[] = []): AskReq => card({
    ...c, ...why, targets: targetsOf(p, paths),
    rawBytes: Math.max(c.rawBytes ?? 0, Buffer.byteLength(JSON.stringify(p))),
  });
  if (method === "item/commandExecution/requestApproval") {
    if (p.kind === "humanCommand") return undefined;
    const raw = str(p.command) ?? str(item?.command) ?? "", net = isObj(p.networkApprovalContext) ? p.networkApprovalContext : undefined, dir = str(p.cwd) ?? str(item?.cwd) ?? cwd;
    const extra = [dir !== cwd ? `cwd: ${sanitize(dir)}` : "", net ? t("请求联网访问 {host}", { host: sanitize(`${net.host ?? "?"}`) }) : "", unknown(p, COMMAND)].filter(Boolean).join("\n");
    return { req: wrap({ ...cardOf("Bash", { command: unwrap(raw) }, cwd), rawBytes: Buffer.byteLength(raw), ...(extra ? { extra } : {}) }, [dir, ...targetsOf(item ?? {})]), reply: (a) => ({ decision: a.ok ? "accept" : "decline" }) };
  }
  if (method === "item/fileChange/requestApproval") {
    const files: string[] = [], parts: string[] = [], list = (Array.isArray(item?.changes) ? item!.changes : []).filter(isObj) as Json[];
    for (const c of list) {
      const file = str(c.path) ?? "", kind = isObj(c.kind) ? c.kind.type : c.kind, move = isObj(c.kind) ? str(c.kind.move_path ?? c.kind.movePath) : undefined;
      files.push(file, ...(move ? [move] : []));
      if (isObj(c.kind) && (c.kind.move_path != null || c.kind.movePath != null) && !move) files.push("");
      parts.push(`${showPath(file, cwd)}${move ? ` → ${showPath(move, cwd)}` : ""}\n${kind === "add" ? added(c.diff ?? "") : kind === "delete" ? minus(c.diff ?? "") : sanitize(c.diff ?? "")}`);
    }
    const root = str(p.grantRoot), extra = [root ? t("同时需要该目录的写入权限：{dir}", { dir: sanitize(root) }) : "", unknown(p, CHANGE)].filter(Boolean).join("\n");
    return {
      req: wrap({ kind: "edit", title: files.length ? `${showPath(files[0]!, cwd)}${list.length > 1 ? t("等 {n} 个文件", { n: list.length }) : ""}` : t("（未指定文件）"), ...(parts.length ? { detail: parts.join("\n\n") } : {}), rawBytes: Buffer.byteLength(JSON.stringify(item?.changes ?? [])), ...(extra ? { extra } : {}) },
        files.length && list.length === item?.changes?.length ? files : [""]), files: !root && files.length ? files : undefined,
      reply: (a) => ({ decision: a.ok ? "accept" : "decline" }),
    };
  }
  if (method === "item/permissions/requestApproval") {
    const want = Object.fromEntries(Object.entries(isObj(p.permissions) ? p.permissions : {}).filter(([, v]) => v !== null && v !== undefined));
    const req = wrap({ kind: "tool", title: t("请求更多权限（仅本轮有效）"), detail: pretty(want) });
    const files = want.fileSystem;
    if (Object.keys(want).length === 1 && isObj(files) && Object.keys(files).every(k => k === "read" || k === "write") &&
        (files.write == null || (Array.isArray(files.write) && !files.write.length)) && Array.isArray(files.read) && files.read.length === 1) req.readFile = str(files.read[0]);
    return { req, reply: (a) => ({ permissions: a.ok ? want : {}, scope: "turn" }) };
  }
  if (method === "mcpServer/elicitation/request") {
    // 只接「要不要用这个工具」这种不用填东西的
    const fields = isObj(p.requestedSchema) && isObj(p.requestedSchema.properties) ? Object.keys(p.requestedSchema.properties) : [];
    if (p.mode === "url" || fields.length || !str(p.message)) return undefined;
    return { req: wrap({ kind: "tool", title: `${sanitize(str(p.serverName) ?? "")}: ${clip(firstLine(p.message), 160)}`, detail: [sanitize(p.message), pretty(p._meta)].filter(Boolean).join("\n\n") }), reply: (a) => ({ action: a.ok ? "accept" : "decline", content: a.ok ? {} : null, _meta: null }) };
  }
  return undefined;
}
const refuse = (m: string): unknown => (m === "item/permissions/requestApproval" ? { permissions: {}, scope: "turn" } : m === "item/tool/requestUserInput" ? { answers: {} } : m === "mcpServer/elicitation/request" ? { action: "decline", content: null, _meta: null } : { decision: "decline" });

/** 工具自己报的错写在返回的正文里，不在 error 里。 */
const toolText = (r: unknown) => isObj(r) && Array.isArray(r.content) ? r.content.flatMap(c => isObj(c) && c.type === "text" ? str(c.text) ?? [] : []).join("\n") : "";
export function toolOf(i: Json): { name: string; input: unknown; ok: boolean; out: string } | undefined {
  const ok = i.status === "completed";
  switch (i.type) {
    case "commandExecution": return { name: "Bash", input: { command: unwrap(str(i.command) ?? "") }, ok: ok && !num(i.exitCode), out: str(i.aggregatedOutput) ?? "" };
    case "fileChange": return { name: "Edit", input: { file_path: str((i.changes?.[0] as Json | undefined)?.path) }, ok, out: "" };
    case "mcpToolCall": return { name: str(i.tool) ?? "tool", input: i.arguments, ok: ok && !i.error, out: str(i.error?.message) ?? (ok ? "" : toolText(i.result)) };
    case "webSearch": return { name: "WebSearch", input: { query: str(i.query) ?? "" }, ok: true, out: "" };
    case "dynamicToolCall": case "collabAgentToolCall": return { name: str(i.tool) ?? "tool", input: i.arguments, ok, out: "" };
    default: return undefined;
  }
}
// 换成 reason() 认得的说法
const errorText = (e: Json): string => { const info = String(typeof e.codexErrorInfo === "string" ? e.codexErrorInfo : Object.keys(isObj(e.codexErrorInfo) ? e.codexErrorInfo : {})[0] ?? ""), m = str(e.message) ?? "error"; return /usageLimit|rateLimit|SpendLimit/i.test(info) ? `usage limit: ${m}` : info === "unauthorized" ? `unauthorized: ${m}` : info === "serverOverloaded" ? `overloaded: ${m}` : m; };

// 只存禁用路径，下一轮仍要验证。旧版的 skip_host_skill_discovery 不能关闭本机与项目技能。
const exclusions = new Map<string,string>();
export function disabledSkills(reply: Json) {
  if (!Array.isArray(reply?.data) || !reply.data.length || reply.data.some((d:Json) => !Array.isArray(d?.skills)))
    throw Error(t("无法读取技能列表"));
  const skills:Json[] = reply.data.flatMap((r:Json)=>r.skills);
  if (skills.some(x=>typeof x.path !== "string" || typeof x.enabled !== "boolean")) throw Error(t("无法读取技能列表"));
  if (!skills.some(x=>x.enabled)) return "";
  // 命令行覆盖整个数组，已经关闭的路径也必须保留。
  return "skills.config=[" + [...new Set(skills.map(x=>x.path as string))].map(file=>"{path="+JSON.stringify(file)+",enabled=false}").join(",")+"]";
}
export function codexArgs(o: Pick<RunOpts, "lean" | "tools" | "launch" | "userMcp" | "computerUse">, plug: Plug): string[] {
  const off = ["plugins", "apps", "browser_use", "browser_use_external", "computer_use", "multi_agent", "in_app_browser"];
  const all = [...off, "image_generation", "goals", "tool_suggest", "hooks", "sleep_tool", "workspace_dependencies", "memories"];
  const conf = {
    ...Object.fromEntries((o.lean ? all : off).map(f => [`features.${f}`, false])),
    "features.skip_host_skill_discovery": true,
    "features.multi_agent": false,
    "allow_login_shell": false,
    ...(o.launch.env.PATH ? {"shell_environment_policy.set.PATH": o.launch.env.PATH} : {}),
  };
  const mcpConfig = Object.entries({ ...conf, [`mcp_servers.${plug.server}.command`]: plug.command, [`mcp_servers.${plug.server}.args`]: plug.args, [`mcp_servers.${plug.server}.env_vars`]: Object.keys(plug.env), [`mcp_servers.${plug.server}.env.SP_URL`]: plug.env.SP_URL })
    .filter(([k]) => o.tools.length || !k.startsWith("mcp_servers."));
  const access = !o.userMcp ? ["-c", "mcp_servers={}"] : o.computerUse && !o.computerUse.instructions
    ? o.computerUse.servers.flatMap(name => ["-c", `mcp_servers.${name}.enabled=false`])
    : [];
  return [...access, ...mcpConfig.flatMap(([k, v]) => ["-c", `${k}=${JSON.stringify(v)}`]), ...(o.launch.args ?? [])];
}

export function runCodex(o: RunOpts, plug: Plug, verified?: () => void): Run {
  const desktop = o.userMcp && o.mode !== "plan" && o.computerUse?.instructions ? o.computerUse.servers : undefined;
  const usedDesktop = new Set<string>();
  let session = "", turnRequested = false;
  const { on, cwd } = o, waiting = new Map<number, { ok(v: any): void; no(e: Error): void }>(), items = new Map<string, Json>(), open = new Set<string>(), streamed = new Set<string>();
  let id = 0, thread = "", turn = "", speaking = "", stopped = false, over = false, lastError = "", used = none(), base: Json | undefined, p!: Proc, finish!: (e: RunEnd) => void;
  const queue: { text: string; id?: string }[] = [];
  // turn/completed 和用户插话的 RPC 回包可乱序。只保留请求号和消息编号。
  const steers = new Map<number, string | undefined>();
  let receiptTimer: NodeJS.Timeout | undefined, drained: (() => void) | undefined;
  const release = () => {
    clearTimeout(receiptTimer);
    steers.clear();
    drained?.();
  };
  const done = new Promise<RunEnd>((r) => (finish = r));
  let checking = o.strictMcp === true, timeout: NodeJS.Timeout | undefined;
  const checks = checking ? new AbortController() : undefined;
  let stopTimer: NodeJS.Timeout | undefined, closing: (() => void) | undefined;
  const call = (method: string, params: object) => new Promise<any>((ok, no) => { waiting.set(++id, { ok, no }); p.send({ id, method, params }); });
  const cancelCalls = () => {
    for (const w of waiting.values()) w.no(new Error("closed"));
    waiting.clear();
  };
  const alive = () => p.child.exitCode == null && p.child.signalCode == null && !!p.child.stdin?.writable;
  const resetDesktop = async (server: string, interrupted: boolean) => {
    const tool = (name: string, input: object) =>
      call("mcpServer/tool/call", { threadId: thread, server, tool: name, arguments: input }).catch(() => undefined);
    // Mac 客户端核对当前会话和轮次。钩子可能卡住，给同一服务的重置留时间。
    const args = { hook_event_name: interrupted ? "Interrupt" : "Stop", session_id: session, turn_id: turn };
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<void>(resolve => { timer = setTimeout(resolve, interrupted ? 500 : 1000); });
    await Promise.race([tool("turn_ended", args), limit]);
    clearTimeout(timer);
    if (closing && alive()) await tool("js_reset", {});
  };
  const end = (e: RunEnd, gone = false) => {
    if (over) return;
    over = true;
    clearTimeout(timeout);
    checks?.abort();
    cancelCalls();
    const result: RunEnd = stopped ? { ok: false, stopped: true, why: "you" } : e;
    for (const x of open) on.stepEnd(x, false, "");
    plug.close();
    const close = () => {
      if (!closing) return;
      closing = undefined;
      drained = undefined;
      clearTimeout(receiptTimer);
      steers.clear();
      clearTimeout(stopTimer);
      clearTimeout(timeout);
      cancelCalls();
      p.kill();
      finish(result);
    };
    closing = close;
    if (gone) return close();
    if (result.stopped) steers.clear();
    // 接收回执与桌面清理并行，不能延长清理的总时限。
    if (steers.size) receiptTimer = setTimeout(release, 500);
    const afterReset = () => {
      if (steers.size) drained = close;
      else close();
    };
    if (!usedDesktop.size || !alive()) return afterReset();

    // 先锁定结果，等原线程里的监听释放后才让下一轮续聊。退出时不阻挡进程树清场。
    p.child.once("exit", close);
    const interrupted = !!result.stopped;
    if (!stopTimer) timeout = setTimeout(close, interrupted ? 1500 : 3000);
    void Promise.all([...usedDesktop].map(server => resetDesktop(server, interrupted))).then(afterReset, afterReset);
  };
  const fail = (raw: string, code: number | null = 1) => {
    if (over) return;
    if (checking) return end(mcpRejected());
    const r = reason(o.name, o.launch.lastError?.() ?? raw, code);
    end({ ok: false, why: r.why, error: r.text, ...(r.crowded ? { crowded: true } : {}) });
  };
  const pause = () => { if (speaking) { speaking = ""; on.pause(); } };
  const speak = (kind: "text" | "think", item: unknown, d: unknown) => { if (typeof d !== "string" || !d) return; if (speaking !== kind) pause(); speaking = kind; if (str(item)) streamed.add(item as string); on[kind](d); };
  const own = (i: Json) => i.type === "mcpToolCall" && i.server === plug.server;
  const begin = (i: Json) => {
    if (!str(i.id)) return;
    items.set(i.id, i);
    const x = toolOf(i); if (!x || open.has(i.id) || own(i)) return;
    pause(); open.add(i.id);
    // 工具名叫 js，写成它是干什么的，用户才看得懂
    const s = stepOf(i.type === "mcpToolCall" && i.tool === "js" && desktop?.includes(i.server) ? "Computer Use" : x.name, x.input, cwd); on.step(i.id, s.verb, s.what, s.file);
  };
  const steer = (text: string, message?: string, mine = false) => {
    const params = { threadId: thread, expectedTurnId: turn, input: [{ type: "text", text, text_elements: [] }] };
    if (!mine && message !== INTERNAL) {
      steers.set(++id, message);
      p.send({ id, method: "turn/steer", params });
      return;
    }
    void call("turn/steer", params).then(
      () => { if (message === INTERNAL) on.reminded?.(true); },
      () => { if (message === INTERNAL) on.reminded?.(false); },
    );
  };
  let compactSource = "";
  const notice = (m: string, q: Json) => {
    // 它自己的子 agent 有自己的 thread，说的话不混进来
    if (typeof q.threadId === "string" && thread && q.threadId !== thread) return;
    if (turnRequested && (m === "item/started" || m === "item/completed") && q.item?.type === "mcpToolCall" &&
        q.item.tool === "js" && desktop?.includes(q.item.server) && (!turn || !q.turnId || q.turnId === turn)) {
      turn ||= str(q.turnId) ?? "";
      usedDesktop.add(q.item.server);
      if (stopped) return end({ ok: false });
    }
    if (m === "thread/compacted" || m === "item/completed" && q.item?.type === "contextCompaction") {
      // 新旧两种通知有时会一起发。
      if (compactSource && compactSource !== m) { compactSource = ""; return; }
      compactSource = m;
      pause(); on.compact?.(num(q.preTokens ?? q.item?.preTokens));
      return;
    }
    if (m === "turn/started" || m === "item/started" && q.item?.type !== "contextCompaction") compactSource = "";
    if (m === "turn/started") { turn = str(q.turn?.id) ?? turn; for (const x of queue.splice(0)) void steer(x.text, x.id); }
    else if (m === "item/agentMessage/delta") speak("text", q.itemId, q.delta);
    else if (m === "item/reasoning/summaryTextDelta" || m === "item/reasoning/textDelta") speak("think", q.itemId, q.delta);
    else if (m === "item/started" && isObj(q.item)) begin(q.item);
    else if (m === "item/fileChange/patchUpdated" && items.has(q.itemId)) items.set(q.itemId, { ...items.get(q.itemId), changes: q.changes });
    else if (m === "item/completed" && isObj(q.item)) {
      const i = q.item as Json;
      if (i.type === "agentMessage" || i.type === "plan") { if (!streamed.has(i.id)) speak("text", i.id, i.text); pause(); return; }
      if (i.type === "reasoning") return pause();
      const x = toolOf(i); if (!x || own(i)) return;
      begin(i); open.delete(i.id); items.delete(i.id); on.stepEnd(i.id, x.ok, sanitize(x.out));
      // 一次改好几个文件的，后面几个补上，不然数不全
      if (i.type === "fileChange" && x.ok) for (const [k, c] of (i.changes ?? []).slice(1).entries()) { const s = stepOf("Edit", { file_path: c?.path }, cwd); on.step(`${i.id}+${k}`, s.verb, s.what, s.file, i.id); on.stepEnd(`${i.id}+${k}`, true, ""); }
    } else if (m === "thread/tokenUsage/updated" && isObj(q.tokenUsage)) {
      const u = q.tokenUsage as Json, all = u.total ?? {}, last = u.last ?? {}, k = ["inputTokens", "cachedInputTokens", "outputTokens"] as const;
      // 接上旧对话时它先报一次以前的数，不是这一轮用的
      if (!turn) { base = all; return; }
      // total 是整段对话的累计，减掉这一轮之前的
      base ??= Object.fromEntries(k.map((x) => [x, (num(all[x]) ?? 0) - (num(last[x]) ?? 0)]));
      const d = (x: (typeof k)[number]) => Math.max(0, (num(all[x]) ?? 0) - (num(base![x]) ?? 0));
      used = { in: Math.max(0, d("inputTokens") - d("cachedInputTokens")), read: d("cachedInputTokens"), write: 0, out: d("outputTokens") } satisfies Tokens;
      on.tokens(plus(used, none()));
      if (num(last.totalTokens)) on.context(last.totalTokens, num(u.modelContextWindow));
    } else if (m === "error" && isObj(q.error)) { if (q.willRetry !== true) lastError = errorText(q.error); }
    else if (m === "turn/completed" && isObj(q.turn)) {
      turn ||= str(q.turn.id) ?? "";
      pause();
      if (q.turn.status === "failed") return fail(isObj(q.turn.error) ? errorText(q.turn.error) : lastError || t("本轮未完成"));
      end({ ok: q.turn.status !== "interrupted", ...(q.turn.status === "interrupted" ? { stopped: true, why: "you" as const } : {}) });
    }
  };
  const asked = async (m: Json) => {
    const q = isObj(m.params) ? (m.params as Json) : {};
    // 只拦得到转交给群游的请求，「都允许」时 Codex 会自行放行。
    if (m.method === "mcpServer/elicitation/request" && desktop?.includes(q.serverName) &&
        q._meta?.connector_id === "computer-use" && q._meta.tool_params?.app === "local.sharkpool")
      return p.send({ id: m.id, result: refuse(m.method) });
    // 我们自己的工具不用问
    if (m.method === "mcpServer/elicitation/request" && q.serverName === plug.server && o.tools.length && !over && !stopped) return p.send({ id: m.id, result: { action: "accept", content: {}, _meta: null } });
    const a = codexAsk(m.method, q, items.get(q.itemId), cwd);
    if (!a) return p.send(/requestApproval|requestUserInput|elicitation/.test(m.method) ? { id: m.id, result: refuse(m.method) } : { id: m.id, error: { code: -32601, message: "not supported" } });
    if (a.files) a.req.plain = (await Promise.all(a.files.map(f => inside(f, cwd)))).every(Boolean);
    let ans = await on.ask(a.req).catch((): AskAns => ({ ok: false }));
    // 点了停下之后它还能活一秒多：这时才到的「允许」不算
    if (over || stopped) ans = { ok: false };
    p.send({ id: m.id, result: a.reply(ans) });
    // 它的批准接口带不了话，补一句插进这一轮
    if (!ans.ok && ans.say && turn) void steer(ans.say, undefined, true);
  };
  // 关闭插件不会自动停用本机技能，建立会话前还要检查实际清单。
  const args = codexArgs(o, plug);
  const cacheKey = JSON.stringify([o.launch.bin,o.launch.env.CODEX_HOME,o.launch.env.HOME,cwd]);
  let generation = 0;
  const boot = (disabled:string) => {
    const epoch = ++generation;
    p = start(o.launch.bin, ["app-server", ...args, ...(disabled ? ["-c",disabled] : [])], {
      activity: () => { if (!over) on.activity?.(); },
    // 这一轮的口令走环境变量，不写在参数里：参数这台电脑上谁都看得到。地址不是秘密，写死，免得配置文件里同名的把它改到别处
    cwd, profile: o.launch.profile, env: { ...o.launch.env, ...(o.tools.length ? plug.env : {}) },
    line: (m) => {
      if (epoch !== generation) return;
      if (over) {
        if (!closing || m.id === undefined) return;
        if (m.method) return p.send({ id: m.id, result: refuse(m.method) });
      }
      if (!m.method && steers.has(m.id)) {
        const message = steers.get(m.id);
        steers.delete(m.id);
        if (!stopped && !m.error && isObj(m.result)) on.heard(message);
        if (!steers.size) release();
        return;
      }
      if (checking) {
        // 旧轮的 turn/started 不能提前放行追加消息或批准请求。
        if (m.id === undefined) {
          if (m.method === "error" || m.method === "turn/started" || m.method === "turn/completed") end(mcpRejected());
          return;
        }
        if (typeof m.id !== "number" || !waiting.has(m.id) || "method" in m || "error" in m || !isObj(m.result))
          return end(mcpRejected());
      }
      if (m.id !== undefined && !m.method) { const w = waiting.get(Number(m.id)); waiting.delete(Number(m.id)); if (m.error) w?.no(new Error(m.error.message ?? "error")); else w?.ok(m.result); }
      else if (m.id !== undefined) void asked(m).catch(() => fail(t("本轮未完成")));
      else try { notice(m.method, isObj(m.params) ? m.params : {}); } catch { /* 一条通知处理出错不能拖垮这一轮 */ }
    },
    close: (code, err, signal) => {
      if (epoch !== generation) return;
      if (over) return closing?.();
      if (checking && !signal) return end(mcpRejected(), true);
      end(processFailure(o.name, code, signal, p.stderr(), o.launch.lastError?.() || lastError || err), true);
    },
    });
  };
  const checkCatalog = async () => {
    const init = await call("initialize", { clientInfo: { name: "shark-pool", title: "Shark Pool", version: "1" }, capabilities: { experimentalApi: false, requestAttestation: false } });
    if (checking && !codexMcpVersion(init?.userAgent)) {
      end(mcpRejected(t("未确认 Codex 版本支持按线程核验 MCP，任务未发送")));
      return "";
    }
    if (over || stopped) return "";
    p.send({ method: "initialized" });
    return disabledSkills(await call("skills/list",{cwds:[cwd],forceReload:true}));
  };
  boot(exclusions.get(cacheKey) ?? "");
  if (checking) timeout = setTimeout(() => end(mcpRejected(t("核验 MCP 超时，任务未发送"))), MCP_CHECK_MS);
  void (async () => {
    const disabled = await checkCatalog();
    if (stopped || over) return end({ok:false});
    if (disabled) {
      // 不写用户配置。首次使用和清单变化时，用该进程自己的配置重新启动，再核对一次才建立会话。
      p.kill(); boot(disabled);
      if (await checkCatalog()) throw Error(t("无法关闭 Codex 原生技能，请检查命令行版本"));
      if (stopped || over) return end({ok:false});
      exclusions.set(cacheKey,disabled);
      if (exclusions.size > 8) exclusions.delete(exclusions.keys().next().value!);
    }
    // 检查实际接手的命令行。目录缓存、账号和版本都可能在点击发送后发生变化。
    const reject = (error: string) => end({ok:false, why:"error", rejected:true, error});
    let speed: ReturnType<typeof codexTier>;
    if (codexOnly(o.effort) || o.fast) {
      const list = await call("model/list", { limit: 100 });
      const match = list?.data?.find((x: Json) => !x.hidden && (x.id ?? x.model) === o.launch.model);
      if (o.fast && !(speed = codexTier(match))) return reject(t("这个模型当前不支持快速模式，请切回标准速度"));
      if (codexOnly(o.effort) && (!o.launch.model || !match?.supportedReasoningEfforts?.some((x: Json | string) =>
        (typeof x === "string" ? x : x.reasoningEffort) === o.effort)))
        return reject(t("当前模型不支持 {e}，请重新选择推理强度", { e: o.effort }));
      if (stopped || over) return end({ok:false});
    }
    // 恢复旧线程时显式清除之前的速度档，避免用户关闭后继续按快速档消耗。
    const tier = o.fast === undefined ? {} : { serviceTier: speed ?? null };
    const want = codexPolicy(o.mode), common = { cwd, ...tier, ...want, approvalsReviewer: "user", ...(o.launch.model ? { model: o.launch.model } : {}), developerInstructions: o.system };
    const r = o.session ? await call("thread/resume", { ...common, threadId: o.session, excludeTurns: true }) : await call("thread/start", { ...common, threadSource: "shark-pool" });
    thread = str(r?.thread?.id) ?? "";
    session = str(r?.thread?.sessionId) ?? thread;
    if (!thread) throw new Error("no thread id");
    // 它实际用的和我们要的不一样（比如公司策略改了），宁可不说
    const box = { "read-only": "readOnly", "workspace-write": "workspaceWrite", "danger-full-access": "dangerFullAccess" }[want.sandbox];
    if (r.approvalPolicy !== want.approvalPolicy || ![box, "readOnly"].includes(r.sandbox?.type)) throw new Error(t("{name} 未遵循当前权限设置，已自动停止", { name: o.name }));
    if (codexOnly(o.effort) && r.model && r.model !== o.launch.model)
      return reject(t("当前模型不支持 {e}，请重新选择推理强度", { e: o.effort }));
    if (speed && (r.model !== o.launch.model || !["fast", "priority"].includes(r.serviceTier)))
      return reject(t("没有确认快速模式，任务未发送"));
    if (o.fast === false && ["fast", "priority"].includes(r.serviceTier))
      return reject(t("当前线程仍在使用快速模式，任务未发送"));
    if (checking) {
      if (over || stopped) return;
      if (!thread.trim() || (o.session && thread !== o.session)) return end(mcpRejected());
      const list = (cursor?: string) => {
        if (over || stopped) throw Error("closed");
        return call("mcpServerStatus/list", { threadId: thread, detail: "toolsAndAuthOnly", limit: 100, cursor });
      };
      for (;;) {
        const status = await codexMcpStatus(list, plug.server, o.tools);
        if (status === "rejected") return end(mcpRejected());
        if (status === "ready") break;
        await delay(MCP_POLL_MS, undefined, { signal: checks?.signal });
      }
      if (over || stopped || p.child.exitCode !== null || p.child.signalCode !== null || !p.child.stdin?.writable)
        return end(mcpRejected());
      clearTimeout(timeout);
      checking = false;
      verified?.();
    }
    on.session(thread);
    if (over || stopped) return;
    turnRequested = true;
    const s = await call("turn/start", { threadId: thread, ...tier, input: [{ type: "text", text: o.prompt, text_elements: [] }], ...(o.effort ? { effort: o.effort } : {}) });
    on.accepted?.();
    if (over) return;
    turn = str(s?.turn?.id) ?? turn;
    if (turn) for (const x of queue.splice(0)) void steer(x.text, x.id);
  })().catch((e: Error) => fail(e.message));
  return {
    done,
    say(text, id) {
      if (checking || over || stopped) return false;
      if (turn) void steer(text, id);
      else if (id === INTERNAL) return false;
      else queue.push({ text, id });
      return true;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      release();
      if (over) {
        if (closing) stopTimer = setTimeout(closing, 1500);
        return;
      }
      if (checking) return end({ ok: false });
      stopTimer = setTimeout(() => closing ? closing() : end({ ok: false }), turn || usedDesktop.size ? 1500 : 0);
      if (turn) void call("turn/interrupt", { threadId: thread, turnId: turn }).catch(() => undefined);
      if (usedDesktop.size) end({ ok: false });
    },
  };
}
