// 夜里那一段：滚动就是时间。钟是软件项目页那种格子数字，时间轴是派活列表底下那条航迹。
import type { Shade } from "../ocean";
import { TINTS } from "../../../shared/waters";
import { t } from "../i18n";
import { blend, shade } from "./theme";
import { clamp, lerp, who } from "./school";

/** 滚到几成是几点：等额度那几个小时走得快，出事的时候走得慢。 */
const PACE: [number, number][] = [[0, 0], [.08, 10], [.19, 24.9], [.21, 25], [.32, 60], [.43, 240], [.63, 281], [.75, 505], [.79, 510], [1, 516]];
export const minuteAt = (u: number) => { let i = 0; while (i < PACE.length - 2 && u > PACE[i + 1]![0]) i++; const [a, m] = PACE[i]!, [b, n] = PACE[i + 1]!; return lerp(m, n, clamp((u - a) / (b - a))); };
const placeOf = (m: number) => { let i = 0; while (i < PACE.length - 2 && m > PACE[i + 1]![1]) i++; const [a, x] = PACE[i]!, [b, y] = PACE[i + 1]!; return lerp(a, b, clamp((m - x) / (y - x))); };
export const clockOf = (m: number) => { const v = Math.floor(23 * 60 + m) % 1440; return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`; };

const EVENTS: [number, string][] = [[10, "额度用完"], [25, "手机上熄屏"], [240, "额度回来"], [281, "交回"], [510, "手机提醒"]];
export const LOG: [number, string][] = [[0, "Codex 正在做。"], [10, "Codex 的额度用完，活停在这里。"], [25, "手机上点熄屏。屏幕黑了，Mac 醒着。"], [240, "额度回来，Codex 自己接着做。屏幕还是黑的。"], [281, "做完，交回来了。"], [510, "早上，手机弹一条提醒：做完了。"], [512, "在手机上点亮，输密码解锁。"], [514, "打开就是结果。"]];
export const saying = (m: number) => { let s = LOG[0]![1]; for (const [at, text] of LOG) if (m >= at - .05) s = text; return s; };
/** 鱼身上的字灭了几成。 */
export const outAt = (m: number) => m < 240 ? clamp((m - 6) / 14) : 1 - clamp((m - 240) / 12);

/** 落日 → 深海 → 破晓。这里颜色就是时间，不管选的是哪种水。 */
const SKY: [number, Shade][] = [[0, shade("ember", true)], [60, shade("abyss", true)], [281, shade("abyss", true)], [516, shade("dawn", true)]];
export const tintAt = (m: number): Shade => { let i = 0; while (i < SKY.length - 2 && m > SKY[i + 1]![0]) i++; const [a, x] = SKY[i]!, [b, y] = SKY[i + 1]!; return blend(x, y, clamp((m - a) / (b - a))); };
export const hueAt = (m: number): keyof typeof TINTS => m < 30 ? "ember" : m < 400 ? "abyss" : "dawn";

const FONT: Record<string, string> = { "0": "01110 10001 10001 10001 10001 10001 01110", "1": "00100 01100 00100 00100 00100 00100 01110", "2": "01110 10001 00001 00110 01000 10000 11111", "3": "11110 00001 00001 01110 00001 00001 11110", "4": "00010 00110 01010 10010 11111 00010 00010", "5": "11111 10000 11110 00001 00001 10001 01110", "6": "01110 10000 10000 11110 10001 10001 01110", "7": "11111 00001 00010 00100 00100 01000 01000", "8": "01110 10001 10001 01110 10001 10001 01110", "9": "01110 10001 10001 01111 00001 00001 01110", ":": "0 0 1 0 1 0 0" };
export function createNight(clock: HTMLCanvasElement, course: HTMLCanvasElement, labels: HTMLElement, log: HTMLElement) {
  let said = "", w = 0, high = 0;
  const r = () => Math.min(2, devicePixelRatio || 1);
  labels.innerHTML = [[0, ""] as [number, string], ...EVENTS].map(([m, s]) => `<li data-m="${m}" ${m === 510 ? 'class="late"' : ""} style="left:${placeOf(m) * 100}%"><time>${clockOf(m)}</time><span data-t="${s}"></span></li>`).join("");
  log.innerHTML = LOG.map(([m, s]) => `<li style="--c:${m < 10 || m === 240 || m === 281 ? who("codex").night : "var(--line)"}"><time>${clockOf(m)}</time><span data-t="${s}"></span></li>`).join("");
  const digits = (text: string, color: string) => {
    if (text + color + high === said) return; said = text + color + high;
    const q = r(), step = Math.max(2, Math.floor(high * q / 7)), size = step - Math.max(1, Math.round(q)), g = clock.getContext("2d")!;
    const cols = [...text].reduce((n, c) => n + (c === ":" ? 1 : 5) + 1.4, -1.4);
    clock.width = Math.ceil(cols * step); clock.height = step * 7; clock.style.width = clock.width / q + "px"; clock.style.height = clock.height / q + "px";
    g.fillStyle = color; let x = 0;
    for (const c of text) { FONT[c]!.split(" ").forEach((row, j) => [...row].forEach((on, i) => { if (on === "1") g.fillRect(Math.round((x + i) * step), j * step, size, size); })); x += (c === ":" ? 1 : 5) + 1.4; }
  };
  return {
    size() { w = course.clientWidth; const wish = parseFloat(getComputedStyle(clock).getPropertyValue("--high")); high = wish || clamp(innerHeight * .086, 44, 104); said = ""; },
    digits,
    draw(u: number, m: number, s: Shade, handed: boolean, now: number) {
      digits(clockOf(m), s.night ? s.lit : s.accent);
      labels.querySelectorAll<HTMLElement>("li").forEach((li) => li.classList.toggle("on", m >= +li.dataset.m! - .5));
      if (!w) return;
      const q = r(), g = course.getContext("2d")!, W = Math.round(w * q), H = Math.round(26 * q); if (course.width !== W) { course.width = W; course.height = H; } g.clearRect(0, 0, W, H);
      const pitch = 7 * q, cell = 5 * q, y = 10 * q, n = Math.floor(W / pitch), head = Math.min(n - 1, Math.floor(u * n)), code = who("codex").night, claude = who("claude").night;
      for (let i = 0; i < n; i++) {
        const at = minuteAt(i / n), busy = at < 10 || (at >= 240 && at < 281), took = handed && at >= 10 && at < 52;
        const on = i <= head, wob = (Math.sin(i * 12.9898) * 43758.5453 % 1 + 1) % 1;
        g.globalAlpha = on ? (took || busy ? .62 + .38 * wob : .34) : .2;
        g.fillStyle = on && took ? claude : on && busy && !(handed && at >= 240) ? code : s.mid;
        g.fillRect(Math.round(i * pitch), y, cell, 7 * q);
      }
      g.globalAlpha = 1; g.fillStyle = s.night ? "#fff" : "#0d1014"; g.fillRect(Math.round(head * pitch), y - 6 * q, cell, 19 * q);
      const beat = (now / 1200) % 1; g.globalAlpha = (1 - beat) * .5; g.fillRect(Math.round(head * pitch - beat * 9 * q), y + 2 * q, cell + beat * 18 * q, 3 * q); g.globalAlpha = 1;
    },
    label: (m: number) => t(saying(m))
  };
}
