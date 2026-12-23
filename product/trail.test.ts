import { describe, expect, it } from "vitest";
import { busiest, mark, type Trail } from "./trail";

const run = (secs: number[]) => secs.reduce<Trail | undefined>((t, s) => mark(t, s * 1000), undefined)!;

describe("一路上的动静", () => {
  it("一秒一格，中间没动静的补零", () => {
    expect(run([0, 1, 4])).toEqual({ every: 1, n: "99009", k: 1, at: 4 });
  });
  it("同一秒里的只算一次，还是原来那一份", () => {
    const t = run([0, 1]);
    expect(mark(t, 1900)).toBe(t);
    expect(mark(t, 200)).toBe(t);
  });
  it("记满了两格并一格，格数不超过上限，最后一次动静的时间不丢", () => {
    let t: Trail | undefined;
    for (let s = 0; s < 3600; s++) {
      if (s % 100 < 50) t = mark(t, s * 1000);
      if (t) expect(t.n.length).toBeLessThanOrEqual(96);
    }
    expect(t!.every).toBe(64);
    expect(t!.at).toBe(3549);
    // 一半时间在忙：没有哪一格是满的空白，也不该整条都顶到 9
    const avg = [...t!.n].reduce((a, c) => a + Number(c), 0) / t!.n.length;
    expect(avg).toBeGreaterThan(3.5);
    expect(avg).toBeLessThan(7);
  });
  it("停了一大段再动，中间那段是零", () => {
    const t = run([0, 1, 2, 600]);
    expect(t.every).toBe(8);
    expect(t.n.slice(1, -1)).toMatch(/^0+$/);
    expect(Number(t.n.at(-1))).toBeGreaterThan(0);
  });
  it("取一段里最忙的那一格", () => {
    const t = run([0, 1, 4]);
    expect(busiest(t, 0, 1000)).toBe(9);
    expect(busiest(t, 2000, 4000)).toBe(0);
    expect(busiest(t, 2000, 4500)).toBe(9);
    expect(busiest(t, 9000, 12000)).toBe(0);
  });
});
