import { expect, it, vi } from "vitest";

vi.mock("./state", () => ({ S: {}, board: () => undefined, liveHere: () => true, runs: () => [] }));
vi.mock("./live", () => ({ A: { settings: {} }, rev: {} }));
vi.mock("./water-scroll", () => ({ listenScroll() {} }));
vi.mock("./ascii-sharks/renderer", () => ({
  AsciiRenderer: class {
    bg = { getContext: () => null };
    looks = new Map();
    setFontFamily() {}
    render = vi.fn();
  },
}));

it("后台打开的水面首帧可见，忙时降到每秒六帧，隐藏后停画", async () => {
  const canvas = { querySelectorAll: () => [], addEventListener() {}, style: {} };
  vi.stubGlobal("document", { hidden: false, hasFocus: () => false, addEventListener() {}, querySelector: () => canvas });
  vi.stubGlobal("addEventListener", vi.fn());
  vi.stubGlobal("MutationObserver", class { observe() {} });
  vi.stubGlobal("ResizeObserver", class { observe() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  try {
    const { stepWater, render, paint, geo, pool } = await import("./water");
    const { due } = await import("./pace");
    const step = vi.spyOn(pool, "step");
    geo.W = 1440;
    function frame(ms: number) {
      if (!due(ms, true)) return;
      stepWater(0.01);
      render(0.01);
    }
    frame(0);
    expect(step).toHaveBeenCalledOnce();
    expect(paint.render).toHaveBeenCalledOnce();
    for (let t = 10; t < 1000; t += 10) frame(t);
    expect(paint.render).toHaveBeenCalledTimes(6);
    Object.assign(document, { hidden: true });
    frame(2000);
    stepWater(0.01);
    render(0.01);
    expect(paint.render).toHaveBeenCalledTimes(6);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("减弱动态且未聚焦时，窄窗滚动和恢复可见都更新遮罩", async () => {
  vi.resetModules();
  const measure = vi.fn(() => ({}));
  const events = new Map<string,()=>void>();
  const listen = (k:string,fn:()=>void) => events.set(k,fn);
  const canvas = { querySelectorAll: () => [], addEventListener: listen, style: {}, getBoundingClientRect:measure };
  vi.stubGlobal("document", { hidden:false,hasFocus:()=>false,addEventListener:listen,querySelector:()=>canvas });
  vi.stubGlobal("addEventListener",vi.fn());
  vi.stubGlobal("MutationObserver",class { observe() {} });
  vi.stubGlobal("ResizeObserver",class { observe() {} });
  vi.stubGlobal("matchMedia",()=>({matches:true,addEventListener() {}}));
  try {
    const { stepWater, render, geo } = await import("./water");
    geo.W = 720;
    const frame = () => { stepWater(0); render(0); };
    frame(); frame();
    expect(measure).toHaveBeenCalledTimes(1);
    events.get("scroll")!(); frame();
    expect.soft(measure).toHaveBeenCalledTimes(2);
    Object.assign(document,{hidden:true}); frame();
    Object.assign(document,{hidden:false}); events.get("visibilitychange")!(); frame();
    expect(measure).toHaveBeenCalledTimes(3);
  } finally { vi.unstubAllGlobals(); }
});
