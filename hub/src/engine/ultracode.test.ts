import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canUltracode } from "../../../product/speed";
import type { Member } from "../../../product/contract";
import { approveClaude, claudeArgs, claudeReader, runClaude } from "./claude";
import { cardOf, stepOf } from "./text";
import type { AskReq, RunOpts } from "./types";

const SCRIPT = `export const meta = {
  name: 'audit-routes',
  description: 'Audit every route, then verify',
  phases: [{ title: 'Scan' }],
}
return await agent('List routes')`;

const args = (o: Partial<RunOpts>, own?: string[]) => claudeArgs({ cwd: os.tmpdir(), mode: "ask", lean: true, effort: "high", system: "", launch: { harness: "claude", bin: "fixture", env: {}, args: own, close() {} }, tools: [], ...o } as RunOpts, "local", "shoal");
const after = (list: string[], flag: string) => list[list.indexOf(flag) + 1];

it("只有本机直连的 Claude 订阅、而且模型支持 xhigh 才能开", () => {
  const m = { kind: "sub", harness: "claude", models: [{ id: "opus", efforts: ["high", "xhigh"] }, { id: "old", efforts: ["high", "max"] }, { id: "haiku" }] } as unknown as Member;
  expect(canUltracode(m, "opus")).toBe(true);
  expect(canUltracode(m, "old")).toBe(false);
  expect(canUltracode(m, "haiku")).toBe(false);
  expect(canUltracode({ ...m, kind: "api" }, "opus")).toBe(false);
  expect(canUltracode({ ...m, harness: "codex" }, "opus")).toBe(false);
});

describe("命令行参数", () => {
  it.each([true, false])("精简模式 %s：开着才给工作流工具，和快速模式写在同一份设置里", lean => {
    const on = args({ lean, fast: false, ultracode: true }), off = args({ lean, fast: false, ultracode: false });
    expect(on.filter(x => x === "--settings")).toHaveLength(1);
    expect(JSON.parse(after(on, "--settings")!)).toEqual({ fastMode: false, ultracode: true, enableWorkflows: true });
    // 关着也要明说：用户在 Claude 自己的设置里可能常开着
    expect(JSON.parse(after(off, "--settings")!)).toEqual({ fastMode: false, ultracode: false });
    const flag = lean ? "--tools" : "--disallowedTools", has = (l: string[]) => after(l, flag)!.split(",").includes("Workflow");
    expect([has(on), has(off)]).toEqual(lean ? [true, false] : [false, true]);
    // 强度照用户选的，不跟着变
    expect(after(on, "--effort")).toBe("high");
  });
  it("不归我们管的成员（API）不写设置，工作流照样不给", () => {
    const l = args({ lean: false });
    expect(l).not.toContain("--settings");
    expect(after(l, "--disallowedTools")).toContain("Workflow");
  });
  it("自带的设置对不上就不发", () => {
    expect(() => args({ ultracode: true }, ["--settings", "{}"])).toThrow();
  });
});

describe("后台工作流", () => {
  const spy = () => {
    const log: unknown[][] = [], push = (k: string) => (...a: unknown[]) => void log.push([k, ...a]);
    const on = { session() {}, text: push("text"), think() {}, pause() {}, step: push("step"), progress: push("progress"), stepEnd: push("end"), tokens: vi.fn(), context() {}, heard: vi.fn(), notice: push("notice") };
    return { log, on: on as unknown as RunOpts["on"] & { tokens: ReturnType<typeof vi.fn>; heard: ReturnType<typeof vi.fn> } };
  };
  const use = (id = "w1") => ({ type: "assistant", message: { id: "m1", usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: "tool_use", id, name: "Workflow", input: { script: SCRIPT } }] } });
  const launched = (more = {}, id = "w1") => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "Running in background" }] }, tool_use_result: { status: "async_launched", taskId: "t1", ...more } });
  const model = (input: number, out: number) => ({ inputTokens: input, outputTokens: out, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 });

  it("那一步从发起一直开到做完，进度写在同一行，子 agent 的用量也算进来", () => {
    const { log, on } = spy(), done = vi.fn(), r = claudeReader({ cwd: os.tmpdir(), ultracode: true, on }, "shoal", done);
    r.line({ type: "system", subtype: "init", session_id: "s", tools: ["Read", "Workflow"] });
    r.line(use());
    r.line({ type: "system", subtype: "task_started", task_id: "t1", tool_use_id: "w1", task_type: "local_workflow", description: "audit" });
    r.line(launched());
    r.line({ type: "result", subtype: "success", usage: { input_tokens: 10, output_tokens: 5 }, modelUsage: { a: model(10, 5) } });
    // 主对话先说完了，工作流还没完：不能当这一步做完，也不能当它断了
    expect(log.filter(x => x[0] === "end")).toEqual([]);
    expect(r.end().open).toEqual(["w1"]);
    r.line({ type: "system", subtype: "task_progress", task_id: "t1", description: "Scan: a.ts", usage: { total_tokens: 128000, tool_uses: 12, duration_ms: 1 } });
    r.line({ type: "system", subtype: "task_progress", task_id: "t1", description: "Scan: b.ts", usage: { total_tokens: 129000, tool_uses: 13, duration_ms: 2 } });
    r.line({ type: "system", subtype: "task_notification", task_id: "t1", tool_use_id: "w1", status: "completed", summary: "3 routes" });
    r.line({ type: "user", isReplay: true, message: { content: "<task-notification>done</task-notification>" } });
    r.line({ type: "assistant", message: { id: "m2", usage: { input_tokens: 20, output_tokens: 7 }, content: [{ type: "text", text: "查完了" }] } });
    r.line({ type: "result", subtype: "success", usage: { input_tokens: 20, output_tokens: 7 }, modelUsage: { a: model(30, 12), b: model(1000, 200) } });
    expect(log).toEqual([
      ["step", "w1", "tool", "工作流：audit-routes", undefined],
      ["progress", "w1", "工作流：audit-routes · 用了 12 次工具 · 12.8 万 token · Scan: a.ts"],
      ["end", "w1", true, "3 routes"],
      ["text", "查完了"],
    ]);
    expect(on.tokens).toHaveBeenLastCalledWith({ in: 1030, read: 0, write: 0, out: 212 });
    expect(done).toHaveBeenCalledTimes(2);
    expect(on.heard).not.toHaveBeenCalled();
    expect(r.end()).toMatchObject({ finished: true, error: "", open: [] });
  });

  it("接着旧会话时，不把以前花的算进这一轮", () => {
    const { on } = spy(), r = claudeReader({ cwd: os.tmpdir(), ultracode: true, session: "old", on }, "shoal", () => {});
    r.line(use()); r.line(launched());
    r.line({ type: "result", subtype: "success", usage: { input_tokens: 10, output_tokens: 5 }, modelUsage: { a: model(900010, 5005) } });
    expect(on.tokens).toHaveBeenLastCalledWith({ in: 10, read: 0, write: 0, out: 5 });
    r.line({ type: "system", subtype: "task_notification", task_id: "t1", tool_use_id: "w1", status: "completed", summary: "" });
    r.line({ type: "result", subtype: "success", usage: { input_tokens: 0, output_tokens: 0 }, modelUsage: { a: model(900010, 5005), b: model(300, 40) } });
    expect(on.tokens).toHaveBeenLastCalledWith({ in: 310, read: 0, write: 0, out: 45 });
  });

  it.each([
    ["脚本有语法错", launched({ error: "SyntaxError" }), false],
    ["不许开", { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "w1", is_error: true, content: "denied" }] } }, false],
    ["交给云端跑", launched({ status: "remote_launched" }), true],
  ])("%s：当场就收尾", (_, line, ok) => {
    const { log, on } = spy(), r = claudeReader({ cwd: os.tmpdir(), ultracode: true, on }, "shoal", () => {});
    r.line(use()); r.line(line);
    expect(log.at(-1)!.slice(0, 3)).toEqual(["end", "w1", ok]);
    expect(r.end().open).toEqual([]);
  });

  it("没有工作流工具时说一次没生效，关着时不说", () => {
    for (const [ultracode, want] of [[true, 1], [false, 0]] as const) {
      const { log, on } = spy(), r = claudeReader({ cwd: os.tmpdir(), ultracode, on }, "shoal", () => {});
      for (let i = 0; i < 2; i++) r.line({ type: "system", subtype: "init", session_id: "s", tools: ["Read"] });
      expect(log.filter(x => x[0] === "notice")).toHaveLength(want);
    }
  });
});

describe("批准卡", () => {
  it("脚本原样摊开，名字和说明拎出来，别的参数一样不少", async () => {
    const input = { script: SCRIPT, args: ["src/a.ts"], resumeFromRunId: "wf_1" };
    const card = cardOf("Workflow", input, "/work");
    expect(card).toMatchObject({ kind: "tool", title: "工作流：audit-routes", why: "Audit every route, then verify", detail: SCRIPT });
    expect(card.extra).toContain("src/a.ts"); expect(card.extra).toContain("wf_1");
    expect(stepOf("Workflow", { name: "deep-research" }, "/work").what).toBe("工作流：deep-research");
    expect(stepOf("Workflow", {}, "/work").what).toBe("工作流");
    let asked: AskReq | undefined;
    const reply = await approveClaude({ tool_name: "Workflow", input }, { cwd: "/work", on: { ask: async (q: AskReq) => { asked = q; return { ok: true }; } } as unknown as RunOpts["on"] });
    expect(asked).toMatchObject({ flow: true, title: "工作流：audit-routes" });
    expect(JSON.parse(reply)).toEqual({ behavior: "allow", updatedInput: input });
  });
});

describe("真起一个进程", () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "ultra-unit-")); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  // 照官方写的 -p 行为：第一条 result 之后关掉输入，进程不退，等工作流做完再说一轮
  const run = async (ultracode: boolean) => {
    const bin = path.join(dir, "cli.stub"), steps: unknown[][] = [];
    fs.writeFileSync(bin, `#!/usr/bin/env node
const out = x => console.log(JSON.stringify(x));
let ended = false;
process.stdin.on("end", () => { ended = true; });
require("node:readline").createInterface({ input: process.stdin }).once("line", () => {
  out({ type: "system", subtype: "init", session_id: "s", tools: ["Workflow"] });
  out({ type: "assistant", message: { id: "a", content: [{ type: "tool_use", id: "w", name: "Workflow", input: { name: "review" } }] } });
  out({ type: "system", subtype: "task_started", task_id: "t", tool_use_id: "w", workflow_name: "review" });
  out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "w", content: "ok" }] }, tool_use_result: { status: "async_launched", taskId: "t" } });
  out({ type: "result", subtype: "success" });
  const wait = setInterval(() => {
    if (!ended) return;
    clearInterval(wait);
    out({ type: "system", subtype: "task_notification", task_id: "t", tool_use_id: "w", status: "completed", summary: "cap " + process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS });
    out({ type: "assistant", message: { id: "b", content: [{ type: "text", text: "done" }] } });
    out({ type: "result", subtype: "success" });
  }, 20);
});
`, { mode: 0o700 });
    const on = { session() {}, text: (d: string) => steps.push(["text", d]), think() {}, pause() {}, step: (...a: unknown[]) => steps.push(["step", ...a.slice(0, 3)]), stepEnd: (...a: unknown[]) => steps.push(["end", ...a]), tokens() {}, context() {}, heard() {}, notice: (s: string) => steps.push(["notice", s]) };
    const env = { ...process.env, HOME: dir, PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` } as Record<string, string>;
    delete env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
    const end = await runClaude({ cwd: dir, name: "Claude", prompt: "查一遍", system: "", mode: "ask", lean: true, ultracode, tools: [], on, launch: { harness: "claude", bin, env, close() {} } } as unknown as RunOpts,
      { server: "shoal", command: "none", args: [], env: {}, close() {} }).done;
    return { end, steps };
  };
  it("先说完、后做完的工作流等得到结果，不受十分钟的上限", async () => {
    const { end, steps } = await run(true);
    expect(end).toEqual({ ok: true });
    expect(steps).toEqual([["step", "w", "tool", "工作流：review"], ["end", "w", true, "cap 0"], ["text", "done"]]);
  });
  it("关着时不改它自己的等待上限", async () => {
    expect((await run(false)).steps[1]).toEqual(["end", "w", true, "cap undefined"]);
  });
});
