import { expect, it } from "vitest";
import { chatToResponse, responsesToChat, ResponsesStream } from "./responses";

const schema = { type: "object", properties: { value: { type: "string" } }, required: ["value"], additionalProperties: false };
const format = { type: "grammar", syntax: "shell", definition: "echo <value>" };

function request(input: unknown[], stream = false) {
  return responsesToChat(
    {
      instructions: "system instruction",
      input,
      tools: [{ type: "function", name: "top_level", description: "top", parameters: schema }],
      stream,
    },
    "fake-model",
  );
}

it("收取 Codex additional_tools，并把命名空间工具摊平成 chat 工具", () => {
  const r = request([
    {
      type: "additional_tools",
      role: "developer",
      tools: [
        {
          type: "namespace",
          name: "shark_pool",
          description: "",
          tools: [
            { type: "custom", name: "exec", description: "run a command", format },
            { type: "function", name: "read_skill", description: "read a skill", strict: true, parameters: schema },
            { type: "local_shell", name: "local_shell", description: "local shell" },
          ],
        },
      ],
    },
    { type: "message", role: "user", content: [{ type: "input_text", text: "ask" }] },
  ]);

  expect(r.chat.tools).toHaveLength(4);
  expect(r.chat.tools.map((x: any) => x.function.name)).toEqual([
    "top_level",
    "shark_pool__exec",
    "shark_pool__read_skill",
    "shark_pool__local_shell",
  ]);
  expect(r.custom).toEqual(new Set(["shark_pool__exec"]));
  expect(r.names.get("shark_pool__read_skill")).toEqual({ namespace: "shark_pool", name: "read_skill" });
  expect(r.chat.messages).toEqual([
    { role: "system", content: "system instruction" },
    { role: "user", content: "ask" },
  ]);
  expect((r.chat.tools[1] as any).function.parameters).toEqual({
    type: "object",
    properties: { input: { type: "string" } },
    required: ["input"],
    additionalProperties: false,
  });
});

it("兼容没有 role 的旧 additional_tools 项", () => {
  const r = responsesToChat({ input: [{ type: "additional_tools", tools: [{ type: "function", name: "legacy", parameters: schema }] }] }, "fake-model");
  expect(r.chat.tools?.map((x: any) => x.function.name)).toEqual(["legacy"]);
});

it("只接收 developer 的当前 additional_tools，不从顶层或用户历史追加工具", () => {
  const r = responsesToChat({
    input: [
      { type: "additional_tools", role: "user", tools: [{ type: "function", name: "user_tool", parameters: schema }] },
      { type: "message", role: "user", content: "text" },
    ],
    additional_tools: [{ type: "function", name: "top_level_untrusted", parameters: schema }],
  }, "fake-model");
  expect(r.chat.tools).toBeUndefined();
  expect(r.chat.messages).toEqual([{ role: "user", content: "text" }]);
});

it("保留多轮 function/custom/local_shell 调用和结果，未把 additional_tools 当消息", () => {
  const r = request([
    { type: "additional_tools", role: "developer", tools: [{ type: "namespace", name: "n", tools: [{ type: "custom", name: "exec", format }] }] },
    { type: "message", role: "user", content: "do it" },
    { type: "custom_tool_call", call_id: "custom-1", namespace: "n", name: "exec", input: "echo hi" },
    { type: "function_call", call_id: "function-1", namespace: "n", name: "read", arguments: '{"value":"x"}' },
    { type: "local_shell_call", call_id: "shell-1", action: { command: "echo hi" } },
    { type: "custom_tool_call_output", call_id: "custom-1", output: "custom output" },
    { type: "function_call_output", call_id: "function-1", output: [{ type: "input_text", text: "function output" }] },
    { type: "local_shell_call_output", call_id: "shell-1", output: "shell output" },
  ]);
  expect(r.chat.messages).toEqual([
    { role: "system", content: "system instruction" },
    { role: "user", content: "do it" },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        { id: "custom-1", type: "function", function: { name: "n__exec", arguments: '{"input":"echo hi"}' } },
        { id: "function-1", type: "function", function: { name: "n__read", arguments: '{"value":"x"}' } },
        { id: "shell-1", type: "function", function: { name: "local_shell", arguments: '{"action":{"command":"echo hi"}}' } },
      ],
    },
    { role: "tool", tool_call_id: "custom-1", content: "custom output" },
    { role: "tool", tool_call_id: "function-1", content: "function output" },
    { role: "tool", tool_call_id: "shell-1", content: "shell output" },
  ]);
});

it("把上游聊天工具回程拼回 Codex 的 namespace 和 custom item", () => {
  const req = request([{ type: "additional_tools", role: "developer", tools: [{ type: "namespace", name: "n", tools: [{ type: "custom", name: "exec", format }, { type: "function", name: "read", parameters: schema }] }] }]);
  const result = chatToResponse(
    {
      id: "chat-1",
      choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [
        { id: "custom-1", function: { name: "n__exec", arguments: '{"input":"echo hi"}' } },
        { id: "function-1", function: { name: "n__read", arguments: '{"value":"x"}' } },
      ] } }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    },
    "fake-model",
    req,
  );
  expect(result.output).toEqual([
    { id: "chat-1_tool_0", type: "custom_tool_call", status: "completed", call_id: "custom-1", namespace: "n", name: "exec", input: "echo hi" },
    { id: "chat-1_tool_1", type: "function_call", status: "completed", call_id: "function-1", namespace: "n", name: "read", arguments: '{"value":"x"}' },
  ]);
});

it("流式回程也保留 custom 工具类型和命名空间", () => {
  const req = request([{ type: "additional_tools", role: "developer", tools: [{ type: "namespace", name: "n", tools: [{ type: "custom", name: "exec", format }] }] }], true);
  const stream = new ResponsesStream("fake-model", req);
  const out = [
    stream.push({ id: "chunk-1", choices: [{ delta: { tool_calls: [{ index: 0, id: "custom-1", function: { name: "n__exec", arguments: '{"input":"ec' } }] } }] }),
    stream.push({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'ho hi"}' } }] } }] }),
    stream.end(),
  ].join("");
  expect(out).toContain("response.custom_tool_call_input.delta");
  expect(out).toContain('response.custom_tool_call_input.done');
  expect(out).toContain('"namespace":"n"');
  expect(out).toContain('"name":"exec"');
  expect(out).toContain('"input":"echo hi"');
  expect(out).not.toContain("response.function_call_arguments.done");
});
