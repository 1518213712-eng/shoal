import { disks } from "../disk";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Harness } from "../../../shared/contract";
import type { RunOpts } from "./types";
import { findBin } from "../accounts/bins";
import { HARNESSES } from "../skills/skills";
import { commands, LEAD, type Cmd } from "./shell";

const names = ["claude", "codex", "agy", "gemini", "grok", "opencode", "kimi", "qwen", "mcode", "minimax", "codebuddy", "workbuddy", "zcode", "cursor-agent"];
// ---------- 先看完整的命令，再看授权与信任 ----------

const tail = "(?:\\.(?:m?js|cjs|sh|exe))?";
/** 从严的规则：不管引号，名字前面像是一条命令的开头就算。命令读不懂时才用它。 */
const command = new RegExp("(?:^|[;&|()\\n]|\\b(?:exec|env|command|nohup|nice|time|xargs|npx|sudo|bunx|node|bash|zsh|sh)\\s+)\\s*(?:(?:[\\w_]+=[^\\s]+|-\\S+)\\s+)*[\"']?(?:[^\\s;&|()]*\\/)?(?:" + names.join("|") + ")" + tail + "[\"']?(?=\\s|[;&|()]|$)", "i");
const strict = (line: string) => command.test(line) || /\b(?:bash|zsh|sh)\s+-[a-z]*c\s+["']\s*/i.test(line) && command.test(line.replace(/\b(?:bash|zsh|sh)\s+-[a-z]*c\s+["']/gi, ";"));

/** npx 这类命令写的是包名，和装好以后的命令名不一样。 */
const agents = new Set([...names, "claude-code", "gemini-cli", "qwen-code", "kimi-cli", "opencode-ai", "codebuddy-code"]);
const base = (s: string) => s.slice(s.lastIndexOf("/") + 1).replace(/^-+/, "").replace(/(?!^)@.*$/, "").replace(/\.(?:m?js|cjs|sh|exe)$/i, "").toLowerCase();
/** 替别人起程序的命令，和它们自己带值的选项。 */
const wraps = new Map<string, RegExp | undefined>([
  ["exec", /^-a$/], ["env", /^(?:-[uCP]|--unset|--chdir)$/], ["nice", /^-n$/], ["time", /^-[of]$/], ["timeout", /^-[sk]$/], ["gtimeout", /^-[sk]$/], ["caffeinate", /^-[tw]$/],
  ["xargs", /^-[IJRLnPsESad]$/], ["sudo", /^-[ughpCrtTUDR]$/], ["npx", /^(?:-p|--package)$/], ["uvx", /^--from$/],
  ["execdir", undefined], ["command", undefined], ["builtin", undefined], ["nohup", undefined], ["bunx", undefined], ["dlx", undefined],
]);
const shells = /^(?:bash|zsh|sh|dash|ksh)$/, coders = /^(?:node|python[\d.]*|perl|ruby|php|osascript|deno|bun|tsx|ts-node)$/;
/** 代码里起别的程序的写法：起程序的函数，第一个参数就是它的名字。 */
const launch = new RegExp("(?:\\b(?:system|popen|exec\\w*|spawn\\w*|run|call|check_call|check_output|getoutput|getstatusoutput|create_subprocess_\\w+)|do shell script)\\s*\\(?\\s*[\\[(]?\\s*[bfru]?([\"'`])(?:[^\"'`\\s]*\\/)?(?:" + names.join("|") + ")" + tail + "(?=\\1|\\s)", "i");

/** 这条命令会不会另起一家 agent。命令里只是提到产品名不算，比如 grep 和读日志。 */
export function delegates(line: string): boolean {
  let all: Cmd[];
  try { all = commands(line); } catch { return strict(line); }
  return all.some(({ words, input }) => words.some((w, k) => {
    const name = base(w.text);
    return (!k || !w.quoted && (wraps.has(name) || shells.test(name) || coders.test(name))) && starts(words.slice(k).map((x) => x.text), input, line, !k);
  }));
}

/** 跳过关键字、赋值和包装命令，看最后起的是谁。head：从整条命令的开头看起，不是中间某个像命令的词。 */
function starts(words: string[], input: string[], line: string, head: boolean): boolean {
  for (let k = 0; k < words.length; k++) {
    const text = words[k]!, name = base(text), rest = words.slice(k + 1);
    if (agents.has(name)) return true;
    if (LEAD.has(text) || /^\w+\+?=/.test(text)) continue;
    // npx -c '…'：整段加了引号，里面是一条完整的命令
    if (k && /\s/.test(text)) return delegates(text);
    if (name === "eval") return delegates(rest.join(" "));
    if (shells.test(name)) return shell(rest, input, line);
    if (coders.test(name)) {
      const file = rest.find((x) => !x.startsWith("-"));
      // 从管道里读代码的看不见内容，看整行
      return !!file && (head || /[/.]/.test(file)) && agents.has(base(file)) || launch.test([...rest, ...input].join("\n")) || !file && !input.length && launch.test(line);
    }
    // command -v 只是查有没有装
    if (!wraps.has(name) || name === "command" && /^-\w*v/i.test(rest[0] ?? "")) return false;
    while (words[k + 1]?.startsWith("-")) if (wraps.get(name)?.test(words[++k]!)) k++;
    if (/^g?timeout$/.test(name)) k++;
  }
  return false;
}

/** -c 后面那段和喂进去的脚本都再看一遍。从管道里读的看不见内容，整行按从严的规则，引号里的也当命令。 */
function shell(args: string[], input: string[], line: string): boolean {
  let k = 0, inline = false, piped = false;
  for (; /^[-+]/.test(args[k] ?? ""); k++) {
    const o = args[k]!;
    if (/^-[a-z]*c/i.test(o)) inline = true;
    if (/^-[a-z]*s/i.test(o)) piped = true;
    if (/^[-+][a-z]*o$/i.test(o)) k++;
  }
  const what = args[k];
  if (inline) return !!what && delegates(what);
  if (what && !piped) return agents.has(base(what));
  return input.length ? input.some(delegates) : strict(line.replace(/["'`]/g, "\n"));
}

const real = (file: string) => { try { return fs.realpathSync.native(file); } catch { return path.resolve(file); } };

export async function projectFiles(cwd: string) {
  const names = [".claude/settings.json", ".claude/settings.local.json", "CLAUDE.md", ".claude/CLAUDE.md",
    ...HARNESSES.flatMap(h => [h.dir, ...(h.also ?? [])])];
  const entries = await disks.inspect(names.map(d => path.join(cwd, d)));
  return new Map(names.flatMap(d => {
    const info = entries.get(path.join(cwd, d));
    return info ? [[d, info.real] as const] : [];
  }));
}

/** 只改这一轮的子进程环境。原入口用绝对路径，子命令包括脚本继承临时 PATH。 */
export function isolate(o: RunOpts): RunOpts {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shoal-run-"));
  const clear = () => fs.rmSync(dir, { recursive: true, force: true });
  const { launch } = o;
  try {
    const env = { ...launch.env };
    const bin = path.isAbsolute(launch.bin) ? launch.bin : findBin(launch.harness, env) ?? launch.bin;
    for (const name of names) {
      fs.writeFileSync(path.join(dir, name), "#!/bin/sh\necho 'Shoal: nested agent launch refused' >&2\nexit 126\n", { mode: 0o700 });
    }
    // Codex 的受限模式自己给每次命令套 macOS 沙箱，重复套会导致普通命令也无法执行。
    const profile = process.platform === "darwin" && (launch.harness !== "codex" || o.mode === "bypass")
      ? policy(bin, env, o.cwd, o.skillRoots ?? [], o.projectFiles) : undefined;
    env.PATH = dir + path.delimiter + (env.PATH ?? process.env.PATH ?? "/usr/bin:/bin");
    return { ...o, launch: { ...launch, bin, env, profile, close() {
      try { launch.close(); } finally { clear(); }
    } } };
  } catch (e) { clear(); throw e; }
}

/** macOS 限制由项目脚本间接启动的已知执行器。真实路径也覆盖不在 PATH 中的应用内置版本。 */
function policy(bin: string, env: NodeJS.ProcessEnv, cwd: string, selected: string[], files?: Map<string, string>): string {
  const own = real(bin);
  const quote = (p: string) => JSON.stringify(p);
  const rules = ["(version 1)", "(allow default)"];
  const others = new Set<string>();
  const roots = new Set<string>();
  for (const h of HARNESSES) {
    if (h.who !== "agents" && h.who !== "cursor") {
      const f = findBin(h.who as Harness, env);
      if (f && real(f) !== own) others.add(real(f));
    }
    for (const d of [h.dir, ...(h.also ?? [])]) {
      roots.add(real(path.join(env.HOME || os.homedir(), d)));
      roots.add(files?.get(d) ?? path.join(cwd, d));
    }
  }
  for (const f of others) rules.push("(deny process-exec (literal " + quote(f) + "))");
  const otherNames = names.filter(n => n !== path.basename(bin) && n !== path.basename(own));
  rules.push('(deny process-exec (regex #"/(' + otherNames.join("|") + ')$"))');
  for (const d of roots) rules.push("(deny file-read* (subpath " + quote(d) + "))");
  for (const d of selected) rules.push("(allow file-read* (subpath " + quote(d) + "))");
  return rules.join("\n");
}
