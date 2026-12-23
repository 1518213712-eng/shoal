import { expect, it } from "vitest";
import { COLS, field, ROWS } from "./shoal";

const bright = (f: Float32Array, from = 0.35) => [...f].filter((v) => v >= from).length;

it("关着是一条，开了是一群，亮度始终在 0 到 1 之间", () => {
  const one = field(0, 0, 0), many = field(0, 1, 0);
  expect(one).toHaveLength(COLS * ROWS);
  expect(bright(one)).toBeLessThan(25);
  expect(bright(many)).toBeGreaterThan(bright(one) + 25);
  for (let t = 0; t < 6; t += 0.37) for (const k of [0, 0.3, 0.7, 1]) for (const v of field(t, k, t * 9, t / 6)) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
});

it("一群里没有一条游出画面右边", () => {
  for (let t = 0; t < 12; t += 0.21) { const f = field(t, 1, 0); let last = 0; for (let i = 0; i < f.length; i++) if (f[i]! >= 0.9) last = Math.max(last, i % COLS); expect(last).toBeLessThan(COLS - 1); expect(last).toBeGreaterThan(COLS * 0.7); }
});
