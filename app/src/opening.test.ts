import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("./live", () => ({ shell: false, A: {} }));
vi.mock("./water", () => ({ calmly: Object.assign(new EventTarget(), { matches: false }) }));
vi.mock("./opening/scene", () => ({ scene: () => ({ prepare() {}, draw() {} }) }));

beforeEach(async () => {
  vi.resetModules();
  Object.assign((await import("./water")).calmly, { matches: false });
  vi.stubGlobal("location", { search: "" });
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: data.get.bind(data), setItem: data.set.bind(data) });
});
afterEach(() => { vi.unstubAllGlobals(); });

it("本地午夜换日，同日第二次只放收尾", async () => {
  const { openingMode } = await import("./opening");
  const day = new Date(2026, 11, 31, 23, 59);
  expect(openingMode(day)).toBe("full");
  expect(openingMode(day)).toBe("short");
  expect(openingMode(new Date(2027, 0, 1))).toBe("full");
});
it("存储读写失败都用短版", async () => {
  const { openingMode } = await import("./opening");
  localStorage.setItem = () => { throw Error(); };
  expect(openingMode()).toBe("short");
  localStorage.getItem = () => { throw Error(); };
  expect(openingMode()).toBe("short");
});
it("设置关闭和减少动态时不播放", async () => {
  const { openingMode } = await import("./opening");
  localStorage.setItem("shark-opening", "off");
  expect(openingMode()).toBeUndefined();
  localStorage.setItem("shark-opening", "on");
  Object.assign((await import("./water")).calmly, { matches: true });
  expect(openingMode()).toBeUndefined();
});
it.each(["keydown", "pointerdown", "wheel", "click"])("就绪后 %s 当场跳过", async name => {
  const { opening, openingMode } = await import("./opening");
  openingMode();
  const body = Object.assign(new EventTarget(), { append() {} });
  const focus = vi.fn(), remove = vi.fn();
  class Key extends Event { key = "a"; }
  vi.stubGlobal("KeyboardEvent", Key);
  vi.stubGlobal("window", body);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { body, querySelector: () => ({ focus }),
    createElement: () => ({ setAttribute() {}, remove }) }));
  for (const f of ["requestAnimationFrame", "cancelAnimationFrame", "cancelIdleCallback"]) vi.stubGlobal(f, vi.fn());
  opening.start();
  expect(opening.on).toBe(true);
  opening.ready();
  const event = name === "keydown" ? new Key(name) : new Event(name);
  body.dispatchEvent(event);
  expect(opening.on).toBe(false);
  expect(remove).toHaveBeenCalledOnce();
  if (name === "keydown") expect(focus).toHaveBeenCalledOnce();
  expect(event.defaultPrevented).toBe(false);
});

it("短版不等后台，模拟 60 帧的画面在 600 毫秒内撤掉", async () => {
  // 画面按 performance.now() 走帧，假时钟要连它一起接管，否则量到的是真实的一两毫秒。
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    const { opening, openingMode } = await import("./opening");
    openingMode();
    let shown = 0, gone = 0;
    const body = { append() { shown = performance.now(); } };
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", Object.assign(new EventTarget(), { body,
      createElement: () => ({ setAttribute() {}, remove() { gone = performance.now(); } }) }));
    vi.stubGlobal("requestAnimationFrame", (fn: () => void) => setTimeout(fn, 17));
    vi.stubGlobal("cancelAnimationFrame", clearTimeout);
    vi.stubGlobal("cancelIdleCallback", vi.fn());
    vi.stubGlobal("document", Object.assign(document, { getElementById: () => ({
      animate: () => ({ pause() {}, cancel() {} }),
    }) }));
    opening.start();
    await vi.advanceTimersByTimeAsync(600);
    expect(opening.on).toBe(false);
    expect(gone - shown).toBeGreaterThanOrEqual(500);
    expect(gone - shown).toBeLessThanOrEqual(600);
  } finally { vi.useRealTimers(); }
});
