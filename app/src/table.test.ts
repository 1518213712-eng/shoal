import { expect, it, vi } from "vitest";
import { members, TABLE, trayApis, trayMembers } from "./data";

vi.mock("./live", () => ({
  call: vi.fn().mockResolvedValue({}),
  A: { lanes: [], settings: {}, members: [
    { id: "api-a", kind: "api", base: "stitch", name: "Google Stitch", models: [], state: "ready", tool: true },
    { id: "api-b", kind: "api", base: "deepseek", models: [{id:"m"}, {id:"m2"}], state: "ready" },
    { id: "api-c", kind: "api", base: "other", tool: true },
  ] },
  rev: { members: 1 },
}));

it("Stitch 只进分工表的 API 备选池，不进总控和单独对话的候选", () => {
  expect(trayMembers()).toEqual(["api-a", "api-b"]);
  expect(trayApis().map(m => m.id)).toEqual(["api-a", "api-b"]);
  expect(members()).toEqual(["api-b"]);
});

vi.mock("./state", () => ({ S: { table: true, side: true } }));
vi.mock("./water-scroll", () => ({ listenScroll() {}, viewport() {} }));
vi.mock("./ascii-sharks/renderer", () => ({ AsciiRenderer: class { looks = new Map(); setFontFamily() {} } }));
vi.mock("./bits", () => ({ esc: String, logo: () => "", toggle: () => "" }));

it("画布上的 Stitch 拖入车道后，提交不带模型的成员", async () => {
  const events: Record<string, (e: object) => void> = {};
  const canvas = {
    querySelectorAll: () => [], style: {}, clientWidth: 1400, clientHeight: 900, setPointerCapture() {},
    addEventListener: (k: string, cb: (e: object) => void) => { events[k] = cb; },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  };
  vi.stubGlobal("document", { hidden: false, hasFocus: () => true, addEventListener() {}, querySelector: (q: string) => (q === "#tbar-spread" ? null : canvas), documentElement: { style: { setProperty() {} } } });
  vi.stubGlobal("MutationObserver",class { observe() {} });
  vi.stubGlobal("ResizeObserver",class { observe() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal("addEventListener", vi.fn());
  vi.useFakeTimers();
  try {
    const water = await import("./water"), { drawTable } = await import("./table"), { call } = await import("./live");
    TABLE.push({ id: "art", name: "设计", hint: "", how: "auto", team: [], spare: [] });
    water.layout();
    const { slots, grid, geo } = water;
    const host = { classList: { toggle() {} }, querySelector: () => ({ querySelector: () => ({}) }), parentElement: { style: { setProperty() {} } } } as unknown as HTMLElement;
    drawTable(host);
    expect(host.innerHTML).toContain("Google Stitch</b><small>出图</small>");
    const spot = slots.find(s => s.id === "api-a" && s.zone === "tray")!;
    events.pointerdown({ clientX: spot.x, clientY: spot.y });
    const to = { clientX: grid.team + 10, clientY: geo.TOP + 40 };
    events.pointermove(to);
    events.pointerup({ ...to, type: "pointerup" });
    expect(TABLE[0].team).toEqual([{ who: "api-a", model: "" }]);
    await vi.advanceTimersByTimeAsync(400);
    expect(call).toHaveBeenCalledWith("lanes.set", { lanes: [expect.objectContaining({ team: [{ who: "api-a", model: "" }] })] });

    // 堆叠清单已经显示厂商图标，窄版画布不应再保留对应鲨鱼。回到临界宽度后槽位和鲨鱼都恢复。
    TABLE.push({ id: "art", name: "设计", hint: "", how: "auto", team: [{ who: "api-a", model: "" }], spare: [] });
    canvas.clientWidth = 1279;
    water.layout(true);
    expect(water.slots).toEqual([]);
    expect(water.pool.sharks).toEqual([]);
    canvas.clientWidth = 1280;
    water.layout(true);
    const restored = water.slots.find(s => s.id === "api-a" && s.zone === "team");
    expect(restored).toBeDefined();
    const shark = water.pool.get(`${restored!.id}|${restored!.model}#art`);
    expect(shark).toBeDefined();
    expect(shark!.nodes[0]).toBeCloseTo(restored!.x);
    expect(shark!.nodes[1]).toBeCloseTo(restored!.y);

    // 拖到一半被系统打断：成员留在原处，也不往后台存。
    const saved = vi.mocked(call).mock.calls.length;
    events.pointerdown({ clientX: restored!.x, clientY: restored!.y });
    events.pointermove({ clientX: restored!.x + 300, clientY: 880 });
    events.pointercancel({ clientX: restored!.x + 300, clientY: 880, type: "pointercancel" });
    expect(TABLE[0]!.team).toEqual([{ who: "api-a", model: "" }]);
    await vi.advanceTimersByTimeAsync(400);
    expect(vi.mocked(call).mock.calls.length).toBe(saved);

    // 换到别的类时，手动设过的强度和速度都要跟着走，明确指定的标准速度也算。
    TABLE.length = 0;
    TABLE.push({ id: "a", name: "甲", hint: "", how: "auto", team: [{ who: "api-b", model: "m", effort: "high", fast: false }], spare: [] }, { id: "b", name: "乙", hint: "", how: "auto", team: [], spare: [] });
    water.move({ lane: "a", zone: "team", id: "api-b", model: "m" }, { lane: TABLE[1]!, zone: "spare" }, 0);
    expect(TABLE[0]!.team).toEqual([]);
    expect(TABLE[1]!.spare).toEqual([{ who: "api-b", model: "m", effort: "high", fast: false }]);
    const a = TABLE[0]!, b = TABLE[1]!, drag = { lane:"a", zone:"team" as const, id:"api-b", model:"m" };
    a.team = [b.spare.pop()!, {who:"api-a",model:""}];
    const original = structuredClone(a.team);
    b.team = [{who:"x",model:""}, {who:"y",model:""}, {who:"z",model:""}];
    water.move(drag, {lane:b,zone:"team"}, 0);
    expect.soft(a.team).toEqual(original);
    b.team = [{who:"api-b",model:"m"}];
    water.move(drag, {lane:b,zone:"team"}, 1);
    expect(b.team).toEqual([{who:"api-b",model:"m"},{...original[0],model:"m2"}]);
  } finally {
    TABLE.length = 0;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
