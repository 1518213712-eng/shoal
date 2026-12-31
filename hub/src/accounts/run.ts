import os from "node:os";
import { access, constants } from "node:fs/promises";
import { hire, killTree } from "../own";
import type { Harness } from "../../../shared/contract";
import { t } from "../../../shared/i18n";

export interface Command {
  system?: boolean;
  slots?: ProbeSlots;
  priority?: () => boolean;
  output?(s: string): void;
  bin: string;
  env: NodeJS.ProcessEnv;
  cwd: string;
  signal: AbortSignal;
}

// 一条命令占一个位置。排队不计时，收到 close 才让下一条启动。
export class ProbeSlots {
  private active = 0;
  private waiting: { take(): void; priority(): boolean }[] = [];
  constructor(private limit: number | (() => number) = () =>
    os.loadavg()[0] > os.availableParallelism() || os.freemem() < 512 * 1024 ** 2 ? 1 : 2) {}

  get free() {
    return Math.max(0, (typeof this.limit === "number" ? this.limit : this.limit()) - this.active);
  }
  private pump() {
    while (this.waiting.length && this.free) {
      const i = this.waiting.findIndex(w => w.priority());
      this.waiting.splice(Math.max(0, i), 1)[0].take();
    }
  }
  async use<T>(signal: AbortSignal, work: () => Promise<T>, priority = () => false): Promise<T> {
    signal.throwIfAborted();
    if (!this.waiting.length && this.free) this.active++;
    else await new Promise<void>((resolve, reject) => {
      const entry = { priority, take: () => {
        signal.removeEventListener("abort", cancel);
        this.active++;
        resolve();
      } };
      const cancel = () => {
        this.waiting.splice(this.waiting.indexOf(entry), 1);
        reject(signal.reason);
      };
      this.waiting.push(entry);
      signal.addEventListener("abort", cancel, { once: true });
      this.pump();
    });
    try {
      signal.throwIfAborted();
      return await work();
    } finally {
      this.active--;
      this.pump();
    }
  }
}

export class ProbeError extends Error {
  constructor(readonly reason: "timeout" | "start" | "reply" | "network") { super(reason); }
}

type Packet = Record<string, any>;
type Send = (msg: Packet) => void;

// 不把命令行的输出拼进异常。登录和状态命令可能回显账号、临时口令。
export function run(c: Command, args: string[], onLine?: (line: string | null, send: Send, done: () => void) => void) {
  if (!c.slots) return execute(c, args, onLine);
  return c.slots.use(c.signal, async () => {
    const timer = new AbortController();
    const alarm = setTimeout(() => timer.abort(), 60000);
    try {
      return await execute({ ...c, signal: AbortSignal.any([timer.signal, c.signal]) }, args, onLine);
    } catch (e) {
      if (timer.signal.aborted) throw new ProbeError("timeout");
      throw e instanceof ProbeError ? e : new ProbeError("start");
    } finally { clearTimeout(alarm); }
  }, c.priority);
}

async function execute(c: Command, args: string[], onLine?: (line: string | null, send: Send, done: () => void) => void) {
  // nice 能启动不代表模型命令能启动。保留“找不到命令”和“命令运行失败”的区别。
  if (!c.system && process.platform === "darwin" && c.bin.startsWith("/")) {
    try { await access(c.bin, constants.X_OK); }
    catch { throw new ProbeError("start"); }
  }
  return new Promise<{ out: string; err: string; ok: boolean }>((resolve, reject) => {
    c.signal.throwIfAborted();
    const child = hire(c.bin, args, { cwd: c.cwd, env: c.env, stdio: "pipe" }, c.system ? undefined : "ai");
    let out = "",
      err = "",
      start = 0,
      finished = false;
    let completed = false, settled = false, error: ProbeError | undefined, late: NodeJS.Timeout | undefined;
    function abort() { finish(false); }
    function finish(ok: boolean) {
      if (finished) return;
      finished = true;
      completed = ok;
      killTree(child);
      leave(5000);
    }
    // 命令行留下的后台进程可能还攥着输出管道，close 一直不来，占着的位置就再也放不出来。
    // 后台卡顿之后计时器会比管道先轮到，所以到点后再让出一轮，把已经到的输出读完。
    function leave(ms: number) { late ??= setTimeout(() => setImmediate(() => settle(child.exitCode)), ms); }
    function settle(code: number | null) {
      if (settled) return;
      settled = true;
      clearTimeout(late);
      c.signal.removeEventListener("abort", abort);
      for (const pipe of [child.stdin, child.stdout, child.stderr]) pipe.destroy();
      if (error) reject(error);
      else if (finished && !completed) reject(new Error(t("命令已取消或超时")));
      else resolve({ out, err, ok: completed || code === 0 });
    }
    child.once("exit", () => leave(2000));
    child.once("close", settle);
    const send: Send = (msg) => {
      child.stdin.write(JSON.stringify(msg) + "\n");
    };
    child.stdin.on("error", () => {});
    child.on("error", () => { error = new ProbeError("start"); abort(); });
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
  if (c.slots && !ok && /ECONN|ENOTFOUND|EAI_AGAIN|network error|fetch failed|connection refused|connection timed out/i.test(out + err)) throw new ProbeError("network");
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
  });
  if (!results.length) throw new ProbeError("reply");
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
