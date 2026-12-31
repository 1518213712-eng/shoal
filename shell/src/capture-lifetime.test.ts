import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CaptureLifetime } from "./capture-lifetime";

const build = vi.fn(), destroy = vi.fn();
let windows: CaptureLifetime;
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  windows = new CaptureLifetime(build, destroy);
});
afterEach(() => { vi.useRealTimers(); });

it("配对、聊天和断线待连十二小时不开窗", () => {
  for (const stage of ["standby", "ready", "asking", "live", "ready"] as const)
    windows.watch(stage, false, false);
  vi.advanceTimersByTime(12 * 3600_000);
  expect(build).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("快速切页复用，连续停看不延长五秒，重新看屏再建", () => {
  windows.watch("live", false, true);
  windows.watch("live", false, false);
  vi.advanceTimersByTime(4999);
  windows.watch("live", false, true);
  vi.advanceTimersByTime(10000);
  expect(build).toHaveBeenCalledTimes(1);
  expect(destroy).not.toHaveBeenCalled();
  windows.watch("live", false, false);
  vi.advanceTimersByTime(4999);
  windows.watch("live", false, false);
  vi.advanceTimersByTime(1);
  expect(destroy).toHaveBeenCalledTimes(1);
  windows.watch("live", false, true);
  expect(build).toHaveBeenCalledTimes(2);
});

it.each(["ready", "off", "standby", "live"] as const)("%s 断开或退后台立即释放，重连不受旧计时器影响", stage => {
  windows.watch("live", false, true);
  windows.watch("live", false, false);
  windows.watch(stage, stage === "live", false);
  expect(destroy).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
  windows.watch("live", false, true);
  vi.advanceTimersByTime(6000);
  expect(build).toHaveBeenCalledTimes(2);
  expect(destroy).toHaveBeenCalledTimes(1);
});

it("只在看屏期间恢复崩溃的采集页", () => {
  windows.watch("live", false, true);
  windows.lost();
  vi.advanceTimersByTime(60000);
  expect(build).toHaveBeenCalledTimes(2);
  windows.lost();
  windows.watch("live", false, false);
  vi.advanceTimersByTime(60000);
  expect(build).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});
