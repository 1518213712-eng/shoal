import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runCodex } from "./codex";
import { processFailure, start, type Proc } from "./proc";
import type { RunOpts } from "./types";

vi.mock("./proc", async original => ({ ...await original<typeof import("./proc")>(), start: vi.fn() }));
beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
afterEach(() => { vi.useRealTimers(); });

const servers = ["node_repl", "mac-apps"];
const js = { type: "mcpToolCall", id: "js1", server: "mac-apps", tool: "js" };
const usage = { inputTokens: 15, cachedInputTokens: 5, outputTokens: 3 };
async function fake(options: Partial<RunOpts> = {}, sessionId = "session") {
  const child = Object.assign(new EventEmitter(), { exitCode: null as number | null, signalCode: null, stdin: { writable: true } });
  const kill = vi.fn(), close = vi.fn(), done = vi.fn();
  const on = { session: vi.fn(), step: vi.fn(), stepEnd: vi.fn(), text: vi.fn(), tokens: vi.fn(), pause: vi.fn(),
    ask: vi.fn(async () => ({ ok: true })), activity: vi.fn() };
  const sent: { id: number; method: string; params: any; result?: unknown }[] = [];
  let io!: Parameters<typeof start>[2];
  vi.mocked(start).mockImplementationOnce((_bin, _args, hooks) => {
    io = hooks;
    return {
      child, kill, stderr: () => "",
      send(m: typeof sent[number]) {
        sent.push(m);
        if (!m.id || !m.method || m.method === "mcpServer/tool/call" || m.method === "turn/interrupt") return;
        const result = m.method.startsWith("thread/")
          ? { thread: { id: "thread", sessionId }, approvalPolicy: m.params.approvalPolicy, sandbox: { type: "readOnly" } }
          : m.method === "skills/list" ? { data: [{ skills: [] }] } : { turn: { id: "turn" } };
        queueMicrotask(() => io.line({ id: m.id, result }));
      },
    } as unknown as Proc;
  });
  const run = runCodex({
    launch: { harness: "codex", bin: "fake", env: {}, close() {} },
    cwd: process.cwd(), name: "Test", prompt: "test", system: "", tools: [], lean: false, mode: "ask",
    userMcp: true, computerUse: { servers, instructions: "desktop" }, on: on as unknown as RunOpts["on"], ...options,
  }, { server: "pool", command: "fake", args: [], env: {}, close });
  void run.done.then(done);
  await new Promise(resolve => setImmediate(resolve));
  expect(sent.at(-1)?.method).toBe("turn/start");
  sent.length = 0;
  const notice = (method: string, params = {}) => io.line({ method, params: { threadId: "thread", turnId: "turn", ...params } });
  const complete = (status = "completed", error?: object) => notice("turn/completed", { turn: { id: "turn", status, error } });
  const calls = () => sent.filter(x => x.method === "mcpServer/tool/call");
  const reply = async (index: number, response: object = { result: { content: [] } }) => {
    io.line({ id: calls()[index]!.id, ...response });
    await vi.advanceTimersByTimeAsync(0);
  };
  return { run, io, on, child, kill, close, sent, done, notice, complete, calls, reply };
}

it("续聊按实际服务、会话和轮次依次收尾，期间拒绝授权，结果、显示和用量不变", async () => {
  const f = await fake({ session: "thread" });
  f.notice("item/started", { item: js });
  f.notice("item/completed", { item: { ...js, status: "completed" } });
  f.notice("thread/tokenUsage/updated", { tokenUsage: { total: usage, last: usage } });
  f.complete();
  expect(f.calls().map(x => x.params)).toEqual([{ threadId: "thread", server: "mac-apps", tool: "turn_ended",
    arguments: { session_id: "session", turn_id: "turn", hook_event_name: "Stop" } }]);
  f.run.stop();
  f.complete("failed");
  expect(f.run.say("next")).toBe(false);
  f.notice("item/started", { item: { ...js, id: "cleanup", tool: "turn_ended" } });
  f.notice("item/agentMessage/delta", { delta: "ignored" });
  f.notice("thread/tokenUsage/updated", { tokenUsage: { total: { inputTokens: 999 } } });
  f.io.line({ id: 87, method: "mcpServer/elicitation/request", params: { serverName: "mac-apps", message: "OK?" } });
  f.io.line({ id: 88, method: "item/commandExecution/requestApproval", params: { command: "echo" } });
  expect(f.sent.slice(-2)).toEqual([{ id: 87, result: { action: "decline", content: null, _meta: null } }, { id: 88, result: { decision: "decline" } }]);
  await f.reply(0);
  expect(f.calls()[1]?.params).toEqual({ threadId: "thread", server: "mac-apps", tool: "js_reset", arguments: {} });
  expect(f.done).not.toHaveBeenCalled();
  expect(f.kill).not.toHaveBeenCalled();
  await f.reply(1);
  expect(f.done).toHaveBeenCalledWith({ ok: true });
  expect(f.on.tokens.mock.calls).toEqual([[{ in: 10, read: 5, write: 0, out: 3 }]]);
  expect(f.on.step).toHaveBeenCalledOnce();
  expect(f.on.stepEnd).toHaveBeenCalledOnce();
  expect(f.on.ask).not.toHaveBeenCalled();
  expect(f.on.text).not.toHaveBeenCalled();
  expect(f.calls()).toHaveLength(2);
  expect(f.kill).toHaveBeenCalledOnce();
  expect(f.close).toHaveBeenCalledOnce();
});

it.each([
  ["工人", { computerUse: { servers } }], ["只出方案", { mode: "plan" }], ["API", { userMcp: false }],
] as const)("%s 即使收到 js 事件也不收尾", async (_, opts) => {
  const f = await fake(opts);
  f.notice("item/started", { item: js });
  f.complete();
  expect(f.kill).toHaveBeenCalledOnce();
  expect(f.sent).toEqual([]);
});

it("没用过本轮的官方 js 时不多发请求、不多等", async () => {
  const f = await fake();
  f.notice("item/started", { item: js, threadId: "other" });
  f.notice("item/started", { item: js, turnId: "old" });
  f.notice("item/started", { item: { ...js, server: "other" } });
  f.notice("item/completed", { item: { ...js, tool: "js_reset" } });
  f.complete();
  expect(f.kill).toHaveBeenCalledOnce();
  expect(f.sent).toEqual([]);
  expect(await f.run.done).toEqual({ ok: true });
});

it.each([false, true])("两步都无回应也按时结束，停止=%s", async stopped => {
  const f = await fake({}, "");
  f.notice("item/started", { item: js });
  if (stopped) {
    f.run.stop();
    f.run.stop();
    expect(f.sent[0]?.method).toBe("turn/interrupt");
  } else f.complete();
  await vi.advanceTimersByTimeAsync(stopped ? 1499 : 2999);
  expect(f.calls().map(x => x.params.tool)).toEqual(["turn_ended", "js_reset"]);
  expect(f.calls()[0]?.params.arguments).toEqual({ session_id: "thread", turn_id: "turn", hook_event_name: stopped ? "Interrupt" : "Stop" });
  expect(f.kill).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(f.kill).toHaveBeenCalledOnce();
  expect(f.done).toHaveBeenCalledWith(stopped ? { ok: false, stopped: true, why: "you" } : { ok: true });
});

it("停止和完成同时到达，旧版不认识请求也只收尾一次", async () => {
  const f = await fake();
  f.notice("item/started", { item: js });
  f.run.stop();
  f.complete("interrupted");
  const unsupported = { error: { code: -32601, message: "Method not found" } };
  await f.reply(0, unsupported);
  await f.reply(1, unsupported);
  expect(f.calls().map(x => x.params.tool)).toEqual(["turn_ended", "js_reset"]);
  expect(f.kill).toHaveBeenCalledOnce();
  expect(f.done).toHaveBeenCalledWith({ ok: false, stopped: true, why: "you" });
});

it("收尾期间停止只缩短剩余等待，迟到的钩子应答不能提前结束重置", async () => {
  const f = await fake();
  f.notice("item/started", { item: js });
  f.complete();
  await vi.advanceTimersByTimeAsync(100);
  f.run.stop();
  await vi.advanceTimersByTimeAsync(900);
  expect(f.calls().map(x => x.params.tool)).toEqual(["turn_ended", "js_reset"]);
  await f.reply(0);
  await vi.advanceTimersByTimeAsync(599);
  expect(f.done).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(f.done).toHaveBeenCalledWith({ ok: true });
  expect(f.kill).toHaveBeenCalledOnce();
});

it("本轮用过的多个入口各自按顺序收尾，共用时限", async () => {
  const f = await fake();
  f.notice("item/started", { item: js });
  f.notice("item/started", { item: { ...js, id: "js2", server: "node_repl" } });
  f.notice("item/started", { item: { ...js, id: "js3" } });
  f.complete();
  await f.reply(1);
  await f.reply(2);
  expect(f.done).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(3000);
  expect(f.calls().map(x => [x.params.server, x.params.tool])).toEqual([
    ["mac-apps", "turn_ended"], ["node_repl", "turn_ended"], ["node_repl", "js_reset"], ["mac-apps", "js_reset"],
  ]);
  expect(f.done).toHaveBeenCalledWith({ ok: true });
  expect(f.kill).toHaveBeenCalledOnce();
});

it.each(["error", "quota"])("仅有工具完成通知也收尾，保留原来的 %s", async why => {
  const f = await fake();
  f.notice("item/completed", { item: js });
  f.complete("failed", { message: "original", codexErrorInfo: why === "quota" ? "usageLimitExceeded" : "other" });
  await f.reply(0, { result: { isError: true } });
  expect(f.calls()[1]?.params.tool).toBe("js_reset");
  await f.reply(1, { error: { message: "cleanup failed" } });
  expect(f.done).toHaveBeenCalledWith({ ok: false, why, error: why === "quota" ? "Test 额度已用尽" : "Test: original" });
});

it("进程先退出就跳过收尾，收尾中退出则保留原结果", async () => {
  for (const during of [false, true]) {
    const f = await fake();
    f.notice("item/started", { item: js });
    if (during) f.complete();
    f.child.exitCode = 7;
    f.child.emit("exit", 7);
    f.io.close(7);
    expect(f.calls()).toHaveLength(during ? 1 : 0);
    expect(await f.run.done).toEqual(during ? { ok: true } : processFailure("Test", 7, undefined, ""));
    expect(f.kill).toHaveBeenCalledOnce();
  }
});

it("步骤写明是 Computer Use，没成时留下原因，别家的 js 照旧", async () => {
  const f = await fake(), error = "Computer Use server error -10005: timeoutReached";
  const end = (item: object) => { f.notice("item/started", { item }); f.notice("item/completed", { item }); };
  end({ ...js, status: "failed", result: { isError: true, content: [{ type: "text", text: error }] } });
  end({ ...js, id: "js2", status: "completed", result: { content: [{ type: "text", text: "屏幕上的字" }] } });
  end({ ...js, id: "js3", server: "other", status: "failed", error: { message: "没连上" } });
  expect(f.on.step.mock.calls.map(c => c.slice(0, 3))).toEqual([["js1", "tool", "Computer Use"], ["js2", "tool", "Computer Use"], ["js3", "tool", "js"]]);
  // 成了的不存屏幕内容
  expect(f.on.stepEnd.mock.calls.map(c => c.slice(0, 3))).toEqual([["js1", false, error], ["js2", true, ""], ["js3", false, "没连上"]]);
});
