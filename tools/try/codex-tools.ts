// 用隔离目录和假厂商实测 Codex 的自定义 MCP 工具。只打印工具名、调用名和结果摘要。
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { harnessSetup } from "../../hub/src/accounts/harness";
import type { Channel } from "../../hub/src/accounts/api";
import { Relay } from "../../hub/src/accounts/relay";
import { Bridge } from "../../hub/src/engine/bridge";
import { startRun } from "../../hub/src/engine/engine";

type Json = Record<string, any>;
const key = "sk-codex-tools-fake";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shark-codex-tools-"));
const work = path.join(dir, "work");
fs.mkdirSync(work, { recursive: true });
const relay = new Relay();
let bridgePort = 0;
const bridge = new Bridge(path.join(dir, "bridge"), () => `http://127.0.0.1:${bridgePort}`);
let upstreamPort = 0;
let vendorCalls = 0;
let toolNames: string[] = [];
let called: { name: string; args: Json } | undefined;

const vendor = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    const body = JSON.parse(raw) as Json;
    vendorCalls++;
    toolNames = (body.tools ?? []).map((x: Json) => x.function?.name).filter((x: unknown): x is string => typeof x === "string");
    const hasResult = (body.messages ?? []).some((x: Json) => x.role === "tool");
    const text = hasResult ? "probe-ok" : undefined;
    const name = toolNames.find((x) => x.endsWith("__echo_probe"));
    if (!text && !name) {
      res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "custom tool was not declared" } }));
      return;
    }
    const message = text
      ? { role: "assistant", content: text }
      : { role: "assistant", content: null, tool_calls: [{ id: "probe-call", type: "function", function: { name, arguments: '{"value":"probe"}' } }] };
    const finish = text ? "stop" : "tool_calls";
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`data: ${JSON.stringify({ id: `chat-${vendorCalls}`, choices: [{ index: 0, delta: message, finish_reason: finish }], usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } })}\n\n`);
    res.end("data: [DONE]\n\n");
  });
});

const mcp = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", async () => {
    const msg = JSON.parse(raw) as Json;
    const answer = await bridge.serve(req.headers["x-shark-run"] as string | undefined, msg);
    res.writeHead(answer ? 200 : 403, { "content-type": "application/json" }).end(JSON.stringify(answer ?? {}));
  });
});

await new Promise<void>((resolve) => vendor.listen(0, "127.0.0.1", resolve));
upstreamPort = (vendor.address() as { port: number }).port;
await new Promise<void>((resolve) => mcp.listen(0, "127.0.0.1", resolve));
bridgePort = (mcp.address() as { port: number }).port;

const channel: Channel = {
  id: "codex-tools-channel", preset: "custom", name: "fake", protocol: "openai", apiKey: key, models: [],
  baseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
};
const ticket = await relay.open(channel, "fake-model");
const setup = harnessSetup({
  harness: "codex", protocol: "openai", model: "fake-model", url: ticket.url, token: ticket.token, dir,
  env: { PATH: `${path.dirname(process.execPath)}:/opt/homebrew/bin:/usr/bin:/bin`, HOME: dir },
});
let output = "";
const run = startRun({
  launch: { harness: "codex", bin: process.env.SHARK_CODEX_BIN ?? path.join(os.homedir(), ".local", "bin", "codex"), env: setup.env, args: setup.args, model: setup.model, close() {} },
  name: "codex", cwd: work, prompt: "用 echo_probe 工具，然后简短回报。", system: "完成当前任务。", effort: "low", mode: "ask", lean: true,
  tools: [{ name: "echo_probe", description: "Return a fixed probe result.", inputSchema: { type: "object", properties: { value: { type: "string" } }, required: ["value"], additionalProperties: false } }],
  on: {
    session() {}, text: (d) => (output += d), think() {}, pause() {}, step() {}, stepEnd() {}, tokens() {}, context() {}, heard() {},
    call: async (name, args) => { called = { name, args }; return "probe-result"; },
    ask: async () => ({ ok: true }),
  },
}, bridge);
let timer: NodeJS.Timeout | undefined;
const end = await Promise.race([
  run.done,
  new Promise<never>((_, reject) => { timer = setTimeout(() => { run.stop(); reject(new Error("Codex probe timed out")); }, 30000); }),
]);
clearTimeout(timer);

const ownTool = toolNames.find((x) => x.endsWith("__echo_probe"));
const ok = end.ok && vendorCalls >= 2 && ownTool && called?.name === "echo_probe" && output.includes("probe-ok");
console.log(JSON.stringify({ status: ok ? "PASS" : "FAIL", end: end.ok, vendorCalls, tools: toolNames.slice(0, 40), ownTool: !!ownTool, called: called?.name, outputReceived: output.includes("probe-ok") }));
relay.stop();
mcp.closeAllConnections();
vendor.closeAllConnections();
await Promise.all([new Promise<void>((resolve) => mcp.close(() => resolve())), new Promise<void>((resolve) => vendor.close(() => resolve()))]);
fs.rmSync(dir, { recursive: true, force: true });
if (!ok) process.exitCode = 1;
