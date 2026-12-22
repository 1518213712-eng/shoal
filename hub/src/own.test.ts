import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { hire, sweep } from "./own";

const wait = (n: number) => new Promise((r) => setTimeout(r, n));
const up = (pid: number) => { try { return !/Z/.test(execFileSync("/bin/ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" })); } catch { return false; } };
const read = (f: string) => Number(fs.readFileSync(f, "utf8"));

it("命令行自己退了，留在后台的命令也一起收掉", async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "own-")), "pid"), c = hire("/bin/sh", ["-c", `sleep 60 >/dev/null 2>&1 </dev/null & echo $! > ${f}`], { stdio: "pipe" });
  await new Promise((r) => c.once("close", r)); await wait(50); expect(up(read(f))).toBe(false);
});
it("上次剩下的：起来的时间对得上才清，换了时区也认得", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-")), list = path.join(dir, "pids.json"), was = process.env.TZ, one = hire("/bin/sleep", ["60"], { stdio: "pipe" }), two = hire("/bin/sleep", ["60"], { stdio: "pipe" }), now = Date.now();
  await wait(50); fs.writeFileSync(list, JSON.stringify([[one.pid, now], [two.pid, now - 3600_000], [1, now], ["x", 1]]));
  process.env.TZ = "America/Los_Angeles";
  try {
    expect(sweep(list)).toBe(1);
    await wait(50); expect(up(one.pid!)).toBe(false); expect(up(two.pid!)).toBe(true);
  } finally {
    if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
    for (const child of [one,two]) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
