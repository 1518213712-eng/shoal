import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { runAcp, geminiFlavor } from "./acp";
import { claudeReader, runClaude } from "./claude";
import { processFailure, start } from "./proc";
import { runCodex } from "./codex";
import type { RunOpts } from "./types";

it("进程的明确原因优先，日志里的状态码不能触发误判", () => {
  const log = "2026-01-01T00:00:00Z ERROR network: thread 401";
  expect(processFailure("Codex", 1, undefined, log).why).toBe("error");
  expect(processFailure("Codex", 1, undefined, log + "\nrate limit reached").why).toBe("quota");
  expect(processFailure("Codex", 1, undefined, log, "not logged in").why).toBe("login");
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
