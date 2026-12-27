import { expect, it, vi } from "vitest";
import { runClaude } from "./claude";
import { runCodex } from "./codex";
import { start, type Proc } from "./proc";
import type { RunOpts } from "./types";

vi.mock("./proc", () => ({ start: vi.fn() }));
const plug = { server: "test", command: "fake", args: [], env: {}, close() {} };
function fake(harness: "claude" | "codex") {
  const accepted = vi.fn(), heard = vi.fn();
  let line!: Parameters<typeof start>[2]["line"];
  const later: number[] = [];
  vi.mocked(start).mockImplementationOnce((_bin, _args, o) => {
    line = o.line;
    return {
      child: { exitCode: null, stdin: { writableEnded: false } },
      kill() { if (harness === "claude") o.close(0); }, stderr: () => "",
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
    on: { session() {}, accepted, heard } as unknown as RunOpts["on"],
  };
  const run = harness === "claude" ? runClaude(opts, plug) : runCodex(opts, plug);
  return { run, accepted, heard, line, later };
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
