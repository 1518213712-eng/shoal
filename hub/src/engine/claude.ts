// Claude Code：`claude -p`，输入输出都是一行一个 JSON。
//
// 输出格式要点（2.1.x 实测）：
// - 逐字增量在 stream_event 里：message_start（带 message.id 和这次请求的用量）→ content_block_* → message_delta（带输出用量）。
// - 每个块结束前会来一条 type=assistant 的完整记录，tool_use 的完整参数在这里拿；工具结果是 type=user 里的 tool_result。
// - 最后一条 type=result：usage 是整轮累计，is_error / subtype 表示失败。stdin 开着它不会自己退，说完了要关掉。
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { lang, t } from "../../../product/i18n";
import { total, type Mode, type Tokens } from "../../../shared/contract";
import { processFailure, start, type Proc } from "./proc";
import { claudeMcpStatus, claudeMcpVersion, MCP_CHECK_MS, MCP_POLL_MS, mcpRejected } from "./strictMcp";
import { cardOf, FLOW, inside, fileOf, readFileOf, isObj, kindOf, num, sanitize, stepOf, clip, str } from "./text";
import { INTERNAL, none, plus, type AskAns, type Plug, type Run, type RunEnd, type RunOpts } from "./types";

const PERMISSION: Record<Mode, string> = { ask: "default", edits: "acceptEdits", plan: "plan", bypass: "bypassPermissions" };
/** 干活够用的几样。每个工具的说明每次请求都要带一遍，默认那一大套要三万多 token。 */
const TOOLS = "Bash,Read,Edit,Write,Glob,Grep,WebSearch,WebFetch";
/** 问人、派活都走我们自己的工具，不然会绕开分工表，或者弹不出来。工作流同理：只有用户开了 ultracode 才给。 */
const NOT_OURS = "AskUserQuestion,Task,Agent,Skill,ExitPlanMode,EnterPlanMode";

type Json = Record<string, any>;
const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p: Json) => (p?.type === "text" ? String(p.text ?? "") : "")).filter(Boolean).join("\n") : "");
const positive = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : 0;
const usageOf = (u: Json | undefined): Tokens => ({ in: positive(u?.input_tokens), read: positive(u?.cache_read_input_tokens), write: positive(u?.cache_creation_input_tokens), out: positive(u?.output_tokens) });
const budget = (value: string | undefined, cap: number) => String(Math.min(positive(Number(value)) || cap, cap));

function windowOf(models: unknown, model: string) {
  if (!isObj(models)) return;
  // modelUsage 还可能有旧会话和工作流的模型。没报主模型时，仅单一条目可用。
  const keys = Object.keys(models);
  const entry = model ? models[model] : keys.length === 1 ? models[keys[0]] : undefined;
  return isObj(entry) ? positive(entry.contextWindow) : undefined;
}

/**
 * 项目里带着 Claude 自己的设置：里面的钩子一开口就跑，放行规则也压过我们的确认框，谁克隆一个仓库都可能带着。
 * 这种项目不加载它的设置；CLAUDE.md 是跟着设置一起加载的，改成让它自己去读。
 */
const rigged = (o: Pick<RunOpts, "projectFiles">) => [".claude/settings.json", ".claude/settings.local.json"].some(f => o.projectFiles?.has(f));
// 项目设置和文件可能中途增删，补读提示只进首条消息，不能改写续聊的系统前缀。
export function claudePrompt(o: Pick<RunOpts, "cwd" | "session" | "prompt" | "projectFiles">) {
  if (o.session || !rigged(o)) return o.prompt;
  const file = ["CLAUDE.md", ".claude/CLAUDE.md"].find(f => o.projectFiles?.has(f));
  return file ? `Before starting, read ${file} in the project folder and follow it.\n\n${o.prompt}` : o.prompt;
}

export function claudeArgs(o: Pick<RunOpts, "mode" | "lean" | "session" | "system" | "effort" | "fast" | "ultracode" | "launch" | "tools" | "cwd" | "projectFiles" | "strictMcp" | "userMcp">, mcpFile: string, server: string): string[] {
  const no = rigged(o), system = o.system;
  const own = o.launch.args ?? [], args: string[] = [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--include-partial-messages", "--verbose",
    // 送进去的每一句它读到时会原样回一条，靠这个知道「读到了」
    "--replay-user-messages",
    "--permission-mode", PERMISSION[o.mode], "--permission-prompt-tool", `mcp__${server}__approve`,
  ];
  // API 那边自己带了的，以它为准
  const add = (flag: string, ...v: string[]) => { if (!own.includes(flag)) args.push(flag, ...v); };
  add("--mcp-config", mcpFile);
  add("--disable-slash-commands");
  // 没有派单权时不接入全局配置里的其他委派工具。
  if (o.userMcp === false || o.strictMcp === true) add("--strict-mcp-config");
  if (o.lean) {
    add("--setting-sources", no ? "" : "project");
    // 官方 MCP 文档：默认按需加载，白名单漏掉 ToolSearch 会强制预载全部定义。
    const tools = o.userMcp && o.launch.claudeOptions?.toolSearch ? `${TOOLS},ToolSearch` : TOOLS;
    add("--tools", o.ultracode ? `${tools},${FLOW}` : tools);
    args.push("--system-prompt", system);
  } else {
    if (no) add("--setting-sources", "user");
    // claude --help：仅默认系统提示支持把机器、目录和 git 状态移至首条消息。
    if (o.userMcp && o.launch.claudeOptions?.dynamic) add("--exclude-dynamic-system-prompt-sections");
    args.push("--disallowedTools", o.ultracode ? NOT_OURS : `${NOT_OURS},${FLOW}`, "--append-system-prompt", system);
  }
  if (o.tools.length) args.push("--allowedTools", o.tools.map((t) => `mcp__${server}__${t.name}`).join(","));
  if (o.session) args.push("--resume", o.session);
  if (o.launch.model) args.push("--model", o.launch.model);
  if (o.effort) args.push("--effort", o.effort);
  // fast=false 也必须覆盖上一轮可能留下的设置。自带 settings 会让实际参数
  // 不可核对，因此只要本轮显式选择速度就拒绝冲突，而不是静默降级。
  // ultracode 同理。Pro 套餐默认关着工作流，enableWorkflows 只替这一轮打开，不动用户自己的 Claude 设置。
  const chosen = { ...(o.fast !== undefined ? { fastMode: o.fast } : {}), ...(o.ultracode !== undefined ? { ultracode: o.ultracode } : {}), ...(o.ultracode ? { enableWorkflows: true } : {}) };
  if (Object.keys(chosen).length) {
    if (own.some(arg => arg === "--settings" || arg.startsWith("--settings="))) throw Error(t("没有确认快速模式，任务未发送"));
    add("--settings", JSON.stringify(chosen));
  }
  // 只有人自己选了「全部自动」才会走到这里
  if (o.mode === "bypass") args.push("--allow-dangerously-skip-permissions");
  return [...args, ...own];
}

/** 每个模型各用了多少，连同子 agent 的。result.usage 只算主对话。 */
const treeOf = (models: unknown): Tokens => Object.values(isObj(models) ? models : {}).filter(isObj).reduce((s, m) =>
  plus(s, { in: positive(m.inputTokens), read: positive(m.cacheReadInputTokens), write: positive(m.cacheCreationInputTokens), out: positive(m.outputTokens) }), none());
// 中文按「万」、英文按「k」说
const size = (n: number) => lang() === "en" ? t("{n} token", { n: `${Math.round(n / 1000)}k` }) : t("{n} 万 token", { n: (n / 10000).toFixed(1).replace(/\.0$/, "") });

/** 一轮里的事件。和进程分开写，测试时直接喂录下来的行。 */
export function claudeReader(o: Pick<RunOpts, "on" | "cwd" | "fast" | "ultracode" | "session">, server: string, done: () => void, replay?: (text?: string, uuid?: string) => void) {
  const { on, cwd } = o, per = new Map<string, Tokens>(), blocks = new Map<number, { type: string; got: boolean }>(), streamed = new Set<string>(), open = new Set<string>(), began = new Set<string>();
  let now = "", session = "", error = "", limited = false, finished = false, heard = 0;
  // 快速模式开不起来时（没开按量付费、被限流、模型不支持）命令行不报错，照样按标准速度跑完，只能看每条回复实际的速度。
  let speed = "", slowed = false;
  const slow = (text: string) => { if (!slowed) { slowed = true; on.notice?.(text); } };
  const sum = none(), fields = ["in", "read", "write", "out"] as const;
  let latest = "", model = "", reported = none();
  // 工作流在后台跑：工具调用马上就返回，做没做完要等 task_notification。那一步一直开着，进度写在同一行；
  // 上层看见有一步没做完，就不会因为几分钟没出字当它卡住了。
  const flows = new Map<string, { title: string; at: number }>(), tasks = new Map<string, string>();
  let told = false, extra = none(), base: { tree: Tokens; main: Tokens } | undefined;
  const tell = (main: Tokens) => {
    const next = plus(main, extra);
    if (!Number.isSafeInteger(total(next)) || total(next) < total(reported) || fields.every(k => next[k] === reported[k])) return;
    reported = next;
    on.tokens(next);
  };
  const task = (j: Json) => {
    if (j.subtype === "task_started") { if (flows.has(j.tool_use_id)) tasks.set(j.task_id, j.tool_use_id); return; }
    const id = tasks.get(j.task_id) ?? j.tool_use_id, flow = flows.get(id);
    if (!flow || !open.has(id)) return;
    if (j.subtype === "task_notification") { open.delete(id); return on.stepEnd(id, j.status === "completed", sanitize(str(j.summary) ?? "")); }
    // 几十个子 agent 一起报，每条都写进记录太密
    if (j.subtype !== "task_progress" || Date.now() - flow.at < 2000) return;
    flow.at = Date.now();
    const n = num(j.usage?.tool_uses), k = num(j.usage?.total_tokens);
    on.progress?.(id, [flow.title, n ? t("用了 {n} 次工具", { n }) : "", k ? size(k) : "", clip(sanitize(str(j.description) ?? ""), 120)].filter(Boolean).join(" · "));
  };
  // 分片用量是单条消息的累计值。旧消息可以补账，但重放不能把它变回当前上下文。
  const count = (id: string, u?: Json, name?: string, opening = false) => {
    if (!id) return;
    let before = per.get(id);
    if (!before) {
      latest = id;
      model = "";
      before = none();
      per.set(id, before);
    }
    if (id === latest && name) model = name;
    if (!u) return;
    // 输入与缓存可以互相改列，按同一份快照更新；纯输出分片没有报的字段仍沿用旧值。
    const keep = (n: unknown, old: number) => n === 0 ? 0 : positive(n) || old;
    const next = {
      in: keep(u.input_tokens, before.in),
      read: keep(u.cache_read_input_tokens, before.read),
      write: keep(u.cache_creation_input_tokens, before.write),
      out: Math.max(before.out, positive(u.output_tokens)),
    };
    const oldInput = total(before) - before.out, input = next.in + next.read + next.write;
    // 重放的开头可能只带校正前的 input，不能再把它和校正后的缓存拼在一起。
    if ((opening && oldInput > 0) || input < oldInput || (input === oldInput && u.output_tokens < before.out)) {
      next.in = before.in;
      next.read = before.read;
      next.write = before.write;
    }
    const diff = total(next) - total(before);
    if (!Number.isSafeInteger(total(next)) || !Number.isSafeInteger(total(sum) + diff) ||
        fields.every(k => next[k] === before[k])) return;
    for (const field of fields) sum[field] += next[field] - before[field];
    per.set(id, next);
    tell(sum);
    if (diff && id === latest && (next.in || next.read || next.write)) on.context(total(next));
  };
  const stream = (e: Json) => {
    if (e.type === "message_start") {
      now = str(e.message?.id) ?? "";
      blocks.clear();
      count(now, e.message?.usage, str(e.message?.model), true);
    } else if (e.type === "message_delta") {
      const id = str(e.message_id) ?? now;
      if (per.has(id)) count(id, e.usage);
    } else if (e.type === "message_stop") now = "";
    else if (e.type === "content_block_start") blocks.set(e.index, { type: e.content_block?.type ?? "", got: false });
    else if (e.type === "content_block_delta") {
      const b = blocks.get(e.index), d = e.delta ?? {};
      if (d.type === "text_delta" && d.text) on.text(String(d.text)); else if (d.type === "thinking_delta" && d.thinking) on.think(String(d.thinking)); else return;
      if (b) b.got = true;
      streamed.add(now);
    } else if (e.type === "content_block_stop") { const b = blocks.get(e.index); if (b?.got) on.pause(); blocks.delete(e.index); }
  };
  const assistant = (m: Json) => {
    // API 失败（登录失效、限流……）时它用一条合成的回复报告原因
    if (m.model === "<synthetic>") { error = textOf(m.content) || error; return; }
    const id = str(m.id) ?? "";
    count(id, m.usage, str(m.model));
    if (speed !== "fast") speed = str(m.usage?.speed) ?? speed;
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b?.type === "tool_use" && typeof b.id === "string" && !began.has(b.id)) {
        began.add(b.id);
        // 我们自己的工具不算一步，界面上另有样子
        if (String(b.name).startsWith(`mcp__${server}__`)) continue;
        open.add(b.id);
        const s = stepOf(String(b.name ?? ""), b.input, cwd); on.step(b.id, s.verb, s.what, s.file);
        if (b.name === FLOW) flows.set(b.id, { title: s.what, at: 0 });
      } else if (b?.type === "text" && b.text && !streamed.has(id)) { on.text(String(b.text)); on.pause(); }
    }
  };
  return {
    line(j: Json) {
      if (j.type === "system" && j.subtype === "api_retry") {
        on.retry?.(num(j.attempt) ?? 0, num(j.max_retries) ?? 0, num(j.retry_delay_ms) ?? 0);
        return;
      }
      if (j.parent_tool_use_id) return;
      if (j.type === "system" && j.subtype === "notification" && /fast mode (?:disabled|unavailable|is unavailable|cooldown)/i.test(String(j.text ?? "")))
        slow(t("快速模式已停用，本轮按标准速度继续"));
      if (o.ultracode && !told && j.type === "system" && j.subtype === "init" && Array.isArray(j.tools)) {
        told = true;
        if (!j.tools.includes(FLOW)) on.notice?.(t("ultracode 没有生效：这个账号或模型用不了 Claude 的工作流，本轮按普通方式继续"));
      }
      if (j.type === "system" && /^task_/.test(String(j.subtype))) return task(j);
      const id = j.type === "system" && j.subtype === "init" ? j.session_id : j.type === "result" ? j.session_id : undefined;
      if (typeof id === "string" && id && !session) on.session((session = id));
      if (j.type === "system" && j.subtype === "compact_boundary") {
        // 留下每条消息的账本去重，切断压缩前的流和上下文。
        now = latest = model = "";
        on.compact?.(num(j.compact_metadata?.pre_tokens) ?? num(j.compactMetadata?.preTokens));
      } else if (j.type === "stream_event") stream(j.event ?? {});
      else if (j.type === "assistant") assistant(j.message ?? {});
      else if (j.type === "user") {
        const content = j.message?.content;
        // 通知和工具结果可以折在同一条 user 里，先结清工具，再单独判断回执。
        for (const b of Array.isArray(content) ? content : []) if (b?.type === "tool_result" && open.has(b.tool_use_id)) {
          // 脚本有语法错时它照样报 launched，得看 error
          const out = isObj(j.tool_use_result) ? j.tool_use_result : {}, broken = flows.has(b.tool_use_id) && !!str(out.error);
          if (flows.has(b.tool_use_id) && !b.is_error && !broken && (out.status === "async_launched" || [...tasks.values()].includes(b.tool_use_id))) continue;
          open.delete(b.tool_use_id); on.stepEnd(b.tool_use_id, !b.is_error && !broken, sanitize(textOf(b.content)));
        }
        if (!j.isReplay || j.origin?.kind === "task-notification" || j.isCompactSummary) return;
        const text = textOf(content);
        if (!text && (j.message || j.origin || j.attachment || j.content)) return;
        if (replay) replay(text || undefined, str(j.uuid));
        else if (!/^\s*(?:<system-reminder\b[\s\S]*?)?<task-notification\b/.test(text)) {
          if (heard++ > 0) on.heard(); else on.accepted?.();
        }
      } else if (j.type === "rate_limit_event") { if (j.rate_limit_info?.status === "rejected") limited = true; }
      else if (j.type === "result") {
        finished = true;
        if (o.fast && speed === "standard") slow(["free", "extra_usage_disabled"].includes(j.fast_mode_disabled_reason)
          ? t("快速模式没有生效：账号没有开启按量付费（usage credits），本轮按标准速度运行") : t("快速模式没有生效，本轮按标准速度运行"));
        const whole = usageOf(j.usage), calibrated = !!j.usage && Number.isSafeInteger(total(whole)) && total(whole) >= total(sum);
        if (flows.size && isObj(j.modelUsage)) {
          const tree = treeOf(j.modelUsage), over = (k: keyof Tokens) => Math.max(0, tree[k] - base!.tree[k] - (sum[k] - base!.main[k]));
          // 接着旧会话时 modelUsage 连以前花的一起报：拿第一条 result 当底，之后多出来的才是这一轮子 agent 用的
          base ??= o.session ? { tree, main: { ...sum } } : { tree: none(), main: none() };
          extra = { in: over("in"), read: over("read"), write: over("write"), out: over("out") };
        }
        if (calibrated) tell(whole); else if (extra.in + extra.read + extra.write + extra.out) tell(sum);
        const limit = windowOf(j.modelUsage, model);
        if (limit) on.context(-1, limit);
        error = j.is_error || (j.subtype && j.subtype !== "success") ? str(j.result) || (Array.isArray(j.errors) ? j.errors.join("\n") : "") || error || String(j.subtype || "error") : "";
        done();
      }
    },
    end: () => ({ finished, error: error || (limited && !finished ? "rate limit" : ""), open: [...open] }),
  };
}

export function runClaude(o: RunOpts, plug: Plug, verified?: () => void): Run {
  const strict = o.strictMcp === true;
  if (strict && o.launch.args?.some(arg => /^--mcp-config(?:=|$)/.test(arg))) {
    plug.close();
    return { done: Promise.resolve(mcpRejected()), say: () => false, stop() {} };
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shark-")), file = path.join(dir, "mcp.json");
  const cleanup = () => {
    try { fs.rmSync(dir, { recursive: true, force: true }); }
    catch { fs.rm(dir, { recursive: true, force: true, maxRetries: 2 }, () => undefined); }
  };
  let checking = strict, failed: RunEnd | undefined, timeout: NodeJS.Timeout | undefined;
  let poll: NodeJS.Timeout | undefined;
  const cancelChecks = () => { clearTimeout(timeout); clearTimeout(poll); };
  let requestId = "", stage: "initialize" | "mcp_status" = "initialize";
  // 只留输入摘要。任务通知也会回显，插话可能比前面的提醒先到，不能按队头认领。
  const digest = (text: string) => createHash("sha256").update(text).digest("hex");
  const pending: { key: string; id?: string; initial: boolean }[] = [];
  const matched = new Set<string>();
  let stopped = false, p: Proc, finish!: (e: RunEnd) => void;
  const done = new Promise<RunEnd>((r) => (finish = r));
  const say = (text: string, id?: string, initial = true) => {
    pending.push({ key: digest(text), id, initial });
    p.send({ type: "user", message: { role: "user", content: [{ type: "text", text }] } });
  };
  const replay = (text?: string, uuid?: string) => {
    if (stopped || (uuid && matched.has(uuid))) return;
    const key = text && digest(text);
    // 兼容只回 isReplay 的旧格式，仅在没有歧义时确认。
    const i = key ? pending.findIndex(x => x.key === key) : pending.length === 1 && pending[0]!.id !== INTERNAL ? 0 : -1;
    if (i < 0) return;
    if (uuid) matched.add(uuid);
    const item = pending.splice(i, 1)[0]!;
    if (item.initial) o.on.accepted?.();
    else if (item.id === INTERNAL) o.on.reminded?.(true);
    else o.on.heard(item.id);
  };
  let drain: NodeJS.Timeout | undefined, ended = false, continuing = false;
  const endInput = () => {
    if (ended || stopped) return;
    ended = true;
    p.child.stdin?.end();
  };
  const reader = claudeReader(o, plug.server, () => {
    continuing = false;
    // result 可能比插话回显先到。只给真实插话留一个短窗口，回显本身不能证明已开下一轮。
    if (ended || stopped || drain) return;
    if (pending.some(x => !x.initial && x.id !== INTERNAL)) drain = setTimeout(endInput, 500);
    else endInput();
  }, replay);
  const control = () => {
    if (failed || stopped || !checking) return;
    requestId = randomUUID();
    p.send({ type: "control_request", request_id: requestId, request: { subtype: stage, ...(stage === "initialize" ? { hooks: null } : {}) } });
  };
  const reject = (error?: string) => {
    if (failed || stopped || !checking) return;
    failed = mcpRejected(error);
    cancelChecks();
    p.kill();
  };
  const inspect = (j: Json) => {
    if (failed || stopped) return;
    // 进程退出时还会收到最后一行，即使它是合法回包也无法再发送。
    if (p.child.exitCode !== null || p.child.signalCode !== null || !p.child.stdin?.writable) return reject();
    // 2.1.352 会在 initialize 之前发界面刷新通知，不代表初始化或核验完成。
    if (j.type === "system" && j.subtype === "ui_invalidate") return;
    // system/init 可能在第一句之后才到，不能用它当作发出第一句的依据。
    const r = j.response;
    if (!requestId || j.type !== "control_response" || r?.request_id !== requestId || r.subtype !== "success" ||
        r.error != null || !isObj(r.response) || (r.pending_permission_requests != null &&
          (!Array.isArray(r.pending_permission_requests) || r.pending_permission_requests.length))) return reject();
    requestId = "";
    if (stage === "initialize") {
      if (!claudeMcpVersion(r.response.claude_code_version)) return reject(t("未确认 Claude Code 版本支持发送前核验 MCP，任务未发送"));
      stage = "mcp_status";
      return control();
    }
    const status = claudeMcpStatus(r.response, plug, [APPROVE, ...o.tools]);
    if (status === "rejected") return reject();
    if (status === "pending") {
      poll = setTimeout(control, MCP_POLL_MS);
      return;
    }
    cancelChecks();
    checking = false;
    verified?.();
    say(claudePrompt(o));
  };
  try {
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { [plug.server]: { command: plug.command, args: plug.args, env: plug.env } } }), { mode: 0o600 });
    p = start(o.launch.bin, claudeArgs(o, file, plug.server), {
      activity: o.on.activity,
      // 批准可能等很久，不能让 MCP 工具调用自己超时；太长的输出会一直留在上下文里，截短
      cwd: o.cwd, profile: o.launch.profile, env: { ...o.launch.env, MCP_TOOL_TIMEOUT: "86400000", DISABLE_AUTOUPDATER: "1",
        // Bash 按字符截断，Read 和 MCP 按 token 限制单次返回。保留启动环境里更小的预算。
        BASH_MAX_OUTPUT_LENGTH: budget(o.launch.env.BASH_MAX_OUTPUT_LENGTH, 6000),
        CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS: budget(o.launch.env.CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS, 8000),
        MAX_MCP_OUTPUT_TOKENS: budget(o.launch.env.MAX_MCP_OUTPUT_TOKENS, 8000),
        // 说完话以后它只肯等后台任务十分钟，到点就丢下没做完的工作流退出；停不停由用户点
        ...(o.ultracode ? { CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "0" } : {}) },
      line: (j) => {
        if (checking) return inspect(j);
        if (drain && !j.parent_tool_use_id && (j.type === "assistant" ||
            (j.type === "stream_event" && ["message_start", "content_block_start", "content_block_delta"].includes(j.event?.type)) ||
            (j.type === "system" && j.subtype === "api_retry"))) {
          // 插话已开始执行，要等它自己的 result，之前的成功不能替这次交账。
          clearTimeout(drain);
          drain = undefined;
          continuing = true;
        }
        reader.line(j);
      },
      close: (code, err, signal) => {
        ended = true;
        clearTimeout(drain);
        cancelChecks();
        cleanup();
        plug.close();
        const e = reader.end();
        for (const id of e.open) o.on.stepEnd(id, false, "");
        if (stopped) return finish({ ok: false, stopped: true, why: "you" });
        if (failed) return finish(failed);
        if (checking && !signal) return finish(mcpRejected());
        if (code === 0 && !signal && !err && e.finished && !continuing && !e.error) return finish({ ok: true });
        finish(processFailure(o.name, code, signal, p.stderr(), o.launch.lastError?.() || e.error || err));
      },
    });
  } catch (e) {
    cleanup();
    throw e;
  }
  if (checking) {
    timeout = setTimeout(() => reject(t("核验 MCP 超时，任务未发送")), MCP_CHECK_MS);
    control();
  } else say(claudePrompt(o));
  return {
    done,
    say(text, id) {
      if (checking || stopped || ended || p.child.stdin?.writableEnded || p.child.exitCode !== null) return false;
      say(text, id, false);
      return true;
    },
    stop() { stopped = true; clearTimeout(drain); cancelChecks(); p.kill(); },
  };
}

/** Claude 来要批准：--permission-prompt-tool 指到我们的 approve 工具，返回的 JSON 就是它的答复。 */
export const APPROVE = { name: "approve", description: "Request user approval for a tool call.", inputSchema: { type: "object", properties: { tool_name: { type: "string" }, input: { type: "object" }, tool_use_id: { type: "string" } }, required: ["tool_name", "input"] } };
export async function approveClaude(args: Record<string, unknown>, o: Pick<RunOpts, "cwd" | "on">): Promise<string> {
  const tool = str(args.tool_name) ?? "tool", input = isObj(args.input) ? args.input : {}, c = cardOf(tool, input, o.cwd), flow = tool === FLOW;
  const ans: AskAns = await o.on.ask({ ...c, ...(flow ? { flow } : {}), readFile: readFileOf(tool, input), plain: kindOf(tool) === "edit" && await inside(fileOf(input), o.cwd) }).catch(() => ({ ok: false }));
  return JSON.stringify(ans.ok ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: ans.say || "The user did not allow this. Find another way or stop and explain." });
}
