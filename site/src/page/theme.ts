// 水色、昼夜、语言。选过的记住；鼠标点哪儿，新的水色就从哪儿漫开。
import { TINTS, HUES, tintOf, type Hue } from "../../../shared/waters";
import type { Shade } from "../ocean";

const parts = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const mix = (a: string, b: string, k: number) => { const q = parts(b); return "#" + parts(a).map((v, i) => Math.round(v + (q[i]! - v) * k).toString(16).padStart(2, "0")).join(""); };
const light = (hex: string) => { const [r, g, b] = parts(hex).map((n) => { const v = n / 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r! + .7152 * g! + .0722 * b!; };

/** top 的算法和 app/src/tint.ts 一样：能压住字的、最浓的水色。 */
export function shade(hue: Hue, night: boolean): Shade {
  const t = tintOf(hue, night); let k = 0;
  while (k < 1) { const l = light(mix(t.deep, t.mid, k + .02)); if (night ? l > .043 : l < .6) break; k += .02; }
  return { ...t, top: mix(t.deep, t.mid, k), night };
}
const KEYS = ["bg", "panel", "deep", "top", "mid", "lit", "accent", "on"] as const;
export const blend = (a: Shade, b: Shade, k: number): Shade => k <= 0 ? a : k >= 1 ? b : { ...(Object.fromEntries(KEYS.map((n) => [n, mix(a[n], b[n], k)])) as unknown as Shade), night: k < .5 ? a.night : b.night };
export const vars = (s: Shade) => KEYS.map((k) => `--w-${k}:${s[k]}`).join(";");
/** 打包时写进样式里：脚本没跑起来之前颜色就是对的。 */
export const sheet = () => HUES.flatMap((h) => [true, false].map((n) => `[data-hue=${h}][data-theme=${n ? "black" : "white"}]{${vars(shade(h, n))}}`)).join("\n");

const root = typeof document === "undefined" ? null : document.documentElement;
export interface Pick { hue: Hue; night: boolean }
export const pick: Pick = { hue: "abyss", night: true };
if (root) { const h = root.dataset.hue as Hue; if (h in TINTS) pick.hue = h; pick.night = root.dataset.theme !== "white"; }

const keep = (k: string, v: string) => { try { localStorage.setItem("shoal." + k, v); } catch { /* 隐私模式写不进去，只是不记住 */ } };
export const remember = (k: "lang" | "water" | "night", v: string) => {
  keep(k, v); const u = new URL(location.href); if (u.searchParams.has(k)) { u.searchParams.set(k, v); history.replaceState(null, "", u); }
};

/** 页面此刻的颜色。章节可以借走（夜里那一段、天亮），松手就回到选好的那种。 */
let shown = "";
export let now: Shade = shade(pick.hue, pick.night);
export function paint(s: Shade, hue: Hue) {
  now = s; const next = vars(s);
  if (next === shown || !root) return;
  shown = next; root.style.cssText = root.style.cssText.replace(/--w-[^;]+;?\s*/g, "") + next;
  const th = s.night ? "black" : "white";
  if (root.dataset.theme !== th) root.dataset.theme = th;
  if (root.dataset.hue !== hue) root.dataset.hue = hue;
}
