import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { claudeReader, runClaude } from "./claude";
import { codexArgs } from "./codex";
import type { RunEvents, RunOpts } from "./types";

const plug = { server: "test", command: "fake", args: [], env: {}, close() {} };
const keys = ["BASH_MAX_OUTPUT_LENGTH", "CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS", "MAX_MCP_OUTPUT_TOKENS"];

it.each([
  [[], ["6000", "8000", "8000"]],
  [["12000", "25000", "40000"], ["6000", "8000", "8000"]],
  [["3000", "4096", "2000"], ["3000", "4096", "2000"]],
  [["bad", "-1", "1.5"], ["6000", "8000", "8000"]],
])("Claude 子进程的命令、文件和 MCP 预算，原值 %j", async (values, expected) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shoal-budget-")), bin = path.join(dir, "fake");
  try {
    const keep = { CLAUDE_CODE_MAX_OUTPUT_TOKENS: "8192", CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "76", MAX_THINKING_TOKENS: "5000" };
    const env = { HOME: dir, SHARK_HOME: dir, ...keep, ...Object.fromEntries(values.map((v, i) => [keys[i], v])) };
    const original = { ...env };
    fs.writeFileSync(bin, `#!${process.execPath}
process.stdin.once("data", () => {
  const keys = ${JSON.stringify([...keys, ...Object.keys(keep)])};
  require("node:fs").writeFileSync("limits", JSON.stringify(keys.map(k => process.env[k])));
  console.log(JSON.stringify({ type: "result", subtype: "success" }));
});
`, { mode: 0o700 });
    const run = runClaude({
      cwd: dir, name: "test", mode: "ask", lean: true, prompt: "test", system: "", tools: [],
      launch: { harness: "claude", bin, env, close() {} }, on: {} as RunEvents,
    }, plug);
    expect(await run.done).toEqual({ ok: true });
    expect(JSON.parse(fs.readFileSync(path.join(dir, "limits"), "utf8"))).toEqual([...expected, ...Object.values(keep)]);
    expect(env).toEqual(original);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

it("Codex 不覆盖未知配置和启动时已指定的低限额", () => {
  for (const args of [[], ["-c", "tool_output_token_limit=1024"]]) {
    const launch: RunOpts["launch"] = { harness: "codex", bin: "fake", env: {}, args, close() {} };
    const actual = codexArgs({ lean: true, tools: [], launch }, plug);
    expect(actual.filter(x => x.startsWith("tool_output_token_limit="))).toEqual(args.slice(1));
  }
});

function replay() {
  const context = vi.fn(), tokens = vi.fn(), compact = vi.fn();
  const { line } = claudeReader({ cwd: os.tmpdir(), on: { context, tokens, compact, text() {} } as unknown as RunEvents }, "test", () => {});
  const event = (event: object) => line({ type: "stream_event", event });
  const start = (id: string, usage?: object, model?: string) => event({ type: "message_start", message: { id, usage, model } });
  const delta = (output_tokens: number) => event({ type: "message_delta", usage: { output_tokens } });
  const block = (id: string, usage?: object, model?: string) => line({ type: "assistant", message: { id, usage, model } });
  return { line, event, start, delta, block, context, tokens, compact };
}

it("纯输出分片沿用本条输入和缓存，完整块、最终用量及重放不重复上报", () => {
  const { line, start, delta, block, context, tokens } = replay();
  const input = { input_tokens: 10, cache_read_input_tokens: 20, cache_creation_input_tokens: 30 };
  start("a", input);
  for (const n of [2, 6, 2, 6]) delta(n);
  block("a", { output_tokens: 8 });
  const usage = { ...input, output_tokens: 8 };
  block("a", usage);
  line({ type: "result", usage });
  expect(context.mock.calls).toEqual([[60], [62], [66], [68]]);
  expect(tokens).toHaveBeenCalledTimes(4);
  expect(tokens).toHaveBeenLastCalledWith({ in: 10, read: 20, write: 30, out: 8 });
});

it("只将已知输入的最新消息作为上下文，晚到的旧块仍可补账", () => {
  const { start, delta, event, block, line, context, tokens } = replay();
  start("a", { input_tokens: 400 });
  start("b");
  delta(5);
  block("b", { cache_read_input_tokens: 500 });
  block("a", { input_tokens: 401, output_tokens: 10 });
  event({ type: "message_delta", message_id: "a", usage: { output_tokens: 15 } });
  delta(7);
  line({ type: "result", usage: { input_tokens: 901, output_tokens: 22 } });
  expect(context.mock.calls).toEqual([[400], [505], [507]]);
  expect(tokens).toHaveBeenCalledWith({ in: 401, read: 500, write: 0, out: 22 });
});

it("逐字文本、重复用量和已结束的流不触发额外统计", () => {
  const { event, start, delta, context, tokens } = replay();
  start("a", { input_tokens: 10 });
  for (let i = 0; i < 500; i++) {
    event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "x" } });
    delta(2);
  }
  event({ type: "message_stop" });
  delta(100);
  expect(context.mock.calls).toEqual([[10], [12]]);
  expect(tokens).toHaveBeenCalledTimes(2);
});

it("压缩后旧消息及其重放不能覆盖新读数或主模型", () => {
  const { start, delta, block, line, context, compact } = replay();
  start("old", { input_tokens: 180000 }, "large");
  line({ type: "system", subtype: "compact_boundary", compact_metadata: { pre_tokens: 180000 } });
  delta(7);
  block("old", { input_tokens: 180000, output_tokens: 10 }, "large");
  start("new", { input_tokens: 3000 }, "small");
  delta(12);
  start("old", { input_tokens: 180001 }, "large");
  delta(30);
  line({ type: "result", modelUsage: { large: { contextWindow: 1000000 }, small: { contextWindow: 200000 } } });
  expect(compact).toHaveBeenCalledWith(180000);
  expect(context.mock.calls).toEqual([[180000], [3000], [3012], [-1, 200000]]);
});

it("从主回复完整块匹配窗口，子任务和整轮累计不参与上下文", () => {
  const { block, line, context } = replay();
  block("a", { input_tokens: 10 }, "first");
  block("b", { input_tokens: 20 }, "main");
  line({ type: "assistant", parent_tool_use_id: "tool", message: { model: "first", id: "child", usage: { input_tokens: 500 } } });
  line({ type: "result", usage: { input_tokens: 1000 }, modelUsage: { first: { contextWindow: 111 }, main: { contextWindow: 222 } } });
  expect(context.mock.calls).toEqual([[10], [20], [-1, 222]]);
});

it("模型不明时仅接受唯一窗口，明确不匹配时不猜", () => {
  const { line, block, context } = replay();
  const one = { x: { contextWindow: 200000 } };
  line({ type: "result", modelUsage: one });
  block("a", { output_tokens: 3 });
  line({ type: "result", modelUsage: { ...one, y: { contextWindow: 1000000 } } });
  block("b", {}, "missing");
  line({ type: "result", modelUsage: one });
  expect(context.mock.calls).toEqual([[-1, 200000]]);
});

it("无效读数、窗口和溢出不污染后续事件", () => {
  const { block, line, start, delta, tokens, context } = replay();
  start("a", { input_tokens: 10 }, "main");
  const invalid = [0, -2, 1.5, NaN, Infinity, 2 ** 53, "8000"];
  for (const n of invalid) block("a", { output_tokens: n });
  delta(Number.MAX_SAFE_INTEGER);
  delta(3);
  for (const n of invalid) line({ type: "result", usage: { input_tokens: n }, modelUsage: { main: { contextWindow: n } } });
  expect(context.mock.calls).toEqual([[10], [13]]);
  expect(tokens).toHaveBeenLastCalledWith({ in: 10, read: 0, write: 0, out: 3 });
});

it("完整回复更正输入与缓存分类，总量和上下文都只计一次", () => {
  const { line, event, delta, context, tokens } = replay();
  const message = { type: "message", id: "msg_1", model: "main", role: "assistant", content: [] };
  const original = { input_tokens: 100, cache_read_input_tokens: 20, cache_creation_input_tokens: 0, output_tokens: 1 };
  const usage = { ...original, input_tokens: 80, cache_read_input_tokens: 40, output_tokens: 15 };
  const first = { type: "message_start", message: { ...message, usage: original } };
  const full = { type: "assistant", parent_tool_use_id: null, message: { ...message, stop_reason: "end_turn", usage } };
  event(first);
  delta(15);
  line(full);
  line(full);
  event(first);
  event({ type: "message_start", message: { ...message, usage: { input_tokens: 100 } } });
  delta(2);
  line({ type: "result", subtype: "success", usage });
  expect(tokens.mock.calls).toEqual([
    [{ in: 100, read: 20, write: 0, out: 1 }],
    [{ in: 100, read: 20, write: 0, out: 15 }],
    [{ in: 80, read: 40, write: 0, out: 15 }],
  ]);
  expect(context.mock.calls).toEqual([[121], [135]]);
});

it("压缩前的完整块迟到仍可更正缓存分类，旧流不能改写主消息上下文", () => {
  const { start, line, block, event, tokens, context } = replay();
  start("old", { input_tokens: 100, cache_read_input_tokens: 20 }, "old-model");
  line({ type: "system", subtype: "compact_boundary", compact_metadata: { pre_tokens: 120 } });
  start("new", { input_tokens: 12, output_tokens: 1 }, "main");
  const usage = { input_tokens: 80, cache_read_input_tokens: 40, output_tokens: 15 };
  block("old", usage, "old-model");
  block("old", usage, "old-model");
  event({ type: "message_delta", message_id: "old", usage: { output_tokens: 1 } });
  line({ type: "result", modelUsage: { main: { contextWindow: 200000 }, "old-model": { contextWindow: 1000000 } } });
  expect(tokens).toHaveBeenLastCalledWith({ in: 92, read: 40, write: 0, out: 16 });
  expect(context.mock.calls).toEqual([[120], [13], [-1, 200000]]);
});
