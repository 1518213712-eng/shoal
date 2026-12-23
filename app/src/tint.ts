// 把水色落到界面上：样式里用 --w-bg、--w-panel、--w-deep、--w-top、--w-mid、--w-lit、--w-accent、--w-on，画布上从 tint 拿。
import { hueOf, tintOf, type Hue, type Tint, type Water } from "../../shared/waters";
import { A, link } from "./live";
import { S } from "./state";

/** top：字能直接压在上面的、最浓的水色。mid 太亮，字压上去看不清；deep 又太静，整页都用它就没有颜色了。 */
export interface Shade extends Tint { top: string }
const NAMES = ["bg", "panel", "deep", "top", "mid", "lit", "accent", "on"] as const;

const parts = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** 两个颜色之间的一点，0 是前一个。 */
export const mix = (a: string, b: string, k: number) => { const p = parts(a), q = parts(b); return `#${p.map((v, i) => Math.round(v + (q[i]! - v) * k).toString(16).padStart(2, "0")).join("")}`; };
/** 带透明度的写法，给画布用。 */
export const clear = (hex: string, a: number) => `rgba(${parts(hex).join(",")},${a})`;
const light = (hex: string) => { const [r, g, b] = parts(hex).map((n) => { const v = n / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
/** 最淡的字压在 top 上还有 5 比 1：水里的光再亮一点也到不了 4.5 以下。两个数是 style.css 里 --faint 的亮度推出来的。 */
const NIGHT_MOST = 0.043, DAY_LEAST = 0.6;
function shade(hue: Hue, night: boolean): Shade {
  const t = tintOf(hue, night); let k = 0;
  while (k < 1) { const l = light(mix(t.deep, t.mid, k + 0.02)); if (night ? l > NIGHT_MOST : l < DAY_LEAST) break; k += 0.02; }
  return { ...t, top: mix(t.deep, t.mid, k) };
}

export let tint: Shade & { hue: Hue } = { ...shade("ink", true), hue: "ink" };
/** 颜色每动一次加一：画布靠它知道静止的那张底图要不要重画。 */
export let turn = 0;
let key = "", heard = false, peek: Water | undefined, raf = 0;
const calm = matchMedia("(prefers-reduced-motion: reduce)");

function put(next: Shade & { hue: Hue }) {
  tint = next; turn++;
  const style = document.documentElement.style;
  for (const k of NAMES) style.setProperty(`--w-${k}`, next[k]);
}
/** 慢慢换过去。画布和样式用同一份中间色，不会一个先到一个后到。 */
function glide(to: Shade & { hue: Hue }, ms: number) {
  const from = tint; let start = 0;
  const step = (now: number) => {
    start ||= now;
    const x = Math.min(1, (now - start) / ms), k = x * x * (3 - 2 * x);
    raf = x < 1 ? requestAnimationFrame(step) : 0;
    put(x < 1 ? { ...(Object.fromEntries(NAMES.map((n) => [n, mix(from[n], to[n], k)])) as unknown as Shade), hue: to.hue } : to);
  };
  raf = requestAnimationFrame(step);
}
/**
 * 水色或深浅变了才动手，返回变没变。每帧叫一次也不费事。
 * 钟点走到下一种水时慢慢换；换深浅、刚打开、减少动态效果时直接换。now：外面有自己的过场（从点的地方漫开），也直接换。
 */
export function paintWater(now = false, ms = 900): boolean {
  const hue = hueOf(peek ?? A.settings.water), next = `${hue}/${S.night}`, fresh = link.on && !heard;
  heard ||= link.on;
  // 漫开的截图晚一帧才来，主循环可能已经抢先开始慢慢换：要直接换的，把它截断
  if (next === key && !(now && raf)) return false;
  const slow = !!key && !fresh && !now && key.endsWith(`/${S.night}`) && !calm.matches;
  key = next; document.documentElement.dataset.hue = hue;
  cancelAnimationFrame(raf); raf = 0;
  const to = { ...shade(hue, S.night), hue };
  if (slow) glide(to, ms); else put(to);
  return true;
}
/** 先看看这种水是什么样：不保存。不带参数就是还原。这里自己画掉，主循环不会因此把正指着的设置页整页重画。 */
export function peekWater(water?: Water) { if (peek === water) return; peek = water; paintWater(false, 260); }
/** 此刻看到的已经是这种水了（正在预览它）。 */
export const seen = (water: Water) => key === `${hueOf(water)}/${S.night}`;
