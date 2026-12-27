import { expect, it } from "vitest";
import { atomsOf } from "./atoms";

const page = (w: number, h: number, on: (x: number, y: number) => boolean) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y)) d[(y * w + x) * 4 + 3] = 255; return d; };

it("只有有字的地方才碎成格子，位置落在原来的字上", () => {
  const a = atomsOf(page(100, 40, (x, y) => x >= 20 && x < 30 && y >= 10 && y < 20), 100, 40, 300, 500, 2, () => 0.5);
  expect(a).toHaveLength(25);
  expect(a.every((p) => p.x >= 320 && p.x < 330 && p.y >= 510 && p.y < 520)).toBe(true);
  expect(atomsOf(page(50, 50, () => false), 50, 50, 0, 0, 2)).toEqual([]);
});

it("离鲨鱼近的右边先动，左边最晚", () => {
  const a = atomsOf(page(200, 10, () => true), 200, 10, 0, 0, 2, () => 0);
  const right = a.filter((p) => p.x > 190), left = a.filter((p) => p.x < 10);
  expect(Math.max(...right.map((p) => p.wait))).toBeLessThan(Math.min(...left.map((p) => p.wait)));
});

it("一大段话也不会碎出太多", () => {
  let n = 0; const rand = () => (n = (n * 16807 + 11) % 2147483647) / 2147483647;
  const a = atomsOf(page(900, 200, () => true), 900, 200, 0, 0, 2, rand);
  expect(a).toHaveLength(900);
  expect(atomsOf(page(900, 200, () => true), 900, 200, 0, 0, 2, () => 0)).toHaveLength(900);
});
