import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { runAcp, geminiFlavor } from "./acp";
import { claudeReader, runClaude } from "./claude";
import { processFailure, start } from "./proc";
import { sessionGone } from "./text";
import { runCodex } from "./codex";
import type { RunOpts } from "./types";

it("进程的明确原因优先，日志里的状态码不能触发误判", () => {
  const log = "2026-01-01T00:00:00Z ERROR network: thread 401";
  expect(processFailure("Codex", 1, undefined, log).why).toBe("error");
  expect(processFailure("Codex", 1, undefined, log + "\nrate limit reached").why).toBe("quota");
  expect(processFailure("Codex", 1, undefined, log, "not logged in").why).toBe("login");
});

it("起不了新进程单独算一类，不当成会话坏了", () => {
  for (const error of ["spawn /Applications/群游.app/sp-own EAGAIN", "zsh: fork failed: resource temporarily unavailable",
    "Error: MCP tool mcp__pool_f5a2c112__approve (passed via --permission-prompt-tool) not found. Available MCP tools: none"])
    for (const args of [["", error], [error, undefined]] as const)
      expect(processFailure("Claude", 1, undefined, args[0], args[1])).toMatchObject({ why: "net", crowded: true });
  expect(processFailure("Claude", 1, undefined, "read EAGAIN")).not.toHaveProperty("crowded");
});
it("只有明说会话没了的才算，Codex 平时的日志不算", () => {
  for (const error of ["Claude: No conversation found with session ID: x", "no rollout found for thread id x", "thread not found: x", "Session x does not exist", "no session"])
    expect(sessionGone({ error })).toBe(true);
  expect(sessionGone({ error: "Claude 意外退出（1）", detail: "No conversation found with session ID: x" })).toBe(true);
  expect(sessionGone({ error: "Codex 意外退出（1）", detail: message })).toBe(false);
  expect(sessionGone({ error: "API Error: 400" })).toBe(false);
});
it("进程卡住强杀也不退时，十秒后先结算，对话能接着用", async () => {
  let closed = 0;
  const p = start("/bin/sleep", ["60"], { cwd: "/", env: {}, line() {}, close: () => closed++ });
  const strike = p.child.kill.bind(p.child), kill = vi.spyOn(process, "kill").mockReturnValue(true);
  p.child.kill = vi.fn(() => true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    p.kill();
    await vi.advanceTimersByTimeAsync(9900);
    expect(closed).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(closed).toBe(1);
    expect(p.child.kill).toHaveBeenLastCalledWith("SIGKILL");
  } finally {
    vi.useRealTimers(); kill.mockRestore();
    const gone = new Promise(r => p.child.once("close", r));
    strike("SIGKILL"); await gone;
  }
  expect(closed).toBe(1);
});

const message = "failed to record rollout items: thread 401 not found";
for (const harness of ["claude", "codex", "gemini"] as const) {
  it.each(["signal", "exit", "stop"])("%s 时 " + harness + " 把带颜色的日志和原因分开", async mode => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "exit-"));
    try {
      const bin = path.join(cwd, "fake");
      fs.writeFileSync(bin, `#!/bin/sh
echo "$TEST_TOKEN" >&2
printf '\\033[31m${message}\\033[0m\\n' >&2
${mode === "signal" ? "kill -TERM $$" : mode === "stop" ? "exec /bin/sleep 5" : "exit 7"}`, { mode: 0o700 });
      const plug = { server: "test", args: [], env: {}, command: "fake", close() {} };
      const o: RunOpts = {
        launch: { harness, bin, env: { HOME: cwd, TEST_TOKEN: "private-marker" }, close() {}, lastError: () => mode === "signal" ? "unauthorized" : undefined },
        cwd, name: "Test", prompt: "test", tools: [], system: "", mode: "ask", lean: false, on: {} as RunOpts["on"],
      };
      const run = harness === "claude" ? runClaude(o, plug) : harness === "codex" ? runCodex(o, plug)
        : runAcp(o, plug, { own: () => false }, geminiFlavor);
      if (mode === "stop") run.stop();
      const end = await run.done;
      if (mode === "stop") expect(end).toMatchObject({ stopped: true, why: "you" });
      else expect(end).toMatchObject({ ok: false, why: "error", detail: "[redacted]\n" + message,
        error: mode === "signal" ? "Test 的进程被外部结束了" : "Test 意外退出（7）" });
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });
}

it("显式错误也剔除带颜色和时间戳的内部日志", () => {
  const log = "\x1b[31m2026-01-01T00:00:00Z ERROR codex_core::stream: network 401\x1b[0m";
  const failure = processFailure("Codex", 1, undefined, "", log);
  expect(failure.why).toBe("error");
  expect(failure.error).not.toMatch(/ERROR|401|codex_core/);
});

it("标准错误和非 JSON 输出都算动静", async () => {
  let beats = 0;
  await new Promise<void>(resolve => start("/bin/sh", ["-c", "echo loading; echo pending >&2"], {
    cwd: os.tmpdir(), env: {}, activity: () => beats++, line() {}, close: () => resolve(),
  }));
  expect(beats).toBeGreaterThanOrEqual(2);
});

it("Claude 通知第几次重试和下次等待时间，保留合成的登录错误", () => {
  const calls: number[][] = [];
  const reader = claudeReader({ cwd: os.tmpdir(), on: {
    retry: (...args: number[]) => calls.push(args), tokens() {},
  } as unknown as RunOpts["on"] }, "", () => {});
  reader.line({ type: "system", subtype: "api_retry", attempt: 3, max_retries: 10, retry_delay_ms: 10000 });
  expect(calls).toEqual([[3, 10, 10000]]);
  reader.line({ type: "assistant", message: { model: "<synthetic>", content: [{ type: "text", text: "not logged in" }] } });
  reader.line({ type: "result", is_error: true });
  expect(reader.end().error).toBe("not logged in");
});

it("父进程退出后独立后代占着管道也能结算和清场", async () => {
  const { drain } = await import("../own");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipes-"));
  let closed = 0;
  const p = start(process.execPath, ["-e", `
    const c = require("node:child_process").spawn(process.execPath, ["-e","setTimeout(()=>{},15000)"],
      {detached:true,stdio:["ignore","inherit","inherit"]});
    require("node:fs").writeFileSync("pid",String(c.pid));
    c.unref(); process.exit(0);
  `], { cwd, env: { HOME: cwd, SHARK_HOME: cwd }, line() {}, close() { closed++; } });
  await new Promise(resolve => p.child.once("exit", resolve));
  const pid = Number(fs.readFileSync(path.join(cwd, "pid")));
  try {
    await drain();
    expect(closed).toBe(1);
    expect(() => process.kill(pid, 0)).toThrow();
  } finally {
    try { process.kill(pid, "SIGKILL"); } catch {}
    fs.rmSync(cwd, { recursive:true, force:true });
  }
}, 20000);
