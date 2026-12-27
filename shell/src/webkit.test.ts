import { afterAll, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// web.ts 顶层要用 electron 的 app.isPackaged：测试里给个假的，不碰真的 Electron
vi.mock("electron", () => ({ app: { isPackaged: true }, BrowserWindow: class {}, session: { fromPartition: () => ({}) } }));

// web.ts 顶层的浏览器标识要读 Electron 的内核版本，测试里没有 Electron：补一个
Object.defineProperty(process.versions, "chrome", { value: "130.0.0.0", configurable: true });

// 假的 sp-web：按参数和 FAKE_MODE 吐几行 JSON，不联网
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sp-webkit-"));
const fake = path.join(dir, "sp-web.mjs");
fs.writeFileSync(fake, String.raw`import fs from "node:fs";
const [cmd, ...args] = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : undefined; };
const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");
fs.appendFileSync(process.env.FAKE_LOG || "/tmp/sp-web-fake.log", cmd + "\n");
if (cmd === "count") { process.stdout.write((process.env.FAKE_COUNT || "0") + "\n"); process.exit(0); }
if (cmd === "clear") {
  if (process.env.FAKE_CLEAR === "fail") process.exit(7);
  if (process.env.FAKE_CLEAR === "hang") { setInterval(() => {}, 1000); await new Promise(() => {}); }
  process.stdout.write("ok\n"); process.exit(0);
}
say({ t: "ready" });
const target = (opt("target") || "").split(",")[0];
const mode = process.env.FAKE_MODE;
if (mode === "in") { say({ t: "at", host: target }); say({ t: "text", host: target, text: "Prepay balance US$12.34" }); }
else if (mode === "login") say({ t: "at", host: "accounts.google.com" });
else if (mode === "closed") { say({ t: "closed" }); process.exit(0); }
else say({ t: "at", host: "elsewhere.example" });
setInterval(() => {}, 1000);
process.stdin.on("data", (d) => {
  if (String(d).includes("front")) fs.appendFileSync(process.env.FAKE_LOG, "front\n");
  if (String(d).includes("quit")) process.exit(0); });
process.stdin.resume();
`);

afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const until = async (ok: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
};

/** 每个用例一套全新的模块状态（上次读数的时间、已经开着的窗口都清掉）。 */
async function fresh(mode: string, count = "0") {
  const log = path.join(dir, `${mode}-${count}-${Math.random().toString(36).slice(2)}.log`);
  process.env.SHARK_HOME = path.join(dir, "home");
  process.env.SHARK_WEBKIT_BIN = fake;
  process.env.FAKE_MODE = mode;
  process.env.FAKE_COUNT = count;
  delete process.env.FAKE_CLEAR;
  process.env.FAKE_LOG = log;

  vi.resetModules();
  const web = await import("./web");
  const reports: { site: string; state: string; reading?: unknown }[] = [];
  web.setupWeb({ send: (m) => reports.push(m), log: () => {} });
  return { web, reports, log };
}
const ran = (log: string) => fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [];

test("打开登录窗口：读到页面文字就报 in，并叫它退出", async () => {
  const { web, reports } = await fresh("in");
  web.openWeb("google");
  await until(() => reports.length > 0);
  expect(reports[0]).toMatchObject({ site: "google", state: "in", reading: { money: { left: 12.34, unit: "USD" } } });
  web.closeWeb();
});

test("静默重读：落到登录主机报 out", async () => {
  const { web, reports } = await fresh("login", "3");
  web.askWeb(["google"]);
  await until(() => reports.length > 0);
  expect(reports[0]).toMatchObject({ site: "google", state: "out" });
  web.closeWeb();
});

test("用户关了窗口还没读到：报 out", async () => {
  const { web, reports } = await fresh("closed");
  web.openWeb("google");
  await until(() => reports.length > 0);
  expect(reports[0]).toMatchObject({ site: "google", state: "out" });
  web.closeWeb();
});

test("静默重读：存储里一条 cookie 都没有就不起进程", async () => {
  const { web, reports, log } = await fresh("in", "0");
  const kit = await import("./webkit");
  const count = vi.spyOn(kit, "countCookies"), open = vi.spyOn(kit, "openWebKit");
  web.askWeb(["google"]);
  await vi.waitFor(() => expect(count).toHaveBeenCalledOnce());
  await expect(count.mock.results[0]!.value).resolves.toBe(0);
  expect(open).not.toHaveBeenCalled();
  count.mockRestore();
  open.mockRestore();
  await vi.waitFor(() => expect(reports).toMatchObject([{ state: "fail", reason: "cookies" }]));
  expect(ran(log)).toEqual(["count"]);
  web.closeWeb();
}, 12000);

test("同一站点已经开着就不再开第二个", async () => {
  const { web, log } = await fresh("login");
  web.openWeb("google");
  web.openWeb("google");
  await vi.waitFor(() => expect(ran(log)).toContain("front"), { timeout: 8000 });
  expect(ran(log).filter((c) => c === "open")).toHaveLength(1);
  web.closeWeb();
}, 10000);

test("存储的 UUID：同一输入固定，换数据目录就变", async () => {
  const { storeId } = await import("./webkit");
  const a = storeId("google", "/tmp/a"), b = storeId("google", "/tmp/a"), c = storeId("google", "/tmp/b"), d = storeId("stitch", "/tmp/a");
  expect(a).toBe(b);
  expect(a).not.toBe(c);
  expect(a).not.toBe(d);
  expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("退出登录：跑 clear 再报 out", async () => {
  const { web, reports, log } = await fresh("in");
  web.forgetWeb("stitch");
  await until(() => reports.length > 0);
  expect(ran(log)).toEqual(["clear"]);
  expect(reports[0]).toMatchObject({ site: "stitch", state: "out" });
  web.closeWeb();
});

test("退出登录：clear 非零退出时报告 fail，保留可重试状态", async () => {
  const { web, reports } = await fresh("in");
  process.env.FAKE_CLEAR = "fail";
  web.forgetWeb("stitch");
  await until(() => reports.length > 0);
  expect(reports[0]).toMatchObject({ site: "stitch", state: "fail" });
  web.closeWeb();
});

test("退出登录：Chromium 清理接口抛错时报告 fail", async () => {
  const { web, reports } = await fresh("in");
  web.forgetWeb("openai");
  await until(() => reports.length > 0);
  expect(reports[0]).toMatchObject({ site: "openai", state: "fail" });
  web.closeWeb();
});

test("页面脚本超时后，迟到结果不会恢复成成功", async () => {
  const { executeJavaScriptWithTimeout } = await import("./web");
  vi.useFakeTimers();
  try {
    let resolveLate!: (value: string) => void;
    const read = executeJavaScriptWithTimeout({ executeJavaScript: () => new Promise((resolve) => { resolveLate = resolve; }) }, "ignored", 10);
    const outcome = read.then(() => "resolved", (error: unknown) => error);
    await vi.advanceTimersByTimeAsync(10);
    const error = await outcome;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/timed out/);
    resolveLate("late");
    await Promise.resolve();
    await expect(read).rejects.toThrow(/timed out/);
  } finally {
    vi.useRealTimers();
  }
});

test("两次请求都查官网，五分钟内的手动重读不会被吞掉", async () => {
  const { web, reports, log } = await fresh("in", "3");
  for (const n of [1, 2]) {
    web.askWeb(["google"]);
    await until(() => reports.length === n, 12000);
    expect(reports[n - 1]).toMatchObject({ site: "google", state: "in" });
  }
  expect(ran(log).filter(cmd => cmd === "open")).toHaveLength(2);
  web.closeWeb();
}, 30000);
