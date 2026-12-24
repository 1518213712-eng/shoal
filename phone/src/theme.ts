// 水色和深浅。颜色只有 shared/waters.ts 一份，这里落成和桌面同名的 --w-* 变量，再给画布一份数字的。
import { hueOf, tintOf, type Tint, type Water } from "../../shared/waters";

export type Rgb = readonly [number, number, number];
export const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;
export const mix = (a: Rgb, b: Rgb, k: number): Rgb => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

const dark = matchMedia("(prefers-color-scheme: dark)");
const calmQuery = matchMedia("(prefers-reduced-motion: reduce)");
export const calm = (): boolean => calmQuery.matches;

export const theme = { night: dark.matches, ink: {} as Record<keyof Tint, Rgb> };
const watchers: (() => void)[] = [];
/** 颜色变了叫一声，画布自己重画。 */
export const onTheme = (fn: () => void): void => { watchers.push(fn); };

let mode = "", water: Water | undefined, key = "", timer = 0;
export function paintTheme(next: Water | undefined = water, scheme = mode): void {
  mode = scheme;
  water = next;
  window.clearTimeout(timer);
  // 跟着钟点走的水色，到下一个整点再看一眼就够
  if (!document.hidden && (!water || water === "tide")) timer = window.setTimeout(() => paintTheme(), 3_600_500 - (Date.now() % 3_600_000));
  const hue = hueOf(water), night = mode ? mode==="dark" : dark.matches, now = `${hue}/${night}`;
  if (now === key) return;
  key = now;
  const tint = tintOf(hue, night), root = document.documentElement;
  theme.night = night;
  root.dataset.night = String(night);
  root.dataset.hue = hue;
  for (const [k, v] of Object.entries(tint)) {
    root.style.setProperty(`--w-${k}`, v);
    theme.ink[k as keyof Tint] = rgb(v);
  }
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) { m.removeAttribute("media"); m.content = tint.bg; }
  for (const fn of watchers) fn();
}
dark.addEventListener("change", () => paintTheme());
calmQuery.addEventListener("change", () => { for (const fn of watchers) fn(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) clearTimeout(timer); else paintTheme(); });
