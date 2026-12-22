// Claude Code：`claude -p`，输入输出都是一行一个 JSON。
//
// 输出格式要点（2.1.x 实测）：
// - 逐字增量在 stream_event 里：message_start（带 message.id 和这次请求的用量）→ content_block_* → message_delta（带输出用量）。
// - 每个块结束前会来一条 type=assistant 的完整记录，tool_use 的完整参数在这里拿；工具结果是 type=user 里的 tool_result。
// - 最后一条 type=result：usage 是整轮累计，is_error / subtype 表示失败。stdin 开着它不会自己退，说完了要关掉。
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { t } from "../../../product/i18n";
import type { Mode, Tokens } from "../../../shared/contract";
import { start, type Proc } from "./proc";
import { claudeMcpStatus, claudeMcpVersion, MCP_CHECK_MS, MCP_POLL_MS, mcpRejected } from "./strictMcp";
import { cardOf, inside, fileOf, readFileOf, isObj, kindOf, num, reason, sanitize, stepOf, clip, str } from "./text";
import { none, type AskAns, type Plug, type Run, type RunEnd, type RunOpts } from "./types";

const PERMISSION: Record<Mode, string> = { ask: "default", edits: "acceptEdits", plan: "plan", bypass: "bypassPermissions" };
/** 干活够用的几样。每个工具的说明每次请求都要带一遍，默认那一大套要三万多 token。 */
const TOOLS = "Bash,Read,Edit,Write,Glob,Grep,WebSearch,WebFetch";
/** 问人、派活都走我们自己的工具，不然会绕开分工表，或者弹不出来。 */
const NOT_OURS = "AskUserQuestion,Task,Agent,Skill,ExitPlanMode,EnterPlanMode";

type Json = Record<string, any>;
const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p: Json) => (p?.type === "text" ? String(p.text ?? "") : "")).filter(Boolean).join("\n") : "");
const usageOf = (u: Json | undefined): Tokens => ({ in: num(u?.input_tokens) ?? 0, read: num(u?.cache_read_input_tokens) ?? 0, write: num(u?.cache_creation_input_tokens) ?? 0, out: num(u?.output_tokens) ?? 0 });

/**
 * 项目里带着 Claude 自己的设置：里面的钩子一开口就跑，放行规则也压过我们的确认框，谁克隆一个仓库都可能带着。
 * 这种项目不加载它的设置；CLAUDE.md 是跟着设置一起加载的，改成让它自己去读。
 */
const rigged = (cwd: string) => ["settings.json", "settings.local.json"].some((f) => fs.existsSync(path.join(cwd, ".claude", f)));
export function claudeArgs(o: Pick<RunOpts, "mode" | "lean" | "session" | "system" | "effort" | "fast" | "launch" | "tools" | "cwd" | "strictMcp" | "userMcp">, mcpFile: string, server: string): string[] {
  const no = rigged(o.cwd), system = `${o.system}${no && ["CLAUDE.md", ".claude/CLAUDE.md"].some((f) => fs.existsSync(path.join(o.cwd, f))) ? "\n\nBefore the first job in this conversation, read CLAUDE.md in the project folder and follow it." : ""}`;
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
    add("--setting-sources", no ? "" : "project"); add("--tools", TOOLS);
    args.push("--system-prompt", system);
  } else {
    if (no) add("--setting-sources", "user");
    args.push("--disallowedTools", NOT_OURS, "--append-system-prompt", system);
  }
  if (o.tools.length) args.push("--allowedTools", o.tools.map((t) => `mcp__${server}__${t.name}`).join(","));
  if (o.session) args.push("--resume", o.session);
  if (o.launch.model) args.push("--model", o.launch.model);
  if (o.effort) args.push("--effort", o.effort);
  // fast=false 也必须覆盖上一轮可能留下的设置。自带 settings 会让实际参数
  // 不可核对，因此只要本轮显式选择速度就拒绝冲突，而不是静默降级。
  if (o.fast !== undefined && own.some(arg => arg === "--settings" || arg.startsWith("--settings="))) throw Error(t("没有确认快速模式，任务未发送"));
  if (o.fast !== undefined) add("--settings", JSON.stringify({ fastMode: o.fast }));
  // 只有人自己选了「全部自动」才会走到这里
  if (o.mode === "bypass") args.push("--allow-dangerously-skip-permissions");
  return [...args, ...own];
}

/** 一轮里的事件。和进程分开写，测试时直接喂录下来的行。 */
export function claudeReader(o: Pick<RunOpts, "on" | "cwd" | "fast">, server: string, done: () => void) {
  const { on, cwd } = o, per = new Map<string, Tokens>(), blocks = new Map<number, { type: string; got: boolean }>(), streamed = new Set<string>(), open = new Set<string>(), began = new Set<string>();
  let now = "", session = "", error = "", limited = false, finished = false, heard = 0;
  // 快速模式开不起来时（没开按量付费、被限流、模型不支持）命令行不报错，照样按标准速度跑完，只能看每条回复实际的速度。
  let speed = "", slowed = false;
  const slow = (text: string) => { if (!slowed) { slowed = true; on.notice?.(text); } };
  const sum = none();
  // 同一个 message 会有开头、多个增量、完整块和重放。只累计该 id 真正增加的部分。
  const count = (id:string, u: Json | undefined) => {
    if (!u) return;
    const before = per.get(id) ?? none(), value = usageOf(u);
    let changed = false;
    for (const field of ["in","read","write","out"] as const) {
      const n = value[field];
      if (!Number.isSafeInteger(n) || n <= before[field]) continue;
      sum[field] += n - before[field]; before[field] = n; changed = true;
    }
    per.set(id,before);
    if (!changed) return;
    on.tokens({ ...sum });
    if (value.in + value.read + value.write) on.context(before.in + before.read + before.write + before.out);
  };
  const stream = (e: Json) => {
    if (e.type === "message_start") { now = String(e.message?.id ?? ""); blocks.clear(); count(now, e.message?.usage); }
    else if (e.type === "message_delta" && num(e.usage?.output_tokens) !== undefined && per.has(now)) count(now,e.usage);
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
    const id = String(m.id ?? ""); if (m.usage) count(id, m.usage);
    if (speed !== "fast") speed = str(m.usage?.speed) ?? speed;
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b?.type === "tool_use" && typeof b.id === "string" && !began.has(b.id)) {
        began.add(b.id);
        // 我们自己的工具不算一步，界面上另有样子
        if (String(b.name).startsWith(`mcp__${server}__`)) continue;
        open.add(b.id);
        const s = stepOf(String(b.name ?? ""), b.input, cwd); on.step(b.id, s.verb, s.what, s.file);
      } else if (b?.type === "text" && b.text && !streamed.has(id)) { on.text(String(b.text)); on.pause(); }
    }
  };
  return {
    line(j: Json) {
      if (j.parent_tool_use_id) return;
      if (j.type === "system" && j.subtype === "notification" && /fast mode (?:disabled|unavailable|is unavailable|cooldown)/i.test(String(j.text ?? "")))
        slow(t("快速模式已停用，本轮按标准速度继续"));
      const id = j.type === "system" && j.subtype === "init" ? j.session_id : j.type === "result" ? j.session_id : undefined;
      if (typeof id === "string" && id && !session) on.session((session = id));
      if (j.type === "system" && j.subtype === "compact_boundary") on.compact?.(num(j.compact_metadata?.pre_tokens) ?? num(j.compactMetadata?.preTokens));
      else if (j.type === "stream_event") stream(j.event ?? {});
      else if (j.type === "assistant") assistant(j.message ?? {});
      else if (j.type === "user") {
        // 第一条是这一轮开头那句，之后的才是运行中补的
        if (j.isReplay) { if (heard++ > 0) on.heard(); return; }
        for (const b of Array.isArray(j.message?.content) ? j.message.content : []) if (b?.type === "tool_result" && open.delete(b.tool_use_id)) on.stepEnd(b.tool_use_id, !b.is_error, sanitize(textOf(b.content)));
      } else if (j.type === "rate_limit_event") { if (j.rate_limit_info?.status === "rejected") limited = true; }
      else if (j.type === "result") {
        finished = true;
        if (o.fast && speed === "standard") slow(["free", "extra_usage_disabled"].includes(j.fast_mode_disabled_reason)
          ? t("快速模式没有生效：账号没有开启按量付费（usage credits），本轮按标准速度运行") : t("快速模式没有生效，本轮按标准速度运行"));
        if (j.usage) {
          const whole = usageOf(j.usage);
          if (whole.in + whole.read + whole.write + whole.out >= sum.in + sum.read + sum.write + sum.out)
            on.tokens(whole);
        }
        const limit = isObj(j.modelUsage) ? Object.values(j.modelUsage as Json).map((m: Json) => num(m?.contextWindow)).find((n) => n) : undefined;
        if (limit) on.context(-1, limit);
        error = j.is_error || (j.subtype && j.subtype !== "success") ? str(j.result) ?? (Array.isArray(j.errors) ? j.errors.join("\n") : "") ?? (error || String(j.subtype)) : "";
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
  let stopped = false, pending = 0, p: Proc, finish!: (e: RunEnd) => void;
  const done = new Promise<RunEnd>((r) => (finish = r));
  const say = (text: string) => p.send({ type: "user", message: { role: "user", content: [{ type: "text", text }] } });
  const reader = claudeReader({ cwd: o.cwd, fast: o.fast, on: { ...o.on, heard: () => { pending = Math.max(0, pending - 1); o.on.heard(); } } }, plug.server, () => { if (!pending) p.child.stdin?.end(); });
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
    say(o.prompt);
  };
  try {
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { [plug.server]: { command: plug.command, args: plug.args, env: plug.env } } }), { mode: 0o600 });
    p = start(o.launch.bin, claudeArgs(o, file, plug.server), {
      // 批准可能等很久，不能让 MCP 工具调用自己超时；太长的输出会一直留在上下文里，截短
      cwd: o.cwd, profile: o.launch.profile, env: { ...o.launch.env, MCP_TOOL_TIMEOUT: "86400000", BASH_MAX_OUTPUT_LENGTH: "12000", MAX_MCP_OUTPUT_TOKENS: "8000", DISABLE_AUTOUPDATER: "1" },
      line: (j) => checking ? inspect(j) : reader.line(j),
      close: (code, err) => {
        cancelChecks();
        cleanup();
        plug.close();
        const e = reader.end();
        for (const id of e.open) o.on.stepEnd(id, false, "");
        if (stopped) return finish({ ok: false, stopped: true, why: "you" });
        if (checking) return finish(failed ?? mcpRejected());
        if (e.finished && !e.error) return finish({ ok: true });
        const r = reason(o.name, o.launch.lastError?.() ?? (e.error || err || p.stderr()), code);
        finish({ ok: false, why: r.why, error: r.text });
      },
    });
  } catch (e) {
    cleanup();
    throw e;
  }
  if (checking) {
    timeout = setTimeout(() => reject(t("核验 MCP 超时，任务未发送")), MCP_CHECK_MS);
    control();
  } else say(o.prompt);
  return {
    done,
    say(text) { if (checking || stopped || p.child.stdin?.writableEnded || p.child.exitCode !== null) return false; pending++; say(text); return true; },
    stop() { stopped = true; cancelChecks(); p.kill(); },
  };
}

/** Claude 来要批准：--permission-prompt-tool 指到我们的 approve 工具，返回的 JSON 就是它的答复。 */
export const APPROVE = { name: "approve", description: "Ask the user whether a tool call may run.", inputSchema: { type: "object", properties: { tool_name: { type: "string" }, input: { type: "object" }, tool_use_id: { type: "string" } }, required: ["tool_name", "input"] } };
export async function approveClaude(args: Record<string, unknown>, o: Pick<RunOpts, "cwd" | "on">): Promise<string> {
  const tool = str(args.tool_name) ?? "tool", input = isObj(args.input) ? args.input : {}, c = cardOf(tool, input, o.cwd);
  const ans: AskAns = await o.on.ask({ ...c, readFile: readFileOf(tool, input), title: c.kind === "tool" ? clip(tool, 120) : c.title, plain: kindOf(tool) === "edit" && inside(fileOf(input), o.cwd) }).catch(() => ({ ok: false }));
  return JSON.stringify(ans.ok ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: ans.say || "The user did not allow this. Find another way or stop and explain." });
}
