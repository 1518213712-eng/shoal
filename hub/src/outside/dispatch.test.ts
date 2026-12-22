import { expect, it } from "vitest";
import { dispatch, identify } from "./dispatch";

it.each([
  ["opencode-cli run", "opencode"], ["opencode run", "opencode"], ["mcode exec", "minimax"],
  ["codebuddy -p", "workbuddy"], ["codex exec", "codex"], ["claude -p", "claude"],
  ["agy -p", "gemini"], ["kimi -p", "kimi"], ["qwen -p", "qwen"], ["grok -p", "grok"],
])("%s 识别非交互命令", (command, who) => {
  expect(identify("id", "Bash", { command: command + " --model=test 'run task'" }))
    .toMatchObject({ who, ext: "cli", model: "test", task: "run task" });
});

it("只认派活入口，解析渠道、桥接成员和 Claude 当代模型", () => {
  const talk = { model: "boss", ses: [] };
  const members = [{ kind: "api" as const, id: "api-test", models: [] },
    { kind: "sub" as const, id: "claude", models: [{ id: "claude-sonnet-5", name: "Sonnet" }] }];
  const task = (input: object) => dispatch("id", identify("id", "Task", input)!, 123, talk, members);
  expect(task({ subagent_type: "api-worker", prompt: "provider: api-test" }).job.who).toBe("api-test");
  expect(task({ subagent_type: "api-worker", prompt: "provider: missing" }).job.who).toBe("api");
  expect(task({ model: "sonnet" }).ses.model).toBe("claude-sonnet-5");
  expect(task({ subagent_type: "Explore" }).ses.model).toBe("boss");
  expect(identify("id", "mcp__town__delegate", { channel: "codex" })).toMatchObject({ who: "codex", ext: "mcp" });
  expect(identify("id", "mcp__agent-bridge__delegate", { agent: "antigravity" })).toMatchObject({ who: "gemini", ext: "mcp" });
  expect(identify("id", "Bash", { command: "echo codex exec" })).toBeUndefined();
  expect(identify("../../file", "Agent", {})).toBeUndefined();
});

import { details } from "./events";
it("后台派活的结果：包在 system-reminder 里的、排队送到的 attachment 里的都认", () => {
  const note = (id: string) => `<system-reminder>\n[SYSTEM NOTIFICATION]\n<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>completed</status>\n<result>做完了</result>\n</task-notification>\n</system-reminder>`;
  const asUser = details("claude", { type: "user", timestamp: "2026-12-18T10:00:00Z", message: { role: "user", content: note("toolu_a") } });
  expect(asUser).toContainEqual(expect.objectContaining({ t: "result", id: "toolu_a", text: "做完了", ok: true }));
  const queued = details("claude", { type: "attachment", timestamp: "2026-12-18T10:00:00Z", attachment: { type: "queued_command", commandMode: "task-notification", prompt: note("toolu_b") } });
  expect(queued).toContainEqual(expect.objectContaining({ t: "result", id: "toolu_b", ok: true }));
  expect(details("claude", { type: "attachment", attachment: { type: "queued_command", prompt: "普通的话" } })).toBeUndefined();
});

it("别处派的活：同一家同一个模型归到同一段子会话", () => {
  const talk = { model: "boss", ses: [] as import("../../../shared/contract").Ses[] };
  const members = [{ kind: "sub" as const, id: "codex", models: [] }];
  const first = dispatch("a", identify("a", "Agent", { subagent_type: "codex-worker", prompt: "model: gpt-x\n任务一" })!, 1, talk, members);
  expect(first.fresh).toBe(true);
  talk.ses.push(first.ses);
  const second = dispatch("b", identify("b", "Agent", { subagent_type: "codex-worker", prompt: "model: gpt-x\n任务二" })!, 2, talk, members);
  expect(second).toMatchObject({ fresh: false, job: { id: "x-b", ses: first.ses.id } });
  const other = dispatch("c", identify("c", "Agent", { subagent_type: "codex-worker", prompt: "model: gpt-y\n任务三" })!, 3, talk, members);
  expect(other.fresh).toBe(true);
  expect(other.ses.n).toBe(2);
});

it("MiniMax 照分工表的写法派（全路径、--cwd、--effort 这些参数）：认出模型和强度，参数不算进任务", () => {
  const command = `~/.minimax-code/bin/mcode exec "把按钮改成蓝色" --cwd /p --model minimax/MiniMax-M4 --effort high --prompt-mode coding`;
  expect(identify("id", "Bash", { command })).toMatchObject({ who: "minimax", ext: "cli", model: "minimax/MiniMax-M4", effort: "high", task: "把按钮改成蓝色" });
});
