import { afterEach, beforeEach, expect, it, vi } from "vitest";

let front = true;
const events: Record<string, () => void> = {};
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", { hidden: false, hasFocus: () => front, addEventListener(k: string, fn: () => void) { events[k] = fn; } });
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
  ["有活但无人操作", true, true, 5000, 13, 16, 40],
  ["有活，半分钟没人动", true, true, 40_000, 9, 11, 30],
  ["闲着几秒", true, false, 5_000, 4, 6, 20],
  ["闲了半分钟", true, false, 40_000, 1, 3, 16],
  ["切到别的应用，活还在跑", false, true, 0, 5, 7, 20],
  ["切到别的应用，没活", false, false, 0, 1, 2, 16],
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

it("隐藏后没有动画回调，重新可见只恢复一个循环", async () => {
  front = true;
  const { count } = await second(false, 5000);
  const before = count();
  Object.assign(document, { hidden: true });
  events.visibilitychange!();
  await vi.advanceTimersByTimeAsync(1000);
  expect(count()).toBe(before);
  expect(vi.getTimerCount()).toBe(0);
  Object.assign(document, { hidden: false });
  events.visibilitychange!();
  events.focus!();
  await vi.advanceTimersByTimeAsync(18);
  expect(count()).toBe(before + 1);
});

it("省电和减弱动态效果分别停住场景，输入仍能更新", async () => {
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => media);
  const { setLowPower, calm, sceneVersion } = await import("./pace");
  setLowPower(true);
  expect(calm.matches).toBe(true);
  const version = sceneVersion();
  await vi.advanceTimersByTimeAsync(5000);
  expect(sceneVersion()).toBe(version);
  events.keydown!();
  expect(sceneVersion()).toBeGreaterThan(version);
  media.matches = true;
  media.dispatchEvent(new Event("change"));
  setLowPower(false);
  expect(calm.matches).toBe(true);
  media.matches = false;
  media.dispatchEvent(new Event("change"));
  expect(calm.matches).toBe(false);
});

it("画像没变不重置画布，换头像和离开页面都解除旧图片回调", async () => {
  const images: HTMLImageElement[] = [];
  vi.stubGlobal("devicePixelRatio", 1);
  vi.stubGlobal("Image", class { constructor() { images.push(this as unknown as HTMLImageElement); } });
  const state = { avatar: "a" };
  vi.doMock("./state", () => ({ S: state }));
  try {
    const { Figure } = await import("./person");
    const widths: number[] = [];
    const figure = new Figure({ style: {}, getContext() { return {}; }, set width(value: number) { widths.push(value); } } as unknown as HTMLCanvasElement);
    figure.size(100, 200);
    figure.size(100, 200);
    expect(widths).toEqual([100]);
    const options = { aim: { x: 0, y: 0 }, who: "#000000", still: true, night: false };
    figure.step(0, options);
    const old = images.at(-1)!;
    state.avatar = "b";
    figure.step(0, options);
    expect(old.onload).toBeNull();
    figure.end();
    expect(images.at(-1)!.onload).toBeNull();
  } finally { vi.doUnmock("./state"); }
});

it("玻璃高光逐帧先读完位置再写样式", async () => {
  const order: string[] = [];
  const el = () => ({
    offsetWidth: 100, getBoundingClientRect: () => { order.push("read"); return { left: -300, top: -300, width: 100, height: 100 }; },
    style: { setProperty: () => order.push("write") },
  }) as unknown as HTMLElement;
  const { glint } = await import("./glint");
  glint(el(), el());
  (events.pointermove as unknown as (e: object) => void)({ clientX: 100, clientY: 100 });
  await vi.advanceTimersByTimeAsync(9);
  expect(order).toEqual(["read", "read", "write", "write", "write", "write"]);
});

it("玻璃尺寸和参数没变时不再编码位移图，也不重复写滤镜", async () => {
  const encode = vi.fn(() => "data:image/png;base64,"), setProperty = vi.fn();
  const node = () => ({ style: { setProperty }, appendChild() {}, remove() {}, setAttribute() {} });
  vi.stubGlobal("navigator", { userAgent: "Chrome" });
  vi.stubGlobal("CSS", { supports: () => true });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("Image", class { async decode() {} });
  vi.stubGlobal("document", {
    createElementNS: node, body: node(),
    createElement: () => ({ toDataURL: encode, getContext: () => ({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {},
    }) }),
  });
  let width = 30;
  const element = { ...node(), getBoundingClientRect: () => ({ width, height: 16 }) };
  const { glass } = await import("./glass");
  const panel = glass(element as unknown as HTMLElement, { radius: 4 });
  panel.set({ radius: 4 });
  panel.refresh();
  expect(encode).toHaveBeenCalledTimes(1);
  expect(setProperty).toHaveBeenCalledTimes(1);
  width++;
  panel.refresh();
  expect(encode).toHaveBeenCalledTimes(2);
  panel.destroy();
  await vi.advanceTimersByTimeAsync(30);
});

/** 假的动画：停没停、推到哪儿都看得见。撤掉以后再推会活过来，和浏览器一样。 */
function fake(name: string, iterations: number, at = 0, frame: object = { opacity: "0.2", easing: "ease" }) {
  let time = at, state = "running";
  return {
    animationName: name, effect: { getTiming: () => ({ iterations }), getKeyframes: () => [{ offset: 0, computedOffset: 0, composite: "auto", ...frame }] },
    get playState() { return state; }, get currentTime() { return time; },
    set currentTime(v: number) { time = v; state = "paused"; },
    pause() { state = "paused"; }, cancel() { state = "idle"; },
  };
}
it("一直循环的小动画停住，由主循环推；放一次就完的不管，撤掉的不再推", async () => {
  front = true;
  const old = fake("breathe", Infinity, 300), once = fake("rise", 1), added = fake("runshine", Infinity, 0, { backgroundPosition: "0 0", easing: "linear" }), other = fake("rise", 1);
  // 分格跳的浏览器自己放很省；要重新画一遍的，分格也没用
  const dot = fake("beat", Infinity, 0, { opacity: "0.25", easing: "steps(3)" }), bar = fake("rise-cells", Infinity, 0, { clipPath: "none", easing: "steps(9)" });
  Object.assign(document, { getAnimations: () => [old, once, dot, bar] });
  const { beat, beating, follow } = await import("./pace");
  expect(beating()).toBe(false);
  follow();
  expect([old.playState, once.playState, dot.playState, bar.playState, beating()]).toEqual(["paused", "running", "running", "paused", true]);
  bar.cancel();
  (events.animationstart as unknown as (e: object) => void)({ animationName: "runshine", target: { getAnimations: () => [added, other] } });
  expect([added.playState, other.playState]).toEqual(["paused", "running"]);
  await vi.advanceTimersByTimeAsync(500);
  beat();
  expect([old.currentTime, added.currentTime, once.currentTime]).toEqual([800, 500, 0]);
  old.cancel();
  await vi.advanceTimersByTimeAsync(100);
  beat();
  expect([old.playState, old.currentTime, added.currentTime, beating()]).toEqual(["idle", 800, 600, true]);
  added.cancel();
  beat();
  expect(beating()).toBe(false);
});
