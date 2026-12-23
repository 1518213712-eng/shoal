import { expect, it } from "vitest";
import { HUES, hueAt, hueOf, tintOf } from "./waters";

const light = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p) as [number, number]; return (x + 0.05) / (y + 0.05); };

it("一天二十四小时都有水色，夜里跨过零点", () => {
  expect([0, 4, 5, 7, 8, 15, 16, 18, 19, 23].map(hueAt)).toEqual(["abyss", "abyss", "dawn", "dawn", "reef", "reef", "ember", "ember", "abyss", "abyss"]);
  expect(hueOf(undefined, new Date(2026, 0, 1, 12))).toBe("reef");
  expect(hueOf("ink", new Date(2026, 0, 1, 12))).toBe("ink");
});

const FISH = ["#e07a55", "#12ab86", "#4186f5", "#b5ab94", "#dfe2ea", "#27b2ff", "#7466ff", "#f0416f", "#6be0b0", "#c3c9d6", "#5a78ff"];
for (const hue of HUES) for (const night of [true, false]) it(`${hue} ${night ? "深" : "浅"}：字看得清，水不抢鱼`, () => {
  const c = tintOf(hue, night), ink = night ? "#f0f3f6" : "#0d1014", soft = night ? "#b4bcc6" : "#47505b";
  for (const under of [c.bg, c.panel, c.deep]) { expect(contrast(ink, under)).toBeGreaterThan(10); expect(contrast(soft, under)).toBeGreaterThan(5); }
  for (const under of [c.bg, c.panel]) expect(contrast(c.accent, under)).toBeGreaterThan(4.5);
  expect(contrast(c.on, c.accent)).toBeGreaterThan(4.5);
  if (night) for (const f of FISH) expect(contrast(f, c.deep), f).toBeGreaterThan(3);
});

it("总览的点阵数字、说明和重点文字能直接压在水底上", () => {
  for (const hue of HUES) for (const night of [true, false]) {
    const { deep, lit, accent } = tintOf(hue, night);
    // 和 home.css 的 --w-num、style.css 的 --faint 同步，数字在白天借用强调色。
    expect(contrast(night ? lit : accent, deep), hue).toBeGreaterThanOrEqual(3);
    for (const color of [night ? "#aeb6c0" : "#49525d", accent]) {
      expect(contrast(color, deep), hue).toBeGreaterThanOrEqual(4.5);
    }
  }
});
