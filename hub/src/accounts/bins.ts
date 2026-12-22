// 找命令行、给子进程准备环境变量。只认 PATH / 固定位置里真实可执行的文件。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Harness } from "../../../shared/contract";
import type { AcpFlavor } from "../engine/acp";
import { t } from "../../../shared/i18n";

function isExecutable(file: string): boolean {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function onPath(name: string, env: NodeJS.ProcessEnv): string | undefined {
  for (const dir of (env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const file = path.join(dir, name);
    if (isExecutable(file)) return file;
  }
  return undefined;
}

const versionKey = (v: string): number[] => v.split(".").map((n) => Number(n) || 0);
const newer = (a: string, b: string): boolean => {
  const x = versionKey(a);
  const y = versionKey(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

/** 不起进程就认出版本：安装路径里带版本号，或者旁边的 package.json 里写着。认不出返回 undefined。 */
export function claudeVersionOf(bin: string): string | undefined {
  try {
    const real = fs.realpathSync(bin);
    const inPath = /(?:^|[/\\])(\d+\.\d+\.\d+)(?:[/\\]|$)/.exec(real)?.[1];
    if (inPath) return inPath;
    for (let dir = path.dirname(real), i = 0; i < 3; i++, dir = path.dirname(dir)) {
      const pkg = path.join(dir, "package.json");
      if (!fs.existsSync(pkg)) continue;
      const version = (JSON.parse(fs.readFileSync(pkg, "utf8")) as { version?: unknown }).version;
      return typeof version === "string" ? version : undefined;
    }
  } catch {
    // 读不出就当不知道
  }
  return undefined;
}

/** Claude 桌面端自己带的那份命令行（它会自动更新，通常比用户很久以前装的新）。 */
function desktopClaude(home: string): { bin: string; version: string } | undefined {
  const root = path.join(home, "Library/Application Support/Claude/claude-code");
  let best: { bin: string; version: string } | undefined;
  try {
    for (const version of fs.readdirSync(root)) {
      if (!/^\d+\.\d+\.\d+$/.test(version)) continue;
      for (const build of fs.readdirSync(path.join(root, version))) {
        const bin = path.join(root, version, build, "claude.app/Contents/MacOS/claude");
        if (isExecutable(bin) && (!best || newer(version, best.version))) best = { bin, version };
      }
    }
  } catch {
    // 没装桌面端
  }
  return best;
}

/**
 * SHARK_CLAUDE_BIN 优先（测试和用户自定义安装位置用）。
 * 用户自己装的和桌面端带的都有时用新的那份：旧命令行不认识新模型，接着聊时会悄悄换成它认识的旧模型。
 */
function findClaudeBin(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const override = env.SHARK_CLAUDE_BIN?.trim();
  if (override) return isExecutable(override) ? override : undefined;
  const home = env.HOME || os.homedir();
  const own =
    onPath("claude", env) ??
    [...systemBins("claude", env), path.join(home, ".local/bin/claude"), path.join(home, ".claude/local/claude")].find(isExecutable);
  const desktop = desktopClaude(home);
  if (!own || !desktop) return own ?? desktop?.bin;
  const ownVersion = claudeVersionOf(own);
  // 认不出用户那份的版本就不换：那是他自己选的
  return ownVersion && newer(desktop.version, ownVersion) ? desktop.bin : own;
}

// hub 可能是从某个 Claude Code 会话里起的（开发时常见），这些变量会让子进程以为自己是那个会话的嵌套子进程，
// 连到宿主的消息通道、继承宿主的会话 id。登录相关的（ANTHROPIC_*、CLAUDE_CONFIG_DIR、CLAUDE_CODE_OAUTH_TOKEN）不动：
// 这里要用的就是用户自己的登录。
const HOST_SESSION_ENV =
  /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_SESSION_ID|CLAUDE_CODE_SESSION_ATTENDED|CLAUDE_CODE_EXECPATH|CLAUDE_CODE_CHILD_.*|CLAUDE_CODE_HOST_.*|CLAUDE_CODE_MESSAGING_.*|CLAUDE_CODE_DESKTOP_.*|CLAUDE_CODE_SDK_.*|CLAUDE_AGENT_SDK_.*)$/;

/** 给对话子进程的环境：去掉宿主会话的变量，再去掉所有 SHARK_*（口令、端口、测试开关都不该到 Agent 手里）。 */
export function childEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue;
    if (HOST_SESSION_ENV.test(k)) continue;
    if (/^(SHARK_|TOWN_|CODEX_(THREAD|SESSION|INTERNAL|MANAGED|SANDBOX)|CLAUDE_SESSION)/.test(k)) continue;
    // 打包后的 hub 是 Electron 用 Node 方式跑的；传下去会让 Agent 起的 Electron 应用全变成 Node
    if (k === "ELECTRON_RUN_AS_NODE") continue;
    // 终端里设过的 API 密钥会让各家改走按量计费，用的就不是订阅了。要用 API，走「接 API」
    if (/^(ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)|CLAUDE_CODE_USE_\w+|OPENAI_(API_KEY|BASE_URL)|CODEX_API_KEY|(GEMINI|GOOGLE|XAI|GROK|DASHSCOPE|MOONSHOT|KIMI|MINIMAX)_API_KEY)$/.test(k)) continue;
    env[k] = v;
  }
  return env;
}

export function appDirs(env: NodeJS.ProcessEnv) {
  const home = env.HOME || os.homedir();
  return [...(home === os.userInfo().homedir ? ["/Applications"] : []), path.join(home, "Applications")];
}

function systemBins(name: string, env: NodeJS.ProcessEnv) {
  const dirs = appDirs(env);
  const apps = dirs.flatMap(dir => name === "codex"
    ? [path.join(dir,"ChatGPT.app/Contents/Resources/codex-cli/bin/codex"), path.join(dir,"Codex.app/Contents/Resources/codex")]
    : name === "opencode" ? [path.join(dir,"OpenCode.app/Contents/Resources/opencode-cli")]
    // ZCode 客户端自带一份命令行（node 脚本，要有 node 才跑得起来），没单独装 zcode 时用它
    : name === "zcode" ? [path.join(dir,"ZCode.app/Contents/Resources/glm/zcode.cjs")] : []);
  return dirs.length === 1 ? apps : [...apps, "/opt/homebrew/bin/" + name, "/usr/local/bin/" + name];
}

const BUNDLED = /(?:^|[/\\])[^/\\]+\.app[/\\]Contents[/\\]|[/\\]Application Support[/\\]Claude[/\\]claude-code[/\\]/;

/** 这份命令行是不是桌面应用自带的（ChatGPT / Codex / OpenCode / Claude 桌面端里的那份），跟着桌面应用更新。 */
export function isBundled(bin: string | undefined): boolean {
  if (!bin) return false;
  if (BUNDLED.test(bin)) return true;
  try { return BUNDLED.test(fs.realpathSync(bin)); } catch { return false; }
}

export function findBin(h: Harness, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (h === "claude") return findClaudeBin(env);
  const name = h === "gemini" ? "agy" : h === "workbuddy" ? "codebuddy" : h === "minimax" ? "mcode" : h;
  const override = env[`SHARK_${name.toUpperCase()}_BIN`] ?? env[`SHARK_${h.toUpperCase()}_BIN`];
  if (override) return isExecutable(override) ? override : undefined;
  const home = env.HOME || os.homedir();
  const dir = h === "kimi" || h === "minimax" ? h + "-code" : name;
  return onPath(name, env) ?? [...systemBins(name, env), path.join(home, ".local/bin", name), path.join(home, "." + dir, "bin", name)].find(isExecutable);
}

/**
 * 写进分工表、给别的会话照着敲的程序名：在常见的 PATH 目录里就只写名字，不然写全路径。
 * MiniMax、Kimi 的官方安装放在 ~/.minimax-code/bin、~/.kimi-code/bin，不进 PATH，只写名字会「找不到命令」（2026-12-19 查出来的）。
 */
export function shellBin(h: Harness, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (h === "claude" || h === "zcode" || h === "opencode") return undefined; // 这三家分工表里另有写法
  const found = findBin(h, env);
  if (!found) return undefined;
  const home = env.HOME || os.homedir();
  if (["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", path.join(home, ".local/bin")].includes(path.dirname(found))) return path.basename(found);
  if (found.startsWith(home + "/")) return "~" + found.slice(home.length);
  return /\s/.test(found) ? `'${found}'` : found;
}

/** authType：千问的订阅登录没写进它自己的设置，要在参数里说。 */
export function workerFlavor(h: Exclude<Harness, "claude" | "codex" | "gemini" | "grok" | "zcode">, opts: { authType?: string } = {}): AcpFlavor {
  switch (h) {
    case "opencode":
      // 它的协议里没有「要不要问」这一档，只能经设置传；这一份压过用户自己的设置文件
      return {
        name: "OpenCode",
        args: ["acp"],
        fixed: true,
        modelConfig: true,
        env: { OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: { bash: "ask", edit: "ask", webfetch: "ask", external_directory: "ask" } }) },
      };
    case "kimi":
      return { name: "Kimi", args: ["acp"], ask: { via: "mode", value: "default" }, modelConfig: true };
    case "qwen":
      return { name: t("千问"), args: ["--acp", ...(opts.authType ? ["--auth-type", opts.authType] : [])], ask: { via: "mode", value: "default" } };
    case "workbuddy":
      return { name: "WorkBuddy", args: ["--acp"], ask: { via: "mode", value: "default" } };
    case "minimax":
      return { name: "MiniMax", args: ["acp"], ask: { via: "config", id: "permissionMode", value: "default" } };

  }
}
