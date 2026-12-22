import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Harness } from "../../../shared/contract";
import type { RunOpts } from "./types";
import { findBin } from "../accounts/bins";
import { HARNESSES } from "../skills/skills";

const names = ["claude", "codex", "agy", "gemini", "grok", "opencode", "kimi", "qwen", "mcode", "minimax", "codebuddy", "workbuddy", "zcode", "cursor-agent"];
const command = new RegExp("(?:^|[;&|()\\n]|\\b(?:exec|env|command|nohup|nice|time|xargs|npx|sudo|bunx|node|bash|zsh|sh)\\s+)\\s*(?:(?:[\\w_]+=[^\\s]+|-\\S+)\\s+)*[\"']?(?:[^\\s;&|()]*\\/)?(?:" + names.join("|") + ")(?:\\.(?:m?js|cjs|sh|exe))?[\"']?(?=\\s|[;&|()]|$)", "i");
/** 先看完整的命令，再看授权与信任。不能因为命令提到了一个产品名就拦掉 grep 或读取日志。 */
export function delegates(line: string): boolean {
  return command.test(line) || /\b(?:bash|zsh|sh)\s+-[a-z]*c\s+["']\s*/i.test(line) && command.test(line.replace(/\b(?:bash|zsh|sh)\s+-[a-z]*c\s+["']/gi, ";"));
}

const real = (file: string) => { try { return fs.realpathSync.native(file); } catch { return path.resolve(file); } };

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
      ? policy(bin, env, o.cwd, o.skillRoots ?? []) : undefined;
    env.PATH = dir + path.delimiter + (env.PATH ?? process.env.PATH ?? "/usr/bin:/bin");
    return { ...o, launch: { ...launch, bin, env, profile, close() {
      try { launch.close(); } finally { clear(); }
    } } };
  } catch (e) { clear(); throw e; }
}

/** macOS 限制由项目脚本间接启动的已知执行器。真实路径也覆盖不在 PATH 中的应用内置版本。 */
function policy(bin: string, env: NodeJS.ProcessEnv, cwd: string, selected: string[]): string {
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
    for (const d of [h.dir, ...(h.also ?? [])]) for (const base of [env.HOME || os.homedir(), cwd]) roots.add(real(path.join(base, d)));
  }
  for (const f of others) rules.push("(deny process-exec (literal " + quote(f) + "))");
  const otherNames = names.filter(n => n !== path.basename(bin) && n !== path.basename(own));
  rules.push('(deny process-exec (regex #"/(' + otherNames.join("|") + ')$"))');
  for (const d of roots) rules.push("(deny file-read* (subpath " + quote(d) + "))");
  for (const d of selected) rules.push("(allow file-read* (subpath " + quote(d) + "))");
  return rules.join("\n");
}
