import { afterEach, expect, it, vi } from "vitest";
import { runClaude } from "./claude";
import { runCodex } from "./codex";
import { start, type Proc } from "./proc";
import { INTERNAL, type RunOpts } from "./types";

vi.mock("./proc", async original => ({ ...await original<typeof import("./proc")>(), start: vi.fn() }));
afterEach(() => { vi.useRealTimers(); });
const plug = { server: "test", command: "fake", args: [], env: {}, close() {} };
function fake(harness: "claude" | "codex") {
  const accepted = vi.fn(), heard = vi.fn(), reminded = vi.fn(), stepEnd = vi.fn();
  let line!: Parameters<typeof start>[2]["line"], close!: Parameters<typeof start>[2]["close"];
  const end = vi.fn(), kill = vi.fn();
  const later: number[] = [];
  vi.mocked(start).mockImplementationOnce((_bin, _args, o) => {
    line = o.line;
    close = o.close;
    return {
      child: { exitCode: null, stdin: { writableEnded: false, end } },
      kill() { kill(); if (harness === "claude") o.close(0); }, stderr: () => "",
      send({ method, params, id }: any) {
        if (method === "turn/steer") { later.push(id); return; }
        if (!id) return;
        const result = method === "thread/start"
          ? { thread: { id: "t" }, approvalPolicy: params.approvalPolicy, sandbox: { type: "readOnly" } }
          : method === "skills/list" ? { data: [{ skills: [] }] } : { turn: { id: "current" } };
        queueMicrotask(() => line({ id, result }));
      },
    } as unknown as Proc;
  });
  const opts: RunOpts = {
    launch: { harness, bin: "fake", env: {}, close() {} },
    cwd: process.cwd(), name: "test", prompt: "test", system: "", tools: [], lean: false, mode: "ask",
    on: { session() {}, pause() {}, text() {}, step() {}, stepEnd, accepted, heard, reminded } as unknown as RunOpts["on"],
  };
  const run = harness === "claude" ? runClaude(opts, plug) : runCodex(opts, plug);
  return { run, accepted, heard, reminded, stepEnd, line, later, end, kill, close };
}

it("Claude 回显首批和插话，任务通知不消耗编号", () => {
  const { run, accepted, heard, line } = fake("claude");
  const replay = { type: "user", isReplay: true };
  line(replay);
  expect(accepted).toHaveBeenCalledOnce();
  expect(run.say("test", "i2")).toBe(true);
  line({ ...replay, origin: { kind: "task-notification" } });
  expect(heard).not.toHaveBeenCalled();
  line(replay);
  expect(heard).toHaveBeenCalledWith("i2");
  run.stop();
});

it("Codex 转向应答可以乱序，失败的编号不确认", async () => {
  const { run, accepted, heard, line, later } = fake("codex");
  await new Promise(resolve => setImmediate(resolve));
  expect(accepted).toHaveBeenCalledOnce();
  run.say("first", "i1");
  run.say("second", "i2");
  line({ id: later[1], result: {} });
  line({ id: later[0], error: { message: "error" } });
  await Promise.resolve();
  expect(heard.mock.calls).toEqual([["i2"]]);
  line({ method: "turn/completed", params: { turn: { id: "current", status: "completed" } } });
});

it("Claude 折叠通知和工具结果不认领首批、插话或内部提醒，提及通知的普通用户照收", () => {
  const { run, accepted, heard, reminded, stepEnd, line } = fake("claude");
  const replay = (content: unknown) => line({ type: "user", isReplay: true, message: { content } });
  const note = "<system-reminder>\n<task-notification>done</task-notification>\n</system-reminder>";
  replay(note);
  expect(accepted).not.toHaveBeenCalled();
  replay([{ type: "text", text: "test" }]);
  expect(accepted).toHaveBeenCalledOnce();
  expect(run.say("first reminder", INTERNAL)).toBe(true);
  const user = "解释 <task-notification> 这段";
  run.say(user, "i2");
  line({ type: "assistant", message: { content: [{ type: "tool_use", id: "one", name: "Read", input: {} }] } });
  replay([{ type: "text", text: note }, { type: "tool_result", tool_use_id: "one", content: "ok" }]);
  replay([{ type: "text", text: "  " }, { type: "text", text: note }]);
  expect(stepEnd).toHaveBeenCalledWith("one", true, "ok");
  expect(heard).not.toHaveBeenCalled();
  expect(reminded).not.toHaveBeenCalled();
  replay(user);
  expect(heard.mock.calls).toEqual([["i2"]]);
  expect(run.say("second reminder", INTERNAL)).toBe(true);
  run.say("next", "i3");
  replay("second reminder");
  replay("second reminder");
  replay("first reminder");
  expect(reminded.mock.calls).toEqual([[true], [true]]);
  expect(heard).toHaveBeenCalledOnce();
  replay([{ type: "text", text: "next" }]);
  expect(heard.mock.calls).toEqual([["i2"], ["i3"]]);
  run.stop();
});

it("Codex 单独回报提醒拒收和重试结果，不确认或阻塞用户插话", async () => {
  const { run, heard, reminded, line, later } = fake("codex");
  await new Promise(resolve => setImmediate(resolve));
  expect(run.say("first", INTERNAL)).toBe(true);
  run.say("user", "i2");
  expect(reminded).not.toHaveBeenCalled();
  line({ id: later[0], error: { message: "rejected" } });
  await Promise.resolve();
  expect(reminded.mock.calls).toEqual([[false]]);
  expect(run.say("again", INTERNAL)).toBe(true);
  line({ id: later[2], result: {} });
  await Promise.resolve();
  expect(reminded.mock.calls).toEqual([[false], [true]]);
  expect(heard).not.toHaveBeenCalled();
  line({ id: later[1], result: {} });
  await Promise.resolve();
  expect(heard.mock.calls).toEqual([["i2"]]);
  line({ method: "turn/completed", params: { turn: { id: "current", status: "completed" } } });
});

function claude() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const f = fake("claude");
  const replay = (text: string, uuid: string) => f.line({
    type: "user", session_id: "s", uuid, isReplay: true, parent_tool_use_id: null,
    message: { role: "user", content: [{ type: "text", text }] },
  });
  const result = () => f.line({ type: "result", session_id: "s", subtype: "success", is_error: false });
  replay("test", "initial");
  return { ...f, replay, result };
}

it("Claude 相同文字的两次插话各需自己的回显，未匹配的 UUID 不占位", async () => {
  const f = claude();
  f.run.say("again", "i1");
  f.run.say("again", "i2");
  f.replay("again", "first");
  f.replay("again", "first");
  expect(f.heard.mock.calls).toEqual([["i1"]]);
  f.replay("unrelated", "second");
  f.replay("again", "second");
  expect(f.heard.mock.calls).toEqual([["i1"], ["i2"]]);
  f.result();
  expect(f.end).toHaveBeenCalledOnce();
  f.close(0);
  expect(await f.run.done).toEqual({ ok: true });
});

it.each([true, false])("Claude 先出结果，迟到回显=%s，都能关输入且不虚报回执", async late => {
  const f = claude();
  f.run.say("more", "i1");
  f.result();
  expect(f.end).not.toHaveBeenCalled();
  if (late) f.replay("more", "late");
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.heard.mock.calls).toEqual(late ? [["i1"]] : []);
  expect(f.end).toHaveBeenCalledOnce();
  expect(f.kill).not.toHaveBeenCalled();
  expect(f.run.say("later", "i2")).toBe(false);
  f.close(0);
  expect(await f.run.done).toEqual({ ok: true });
});

it("Claude 结果后已开始继续处理插话，不能被上一轮计时器关掉输入", async () => {
  const f = claude();
  f.run.say("more", "i1");
  f.result();
  f.replay("more", "first");
  f.line({ type: "stream_event", event: { type: "message_start", message: { id: "m2", role: "assistant" } } });
  await vi.advanceTimersByTimeAsync(2000);
  expect(f.end).not.toHaveBeenCalled();
  expect(f.run.say("another", "i2")).toBe(true);
  f.replay("another", "second");
  f.line({ type: "assistant", message: { id: "m2", content: [{ type: "text", text: "done" }] } });
  f.result();
  expect(f.end).toHaveBeenCalledOnce();
  expect(f.heard.mock.calls).toEqual([["i1"], ["i2"]]);
  f.close(0);
  expect(await f.run.done).toEqual({ ok: true });
});

it.each(["stop", "error", "incomplete"])("Claude 第一份结果不能盖掉后续中断 %s", async mode => {
  const f = claude();
  f.run.say("more", "i1");
  f.result();
  if (mode === "stop") f.run.stop();
  else {
    f.replay("more", "second");
    if (mode === "incomplete") f.line({ type: "assistant", message: { id: "m2", content: [] } });
    f.close(mode === "error" ? 1 : 0);
  }
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.end).not.toHaveBeenCalled();
  expect(await f.run.done).toMatchObject(mode === "stop" ? { ok: false, stopped: true } : { ok: false, why: "error" });
});

it("Claude 只剩内部提醒未回显时立即关输入", async () => {
  const f = claude();
  f.run.say("note", INTERNAL);
  f.result();
  expect(f.end).toHaveBeenCalledOnce();
  f.close(0);
  expect(await f.run.done).toEqual({ ok: true });
});

async function codex() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const f = fake("codex");
  await new Promise(resolve => setImmediate(resolve));
  const complete = () => f.line({ method: "turn/completed", params: { threadId: "t", turn: { id: "current", status: "completed" } } });
  const ack = (i: number) => f.line({ id: f.later[i], result: { turnId: "current" } });
  return { ...f, complete, ack };
}

it("Codex 完成后接收乱序用户回执，重复、拒收和内部提醒不认领插话", async () => {
  const f = await codex();
  f.run.say("first", "i1");
  f.run.say("note", INTERNAL);
  f.run.say("second", "i2");
  f.complete();
  expect(f.run.say("next", "i3")).toBe(false);
  f.ack(2);
  f.ack(2);
  expect(f.kill).not.toHaveBeenCalled();
  f.line({ id: f.later[0], error: { code: -32600, message: "no active turn" } });
  expect(await f.run.done).toEqual({ ok: true });
  expect(f.heard.mock.calls).toEqual([["i2"]]);
  expect(f.kill).toHaveBeenCalledOnce();
});

it.each(["timeout", "stop", "internal"])("Codex 结束时只有限等待在途用户回执 %s", async mode => {
  const f = await codex();
  f.run.say("one", mode === "internal" ? INTERNAL : "i1");
  f.complete();
  if (mode === "stop") f.run.stop();
  if (mode === "timeout") {
    expect(f.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
  }
  expect(f.kill).toHaveBeenCalledOnce();
  await f.run.done;
  f.ack(0);
  expect(f.heard).not.toHaveBeenCalled();
});
