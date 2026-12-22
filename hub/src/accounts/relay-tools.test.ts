import http from "node:http";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Channel } from "./api";
import { Relay, type RelayTicket } from "./relay";

type Json = Record<string, any>;
const key = "sk-relay-tool-test";
let upstream: http.Server;
let relay: Relay;
let ticket: RelayTicket;
let seen: Json[];

const tools = [{
  type: "namespace",
  name: "shark_pool",
  description: "",
  tools: [
    { type: "custom", name: "exec", description: "run a command", format: { type: "grammar", syntax: "shell", definition: "echo" } },
    { type: "function", name: "read_skill", description: "read a skill", parameters: { type: "object", properties: { name: { type: "string" } } } },
  ],
}];

function reply(body: Json): Json {
  return {
    id: "chat-tool-1",
    object: "chat.completion",
    model: body.model,
    choices: [{
      index: 0,
      message: {
        role: "assistant",
        content: null,
        tool_calls: [
          { id: "exec-1", type: "function", function: { name: "shark_pool__exec", arguments: '{"input":"echo hi"}' } },
          { id: "read-1", type: "function", function: { name: "shark_pool__read_skill", arguments: '{"name":"demo"}' } },
        ],
      },
      finish_reason: "tool_calls",
    }],
    usage: { prompt_tokens: 4, completion_tokens: 3, total_tokens: 7 },
  };
}

beforeEach(async () => {
  seen = [];
  relay = new Relay();
  upstream = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const body = JSON.parse(raw) as Json;
      seen.push(body);
      const r = reply(body);
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ id: "chunk-1", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "exec-1", function: { name: "shark_pool__exec", arguments: '{"input":"echo ' } }, { index: 1, id: "read-1", function: { name: "shark_pool__read_skill", arguments: '{"name":"demo"}' } }] }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: "chunk-2", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: 'hi"}' } }] }, finish_reason: "tool_calls" }], usage: r.usage })}\n\n`);
        res.end("data: [DONE]\n\n");
      } else res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(r));
    });
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const channel: Channel = {
    id: "channel-tool-test", preset: "custom", name: "fake", protocol: "openai", apiKey: key, models: [],
    baseUrl: `http://127.0.0.1:${(upstream.address() as { port: number }).port}/v1`,
  };
  ticket = await relay.open(channel, "fake-model");
});

afterEach(async () => {
  relay.stop();
  upstream.closeAllConnections();
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
});

async function call(stream: boolean, input: unknown[]) {
  const res = await fetch(ticket.url + "/openai/v1/responses", {
    method: "POST",
    headers: { authorization: `Bearer ${ticket.token}`, "content-type": "application/json" },
    body: JSON.stringify({ input, stream }),
  });
  return { status: res.status, text: await res.text() };
}

for (const stream of [false, true]) {
  it(`把 additional_tools 交给上游并回传 namespace 工具（${stream ? "流式" : "非流式"}）`, async () => {
    const result = await call(stream, [
      { type: "additional_tools", role: "developer", tools },
      { type: "message", role: "user", content: [{ type: "input_text", text: "do it" }] },
    ]);
    expect(result.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.tools.map((x: Json) => x.function.name)).toEqual(["shark_pool__exec", "shark_pool__read_skill"]);
    expect(seen[0]!.messages).toEqual([{ role: "user", content: "do it" }]);
    expect(result.text).toContain('"namespace":"shark_pool"');
    expect(result.text).toContain('"name":"exec"');
    expect(result.text).toContain('"name":"read_skill"');
    expect(result.text).not.toContain('"type":"additional_tools"');
    if (stream) expect(result.text).toContain("response.completed");
    else expect(JSON.parse(result.text).output.map((x: Json) => x.type)).toEqual(["custom_tool_call", "function_call"]);
  });
}

it("多轮请求会把之前的工具调用和结果继续交给上游", async () => {
  const result = await call(false, [
    { type: "additional_tools", role: "developer", tools },
    { type: "message", role: "user", content: "continue" },
    { type: "custom_tool_call", call_id: "exec-1", namespace: "shark_pool", name: "exec", input: "echo hi" },
    { type: "custom_tool_call_output", call_id: "exec-1", output: "hi" },
    { type: "function_call", call_id: "read-1", namespace: "shark_pool", name: "read_skill", arguments: '{"name":"demo"}' },
    { type: "function_call_output", call_id: "read-1", output: [{ type: "input_text", text: "skill body" }] },
  ]);
  expect(result.status).toBe(200);
  expect(seen[0]!.messages).toEqual([
    { role: "user", content: "continue" },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        { id: "exec-1", type: "function", function: { name: "shark_pool__exec", arguments: '{"input":"echo hi"}' } },
      ],
    },
    { role: "tool", tool_call_id: "exec-1", content: "hi" },
    {
      role: "assistant",
      content: null,
      tool_calls: [{ id: "read-1", type: "function", function: { name: "shark_pool__read_skill", arguments: '{"name":"demo"}' } }],
    },
    { role: "tool", tool_call_id: "read-1", content: "skill body" },
  ]);
});
