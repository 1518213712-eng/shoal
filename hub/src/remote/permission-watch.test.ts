import { EventEmitter } from "node:events";
import { randomInt } from "node:crypto";
import { PassThrough } from "node:stream";
import { spawn } from "node:child_process";
import { networkInterfaces } from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Remote } from "./remote";

vi.mock("node:child_process", async importOriginal => ({
  ...await importOriginal<typeof import("node:child_process")>(), spawn: vi.fn(),
}));
vi.mock("node:os", async importOriginal => ({
  ...await importOriginal<typeof import("node:os")>(), networkInterfaces: vi.fn(() => ({})),
}));

const hour = 3600_000;
let remote: Remote;
let perms: { screen: boolean; input: boolean };
let active: number, peak: number;
const ask = vi.fn(), open = vi.fn();
const commands: string[] = [];

function helper() {
  const child = new EventEmitter();
  const stdin = new PassThrough(), stdout = new PassThrough();
  stdin.on("data", data => commands.push(...String(data).trim().split("\n").map(line => JSON.parse(line).k)));
  peak = Math.max(peak, ++active);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    active--;
    stdout.end();
    child.emit("close", 0);
  };
  const status = () => stdout.write(JSON.stringify({ k: "status", ...perms }) + "\n");
  return Object.assign(child, { stdin, stdout, status, close, kill: vi.fn(() => { close(); return true; }) });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  active = peak = commands.length = 0;
  perms = { screen: false, input: false };
  vi.mocked(spawn).mockImplementation(() => {
    const child = helper();
    setTimeout(child.status, 5);
    setTimeout(child.close, 10);
    return child as unknown as ReturnType<typeof spawn>;
  });
  remote = new Remote({
    helper: "fake-helper", phoneDir: "", cloudflared: () => undefined,
    addresses: () => [], lang: () => "zh", log: () => {}, ask, open,
  });
});

afterEach(() => {
  remote.shutdown();
  vi.useRealTimers();
});

it("空闲一小时不查，点击后未授权一小时最多复查 30 次", async () => {
  await vi.advanceTimersByTimeAsync(hour);
  expect(spawn).not.toHaveBeenCalled();
  remote.askPermission("input");
  await vi.advanceTimersByTimeAsync(hour);
  expect(spawn).toHaveBeenCalledTimes(31);
  expect(commands.filter(k => k === "ask")).toHaveLength(1);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledTimes(1);
  expect(networkInterfaces).not.toHaveBeenCalled();
  expect(peak).toBe(1);
  expect(active).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["screen", "input"] as const)("只等用户点的 %s，另一个没开也停止", async what => {
  remote.askPermission(what);
  await vi.advanceTimersByTimeAsync(3000);
  perms[what] = true;
  await vi.advanceTimersByTimeAsync(hour);
  expect(spawn).toHaveBeenCalledTimes(3);
  expect(remote.state().perms).toEqual(perms);
  expect(vi.getTimerCount()).toBe(0);
});

it("到上限后回到页面可单次刷新，再次申请重新计时", async () => {
  remote.askPermission("screen");
  await vi.advanceTimersByTimeAsync(hour);
  perms.screen = true;
  remote.look();
  await vi.advanceTimersByTimeAsync(hour);
  expect(remote.state().perms).toEqual(perms);
  expect(spawn).toHaveBeenCalledTimes(32);
  expect(ask).toHaveBeenCalledTimes(1);

  perms.screen = false;
  remote.askPermission("screen");
  await vi.advanceTimersByTimeAsync(100);
  expect(remote.state().perms.screen).toBe(false);
  perms.screen = true;
  await vi.advanceTimersByTimeAsync(hour);
  expect(remote.state().perms).toEqual(perms);
  expect(spawn).toHaveBeenCalledTimes(34);
  expect(ask).toHaveBeenCalledTimes(2);
  expect(open).toHaveBeenCalledTimes(2);
});

it("申请立即获准或状态未变都不再复查", async () => {
  perms.input = true;
  for (let i = 1; i <= 2; i++) {
    remote.askPermission("input");
    await vi.advanceTimersByTimeAsync(hour);
    expect(spawn).toHaveBeenCalledTimes(i);
    expect(vi.getTimerCount()).toBe(0);
  }
});

it("慢助手不重叠，切换申请后忽略旧回包，合并期间的刷新", async () => {
  const slow = helper();
  vi.mocked(spawn).mockReturnValueOnce(slow as unknown as ReturnType<typeof spawn>);
  remote.askPermission("screen");
  await vi.advanceTimersByTimeAsync(4500);
  remote.askPermission("input");
  remote.look();
  remote.look();
  expect(spawn).toHaveBeenCalledTimes(1);
  perms.input = true;
  slow.status();
  expect(remote.state().perms.input).toBe(false);
  perms.input = false;
  perms.screen = true;
  slow.close();
  await vi.advanceTimersByTimeAsync(100);
  expect(remote.state().perms).toEqual(perms);
  expect(commands.filter(k => k === "ask")).toHaveLength(2);
  perms.input = true;
  await vi.advanceTimersByTimeAsync(hour);
  expect(remote.state().perms).toEqual(perms);
  expect(spawn).toHaveBeenCalledTimes(3);
  expect(peak).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["stop", "suspend", "shutdown", "sleep"] as const)("%s 取消定时器和排队请求，拒收迟到的结果", async end => {
  const slow = helper();
  slow.kill.mockImplementation(() => true);
  vi.mocked(spawn).mockReturnValueOnce(slow as unknown as ReturnType<typeof spawn>);
  remote.askPermission("input");
  remote.look();
  if (end === "sleep") remote.network(true);
  else await remote[end]();
  expect(slow.kill).toHaveBeenCalledTimes(1);
  perms.input = true;
  slow.status();
  slow.close();
  await vi.advanceTimersByTimeAsync(hour);
  expect(remote.state().perms.input).toBe(false);
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("查询超时后可再次复查，关闭后不再拉起助手", async () => {
  const stuck = helper();
  vi.mocked(spawn).mockReturnValueOnce(stuck as unknown as ReturnType<typeof spawn>);
  remote.look();
  await vi.advanceTimersByTimeAsync(2000);
  expect(stuck.kill).toHaveBeenCalledTimes(1);
  perms.input = true;
  remote.look();
  await vi.advanceTimersByTimeAsync(100);
  expect(remote.state().perms.input).toBe(true);
  await remote.shutdown();
  remote.look();
  remote.askPermission("screen");
  await vi.advanceTimersByTimeAsync(hour);
  expect(spawn).toHaveBeenCalledTimes(2);
  expect(ask).not.toHaveBeenCalled();
  expect(peak).toBe(1);
});

it("授权窗口迟迟不返回，启动仍然最多等待 1.5 秒，结束时清掉排队的查询", async () => {
  await remote.shutdown();
  const gate = {
    port: Promise.resolve(randomInt(49152, 65536)), listen: vi.fn(), offer: () => "",
    revoke: vi.fn(), release: vi.fn(), hold: vi.fn(), close: vi.fn(),
  };
  remote = new Remote({
    helper: process.execPath, phoneDir: "", cloudflared: () => undefined,
    addresses: () => ["127.0.0.1"], lang: () => "zh", log: () => {}, ask, open, listen: () => gate,
  });
  const slow = helper();
  vi.mocked(spawn).mockReturnValueOnce(slow as unknown as ReturnType<typeof spawn>);
  remote.askPermission("screen");
  const starting = remote.start("lan");
  await vi.advanceTimersByTimeAsync(1499);
  expect(remote.state().stage).toBe("starting");
  await vi.advanceTimersByTimeAsync(1);
  expect(remote.state().stage).toBe("ready");
  await starting;
  remote.stop();
  await vi.advanceTimersByTimeAsync(hour);
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(active).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("普通聚焦不查，明确请求超时后聚焦只补一次只读检查", async () => {
  remote.focusPermissions();
  expect(spawn).not.toHaveBeenCalled();
  remote.askPermission("input");
  await vi.advanceTimersByTimeAsync(500);
  remote.focusPermissions();
  expect(spawn).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(hour);
  expect(spawn).toHaveBeenCalledTimes(31);
  perms.input = true;
  remote.focusPermissions();
  remote.focusPermissions();
  await vi.advanceTimersByTimeAsync(hour);
  expect(remote.state().perms.input).toBe(true);
  remote.focusPermissions();
  expect(spawn).toHaveBeenCalledTimes(32);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledTimes(1);
  expect(commands.filter(k => k === "ask")).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("已获准或页面已刷新，聚焦不重复查", async () => {
  perms.screen = true;
  remote.askPermission("screen");
  await vi.advanceTimersByTimeAsync(hour);
  remote.focusPermissions();
  expect(spawn).toHaveBeenCalledTimes(1);
  remote.askPermission("input");
  await vi.advanceTimersByTimeAsync(hour);
  remote.look();
  remote.focusPermissions();
  await vi.advanceTimersByTimeAsync(hour);
  expect(spawn).toHaveBeenCalledTimes(33);
});

it("最后一轮已准或随后断开，聚焦也不会拉起进程", async () => {
  remote.askPermission("screen");
  await vi.advanceTimersByTimeAsync(59_900);
  perms.screen = true;
  await vi.advanceTimersByTimeAsync(200);
  remote.focusPermissions();
  expect(spawn).toHaveBeenCalledTimes(31);
  remote.askPermission("input");
  await vi.advanceTimersByTimeAsync(hour);
  remote.stop();
  remote.focusPermissions();
  expect(spawn).toHaveBeenCalledTimes(62);
});
