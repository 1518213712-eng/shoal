import { expect, it, vi } from "vitest";
import { runAcp, type AcpFlavor } from "./acp";
import { start, type Proc } from "./proc";
import type { RunEvents } from "./types";

vi.mock("./proc", () => ({ start: vi.fn() }));

const events = (): RunEvents => ({
  session() {}, notice() {}, text() {}, think() {}, pause() {}, step() {}, stepEnd() {}, tokens() {}, context() {}, heard() {},
  ask: async () => ({ ok: false }), call: async () => "",
});

function fakeProc(modes: string[], failMode = false, current = "default") {
  const methods: string[] = [];
  const proc: Proc = {
    child: {} as Proc["child"],
    stderr: () => "",
    kill() {},
    send(message: any) {
      methods.push(message.method);
      const line = (result: unknown) => queueMicrotask(() => options!.line({ jsonrpc: "2.0", id: message.id, result }));
      const error = (text: string) => queueMicrotask(() => options!.line({ jsonrpc: "2.0", id: message.id, error: { code: -1, message: text } }));
      if (message.method === "initialize") line({ protocolVersion: 1 });
      else if (message.method === "session/new" || message.method === "session/load") line({ sessionId: "s1", modes: { currentModeId: current, availableModes: modes.map(id => ({ id })) } });
      else if (message.method === "session/set_mode" && failMode) error("mode unavailable");
      else if (message.method === "session/set_mode") line({});
      else if (message.method === "session/prompt") line({ stopReason: "end_turn" });
    },
  };
  let options: { line(v: Record<string, any>): void } | undefined;
  vi.mocked(start).mockImplementationOnce((_bin, _args, o) => { options = o; return proc; });
  return methods;
}

const launch = { harness: "grok", bin: "fake", env: {}, close() {} } as any;
const plug = { server: "pool_test", command: "fake", args: [], env: {}, close() {} };
const base = { launch, name: "Grok", cwd: "/tmp", prompt: "do it", system: "system", mode: "plan", lean: true, tools: [], on: events() } as any;

it("fixed ACP 切换计划模式失败时停止，不发送提示词", async () => {
  const methods = fakeProc(["plan", "default"], true);
  const run = runAcp(base, plug, { own: () => false }, { name: "Grok", fixed: true, args: [] } satisfies AcpFlavor);
  const done = await run.done;
  expect(done.ok).toBe(false);
  expect(done.error).toContain("Grok");
  expect(methods).not.toContain("session/prompt");
});

it("没有计划档的命令行退回每次都问，只读的活仍能派给它", async () => {
  const methods = fakeProc(["default"]);
  const done = await runAcp({ ...base, name: "Kimi" }, plug, { own: () => false }, { name: "Kimi", args: [], ask: { via: "mode", value: "default" } } satisfies AcpFlavor).done;
  expect(done.ok).toBe(true);
  expect(methods).toContain("session/prompt");
});

it("续上的会话已经在计划档时不改成别的档", async () => {
  const methods = fakeProc(["plan", "default"], false, "plan");
  const done = await runAcp({ ...base, session: "s1" }, plug, { own: () => false }, { name: "Grok", fixed: true, args: [] } satisfies AcpFlavor).done;
  expect(done.ok).toBe(true);
  expect(methods).not.toContain("session/set_mode");
});

it("ACP 只在 session/prompt 回包时确认本批，运行时不接插话", async () => {
  fakeProc(["plan"], false, "plan");
  const accepted = vi.fn(), heard = vi.fn();
  const run = runAcp({ ...base, on: { ...events(), accepted, heard } }, plug, { own: () => false }, { name: "Grok", fixed: true, args: [] });
  expect(run.say("test", "id")).toBe(false);
  expect(accepted).not.toHaveBeenCalled();
  expect((await run.done).ok).toBe(true);
  expect(accepted).toHaveBeenCalledTimes(1);
  expect(heard).not.toHaveBeenCalled();
});
