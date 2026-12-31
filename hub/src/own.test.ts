import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { start } from "./engine/proc";
import { invoke } from "./carry/clip";
import { hire, killTree, sweep } from "./own";

const wait = (n: number) => new Promise((r) => setTimeout(r, n));
// 沙盒拒绝 ps 时，不能把查询失败当成进程已退出。其余错误照常让测试失败。
function psDenied() {
  try {
    execFileSync("/bin/ps", ["-o", "stat=", "-p", String(process.pid)], { stdio: "pipe" });
    return false;
  } catch (error) {
    if (["EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) return true;
    throw error;
  }
}
const denied = psDenied();
const up = (pid: number) => {
  if (denied) {
    try { process.kill(pid, 0); return true; }
    catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ESRCH") return false;
      throw err;
    }
  }
  try {
    return !/Z/.test(execFileSync("/bin/ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }));
  } catch {
    return false;
  }
};
const read = (f: string) => Number(fs.readFileSync(f, "utf8"));

it("命令行自己退了，留在后台的命令也一起收掉", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-")),
    f = path.join(dir, "pid"),
    c = hire("/bin/sh", ["-c", `sleep 60 >/dev/null 2>&1 </dev/null & echo $! > ${f}`], { stdio: "pipe" });
  try {
    await new Promise((r) => c.once("close", r));
    await vi.waitFor(() => expect(up(read(f))).toBe(false), { timeout: 10000 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
it("上次剩下的：起来的时间对得上才清，换了时区也认得", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-")),
    list = path.join(dir, "pids.json"),
    was = process.env.TZ,
    one = hire("/bin/sleep", ["60"], { stdio: "pipe" }),
    two = hire("/bin/sleep", ["60"], { stdio: "pipe" }),
    now = Date.now();
  await wait(50);
  fs.writeFileSync(
    list,
    JSON.stringify([
      [one.pid, now],
      [two.pid, now - 3600_000],
      [1, now],
      ["x", 1],
    ]),
  );
  process.env.TZ = "America/Los_Angeles";
  try {
    expect(sweep(list)).toBe(1);
    await vi.waitFor(() => expect(up(one.pid!)).toBe(false), { timeout: 10000 });
    expect(up(two.pid!)).toBe(true);
  } finally {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
    for (const child of [one, two]) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("先关输入并发 TERM，给拒绝退出的进程三秒才强杀", async () => {
  const c = hire(process.execPath, ["-e", `
    process.on('SIGTERM', () => console.log('term'));
    process.stdin.on('end', () => console.log('eof')).resume();
    setInterval(() => {}, 1000);
    console.log('ready');
  `], { stdio: "pipe" });
  let output = "";
  c.stdout.on("data", chunk => { output += chunk; });
  try {
    await vi.waitFor(() => expect(output).toContain("ready"), { timeout: 15000 });
    const start = Date.now();
    const closed = new Promise(resolve => c.once("close", (_, how) => resolve(how)));
    killTree(c);
    killTree(c);
    expect(await closed).toBe("SIGKILL");
    expect(output).toContain("term");
    expect(output).toContain("eof");
    expect(Date.now() - start).toBeGreaterThanOrEqual(2900);
  } finally {
    if (c.exitCode === null && c.signalCode === null) c.kill("SIGKILL");
  }
}, 30000);

it.each(denied ? [false] : [false, true])("后台直接退出清掉后代，另起进程组 %s", async detached => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-exit-")), pidFile = path.join(dir, "pid");
  const script = `
    import { hire } from "./hub/src/own.ts";
    const parent = hire(process.execPath, ["-e", ${JSON.stringify(`
      const child = require("node:child_process").spawn("/bin/sleep", ["90"], {detached:${detached}, stdio:"ignore"});
      require("node:fs").writeFileSync(process.argv[1], String(child.pid));
      console.log("ready");
    `)}, process.argv[1]], {stdio:"pipe"});
    parent.stdout.once("data", () => process.exit(0));
  `;
  const hub = hire(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script, pidFile], { stdio: "pipe" });
  try {
    expect(await new Promise(resolve => hub.once("close", resolve))).toBe(0);
    await vi.waitFor(() => {
      expect(() => process.kill(read(pidFile), 0)).toThrowError(/ESRCH/);
    }, { timeout: 5000 });
  } finally {
    killTree(hub);
    if (fs.existsSync(pidFile)) try { process.kill(read(pidFile), "SIGKILL"); } catch { /* 已退出 */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 45000);

it.runIf(process.platform === "darwin")("模型命令和另开进程组的孙进程继承 nice，剪贴板保持原值", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "priority-"));
  try {
    const base = os.getPriority();
    const report = 'console.log(JSON.stringify({count:require("node:os").getPriority()}))';
    const run = (script: string) => `require("node:child_process").execFileSync(process.execPath, ["-e", ${JSON.stringify(script)}], {detached:true, stdio:"inherit"})`;
    const levels: number[] = [];
    const code = await new Promise<number | null>(resolve => start(process.execPath, ["-e", report + ";" + run(run(report))], {
      cwd: dir, env: process.env, line: m => levels.push(m.count), close: resolve,
    }));
    expect(code).toBe(0);
    expect(levels).toEqual([Math.min(base + 10, 20), Math.min(base + 10, 20)]);
    const bin = path.join(dir, "clip");
    fs.writeFileSync(bin, `#!${process.execPath}\n${report}\n`, { mode: 0o700 });
    expect((await invoke({ bin, privateName: "test" }, { op: "status" })).count).toBe(base);
    expect(os.getPriority()).toBe(base);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
