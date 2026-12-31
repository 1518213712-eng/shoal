import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ProbeSlots, run } from "./run";

let dir = "";
// 先说一句话，再留下一个脱离进程组、还拿着输出管道的后台进程。stay：自己也不退。
const cli = (stay: boolean) => `
  const { spawn } = require("node:child_process");
  const mid = spawn(process.execPath, ["-e", ${JSON.stringify(`
    const d = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { detached: true, stdio: ["ignore", "inherit", "inherit"] });
    require("node:fs").appendFileSync(process.env.LEFT, d.pid + "\\n");
    d.unref(); process.exit(0);
  `)}], { stdio: ["ignore", "inherit", "inherit"] });
  mid.on("exit", () => { console.log("说完了"); ${stay ? "setTimeout(() => {}, 60000)" : ""} });
`;
const start = (stay: boolean, slots: ProbeSlots, signal: AbortSignal) =>
  run({ bin: process.execPath, env: { ...process.env, LEFT: join(dir, "left") }, cwd: dir, signal, slots }, ["-e", cli(stay)]);

beforeAll(() => { dir = fs.mkdtempSync(join(os.tmpdir(), "shark-run-")); });
afterAll(() => {
  for (const pid of fs.readFileSync(join(dir, "left"), "utf8").trim().split("\n").map(Number)) try { process.kill(pid, "SIGKILL"); } catch { /* 已经退出 */ }
  fs.rmSync(dir, { recursive: true, force: true });
});

test("命令行留下的后台进程占着管道时，位置照样放出来", async () => {
  const never = new AbortController().signal;
  const quick = new ProbeSlots(1), stuck = new ProbeSlots(1), stop = new AbortController();
  const said = start(false, quick, never);
  const cut = start(true, stuck, stop.signal).then(() => "说完了", () => "取消了");
  await expect(said).resolves.toMatchObject({ out: "说完了\n", ok: true });
  stop.abort();
  await expect(cut).resolves.toBe("取消了");
  await expect(Promise.all([quick, stuck].map(s => s.use(never, async () => 1)))).resolves.toEqual([1, 1]);
}, 60000);

test("排队取消当场退出，交接时取消也归还名额", async () => {
  const slots = new ProbeSlots(1);
  const signal = new AbortController().signal;
  let release!: () => void;
  const first = slots.use(signal, () => new Promise<void>(resolve => { release = resolve; }));
  const queued = new AbortController();
  const work = async () => 1;
  const skipped = slots.use(queued.signal, work);
  queued.abort();
  await expect(skipped).rejects.toMatchObject({ name: "AbortError" });
  const next = new AbortController();
  const last = slots.use(next.signal, work);
  release();
  await Promise.resolve();
  next.abort();
  await first;
  await expect(last).rejects.toMatchObject({ name: "AbortError" });
  expect(await slots.use(signal, work)).toBe(1);
  expect(slots["free"]).toBe(1);
});

test("命令起不来、立刻退出、应用停止时运行和排队的命令都不占名额", async () => {
  const stop = new AbortController(), slots = new ProbeSlots(1);
  const command = { cwd: dir, env: { HOME: dir, SHARK_HOME: dir }, signal: stop.signal, slots };
  await expect(run({ ...command, bin: join(dir, "absent") }, [])).rejects.toMatchObject({ reason: "start" });
  await expect(run({ ...command, bin: "/bin/sh" }, ["-c", "exit 0"])).resolves.toMatchObject({ ok: true });
  const tasks = [1, 2, 3].map(() => run({ ...command, bin: process.execPath }, ["-e", "setTimeout(() => {}, 30000)"]));
  stop.abort();
  expect((await Promise.allSettled(tasks)).every(t => t.status === "rejected")).toBe(true);
  expect(slots["waiting"]).toHaveLength(0);
  expect(slots["free"]).toBe(1);
}, 30000);

test("命令行两家并行，压力升高减为一家，手动优先，失败放行", async () => {
  let limit = 2;
  const slots = new ProbeSlots(() => limit);
  const order: number[] = [], release: (() => void)[] = [];
  const submit = (id: number) => slots.use(new AbortController().signal, async () => {
    order.push(id);
    await new Promise<void>(resolve => { release[id] = resolve; });
    if (id === 3) throw new Error("timeout");
  }, () => id === 3);
  const tasks = [0, 1, 2, 3].map(submit);
  expect(order).toEqual([0, 1]);
  limit = 1;
  release[0]();
  await tasks[0];
  expect(order).toEqual([0, 1]);
  release[1]();
  await tasks[1];
  expect(order).toEqual([0, 1, 3]);
  release[3]();
  await expect(tasks[3]).rejects.toThrow("timeout");
  expect(order).toEqual([0, 1, 3, 2]);
  release[2]();
  await tasks[2];
});
