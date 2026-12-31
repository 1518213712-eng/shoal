import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { spawn } from "node:child_process";
import type WebSocket from "ws";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Peer } from "./gateway";
import { Remote } from "./remote";

vi.mock("node:child_process", async load => ({
  ...await load<typeof import("node:child_process")>(), spawn: vi.fn(),
}));
vi.mock("../own", () => ({ plainEnv: () => ({}), hire: () => new EventEmitter() }));

let remote: Remote;
let ticks = 0;
const writes: string[] = [];
const sent: string[] = [];
const clear = vi.fn();

function connect() {
  remote["s"].phone = { name: "test", since: Date.now() };
  remote["conn"] = {
    point: true, parcels: { clear }, calm: vi.fn(), end: vi.fn(),
    send: (msg: { t: string }) => sent.push(msg.t),
  } as unknown as Peer;
  remote["allow"]();
}

function renderer() {
  const commands: { t: string; display?: string; epoch?: number }[] = [];
  const ws = Object.assign(new EventEmitter(), {
    readyState: 1, bufferedAmount: 0, terminate: vi.fn(),
    send: (s: string | Buffer) => { if (typeof s === "string") commands.push(JSON.parse(s)); },
  });
  remote.attachHost(ws as unknown as WebSocket);
  const post = (msg: object) => ws.emit("message", Buffer.from(JSON.stringify(msg)), false);
  const ready = () => post({ t: "ready", displays: ["1", "2"].map(id => ({ id, name: id, w: 800, h: 600 })) });
  return { ws, commands, post, ready };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  ticks = writes.length = sent.length = 0;
  const interval = globalThis.setInterval;
  vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms: number) =>
    interval(() => { if (ms === 33) ticks++; fn(); }, ms)) as typeof setInterval);
  vi.mocked(spawn).mockImplementation(() => {
    const stdin = new PassThrough();
    stdin.on("data", data => writes.push(JSON.parse(String(data)).k));
    return Object.assign(new EventEmitter(), {
      stdin, stdout: new PassThrough(), stdio: [stdin, null, null, new PassThrough()],
    }) as unknown as ReturnType<typeof spawn>;
  });
  remote = new Remote({
    helper: process.execPath, phoneDir: "", addresses: () => [], cloudflared: () => undefined,
    log: () => {}, lang: () => "zh",
  });
});

afterEach(() => {
  remote.shutdown();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("切回聊天立刻清空阻塞帧，十秒内光标定时器不再唤醒", () => {
  connect();
  const eye = renderer();
  eye.ready();
  vi.advanceTimersByTime(500);
  const epoch = eye.commands.at(-1)!.epoch!;
  eye.ws.bufferedAmount = 2 ** 21;
  remote["feed"](epoch, Buffer.alloc(1024 * 1024));
  expect(remote["kept"]).toHaveLength(1);
  expect(ticks).toBeGreaterThan(0);
  remote["receive"]({ t: "eyes", on: false });
  ticks = 0;
  vi.advanceTimersByTime(10000);
  expect({ ticks, frames: remote["kept"].length }).toEqual({ ticks: 0, frames: 0 });
  expect(eye.commands.at(-1)?.t).toBe("stop");
  expect(writes).toContain("stopFrames");
  expect(writes).toContain("status");
});

it("冷启动先声明看屏，再补屏幕列表和首帧，切屏、重建时丢掉旧帧", () => {
  const needs: boolean[] = [];
  remote.onChange(() => needs.push(remote.needsCapture));
  connect();
  expect(needs).toEqual([false]);
  vi.advanceTimersByTime(120);
  expect(needs.at(-1)).toBe(true);
  expect(writes).not.toContain("display");
  const eye = renderer();
  eye.ready();
  expect(sent).toContain("displays");
  expect(eye.commands).toMatchObject([{ t: "start", display: "1" }]);
  const epoch = eye.commands[0]!.epoch!;
  const deliver = vi.spyOn(eye.ws, "send");
  const frame = Buffer.alloc(32);
  remote["feed"](epoch, frame);
  expect(deliver).toHaveBeenCalledWith(frame, expect.any(Function));
  remote["receive"]({ t: "look", display: "2" });
  expect(eye.commands.at(-1)).toMatchObject({ t: "start", display: "2" });
  eye.ws.emit("close");
  expect(remote.needsCapture).toBe(true);
  const next = renderer();
  next.ready();
  expect(next.commands).toMatchObject([{ t: "start", display: "2" }]);
  const send = vi.spyOn(next.ws, "send");
  remote["feed"](epoch, frame);
  expect(send).not.toHaveBeenCalled();
  remote["feed"](next.commands[0]!.epoch!, frame);
  expect(send).toHaveBeenCalledTimes(1);
});

it("直接聊天不先开窗，恢复看屏、后台和快速重连时不残留轮询", () => {
  connect();
  remote["receive"]({ t: "eyes", on: false });
  vi.advanceTimersByTime(10000);
  expect(remote.needsCapture).toBe(false);
  expect(ticks).toBe(0);
  remote["receive"]({ t: "eyes", on: true });
  expect(remote.needsCapture).toBe(true);
  const eye = renderer();
  eye.ready();
  remote["receive"]({ t: "eyes", on: false });
  remote["receive"]({ t: "eyes", on: true });
  remote["receive"]({ t: "eyes", on: true });
  vi.advanceTimersByTime(330);
  expect(ticks).toBe(10);
  remote["receive"]({ t: "rest", tell: true });
  expect(remote.needsCapture).toBe(false);
  expect(eye.commands.at(-1)?.t).toBe("stop");
  eye.ws.emit("close");
  vi.advanceTimersByTime(10000);
  expect(ticks).toBe(10);
  remote["receive"]({ t: "look" });
  expect(remote.needsCapture).toBe(true);
  const next = renderer();
  next.ready();
  expect(next.commands).toHaveLength(1);
  const old = remote["conn"]!;
  remote["disconnect"](old);
  expect(remote.needsCapture).toBe(false);
  next.ws.emit("close");
  connect();
  remote["disconnect"](old);
  vi.advanceTimersByTime(120);
  expect(remote.needsCapture).toBe(true);
  renderer().ready();
  vi.advanceTimersByTime(330);
  expect(ticks).toBe(20);
  remote.shutdown();
  vi.advanceTimersByTime(10000);
  expect(ticks).toBe(20);
  expect(vi.getTimerCount()).toBe(0);
});

it("锁定不等于熄屏，熄屏和睡眠时停采，唤醒恢复", () => {
  connect();
  remote["screen"]({ dark: false, locked: true });
  vi.advanceTimersByTime(120);
  const eye = renderer();
  eye.ready();
  expect(remote.needsCapture).toBe(true);
  remote["screen"]({ dark: true, locked: true });
  expect(remote.needsCapture).toBe(false);
  expect(eye.commands.at(-1)?.t).toBe("stop");
  vi.advanceTimersByTime(5000);
  expect(ticks).toBe(0);
  remote["screen"]({ dark: false, locked: false });
  expect(eye.commands.at(-1)?.t).toBe("start");
  remote.network(true);
  expect(remote.needsCapture).toBe(false);
  expect(eye.commands.at(-1)?.t).toBe("stop");
  remote.network(false);
  expect(remote.needsCapture).toBe(true);
  expect(eye.commands.map(m => m.t)).toEqual(["start", "stop", "start", "stop", "start"]);
});

it("首次看屏后才收到熄屏状态时仍按原约定点亮，主动熄屏后不自动点亮", () => {
  const light = vi.spyOn(remote, "light").mockResolvedValue(false);
  connect();
  vi.advanceTimersByTime(120);
  remote["screen"]({ dark: true });
  expect(light).toHaveBeenCalledTimes(1);
  remote["hush"] = Date.now();
  remote["receive"]({ t: "eyes", on: false });
  remote["receive"]({ t: "eyes", on: true });
  expect(light).toHaveBeenCalledTimes(1);
  expect(remote.needsCapture).toBe(false);
  remote["screen"]({ dark: false });
  expect(remote.needsCapture).toBe(true);
});

it("开始看屏又立即离开，迟到的屏幕列表和帧不会重启采集", () => {
  connect();
  remote["receive"]({ t: "eyes", on: true });
  const eye = renderer();
  remote["receive"]({ t: "eyes", on: false });
  eye.ready();
  eye.post({ t: "failed", why: "late" });
  vi.advanceTimersByTime(60000);
  expect(eye.commands.map(m => m.t)).toEqual(["stop"]);
  expect(ticks).toBe(0);
  expect(writes).not.toContain("display");
  expect(remote.needsCapture).toBe(false);
});
