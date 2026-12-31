import WebSocket from "ws";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dns from "node:dns/promises";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
import { randomBytes } from "node:crypto";
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { disks, volume } from "./disk";
import * as own from "./own";
import { serve } from "./server";
import { DeskSession, type DeskOptions } from "./remote/desk";
import type { Accounts } from "./accounts/accounts";
import type { RunEnd } from "./engine/types";
import { KEY_HEADER, type Member } from "../../product/contract";
import { preview } from "./preview";
import { Files } from "./files";

const boss: Member = { id: "claude", base: "claude", harness: "claude", name: "C", kind: "sub", state: "ready", models: [{ id: "m", name: "M" }] };
const key = randomBytes(24).toString("hex");
const message = { to: "new", mode: "solo", boss: boss.id, effort: "medium", model: "m", perm: "ask", text: "test" } as const;
let dir: string, bad: string, good: string;
let hub: Awaited<ReturnType<typeof serve>> | undefined;
const runs: { cwd: string; finish(e: RunEnd): void }[] = [];
const log: string[] = [];
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "disk-")));
  vi.stubEnv("SHARK_HOME", dir);
  vi.stubEnv("HOME", dir);
  good = path.join(dir, "local");
  bad = path.join(dir, "模拟 '盘\" 1");
  for (const file of [good, bad]) fs.mkdirSync(file);
  vi.spyOn(disks, "group").mockImplementation(f => f.startsWith(bad) ? "Fixture" : volume(f));
  disks.setLogger(s => log.push(s));
  runs.length = log.length = 0;
});
afterEach(async () => {
  await hub?.close();
  hub = undefined;
  disks.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});
async function boot() {
  const begin = performance.now();
  hub = await serve({ dir, root: dir, port: 0, key, log() {}, env: { HOME: dir, SHARK_HOME: dir, PATH: dir, SHARK_DESKTOP_AUTO: "0" },
    fake: { command: async () => "", accounts: () => ({
      check: async () => {}, stop() {}, left: () => null, members: () => [boss], vendors: () => [],
      setups: () => [], town: () => [], webSites: () => [], spent() {},
      launch: async () => ({ id: boss.id, harness: "claude", bin: "/bin/false", env: {}, close() {} }),
    } as unknown as Accounts), start(o) {
      let finish!: (e: RunEnd) => void;
      const done = new Promise<RunEnd>(resolve => { finish = resolve; });
      runs.push({ cwd: o.cwd, finish });
      return { done, say: () => false, stop: () => finish({ ok: false, stopped: true, why: "you" }) };
    } } });
  return { ...hub, ms: performance.now() - begin };
}
// 只冻结测试创建的文件进程。内核无法回收的情形另用不执行 kill 的替身覆盖。
function captureNext() {
  let pid = 0;
  const hire = own.hire;
  const spy = vi.spyOn(own, "hire").mockImplementation((...args) => {
    const child = hire(...args);
    if (args[3] === "disk") {
      spy.mockRestore();
      pid = child.pid!;
    }
    return child;
  });
  return () => { expect(pid).toBeGreaterThan(1); process.kill(pid, "SIGSTOP"); };
}
it("A C E 单盘停顿、八个请求、消息和手机首页、恢复不重派", async () => {
  const { pool, port } = await boot();
  const local = (await pool.openProject({ path: good, boss: boss.id })).id;
  const freeze = captureNext();
  const project = (await pool.openProject({ path: bad, boss: boss.id })).id;
  const { talk } = await pool.deliver({ ...message, project });
  await vi.waitFor(() => expect(runs.length).toBe(1));
  freeze();
  let last = performance.now(), max = 0;
  const clock = setInterval(() => {
    const now = performance.now();
    max = Math.max(max, now - last);
    last = now;
  }, 10);
  try {
    const start = performance.now();
    const stuck = Promise.allSettled(Array.from({ length: 8 }, (_, i) => i % 2 ? disks.info(bad) : disks.create(bad, "blocked-" + i)));
    await pause(100);
    let at = performance.now();
    await disks.create(good, "ok", Buffer.from("ok"));
    const file = path.join(good, "ok");
    expect((await disks.read(file, (await disks.info(file))!, 0, 2)).toString()).toBe("ok");
    const io = performance.now() - at;
    at = performance.now();
    expect((await dns.lookup("localhost")).address).toBeTruthy();
    const lookup = performance.now() - at;
    at = performance.now();
    const response = await fetch("http://127.0.0.1:" + port + "/api/talk.send", { method: "POST", headers: { [KEY_HEADER]: key },
      body: JSON.stringify({ ...message, project: local }) });
    expect(response.ok).toBe(true);
    const saved = (await response.json() as { talk: string }).talk;
    pool.store.flush();
    expect(fs.existsSync(path.join(dir, "talks", saved + ".json"))).toBe(true);
    const send = performance.now() - at;
    const phone = new DeskSession({
      calls: {} as DeskOptions["calls"], home: dir, now: Date.now, log() {}, push() {}, subscribe: () => () => {},
      mac: { name: "test", os: "mac", app: "test" }, root: id => pool.store.project(id)?.path, thread: id => pool.store.thread(id),
      state: () => ({ talks: [...pool.store.talks.values()].map(s => s.talk), members: [boss], days: pool.store.base.days,
        projects: pool.store.base.projects, asks: [], settings: pool.store.base.settings, lanes: pool.lanes() }),
    });
    at = performance.now();
    const opened = await phone.call({ t: "call", n: 1, do: "desk.open", arg: {} });
    const home = performance.now() - at;
    await phone.close();
    expect(opened.ok).toBe(true);
    expect((await stuck).filter(r => r.status === "rejected")).toHaveLength(8);
    const stalled = performance.now();
    const p = pool.store.project(project)!;
    expect(p.diskProblem).toContain("Fixture");
    expect(pool.store.project(local)?.diskProblem).toBeUndefined();
    await expect(pool.deliver({ project, ...message })).rejects.toThrow("Fixture");
    runs[0].finish({ ok: true });
    await pause(300);
    expect(pool.store.talks.get(talk)?.talk.state).toBe("work");
    await vi.waitFor(() => expect(pool.store.talks.get(talk)?.talk.state).toBe("done"), { timeout: 20000 });
    const recovered = performance.now() - stalled;
    expect(p.diskProblem).toBeUndefined();
    expect(runs.filter(r => r.cwd === bad)).toHaveLength(1);
    expect(log.join(" ")).not.toContain(dir);
    expect(log.length).toBe(2);
    console.log("A C E ms", { max, send, home, io, lookup, timeout: stalled - start, recovered });
    expect(max).toBeLessThan(200);
    expect(Math.max(send, home, io, lookup)).toBeLessThan(500);
    expect(recovered).toBeLessThan(20000);
  } finally { clearInterval(clock); }
});
it("B D 有卡盘记录的冷启动和退出不等旧子进程", async () => {
  const first = await boot();
  first.pool.addProject({ path: bad, boss: boss.id });
  await first.close();
  disks.close();
  const normal = await boot();
  await normal.pool.folders();
  await normal.close();
  disks.close();
  const hire = own.hire;
  let pid = 0;
  const spy = vi.spyOn(own, "hire").mockImplementation((...args) => {
    const child = hire(...args);
    if (args[3] === "disk") {
      spy.mockRestore();
      pid = child.pid!;
      child.kill("SIGSTOP");
      vi.spyOn(child, "kill").mockReturnValue(true);
    }
    return child;
  });
  try {
    const cold = await boot();
    expect(pid).toBeGreaterThan(1);
    const start = performance.now();
    disks.close();
    await cold.close();
    hub = undefined;
    await own.drain();
    const exit = performance.now() - start;
    console.log("B D ms", { normal: normal.ms, cold: cold.ms, exit });
    expect(cold.ms - normal.ms).toBeLessThan(1000);
    expect(exit).toBeLessThan(3000);
  } finally { if (pid > 1) process.kill(pid, "SIGKILL"); }
});
it("F 子进程切换带引号中文目录、保留 nice、环境、退出码和信号", async () => {
  const run = (code: string) => own.hire(process.execPath, ["-e", code], { cwd: bad, env: { TEST: "ok" }, stdio: "pipe" }, "ai");
  const child = run('console.log(JSON.stringify([process.cwd(),process.env.TEST,require("node:os").getPriority()]));process.exitCode=37');
  // macOS 13 自带的 env 不认识 -C，用它旧系统上一条 AI 命令都起不来。
  expect(child.spawnfile).toBe("/bin/sh");
  expect(child.spawnargs).not.toContain("-C");
  let result = "";
  child.stdout.on("data", b => result += b);
  expect(await once(child, "close")).toEqual([37, null]);
  expect(JSON.parse(result)).toEqual([bad, "ok", Math.min(20, os.getPriority() + 10)]);
  // 在系统助手进入目录前停住，核对实际交给 posix_spawn 的工作目录。
  const wrapper = path.join(dir, "fake-own");
  fs.writeFileSync(wrapper, '#!/bin/sh\n/bin/pwd\nkill -STOP $$\nexec "$@"\n', { mode: 0o700 });
  vi.stubEnv("SHARK_OWN", wrapper);
  vi.resetModules();
  const isolated = await import("./own");
  const stalled = isolated.hire("/bin/true", [], { cwd: bad, stdio: "pipe" }, "ai");
  try {
    expect((await once(stalled.stdout, "data"))[0].toString().trim()).toBe("/");
    expect(stalled.spawnargs.slice(1, 5)).toEqual(["/bin/sh", "-c", 'cd -- "$0" && exec "$@"', bad]);
    await pause(50);
    expect(stalled.exitCode).toBeNull();
  }
  finally { stalled.kill("SIGKILL"); }
  expect(await once(stalled, "close")).toEqual([null, "SIGKILL"]);
  console.log("F nice", JSON.parse(result)[2]);
});
it("后台打进别的文件再起，文件进程也只做文件的事，不会又起一份主程序", async () => {
  const { build } = await import("esbuild");
  const file = path.join(dir, "demo.mjs"), marks = path.join(dir, "marks"), src = path.join(import.meta.dirname, "disk.ts");
  // 主程序数到第四份就自己退出：真出了毛病也不能在测试里把机器占满
  await build({ stdin: { contents: `
    import fs from "node:fs";
    import { disks } from ${JSON.stringify(src)};
    fs.appendFileSync(${JSON.stringify(marks)}, process.argv.slice(2).join() + ".");
    if (fs.readFileSync(${JSON.stringify(marks)}, "utf8").split(".").length > 4) process.exit(1);
    const info = await disks.info(${JSON.stringify(good)});
    console.log(JSON.stringify(info));
    disks.close();`, resolveDir: import.meta.dirname, loader: "ts" },
    outfile: file, bundle: true, packages: "external", platform: "node", format: "esm", target: "node22", logLevel: "error" });
  const child = own.hire(process.execPath, [file, "main"], { cwd: "/", stdio: ["ignore", "pipe", "inherit"], env: { HOME: dir, SHARK_HOME: dir, PATH: "/usr/bin:/bin" } });
  let out = "";
  child.stdout.on("data", d => { out += d; });
  expect(await once(child, "close")).toEqual([0, null]);
  expect(JSON.parse(out)).toMatchObject({ real: good, dir: true });
  expect(fs.readFileSync(marks, "utf8")).toBe("main.");
});
it("正式的后台打成一个文件也能起来，文件进程照样只有一个", async () => {
  const { build } = await import("esbuild");
  const root = path.join(import.meta.dirname, "../.."), file = path.join(dir, "hub.mjs"), port = 20000 + Math.floor(Math.random() * 20000);
  // 选项和 tools/build.mjs 里的 hub 一致。模块互相引用时的打包问题只有真打包、真启动才看得到
  await build({ entryPoints: [path.join(root, "hub/src/index.ts")], outfile: file, bundle: true, format: "esm", platform: "node", target: ["node22"], logLevel: "error",
    banner: { js: 'import { createRequire as __r } from "node:module"; const require = __r(import.meta.url);' } });
  const child = own.hire(process.execPath, [file], { cwd: "/", stdio: ["ignore", "pipe", "pipe"], env: {
    HOME: dir, SHARK_HOME: dir, SHARK_PORT: String(port), SHARK_KEY: key, SHARK_ROOT: dir, SHARK_DESKTOP_AUTO: "0", PATH: "/usr/bin:/bin" } });
  let out = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", d => { out += d; });
  try {
    await vi.waitFor(() => expect(out).toContain("hub on 127.0.0.1:" + port), { timeout: 15000 });
    const r = await fetch(`http://127.0.0.1:${port}/api/project.add`, { method: "POST", headers: { "content-type": "application/json", [KEY_HEADER]: key }, body: JSON.stringify({ path: good, boss: "claude" }) });
    expect(r.status, await r.text()).toBe(200);
    expect(out.match(/hub on /g)).toHaveLength(1);
  } finally {
    const closed = once(child, "close");
    child.kill("SIGKILL");
    await closed;
  }
}, 30000);
it("G 项目调度、同步和预览禁止直接使用文件系统", () => {
  const dir = path.join(import.meta.dirname, "pool/parts");
  for (const name of [...fs.readdirSync(dir).filter(f => f.endsWith(".ts") && f !== "follow.ts"), "../../files.ts", "../../preview.ts", "../../engine/text.ts"]) {
    expect(fs.readFileSync(path.join(dir, name), "utf8"), name).not.toMatch(/["'](?:node:)?fs(?:\/promises)?["']/);
  }
  // 新增模块也要守住工作目录和项目路径。账号和安装模块的 cwd 是它们自己创建的临时目录。
  for (const file of fs.readdirSync(import.meta.dirname, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts") || file === "disk-worker.ts") continue;
    const code = fs.readFileSync(path.join(import.meta.dirname, file), "utf8");
    expect(code, file).not.toMatch(/(?:Sync(?:\.native)?|watch)\([^)]*\b(?:\w+\.path|\w+\.cwd)\b/);
    if (file !== "accounts/accounts.ts" && file !== "setup/tools.ts")
      expect(code, file).not.toMatch(/(?:Sync(?:\.native)?|watch)\([^)]*\bcwd\b/);
  }
});
it("H 热态顺序预览 200 个 1KiB 文件和打开 100 项文件列表", async () => {
  const names = Array.from({ length: 200 }, (_, i) => i + ".txt");
  for (const f of names) fs.writeFileSync(path.join(good, f), "a".repeat(1024));
  const files = new Files(dir);
  for (let i = 0; i < 6; i++) {
    const at = performance.now();
    for (const f of names) expect((await preview(good, f))).toHaveProperty("text");
    const mid = performance.now();
    expect(await files.look(good, names)).toHaveLength(100);
    console.log("H ms", mid - at, performance.now() - mid);
  }
});

it("开窗空闲三分钟，每轮两卷各查一次，文件进程十秒后归零", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  let ws: WebSocket | undefined;
  try {
    const { pool, port } = await boot();
    await vi.waitFor(() => expect(pool.syncs().some(s => s.state === "run")).toBe(false));
    for (let i = 0; i < 16; i++) {
      const file = path.join(i < 10 ? bad : good, String(i));
      fs.mkdirSync(file);
      pool.addProject({ path: file, boss: boss.id });
    }
    ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, ["shark", "key." + key], { headers: { origin: "http://127.0.0.1:" + port } });
    await once(ws, "message");
    const hire = vi.spyOn(own, "hire");
    for (let i = 1; i <= 3; i++) {
      await vi.advanceTimersByTimeAsync(60000);
      await vi.waitFor(() => expect(pool.syncs().some(s => s.state === "run")).toBe(false), { timeout: 5000 });
      const checks = hire.mock.calls.flatMap((args, n) => args[3] === "disk" ? [n] : []);
      expect(checks).toHaveLength(i * 2);
      for (const n of checks) {
        expect(hire.mock.calls[n][0]).toBe("/bin/sh");
        await vi.waitFor(() => expect(hire.mock.results[n].value.exitCode).toBe(0));
      }
    }
  } finally { ws?.terminate(); vi.useRealTimers(); }
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const hire = vi.mocked(own.hire);
    await disks.info(good);
    const child = hire.mock.results.at(-1)!.value;
    const exited = once(child, "exit");
    vi.advanceTimersByTime(10000);
    await exited;
  } finally { vi.useRealTimers(); }
});

it("本机软链接指向卡盘时目录检查超时，主线程仍能响应", async () => {
  const link = path.join(good, "link\nname");
  fs.symlinkSync(bad, link);
  expect(await disks.directories([link])(link)).toBe(bad);
  const hire = own.hire;
  vi.spyOn(own, "hire").mockImplementationOnce((bin, args, options, role) =>
    hire(bin, ["-c", "kill -STOP $$; " + args[1], ...args.slice(2)], options, role));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const pending = disks.directories([link])(link);
    await pause(30);
    expect(disks.stalled).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(await pending).toBeUndefined();
    expect(disks.stalled).toBe(true);
  } finally { vi.useRealTimers(); }
});
