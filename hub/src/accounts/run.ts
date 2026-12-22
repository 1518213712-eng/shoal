import { hire } from "../own";
import type { Harness } from "../../../shared/contract";
import { t } from "../../../shared/i18n";

export interface Command {
  output?(s: string): void;
  bin: string;
  env: NodeJS.ProcessEnv;
  cwd: string;
  signal: AbortSignal;
}

type Packet = Record<string, any>;
type Send = (msg: Packet) => void;

// 不把命令行的输出拼进异常。登录和状态命令可能回显账号、临时口令。
export function run(c: Command, args: string[], onLine?: (line: string | null, send: Send, done: () => void) => void) {
  return new Promise<{ out: string; err: string; ok: boolean }>((resolve, reject) => {
    c.signal.throwIfAborted();
    const child = hire(c.bin, args, { cwd: c.cwd, env: c.env, stdio: "pipe" });
    let out = "",
      err = "",
      start = 0,
      finished = false;
    function abort() {
      finish(false);
    }
    function finish(ok: boolean, closed = false) {
      if (finished) return;
      finished = true;
      c.signal.removeEventListener("abort", abort);
      if (!closed && child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }
      if (!ok && !closed) reject(new Error(t("命令已取消或超时")));
      else resolve({ out, err, ok });
    }
    const send: Send = (msg) => {
      child.stdin.write(JSON.stringify(msg) + "\n");
    };
    child.stdin.on("error", () => {});
    child.on("error", abort);
    child.on("close", (code) => finish(code === 0, true));
    c.signal.addEventListener("abort", abort, { once: true });
    child.stderr.setEncoding("utf8").on("data", (s) => {
      if (err.length < 65536) err += s;
      c.output?.(err);
    });
    child.stdout.setEncoding("utf8").on("data", (s) => {
      out += s;
      if (out.length > 4 * 1024 * 1024) return abort();
      c.output?.(out);
      if (!onLine) return;
      for (let i = out.indexOf("\n", start); i >= 0 && !finished; i = out.indexOf("\n", start)) {
        onLine(out.slice(start, i), send, () => finish(true));
        start = i + 1;
      }
    });
    if (onLine) onLine(null, send, () => finish(true));
    else child.stdin.end();
  });
}

export async function text(c: Command, ...args: string[]) {
  const { out, err, ok } = await run(c, args);
  return ok || out.trim() ? out : err;
}

/** serial：一条有了回话再发下一条（Grok 要先 authenticate 再查额度，一起发会抢在登录前面）。 */
export async function rpc(c: Command, args: string[], requests: [string, Packet][], serial = false) {
  const codex = args[0] === "app-server";
  const clientInfo = { name: "sharkpool", title: "Shark Pool", version: "1" };
  const results: Packet[] = [];
  const header = codex ? {} : { jsonrpc: "2.0" };
  await run(c, args, (line, send, done) => {
    if (line === null)
      return send({
        ...header,
        id: 1,
        method: "initialize",
        params: codex ? { clientInfo, capabilities: { experimentalApi: true } } : { clientInfo, protocolVersion: 1, clientCapabilities: {} },
      });
    let msg: Packet;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (!msg || msg.method) return;
    if (msg.id === 1) {
      if (msg.error) return done();
      if (codex) send({ method: "initialized" });
      requests.slice(0, serial ? 1 : undefined).forEach(([method, params], i) => send({ ...header, id: i + 2, method, params }));
    } else if (msg.id >= 2 && msg.id < requests.length + 2) {
      results[msg.id - 2] = msg;
      if (requests.every((_, i) => results[i])) return done();
      const next = requests[msg.id - 1];
      if (serial && msg.error) return done();
      if (serial && next) send({ ...header, id: msg.id + 1, method: next[0], params: next[1] });
    }
  }).catch(() => {});
  if (!results.length) throw new Error(t("未收到命令行响应"));
  return results;
}

const loginArgs: Partial<Record<Harness, string[]>> = {
  claude: ["auth", "login"],
  codex: ["login"],
  gemini: ["login"],
  grok: ["login", "--oauth"],
  kimi: ["login", "--region", "mainland-cn"],
  minimax: ["login", "--region", "cn"],
  opencode: ["auth", "login", "https://opencode.ai"],
  zcode: ["login"], // 官方文档 01-quickstart：zcode login，浏览器回调
};

// 千问的订阅登录要在交互界面按回车，登录后界面不会自己退出。
const qwenLogin = String.raw`
set timeout 60
set stty_init "rows 50 columns 300"
spawn -noecho $env(POOL_LOGIN_BIN)
expect {
  -re {chat\.qwen\.ai} {}
  timeout { exit 2 }
  eof { exit 3 }
}
after 1500
send "\r"
set timeout -1
expect eof
`;

export async function signIn(h: Harness, c: Command) {
  if (h === "workbuddy") {
    const [msg] = await rpc(c, ["--acp"], [["authenticate", { methodId: "internal" }]]);
    return !msg.error;
  }
  if (h === "qwen") {
    return (await run({ ...c, bin: "/usr/bin/expect", env: { ...c.env, POOL_LOGIN_BIN: c.bin } }, ["-c", qwenLogin])).ok;
  }
  return (await run(c, loginArgs[h]!)).ok;
}
