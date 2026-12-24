import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PowerState } from "../../../product/desk";
import { Night, type NightInput } from "./night";

const minute = 60_000;
const midnight = new Date(2036, 0, 2).getTime();
const at = (minutes: number) => midnight + minutes * minute;
const wait = (id: string, m: number) => ({ id, until: at(m), retry: at(m) });
const wake = (m: number) => ({ at: at(m), do: "wake" as const });
const user = (m: number) => ({ at: at(m), do: "on" as const });
const pass = (minutes: number) => vi.advanceTimersByTimeAsync(minutes * minute);
let home: string;
let night: Night;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "night-"));
  vi.useFakeTimers({ now: midnight, toFake: ["Date", "setTimeout", "clearTimeout", "performance"] });
});
afterEach(() => {
  night?.close();
  vi.useRealTimers();
  rmSync(home, { recursive: true, force: true });
});

function setup() {
  const state: NightInput = { ac: true, timer: true, awake: false, connected: false, used: false, busy: false,
    waits: [wait("talk", 20)] };
  const events: NonNullable<PowerState["plan"]>[] = [];
  const calls: string[] = [];
  const report = vi.fn(), before = vi.fn(async () => { calls.push("before"); });
  const hold = vi.fn((bin: string, args: string[]) => {
    expect([bin, ...args]).toEqual(["/usr/bin/caffeinate", "-s", "-w", String(process.pid)]);
    calls.push("hold");
    return () => { calls.push("release"); };
  });
  const run = vi.fn(async (bin: string, args: string[]) => {
    if (bin === "/fake" && args[0] === "plans") return JSON.stringify(events.filter(e => e.at > Date.now()));
    if (bin === "/usr/bin/pmset" && args[0] === "sleepnow") { calls.push("sleep"); return ""; }
    if (bin !== "/usr/bin/sudo" || args[0] !== "-n") throw new Error("unexpected");
    calls.push(args[2]);
    events.length = 0;
    if (args[2] !== "cancel") {
      const d = args[3];
      events.push({ do: args[2] === "on" ? "on" : "wake",
        at: new Date(+d.slice(0,4), +d.slice(4,6)-1, +d.slice(6,8), +d.slice(8,10), +d.slice(10)).getTime() });
    }
    return "";
  });
  const restart = () => {
    night?.close();
    night = new Night({ home, helper: "/fake", read: () => state, before, report, run, hold });
  };
  restart();
  const resume = (m: number, reason: Parameters<Night["resume"]>[0] = "scheduled") => {
    vi.setSystemTime(at(m));
    return night.resume(reason);
  };
  return { state, events, calls, report, before, hold, run, restart, resume };
}

it("整夜从额度用完、系统自然入睡到合盖唤醒，等续跑和其他工作都停下两分钟", async () => {
  const { state, calls, report, resume } = setup();
  expect(await night.night({ on: true })).toEqual({ on: true, at: at(21) });
  await pass(3);
  expect(calls).toEqual(["wake"]);
  const pending = resume(21);
  expect(calls).toEqual(["wake", "hold"]);
  await pending;
  await pass(4);
  expect(calls).toEqual(["wake", "hold"]);
  state.waits = [];
  state.busy = true;
  await night.sync();
  await pass(4);
  state.busy = false;
  await night.sync();
  await pass(1);
  state.busy = true;
  await night.sync();
  await pass(1);
  state.busy = false;
  await night.sync();
  await vi.advanceTimersByTimeAsync(119999);
  expect(calls).toEqual(["wake", "hold"]);
  await vi.advanceTimersByTimeAsync(1);
  expect(calls).toEqual(["wake", "hold", "before", "release", "sleep"]);
  await pass(5);
  expect(calls.filter(c => c === "sleep")).toHaveLength(1);
  expect(report).not.toHaveBeenCalled();
});

it("不同时间的主对话和子任务，加上用户开机，醒来先约下一次，分别取消", async () => {
  const { state, events, resume, calls } = setup();
  state.waits = [wait("job", 80), wait("talk", 20)];
  await Promise.all([night.night({ on: true }), night.plan(user(40))]);
  expect(events).toEqual([wake(21)]);
  expect(night.user).toEqual(user(40));
  await night.night({ on: false });
  expect(events).toEqual([user(40)]);
  await night.night({ on: true });
  await night.plan({ do: "on", at: null });
  expect(events).toEqual([wake(21)]);
  await night.plan(user(40));
  await resume(21);
  expect(events).toEqual([user(40)]);
  state.waits = [wait("job", 80)];
  await night.sync();
  await pass(2);
  expect(calls.at(-1)).toBe("sleep");
  await resume(40);
  expect(events).toEqual([wake(81)]);
  await pass(3);
  expect(calls.filter(c => c === "hold")).toHaveLength(1);
});

it("用户更早或同分优先，已醒过点也会续约，不因用户预约而自动睡眠", async () => {
  const { events, calls, state, resume } = setup();
  await night.plan(user(5));
  await night.night({ on: true });
  expect(events).toEqual([user(5)]);
  await pass(5);
  expect(events).toEqual([wake(21)]);
  await night.plan(user(21));
  expect(events).toEqual([user(21)]);
  await resume(21);
  state.waits = [];
  await pass(4);
  expect(calls).not.toContain("sleep");
});

it("授权和接电缺项、未知恢复、拔电不动用户预约，停下或改派及时撤约", async () => {
  const { state, events, run } = setup();
  state.timer = false;
  expect(await night.night({ on: true })).toEqual({ on: true, need: "timer" });
  expect(run).not.toHaveBeenCalled();
  state.timer = true;
  state.ac = undefined;
  expect(await night.sync()).toEqual({ on: true, need: "power" });
  await night.plan(user(70));
  state.ac = true;
  state.waits = [{ id: "unknown", retry: at(3) }];
  expect(await night.sync()).toEqual({ on: true });
  state.waits = [wait("job", 20.5)];
  expect(await night.sync()).toEqual({ on: true, at: at(22) });
  state.ac = false;
  await night.sync();
  expect(events).toEqual([user(70)]);
  state.ac = true;
  await night.sync();
  state.waits = [wait("moved", 30)];
  await night.sync();
  expect(events).toEqual([wake(31)]);
  state.waits = [];
  await night.sync();
  expect(events).toEqual([user(70)]);
});

it.each(["used", "connected", "awake", "unplug", "off", "unknown", "other"] as const)("醒后 %s 不自动睡", async flag => {
  const { state, calls, resume } = setup();
  await night.night({ on: true });
  await resume(21, flag === "unknown" || flag === "other" ? flag : "scheduled");
  state.waits = [];
  if (flag === "unplug") state.ac = false;
  else if (flag === "off") await night.night({ on: false });
  else if (flag !== "unknown" && flag !== "other") state[flag] = true;
  await night.sync();
  if (flag === "unplug" || flag === "off") expect(calls.at(-1)).toBe("release");
  state.used = false;
  await pass(5);
  expect(calls).not.toContain("sleep");
  if (flag !== "other") expect(calls).toContain("release");
});

it("睡前通知期间来了设备也会中止", async () => {
  const { state, before, calls, resume } = setup();
  before.mockImplementationOnce(async () => { state.connected = true; });
  await night.night({ on: true });
  await resume(21);
  state.waits = [];
  await night.sync();
  await pass(3);
  expect(calls).not.toContain("sleep");
  expect(calls).toContain("release");
});

it("连着三次仍等，按新时间重约，重启保留计数，只停下对应一项", async () => {
  const { state, events, resume, restart, report } = setup();
  state.waits = [wait("talk", 20), wait("job", 95)];
  await night.night({ on: true });
  for (const m of [20, 40, 60]) {
    await resume(m + 1);
    state.waits = [wait("talk", m + 20), wait("job", 95)];
    await night.sync();
    await night.sync();
    expect(events).toEqual([wake(m === 60 ? 96 : m + 21)]);
    await pass(2);
    restart();
    await night.sync();
  }
  expect(report).toHaveBeenCalledTimes(1);
  expect(report.mock.calls[0][0].message).toContain("连续三次");
  state.waits = [];
  await night.sync();
  state.waits = [wait("talk", 80)];
  await night.sync();
  expect(events).toEqual([wake(81)]);
});

it("重启核对实际预约，补缺纠偏，重启前用户预约不丢", async () => {
  const { events, restart, calls } = setup();
  events.push(user(50));
  await night.night({ on: true });
  expect(night.user).toEqual(user(50));
  for (const old of [[], [user(30)], [wake(21), user(30)], [wake(21)]]) {
    restart();
    events.splice(0, events.length, ...old);
    const count = calls.length;
    expect(await night.sync()).toEqual({ on: true, at: at(21) });
    expect(calls.length).toBe(count + (old.length === 1 && old[0].at === at(21) ? 0 : 1));
    expect(events).toEqual([wake(21)]);
  }
  await night.night({ on: false });
  expect(events).toEqual([user(50)]);
});

it("系统时间前跳跳过旧预约、回拨重算未来等待，过点不冒充唤醒，静候按单调时钟", async () => {
  const { events, calls, resume, state } = setup();
  await night.night({ on: true });
  await night.plan(user(40));
  vi.setSystemTime(at(30));
  await night.sync(true);
  expect(events).toEqual([user(40)]);
  expect(calls).not.toContain("hold");
  vi.setSystemTime(at(10));
  await night.sync(true);
  expect(events).toEqual([wake(21)]);
  await resume(21);
  state.waits = [];
  await night.sync();
  vi.setSystemTime(at(32));
  await night.sync(true);
  await pass(1);
  expect(calls).not.toContain("sleep");
  await pass(1);
  expect(calls.at(-1)).toBe("sleep");
});

it("系统读失败不写，写后核对失败不回报已约，下一次可恢复", async () => {
  const { events, calls, run } = setup();
  run.mockRejectedValueOnce(new Error());
  await expect(night.sync()).rejects.toThrow("未能更改定时");
  expect(calls).toEqual([]);
  await night.sync();
  run.mockResolvedValueOnce("[]").mockResolvedValueOnce("");
  await expect(night.night({ on: true })).rejects.toThrow("未能更改定时");
  await night.sync();
  expect(events).toEqual([wake(21)]);
});

it("额度更新先于外壳唤醒消息也立即持有，另一项同分等待查完才计时", async () => {
  const { state, calls, events, resume } = setup();
  state.waits = [wait("a", 20), wait("b", 20)];
  await night.night({ on: true });
  vi.setSystemTime(at(21));
  state.waits = [wait("a", 50), wait("b", 20)];
  await night.sync();
  expect(events).toEqual([wake(51)]);
  await resume(21);
  expect(calls.at(-1)).toBe("hold");
  await pass(3);
  expect(calls).not.toContain("sleep");
  state.waits = [wait("a", 50), { id: "b", retry: at(55) }];
  await night.sync();
  await pass(2);
  expect(calls.at(-1)).toBe("sleep");
});

it("工作中重启重拿断言，无法确认重启期间无人使用时不主动睡眠", async () => {
  const { state, resume, restart, calls } = setup();
  await night.night({ on: true });
  await resume(21);
  state.waits = [];
  state.busy = true;
  await night.sync();
  restart();
  await night.sync(true);
  expect(calls.slice(-2)).toEqual(["release", "hold"]);
  state.busy = false;
  await night.sync();
  await pass(2);
  expect(calls.at(-1)).toBe("release");
  expect(calls).not.toContain("sleep");
});

it("通知失败释放断言，不重复请求或强行睡眠", async () => {
  const { state, resume, before, calls, report } = setup();
  before.mockRejectedValueOnce(new Error("offline"));
  await night.night({ on: true });
  await resume(21);
  state.waits = [];
  await night.sync();
  await pass(5);
  expect(before).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenCalledTimes(1);
  expect(calls.at(-1)).toBe("release");
});

it("首次状态缺权限，授权恢复时接回原用户预约", async () => {
  const { events, state, restart } = setup();
  state.timer = false;
  await night.night({ on: true });
  restart();
  events.push(user(10));
  state.timer = true;
  await night.sync(true);
  expect(night.user).toEqual(user(10));
  expect(events).toEqual([user(10)]);
});

it("核对系统队列期间拔电，不下发过时的夜间预约", async () => {
  const { run, calls, state } = setup();
  await night.sync();
  run.mockImplementationOnce(async () => {
    state.ac = false;
    return "[]";
  });
  await night.night({ on: true });
  expect(calls).toEqual([]);
  expect(await night.sync()).toEqual({ on: true, need: "power" });
});
