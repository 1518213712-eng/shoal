import { expect, it, vi } from "vitest";
import type { Member } from "../../product/contract";

vi.mock("./state", () => ({ S: {}, board: () => undefined, liveHere: () => true, runs: () => [] }));
vi.mock("./live", () => ({ A: { settings: {}, members: [] }, rev: { members: 0 } }));
vi.mock("./water-scroll", () => ({ listenScroll() {} }));
vi.mock("./ascii-sharks/renderer", () => ({
  AsciiRenderer: class {
    bg = { getContext: () => null };
    looks = new Map();
    setFontFamily() {}
    render = vi.fn();
  },
}));

function stubWater() {
  const canvas = { querySelectorAll: () => [], addEventListener() {}, style: {} };
  vi.stubGlobal("document", { hidden: false, hasFocus: () => false, addEventListener() {}, querySelector: () => canvas });
  vi.stubGlobal("addEventListener", vi.fn());
  vi.stubGlobal("MutationObserver", class { observe() {} });
  vi.stubGlobal("ResizeObserver", class { observe() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
}

it("后台打开的水面首帧可见，忙时降到每秒六帧，隐藏后停画", async () => {
  stubWater();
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

it("分工表没有额度百分比时，接口和自建鲨鱼仍按厂商着色，订阅保留原来的额度遮罩", async () => {
  vi.resetModules();
  stubWater();
  const { A, rev } = await import("./live");
  const { S } = await import("./state");
  const { paint, pool, stepWater } = await import("./water");
  const { ai, vendorLook } = await import("./data");
  const cases = [
    ["anthropic", "claude", "claude", "#e07a55", "#e07a55"],
    ["deepseek", "deepseek", "codex", "#5a78ff", "#5a78ff"],
    ["xai", "grok", "codex", "#4c505c", "#dfe2ea"],
    ["openai", "codex", "codex", "#0f8f70", "#12ab86"],
    ["gemini", "gemini", "gemini", "#4186f5", "#4186f5"],
    ["stitch", "stitch", "claude", "#4186f5", "#4186f5"],
    ["custom", "custom", "codex", "#8fa3b8", "#8fa3b8"],
  ] as const;
  const apis: Member[] = cases.map(([, base, harness], i) => ({
    id: "api-" + i, name: "接口 " + i, kind: "api", base, harness, state: "ready", models: [],
    ...(base === "stitch" ? { tool: true } : {}),
    ...(base === "deepseek" ? { money: { left: 12, unit: "CNY" } } : {}),
  }));
  const agent: Member = { ...apis[1]!, kind: "agent", id: "agent-1", agent: { of: "api-1", model: "m", effort: "high", job: "", call: true } };
  const claude: Member = { ...apis[0]!, kind: "sub", id: "claude" };
  const codex: Member = { ...apis[3]!, kind: "sub", id: "codex", wins: [{ name: "week", left: 45 }] };
  const subAgent: Member = { ...claude, kind: "agent", id: "agent-2", agent: { ...agent.agent!, of: "claude" } };
  const members = [...apis, agent, claude, codex, subAgent];
  const slot = "api-0|m#lane";
  try {
    A.members = members;
    Object.assign(S, { table: true });
    for (const m of members) pool.add(m.id, ai(m.id).kind, 60, 100, 100);
    pool.add(slot, ai("api-0").kind, 60, 100, 100);
    const look = (id: string) => paint.looks.get(pool.get(id)!.id)!;
    for (const night of [false, true]) {
      Object.assign(S, { night });
      rev.members++;
      stepWater(0);
      for (const [i, [preset, , , day, dark]] of cases.entries()) {
        const id = apis[i]!.id;
        expect(ai(id).icon).toBe(vendorLook(preset).icon);
        expect(look(id).skin).toEqual((night ? dark : day).slice(1).match(/../g)!.map(c => parseInt(c, 16)));
        expect.soft(look(id).fill, preset).toBeUndefined();
      }
      expect(look(agent.id).skin).toEqual(look("api-1").skin);
      expect.soft(look(agent.id).fill).toBeUndefined();
      expect(look(slot).skin).toEqual(look("api-0").skin);
      expect.soft(look(slot).fill).toBeUndefined();
      expect(look("claude").fill).toBe(-1);
      expect(look(subAgent.id).fill).toBe(-1);
      expect(look("codex").fill).toBe(0.45);
      expect(look("claude").skin).toEqual(look("api-0").skin);
      expect(look("codex").skin).toEqual(look("api-3").skin);
    }
    apis[0]!.wins = [{ name: "day", left: 32 }];
    apis[1]!.money!.left = 0;
    rev.members++;
    stepWater(0);
    expect(look(slot).fill).toBe(0.32);
    expect(look("api-1").fill).toBe(0);
    expect(look(agent.id).fill).toBe(0);
    Object.assign(S, { table: false });
    rev.members++;
    stepWater(0);
    expect(look("api-1").fill).toBeUndefined();
    expect(look("codex").fill).toBeUndefined();
  } finally {
    A.members = [];
    Object.assign(S, { table: false, night: false });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
