import { describe, expect, it, vi } from "vitest";
import type { Job } from "../../product/contract";
import { mark } from "../../product/trail";
import { endOf, lane, reach, squeeze, stack } from "./course";

const MIN = 60000;
const job = (x: Partial<Job>) => ({ from: 0, state: "work", ...x }) as Job;

describe("时间摆到格子上", () => {
  it("还在做的时候轴的终点取整，越往后越粗，永远不比现在早", () => {
    expect(reach(1000)).toBe(0.5 * MIN);
    expect(reach(40_000)).toBe(MIN);
    expect(reach(11 * MIN)).toBe(15 * MIN);
    expect(reach(50 * 60 * MIN)).toBe(3 * 1440 * MIN);
    let last = 0;
    for (let ms = 1000; ms < 3 * 1440 * MIN; ms = Math.ceil(ms * 1.07)) { const r = reach(ms); expect(r).toBeGreaterThanOrEqual(ms); expect(r).toBeGreaterThanOrEqual(last); last = r; }
  });

  it("没开工和交回以后是空的，做着没动静是 0，有动静的那格亮", () => {
    let trail = mark(undefined, 60_000); trail = mark(trail, 61_000);
    const cells = lane(job({ from: 2 * MIN, to: 6 * MIN, state: "done", trail }), 0, 10 * MIN, 10, 99 * MIN);
    expect(cells.slice(0, 2)).toEqual([-1, -1]);
    expect(cells[3]).toBeGreaterThan(0);
    expect(cells[5]).toBe(0);
    expect(cells.slice(6)).toEqual([-1, -1, -1, -1]);
  });

  it("老记录没有动静数据，照实说不清楚；再短的活也至少占一格", () => {
    const cells = lane(job({ from: 0, to: 10, state: "done" }), 0, 60 * MIN, 20, 0);
    expect(cells[0]).toBeNaN();
    expect(cells.slice(1).every((v) => v === -1)).toBe(true);
    expect(lane(job({ from: 60 * MIN, to: 60 * MIN + 5, state: "done" }), 0, 60 * MIN, 20, 0).filter((v) => v !== -1)).toHaveLength(1);
  });

  it("没收到结果只画到最后一次动静，没动静只留派出点", () => {
    const j = job({ from: MIN, to: 6 * MIN, state: "done", ext: "cli" });
    expect(endOf(j, 10 * MIN)).toBe(MIN);
    j.trail = mark(undefined, 2 * MIN);
    expect(endOf(j, 10 * MIN)).toBe(3 * MIN);
    expect(lane(j, 0, 10 * MIN, 10, 10 * MIN).slice(3)).toEqual(Array(7).fill(-1));
    expect(endOf({ ...j, result: "完成" }, 10 * MIN)).toBe(6 * MIN);
    expect(endOf({ ...j, cut: "net" }, 10 * MIN)).toBe(6 * MIN);
  });

  it("隔了几天接着说的，中间的空档压短，先后不乱", () => {
    const day = 1440 * MIN, at = squeeze([[0, 10 * MIN], [3 * day, 3 * day + 10 * MIN], [5 * MIN, 8 * MIN]]);
    expect(at(0)).toBe(0);
    expect(at(3 * day + 10 * MIN)).toBeCloseTo(1, 6);
    expect(at(10 * MIN)).toBeGreaterThan(0.4);
    expect(at(3 * day) - at(10 * MIN)).toBeLessThan(0.12);
    expect(at(day)).toBeLessThanOrEqual(at(3 * day));
  });

  it("前一件做完，下一件接着用那一行；行数就是最多几位同时在做", () => {
    expect(stack([[0, 10], [2, 6], [6, 9], [10, 12], [11, 20]])).toEqual([0, 1, 1, 0, 1]);
    expect(Math.max(...stack(Array.from({ length: 12 }, (_, i): [number, number] => [i, 100])))).toBe(11);
  });
});

it("航迹批量量宽，复用节点交回后不再每半秒重画，离开后不沿用旧跨度", async () => {
  const order: string[] = [], strokes: number[] = [];
  const canvas = (id: string) => ({
    dataset: { job: id }, parentElement: { querySelector: () => null },
    get clientWidth() { order.push("read"); return 50; },
    getContext: () => ({ clearRect: () => order.push("paint"), fillRect: (x: number) => strokes.push(x) }),
  });
  const lines = [canvas("a"), canvas("b")];
  const card = { dataset: { k: "card" }, style: { setProperty() {} }, querySelectorAll: () => lines, querySelector: () => null };
  vi.stubGlobal("document", { querySelector: () => ({ querySelectorAll: () => [card] }) });
  vi.stubGlobal("ResizeObserver", class { observe() {} });
  vi.stubGlobal("devicePixelRatio", 1);
  vi.doMock("./live", () => ({ latest: new Map() }));
  vi.doMock("./water", () => ({ colorOf: () => "#000" }));
  vi.doMock("./state", () => ({ S: { night: false } }));
  vi.doMock("./data", () => ({ tick: String }));
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  try {
    const { seeTracks, stepTracks } = await import("./tracks");
    const show = (state: string, to?: number) => seeTracks({ subs: ["a", "b"].map(id => ({
      id, state, job: { id, from: 0, to, state },
    })) } as unknown as import("./data").Talk);
    show("work");
    stepTracks(0, true);
    expect(order).toEqual(["read", "read", "paint", "paint"]);
    show("done", 30000);
    stepTracks(0, true);
    order.length = 0;
    clock.mockReturnValue(2000);
    stepTracks(0, true);
    expect(order).toEqual([]);
    seeTracks();
    show("done", 1000);
    strokes.length = 0;
    stepTracks(0.01, false);
    expect(strokes.at(-1)).toBe(45);
  } finally {
    clock.mockRestore();
    vi.unstubAllGlobals();
    for (const name of ["./live", "./water", "./state", "./data"]) vi.doUnmock(name);
  }
});
