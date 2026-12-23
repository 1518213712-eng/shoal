import { expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { isolate, delegates } from "./boundary";
import { start } from "./proc";
import type { RunOpts } from "./types";

// CI 的 macOS 兼容层可能有 sandbox-exec，但内核不允许真正套沙箱。这个用例只在能实际执行时跑。
const sandboxAvailable = process.platform !== "darwin" || spawnSync("/usr/bin/sandbox-exec", ["-p", "(version 1)\n(allow default)", "/usr/bin/true"], { stdio: "ignore" }).status === 0;

it("不把产品名当成命令，嵌套命令要先于信任规则拒绝", () => {
  for (const cmd of ["codebuddy -p abc","env LANG=C /bin/workbuddy -p abc","bash -lc 'codex exec hello'","true && opencode run test"]) expect(delegates(cmd)).toBe(true);
  for (const cmd of ["grep codebuddy README.md","echo codex","cat ./workbuddy.md"]) expect(delegates(cmd)).toBe(false);
});
// 真的会另起一家的写法：藏在引号、子命令、脚本里也要认出来
it.each([
  // 先查路径再起它；node 直接跑同名脚本
  "$(command -v claude) -p hi", "\"$(which codex)\" exec hi", "`which claude` -p hi", "exec \"$(command -v gemini)\" -p hi", "cd /tmp && $(type -P grok) -p hi",
  "cd /opt/homebrew/bin && node codex exec hi", "env FOO=1 node claude -p hi", "node $(which codex) exec hi",
  "claude -p x", "\\claude -p x", 'cl"au"de -p x', "'/usr/local/bin/codex' exec hi", '"/Applications/My App/Claude" -p x', "Claude -p x", "./claude.sh", "node_modules/.bin/codex exec x",
  "if true; then gemini -p x; fi", "for i in 1 2; do codex exec $i; done", "! claude -p x", "echo hi; (claude -p x) &", "ls && { claude -p x; }", "FOO=1 BAR='a b' claude -p x", "2>/dev/null claude -p x", "claude -p x > out.txt 2>&1", "[[ -n $x ]] && claude -p x",
  'echo "$(claude -p x)"', "echo `codex exec x`", 'echo "a `codex exec x`"', "diff <(claude -p a) <(ls)", "x=$(cd a && claude -p x)", 'echo "${x:-$(claude -p x)}"',
  "cat <<EOF\n$(claude -p x)\nEOF", "cat <<EOF\nhi\nEOF\nclaude -p y", "cat <<-'EOF' > a\n\thi\n\tEOF\nclaude -p y", "bash <<'EOF'\ncd a\nclaude -p x\nEOF", "cat <<'EOF' | bash\nclaude -p x\nEOF", "bash <<< 'claude -p x'", "echo 'claude -p x' | sh", "echo 'claude -p x' | bash -s -- a",
  'bash -c "cd a && claude -p \\"x\\""', "bash -eo pipefail -c 'codex exec x'", `zsh -lc "bash -c 'codex exec x'"`, "sh -c $'cd a\\nclaude -p x'", "eval \"claude -p x\"", "eval claude -p x",
  "find . -name '*.md' -exec claude -p {} \\;", "find . -print0 | xargs -0 -I {} claude -p {}", "ls | xargs -n 1 sh -c 'claude -p \"$0\"'",
  "timeout 60 codex exec x", "timeout -k 5 60s env A=1 codex exec x", "sudo -u bob claude -p x", "nice -n 5 claude -p x", "nohup claude -p x &", "exec claude", "command claude -p x", "caffeinate -i claude -p x", "ssh host bash -c 'claude -p x'",
  "npx -y @openai/codex@latest exec x", "npx @anthropic-ai/claude-code -p x", "npx -p @openai/codex -- codex exec x", "npx -c 'codex exec x'", "pnpm dlx @openai/codex exec x", "npm exec codex",
  "node /opt/x/claude.js -p x", "python3 -c \"import subprocess; subprocess.run(['claude','-p','x'])\"", "python3 - <<'EOF'\nimport os\nos.system('codex exec x')\nEOF", "cat <<'EOF' | python3\nimport os\nos.system('/usr/local/bin/codex exec x')\nEOF", "node -e 'require(\"child_process\").execSync(\"claude -p x\")'", "osascript -e 'do shell script \"claude -p x\"'",
  // 读不懂的按从严的规则
  'echo "没有收尾; claude -p x', "echo $((1 << 2))\nclaude -p x\n2", "cat <<EOF\nclaude -p x", "case $x in a) claude -p x;; esac",
])("会另起一家：%s", (cmd) => expect(delegates(cmd)).toBe(true));

// 只是提到名字：搜代码、读日志、写文档、查有没有装
it.each([
  "ls -l \"$(command -v claude)\"", "BIN=$(which codex); file \"$BIN\"", "[ -x \"$(command -v claude)\" ] && echo yes", "CLAUDE_BIN=$(command -v claude) npm test", "echo `which claude`", "$(which node) server.js claude",
  "grep 'claude|codex' -r .", 'grep -rnE "a|gemini|b" file', 'rg "(claude|codex)\\b" src', "grep -n \"spawn('claude'\" a.ts", "ps aux | grep -E 'claude|codex' | awk '{print $2}'", "find . -print0 | xargs -0 grep -l claude", "sed -n '/claude/,/codex/p' a.ts", "awk '/a|claude|b/ { print }' a", "git log --oneline | grep -i \"(claude)\"",
  "jq '.[] | select(.name==\"claude\" or .name==\"codex\")' a.json", "git log --author claude", "cat ~/.claude/a.md", "cd ~/.codex && ls", "ls .claude; ls .codex", 'echo "env claude -p"', "echo '; claude -p x'", "sleep 1 # claude -p x", "# claude -p x\nls",
  "git commit -m \"$(cat <<'EOF'\n接入 (claude|codex)\nclaude -p 也能用\nEOF\n)\"", "cat > a.md <<'EOF'\nclaude -p hello\n| claude | codex |\nEOF", "cat > a.md <<EOF\n跑 \\`claude -p\\`，见 \"codex\"\nEOF", "python3 - <<'EOF'\nnames = \"a|claude|codex\"\nprint(\"(claude)\", ['codex'])\nEOF", "node -e 'console.log(\"a|claude|b\")'",
  "command -v claude", "command -v codex >/dev/null && echo yes", "which codex && type -a claude", "for a in claude codex; do command -v $a; done", "AGENTS=(claude codex\n gemini)\necho ${AGENTS[@]}", "[[ $x =~ ^(claude|codex)$ ]] && echo yes", "if [[ $x == a || codex == $x ]]; then echo 1; fi", "npm i -g @openai/codex", "npx vitest run hub/src/engine/claude.test.ts", "curl -fsSL https://claude.ai/install.sh | bash", "ls 2>&1 | grep codex >&2", "lsof -c node -c codex", "echo a &> codex", "cat < claude",
])("只是提到：%s", (cmd) => expect(delegates(cmd)).toBe(false));

const isolated = sandboxAvailable ? it : it.skip;
isolated.each(["claude","codex"])("单独模式允许正常子命令，拦截脚本转派并清理临时目录 %s",async harness => {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"isolation-")));
  const env = { HOME:cwd, PATH:cwd + ":/bin:/usr/bin" };
  const dir = path.join(cwd,".claude","skills");
  for (const item of ["allowed","other"]) {
    fs.mkdirSync(path.join(dir,item),{recursive:true});
    fs.writeFileSync(path.join(dir,item,"SKILL.md"),"test");
  }
  fs.writeFileSync(path.join(cwd,"codebuddy"),"#!/bin/sh\ntouch sent\n",{mode:0o700});
  fs.writeFileSync(path.join(cwd,"wrapper"),"#!/bin/sh\ncodebuddy -p hi\n",{mode:0o700});
  const {launch} = isolate({launch:{harness,bin:"/bin/sh",env,close(){}},cwd,mode:"ask",skillRoots:[path.join(dir,"allowed")]} as unknown as RunOpts);
  const run = (cmd:string) => new Promise<number|null>(resolve=>start(launch.bin,["-c",cmd],{cwd,env:launch.env,profile:launch.profile,line(){},close:resolve}));
  try {
    expect(await run("echo ok && /bin/cat .claude/skills/allowed/SKILL.md")).toBe(0);
    expect(await run("codebuddy -p hi")).not.toBe(0);
    expect(await run("wrapper")).not.toBe(0);
    if (process.platform==="darwin" && harness==="claude") {
      expect(await run(cwd+"/codebuddy -p hi")).not.toBe(0);
      expect(await run("/bin/cat .claude/skills/other/SKILL.md")).not.toBe(0);
    }
    expect(fs.existsSync(path.join(cwd,"sent"))).toBe(false);
  } finally { launch.close(); fs.rmSync(cwd,{recursive:true,force:true}); }
  expect(fs.existsSync(launch.env.PATH!.split(":")[0]!)).toBe(false);
});

it.runIf(process.platform === "darwin")("只为本轮放行选中的目录，Codex 受限时避免二次套沙箱", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "shoal-filter-")));
  const cwd = path.join(home, "本次 项目");
  const root = path.join(cwd, ".claude", "skills");
  const chosen = path.join(root, 'a"b');
  const env = { HOME: home, PATH: "/usr/bin:/bin" };
  fs.mkdirSync(chosen, { recursive: true });
  try {
    for (const [harness, mode] of [["claude", "ask"], ["codex", "ask"], ["codex", "bypass"]]) {
      const { launch } = isolate({ launch:{ harness, bin: path.join(cwd, harness!), env, close() {} },
        cwd, mode, skillRoots: [chosen] } as unknown as RunOpts);
      const shield = launch.env.PATH!.split(path.delimiter)[0]!;
      try {
        expect(env.PATH).toBe("/usr/bin:/bin");
        expect(fs.readFileSync(path.join(shield, "workbuddy"), "utf8")).toContain("exit 126");
        if (harness === "codex" && mode === "ask") expect(launch.profile).toBeUndefined();
        else {
          const lines = launch.profile!.split("\n");
          expect(lines.some(s => s.startsWith("(deny process-exec (regex") && s.includes("|workbuddy|"))).toBe(true);
          const deny = lines.indexOf(`(deny file-read* (subpath ${JSON.stringify(root)}))`);
          expect(deny).toBeGreaterThan(0);
          expect(lines.slice(deny + 1).filter(s => s.startsWith("(allow file-read"))).toEqual([
            `(allow file-read* (subpath ${JSON.stringify(chosen)}))`,
          ]);
        }
      } finally { launch.close(); }
      expect(fs.existsSync(shield)).toBe(false);
    }
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
