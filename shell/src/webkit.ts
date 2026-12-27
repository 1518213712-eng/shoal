// 谷歌的两个站点改用系统自带的 WebKit 登录（native/web/main.swift 编出来的 sp-web）：
// Electron（Chromium）登不上谷歌的登录页，WKWebView + Safari 标识可以。
// 这里只负责起进程、按行解析它输出的 JSON、到点杀掉；读数在 web.ts 里做。
// 页面文字、cookie 不进日志；sp-web 的标准错误直接丢掉。
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const bin = () => process.env.SHARK_WEBKIT_BIN || path.join(ROOT, "native/web/dist/sp-web");

export type WebKitEvent =
  | { t: "ready" }
  | { t: "at"; host: string }
  | { t: "text"; host: string; text: string }
  | { t: "closed" };

export interface WebKitOptions {
  store: string;
  url: string;
  target: string[];
  login: string[];
  frames?: string[];
  title: string;
  show: boolean;
  timeout?: number;
}

export interface WebKitHandle {
  /** sp-web 每输出一行 JSON 调一次。 */
  on(fn: (e: WebKitEvent) => void): void;
  /** 进程自己退出了（读到 quit、标准输入关了、超时、窗口被关）。 */
  onExit(fn: () => void): void;
  /** 叫它退出。 */
  stop(): void;
  /** 把登录窗口拿到前面。 */
  front(): void;
}

const running = new Set<ChildProcess>();

function start(args: string[]): ChildProcess {
  const at = bin();
  // 测试用的假程序是 .mjs：靠可执行位和 shebang 不稳，直接用 node 跑
  const c = /\.(?:m?js|cjs)$/.test(at)
    ? spawn(process.execPath, [at, ...args], { stdio: ["pipe", "pipe", "ignore"] })
    : spawn(at, args, { stdio: ["pipe", "pipe", "ignore"] });
  running.add(c);
  c.on("exit", () => running.delete(c));
  // 没装上、起不来，或者它先退了再往里写：这些错误不处理的话会把整个外壳带崩
  c.on("error", () => running.delete(c));
  c.stdin?.on("error", () => {});
  return c;
}

const line = (raw: string): WebKitEvent | undefined => {
  let o: unknown;
  try { o = JSON.parse(raw); } catch { return undefined; }
  if (!o || typeof o !== "object") return undefined;
  const e = o as Record<string, unknown>;
  if (e.t === "ready" || e.t === "closed") return { t: e.t };
  if (e.t === "at" && typeof e.host === "string") return { t: "at", host: e.host };
  if (e.t === "text" && typeof e.host === "string" && typeof e.text === "string") return { t: "text", host: e.host, text: e.text };
  return undefined;
};

/** 起一个 sp-web open：登录窗口或静默重读都走这里。 */
export function openWebKit(o: WebKitOptions): WebKitHandle {
  const args = ["open", "--store", o.store, "--url", o.url, "--target", o.target.join(","), "--login", o.login.join(",")];
  if (o.frames?.length) args.push("--frames", o.frames.join(","));
  args.push("--title", o.title, "--timeout", String(o.timeout ?? 300));
  if (o.show) args.push("--show");
  const c = start(args);
  const hear = new Set<(e: WebKitEvent) => void>(), gone = new Set<() => void>();
  let rest = "";
  c.stdout!.setEncoding("utf8");
  c.stdout!.on("data", (chunk: string) => {
    rest += chunk;
    let at: number;
    while ((at = rest.indexOf("\n")) >= 0) {
      const raw = rest.slice(0, at).trim();
      rest = rest.slice(at + 1);
      if (!raw) continue;
      const e = line(raw);
      if (e) for (const fn of hear) fn(e);
    }
  });
  const end = () => { for (const fn of gone) fn(); hear.clear(); gone.clear(); };
  // exit 时管道里可能还留着最后一条读数。
  c.on("close", end);
  return {
    on: (fn) => { hear.add(fn); },
    onExit: (fn) => { gone.add(fn); },
    front: () => { try { c.stdin?.write("front\n"); } catch { /* 已经关了 */ } },
    stop: () => { try { c.stdin?.write("quit\n"); } catch { /* 已经关了 */ } setTimeout(() => { try { c.kill("SIGKILL"); } catch { /* 已经没了 */ } }, 300); },
  };
}

interface OnceResult { output: string; ok: boolean }
function once(args: string[], ms: number): Promise<OnceResult> {
  return new Promise((done) => {
    let c: ChildProcess;
    try { c = start(args); } catch { done({ output: "", ok: false }); return; }
    let out = "", finished = false, timedOut = false;
    const finish = (ok: boolean) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      done({ output: out.trim(), ok });
    };
    c.stdout?.setEncoding("utf8");
    c.stdout?.on("data", (chunk: string) => { out += chunk; });
    const timer = setTimeout(() => {
      timedOut = true;
      try { c.kill("SIGKILL"); } catch { /* 已经没了 */ }
      finish(false);
    }, ms);
    c.on("close", (code) => finish(!timedOut && code === 0));
    c.on("error", () => finish(false));
  });
}

/** 这个存储里 cookie 的个数（只数个数，不看内容）；起不来时不能据此判断用户没有登录。 */
export async function countCookies(store: string): Promise<number | undefined> {
  const result = await once(["count", "--store", store], 10_000);
  if (!result.ok || !result.output) return;
  const n = Number(result.output);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** 删掉这个存储（退出登录）。 */
export async function clearStore(store: string, timeout = 15_000): Promise<void> {
  const result = await once(["clear", "--store", store], timeout);
  if (!result.ok) throw new Error("sp-web clear failed");
}

/** 杀掉所有 sp-web（应用退出时）。 */
export function killAllWebKit(): void {
  for (const c of [...running]) { try { c.kill("SIGKILL"); } catch { /* 已经没了 */ } }
  running.clear();
}

/** 存储的 UUID：按「数据目录 + 站点名」算出的固定值，换了数据目录（测试的临时目录）就换一份登录。 */
export function storeId(site: string, dir = process.env.SHARK_HOME || path.join(os.homedir(), ".sharkpool")): string {
  const b = Buffer.from(createHash("sha256").update(`${dir}\u0000${site}`).digest().subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
