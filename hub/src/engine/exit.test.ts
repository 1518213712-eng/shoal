import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { runAcp, geminiFlavor } from "./acp";
import { runClaude } from "./claude";
import { processFailure } from "./proc";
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
