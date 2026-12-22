import { expect, it } from "vitest";
import { cli, parts, words } from "./shell";

it("2026-12-19 那条派给 MiniMax 的命令：前面有 unset 和变量，任务从文件读，后面有重定向", () => {
  const cmd = `cd /Users/example/project && unset NODE_TLS_REJECT_UNAUTHORIZED && J=/tmp/s/mm-job && ~/.minimax-code/bin/mcode exec --input - --cwd /Users/example/project --model minimax/MiniMax-M4 --effort high --prompt-mode coding --timeout 30m -o "$J/report.md" < "$J/task.md" > "$J/out.log" 2>&1; echo "exit $?"`;
  expect(cli(cmd)).toEqual({ who: "minimax", model: "minimax/MiniMax-M4", effort: "high", task: "", from: "task.md" });
});

it("任务说明用 $(cat 文件) 塞进来的，当成从文件读（工作台派 MiniMax 的写法）", () => {
  expect(cli('S=/tmp/x; ~/.minimax-code/bin/mcode exec "$(cat $S/zcode-task.md)" --cwd /p --model minimax/MiniMax-M4 --effort high --prompt-mode coding'))
    .toEqual({ who: "minimax", model: "minimax/MiniMax-M4", effort: "high", task: "", from: "zcode-task.md" });
  expect(cli("grok -p \"$(< /tmp/a/t.md)\" -m grok-4.7")).toMatchObject({ who: "grok", task: "", from: "t.md" });
  expect(cli("kimi -p \"`cat t.md`\" -y")).toMatchObject({ who: "kimi", task: "", from: "t.md" });
});

it("各家照分工表的写法都认得：模型、强度取出来，参数不算进任务", () => {
  expect(cli(`grok -p "查一下 Electron 45 的变化" -m grok-4.7`)).toEqual({ who: "grok", model: "grok-4.7", task: "查一下 Electron 45 的变化" });
  expect(cli(`claude -p "改按钮" --model claude-haiku-5-5 --permission-mode acceptEdits`)).toMatchObject({ who: "claude", model: "claude-haiku-5-5", task: "改按钮" });
  expect(cli(`codex exec -m gpt-6.3-astra "实现 A"`)).toMatchObject({ who: "codex", model: "gpt-6.3-astra", task: "实现 A" });
  expect(cli(`codex exec resume 019c-abc "接着做 B"`)).toMatchObject({ who: "codex", task: "接着做 B" });
  expect(cli(`agy -p "画图" --model gemini-4-neon-high`)).toMatchObject({ who: "gemini", model: "gemini-4-neon-high", task: "画图" });
  expect(cli(`/Applications/OpenCode.app/Contents/Resources/opencode-cli run --standalone --auto --archived -m opencode/beam --title 改字 把标题改短`)).toMatchObject({ who: "opencode", model: "opencode/beam", task: "把标题改短" });
  expect(cli(`codebuddy -p "改文案" -y --model hy4std`)).toMatchObject({ who: "workbuddy", model: "hy4std", task: "改文案" });
  expect(cli(`node /Applications/ZCode.app/Contents/Resources/glm/zcode.cjs --prompt "看看" --cwd /p --mode plan --json --no-color`)).toMatchObject({ who: "zcode", task: "看看" });
  expect(cli(`timeout 150 ~/.minimax-code/bin/mcode exec "只回复：收到" --cwd /p --model minimax/DeepSeek-Flash --max-steps 2 2>&1 | tail -5`)).toMatchObject({ who: "minimax", model: "minimax/DeepSeek-Flash", task: "只回复：收到" });
});

it("引号里的 && 和 > 是任务的一部分；here-doc 的正文当任务", () => {
  expect(cli(`cd /p && grok -p "先跑 a && b，再看 x > y" -m g`)!.task).toBe("先跑 a && b，再看 x > y");
  expect(cli(`mcode exec --input - --model minimax/M <<'EOF' > out.log\n第一行\n第二行\nEOF\necho done`)).toMatchObject({ who: "minimax", task: "第一行\n第二行" });
});

it("不是派活的不认：查版本、看帮助、只是提到命令名、没有任务", () => {
  for (const c of ["codex exec --help", "mcode --version", "echo codex exec", "which mcode", "grok -p", "codex exec", "npm run build && echo ok"]) expect(cli(c)).toBeUndefined();
});

it("拆词和拆段", () => {
  expect(words(`a "b c" 'd e' f\\ g "h\\"i"`)).toEqual(["a", "b c", "d e", "f g", 'h"i']);
  expect(parts(`a && b || c; d | e & f`).map((p) => p.text)).toEqual(["a", "b", "c", "d", "e", "f"]);
  expect(parts(`x 2>&1 > o.log < "in put.md"`)).toEqual([{ text: "x", from: "in put.md" }]);
});
