import { afterEach, beforeEach, expect, it, vi } from "vitest";

let front = true;
const events: Record<string, () => void> = {};
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", { hidden: false, hasFocus: () => front, addEventListener() {} });
  vi.stubGlobal("addEventListener", (k: string, fn: () => void) => { events[k] = fn; });
  // 一秒刷新 125 次的屏幕：每次醒来都落在下一个刷新点上
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => setTimeout(() => fn(performance.now()), 8 - (performance.now() % 8)));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** 照主循环的写法跑一秒，数醒了几次、画了几帧。 */
async function second(busy: boolean, after: number) {
  const { again, due } = await import("./pace");
  let woke = 0, drew = 0;
  const loop = (t: number) => { woke++; if (due(t, busy)) drew++; again(loop); };
  await vi.advanceTimersByTimeAsync(after);
  requestAnimationFrame(loop);
  await vi.advanceTimersByTimeAsync(200);
  woke = drew = 0;
  await vi.advanceTimersByTimeAsync(1000);
  return { woke, drew, count: () => drew };
}

it.each([
  ["有活在跑，画满", true, true, 0, 50, 63, 130],
  ["闲着几秒", true, false, 5_000, 13, 16, 40],
  ["闲了半分钟", true, false, 40_000, 4, 6, 25],
  ["切到别的应用，活还在跑", false, true, 0, 5, 7, 25],
  ["切到别的应用，没活", false, false, 0, 1, 3, 25],
])("%s", async (_n, focus, busy, after, least, most, wakes) => {
  front = focus;
  const { woke, drew } = await second(busy, after);
  expect(drew).toBeGreaterThanOrEqual(least);
  expect(drew).toBeLessThanOrEqual(most);
  expect(woke).toBeLessThanOrEqual(wakes);
});

it("睡着时手一动，下一次刷新就画", async () => {
  front = true;
  const { count } = await second(false, 40_000);
  await vi.advanceTimersByTimeAsync(30);
  const before = count();
  events.pointermove!();
  await vi.advanceTimersByTimeAsync(20);
  expect(count()).toBeGreaterThan(before);
});
