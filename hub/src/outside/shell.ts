// 从外面会话的一条 Bash 命令里认出「派给哪家命令行」。
// 总控写的命令常常前面带 cd、unset、变量赋值，后面带重定向、管道，任务说明也可能从文件或 here-doc 读：
// 2026-12-19 派给 MiniMax 的那条（`unset … && J=… && ~/.minimax-code/bin/mcode exec --input - < task.md`）
// 就因为只认「开头一个 cd」而没被认出来，池子里看不到它在干活。所以这里按 shell 的规矩拆：引号里的 && 不算分隔。
import type { Effort } from "../../../shared/contract";

export interface Part { text: string; from?: string; stdin?: string }

/** 按 && || ; | & 和换行拆成几段，去掉重定向；`< 文件` 记下文件名，here-doc 记下正文（正文本来就在命令里）。 */
export function parts(cmd: string): Part[] {
  const out: Part[] = [];
  let cur: Part = { text: "" }, q = "", doc: string | undefined;
  const push = () => { cur.text = cur.text.trim(); if (cur.text) out.push(cur); cur = { text: "" }; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    if (q) {
      cur.text += c;
      if (c === q) q = "";
      else if (c === "\\" && q === '"' && i + 1 < cmd.length) cur.text += cmd[++i];
      continue;
    }
    if (c === "'" || c === '"') { q = c; cur.text += c; continue; }
    if (c === "\\" && i + 1 < cmd.length) { cur.text += c + cmd[++i]; continue; }
    if (c === "\n") {
      if (doc !== undefined) {
        // here-doc 的正文从下一行开始，到只有结束标记的那一行为止
        const start = i + 1, lines = cmd.slice(start).split("\n");
        const end = lines.findIndex((l) => l.trim() === doc);
        const body = (end < 0 ? lines : lines.slice(0, end)).join("\n");
        cur.stdin = body;
        // 跳到结束标记那一行的末尾：下一圈读到的换行把这一段收掉
        i = end < 0 ? cmd.length : start + (end ? body.length + 1 : 0) + lines[end]!.length - 1;
        doc = undefined;
      }
      push();
      continue;
    }
    const rest = cmd.slice(i);
    const here = /^<<-?\s*(["']?)([\w.-]+)\1/.exec(rest);
    if (here) { doc = here[2]; i += here[0].length - 1; continue; }
    const redir = /^(?:\d?>>?|&>>?|<)\s*(&\d|"[^"]*"|'[^']*'|[^\s;&|<>]+)/.exec(rest);
    if (redir && (c !== "&" || rest[1] === ">") && !/\w$/.test(cur.text.replace(/\d$/, " "))) {
      if (c === "<") cur.from = redir[1]!.replace(/^["']|["']$/g, "").split("/").pop();
      i += redir[0].length - 1;
      continue;
    }
    if (rest.startsWith("&&") || rest.startsWith("||")) { push(); i++; continue; }
    if (c === ";" || c === "|" || c === "&") { push(); continue; }
    cur.text += c;
  }
  push();
  return out;
}

/** 一段命令拆成词：去掉引号，"…" 里的 \" 照原样。 */
export function words(s: string): string[] {
  const out: string[] = [];
  let w: string | undefined, q = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === q) q = "";
      else if (c === "\\" && q === '"' && i + 1 < s.length && /["\\$`]/.test(s[i + 1]!)) w += s[++i];
      else w += c;
      continue;
    }
    if (c === "'" || c === '"') { q = c; w ??= ""; continue; }
    if (c === "\\" && i + 1 < s.length) { w = (w ?? "") + s[++i]; continue; }
    if (/\s/.test(c)) { if (w !== undefined) out.push(w); w = undefined; continue; }
    w = (w ?? "") + c;
  }
  if (w !== undefined) out.push(w);
  return out;
}

// 带一个值的参数：值不是任务说明。-p / --prompt 不在里面：后面跟的就是任务。
const VALUED = new Set([
  "-m", "--model", "--effort", "--cwd", "--mode", "--prompt-mode", "--output-format", "--input-format", "--input",
  "--session", "-s", "--resume", "-r", "--conversation", "--timeout", "--max-steps", "-o", "--output-last-message",
  "--diagnostics-dir", "--file", "--permission", "--permission-mode", "--title", "--config", "--advisor", "--profile",
  "--agent", "--output-schema", "--max-turns", "--allowedTools", "--allowed-tools", "--add-dir", "-C", "--cd", "--sandbox",
]);
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
const PROMPT = new Set(["-p", "--prompt", "--print"]);

/** 哪个程序、要什么条件才算派活（装、查版本、看帮助不算）。 */
function vendor(prog: string, args: string[]): { who: string; skip: number } | undefined {
  const sub = args[0];
  switch (prog) {
    case "opencode-cli": case "opencode": return sub === "run" ? { who: "opencode", skip: 1 } : undefined;
    case "mcode": return sub === "exec" ? { who: "minimax", skip: 1 } : undefined; // MiniMax Code
    case "codex": return sub === "exec" ? { who: "codex", skip: args[1] === "resume" ? 3 : 1 } : undefined; // 接着说：exec resume <id>
    case "codebuddy": return args.some((a) => PROMPT.has(a)) ? { who: "workbuddy", skip: 0 } : undefined;
    case "zcode": return args.some((a) => PROMPT.has(a)) ? { who: "zcode", skip: 0 } : undefined;
    case "agy": return args.some((a) => PROMPT.has(a)) ? { who: "gemini", skip: 0 } : undefined; // Antigravity
    case "claude": case "grok": case "kimi": case "qwen": return args.some((a) => PROMPT.has(a)) ? { who: prog, skip: 0 } : undefined;
  }
}

export interface Found { who: string; model: string; effort?: Effort; task: string; from?: string }

/** 整条命令里第一段派活的命令；一段都不是就 undefined。 */
export function cli(cmd: string): Found | undefined {
  for (const p of parts(cmd)) {
    let w = words(p.text);
    // 前面的变量赋值和 env、nohup、timeout 这类包一层的
    for (;;) {
      if (w[0] && /^[A-Za-z_]\w*=/.test(w[0])) w = w.slice(1);
      else if (w[0] && ["env", "nohup", "exec", "command", "time"].includes(w[0])) w = w.slice(1);
      else if (w[0] === "timeout" || w[0] === "gtimeout") w = w.slice(2);
      else break;
    }
    if (w[0] === "node" && /(?:^|\/)zcode\.cjs$/.test(w[1] ?? "")) w = w.slice(1); // ZCode 应用里带的命令行
    if (!w.length) continue;
    const prog = w[0]!.split("/").pop()!.replace(/\.cjs$/, "");
    const args = w.slice(1);
    const v = vendor(prog, args);
    if (!v || args.some((a) => ["--help", "-h", "--version", "-V"].includes(a))) continue;
    let model = "", effort: Effort | undefined;
    const task: string[] = [];
    for (let i = v.skip; i < args.length; i++) {
      const a = args[i]!;
      if (!a.startsWith("-") || a === "-") { if (a !== "-") task.push(a); continue; }
      const [key, inline] = a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, undefined];
      if (!VALUED.has(key!)) continue;
      const val = inline ?? args[++i] ?? "";
      if (key === "-m" || key === "--model") model = val;
      else if (key === "--effort" && EFFORTS.has(val)) effort = val as Effort;
    }
    let text = task.join(" ").trim() || p.stdin?.trim() || "", from = p.from;
    // "$(cat task.md)"、"$(<task.md)"、`cat task.md`：任务说明也在文件里（2026-12-19 工作台派 MiniMax 就是这么写的），只记文件名
    const sub = /^(?:\$\(\s*(?:cat\s+|<\s*)([^()\s]+)\s*\)|`\s*cat\s+([^`\s]+)\s*`)$/.exec(text);
    if (sub) { from = (sub[1] ?? sub[2])!.replace(/^["']|["']$/g, "").split("/").pop(); text = ""; }
    if (!text && !from) continue;
    return { who: v.who, model, ...(effort ? { effort } : {}), task: text, ...(from ? { from } : {}) };
  }
}
