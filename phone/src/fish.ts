// 点阵鲨鱼：从上往下看，一格一格填。身体的比例取自 app/src/ascii-sharks（stackedlol/ascii-sharks，MIT，版权 2026 drewdi），
// 只搬了轮廓和鳍的位置，画法是给手机重写的：几百格一条，不用光照和字符。
import { mix, theme, type Rgb } from "./theme";

interface Shape {
  /** 半宽，一对一对：身体走到哪（0 嘴，1 尾），有多宽。都是体长的几分之几。 */
  w: number[];
  /** 胸鳍：前根、后根、尖在哪、伸多远。 */
  pec: [number, number, number, number];
  dorsal: [number, number];
  tail: number;
  /** 锤头：往两边伸多远、多厚。 */
  head?: [number, number];
}
const CLASSIC = [0, 0.01, 0.04, 0.045, 0.13, 0.09, 0.3, 0.106, 0.5, 0.07, 0.7, 0.034, 0.84, 0.019, 1, 0.008];
const NECK = [0, 0.045, 0.06, 0.042, 0.3, 0.11, 0.5, 0.07, 0.7, 0.034, 0.84, 0.018, 1, 0.008];
const SHAPES = {
  classic: { w: CLASSIC, pec: [0.15, 0.43, 0.55, 0.26], dorsal: [0.33, 0.47], tail: 0.12 },
  mako: { w: [0, 0.004, 0.06, 0.036, 0.17, 0.088, 0.32, 0.1, 0.52, 0.058, 0.7, 0.028, 0.86, 0.014, 1, 0.006], pec: [0.18, 0.4, 0.5, 0.21], dorsal: [0.34, 0.45], tail: 0.16 },
  hammer: { w: NECK, pec: [0.16, 0.38, 0.49, 0.24], dorsal: [0.24, 0.45], tail: 0.14, head: [0.21, 0.085] },
  thresher: { w: [0, 0.02, 0.08, 0.07, 0.2, 0.09, 0.34, 0.046, 0.48, 0.016, 0.8, 0.014, 1, 0.006], pec: [0.12, 0.27, 0.36, 0.22], dorsal: [0.24, 0.32], tail: 0 },
  tiger: { w: [0, 0.05, 0.04, 0.085, 0.13, 0.1, 0.3, 0.114, 0.5, 0.075, 0.7, 0.036, 0.84, 0.019, 1, 0.008], pec: [0.15, 0.42, 0.53, 0.25], dorsal: [0.33, 0.46], tail: 0.13 },
  zebra: { w: [0, 0.03, 0.1, 0.075, 0.28, 0.1, 0.42, 0.055, 0.55, 0.024, 1, 0.012], pec: [0.12, 0.3, 0.36, 0.19], dorsal: [0.36, 0.44], tail: 0 },
  nurse: { w: [0, 0.055, 0.08, 0.085, 0.3, 0.105, 0.5, 0.062, 0.72, 0.024, 1, 0.012], pec: [0.16, 0.34, 0.4, 0.17], dorsal: [0.5, 0.58], tail: 0.05 },
  whale: { w: [0, 0.075, 0.06, 0.115, 0.22, 0.128, 0.5, 0.096, 0.74, 0.05, 0.88, 0.024, 1, 0.012], pec: [0.17, 0.36, 0.52, 0.3], dorsal: [0.47, 0.57], tail: 0.2 },
} satisfies Record<string, Shape>;
type Kind = keyof typeof SHAPES;

/** 各家的颜色和鱼种，和桌面端（app/src/data.ts 的 LOOKS）一样。键是图标的名字。 */
const LOOKS: Record<string, [string, Kind]> = {
  claude: ["#e07a55", "hammer"], openai: ["#12ab86", "mako"], antigravity: ["#4186f5", "thresher"], gemini: ["#4186f5", "thresher"],
  opencode: ["#b5ab94", "tiger"], xai: ["#dfe2ea", "classic"], kimi: ["#27b2ff", "zebra"], qwen: ["#7466ff", "whale"], minimax: ["#f0416f", "nurse"],
  workbuddy: ["#6be0b0", "hammer"], zcode: ["#c3c9d6", "zebra"], zhipu: ["#3f6bff", "classic"], doubao: ["#36c5d8", "nurse"], deepseek: ["#5a78ff", "whale"],
  openrouter: ["#9aa4ff", "thresher"], siliconflow: ["#a66bff", "mako"], api: ["#8fa3b8", "zebra"],
};
const look = (key: string) => LOOKS[key] ?? LOOKS.api!;
export const kindOf = (key: string): Kind => look(key)[1];
/** 浅色下太淡的几家换深一点的同色，和桌面端（app/src/water.ts 的 DAY）一样。 */
const DAY: Record<string, string> = { xai: "#4c505c", opencode: "#857a63", workbuddy: "#1aa67a", openai: "#0f8f70", kimi: "#128fd6" };
export const colorOf = (key: string): string => (!theme.night && DAY[key]) || look(key)[0];
/** 这一块用哪家的颜色。记下是谁，换深浅时照着重上一遍。 */
export function dye<T extends HTMLElement>(node: T, face: string): T {
  node.dataset.dye = face;
  node.style.setProperty("--who", colorOf(face));
  return node;
}
/** 白天水是浅的，太亮的几家压暗一点才看得见。 */
export function skinOf(key: string): Rgb {
  const h = look(key)[0], c: Rgb = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as unknown as Rgb;
  const light = (c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11) / 255;
  return theme.night ? c : mix(c, theme.ink.accent, Math.max(0, light - 0.42) * 0.9);
}

function width(w: number[], s: number): number {
  for (let i = 2; i < w.length; i += 2) {
    if (s > w[i]!) continue;
    const k = (s - w[i - 2]!) / (w[i]! - w[i - 2]!);
    return w[i - 1]! + (w[i + 1]! - w[i - 1]!) * k * k * (3 - 2 * k);
  }
  return w[w.length - 1]!;
}

/** 这一点在不在鲨鱼身上，在的话多亮（0 就是不在）。s 顺着身体，r 离脊背多远，都是体长的几分之几。 */
function shade(k: Shape, s: number, r: number, fine: boolean): number {
  const h = width(k.w, s);
  if (k.head && s < k.head[1]) {
    const back = 0.012 + r * 0.12;
    if (r < k.head[0] && s > back * (r / k.head[0])) return r > k.head[0] - 0.03 ? 0.45 : 0.86;
  }
  if (r <= h) {
    if (s > k.dorsal[0] && s < k.dorsal[1] && r < 0.024) return 1;
    if (fine && !k.head && s > 0.07 && s < 0.1 && r > h * 0.5) return 0.18;
    if (fine && s > 0.19 && s < 0.29 && r > h * 0.55 && ((s * 40) | 0) % 2) return 0.5;
    return 0.92 - 0.34 * (r / h);
  }
  const [a, b, tip, far] = k.pec, out = (r - h * 0.6) / far;
  if (out > 0 && out < 1 && s > a + (tip - a) * out * 0.92 && s < b + (tip - b) * out - 0.05 * Math.sin(out * Math.PI)) return 0.6 - 0.16 * out;
  if (k.tail && s > 0.86) {
    const up = r / k.tail;
    if (up < 1 && s > 0.875 + 0.115 * up && s < 0.95 + 0.055 * up) return 0.62;
  }
  return 0;
}

export const NODES = 14;
/** 一条鲨鱼。spine 是从嘴到尾的 NODES 个点（格子坐标），len 是身长（格）。 */
export interface Fish { spine: Float32Array; len: number; kind: Kind; skin: Rgb; alpha: number; /** 尾巴甩到哪了。 */ beat: number }

/** 填进 put（同一格可能来好几次，取最亮的）。 */
export function rasterize(f: Fish, put: (x: number, y: number, v: number) => void): void {
  const { spine: p, len } = f, k: Shape = SHAPES[f.kind], step = 0.5 / len, reach = Math.max(k.pec[3] + 0.09, k.head?.[0] ?? 0), fine = len > 28;
  for (let s = 0; s <= 1; s += step) {
    const at = s * (NODES - 1), i = Math.min(NODES - 2, at | 0), m = at - i;
    const x0 = p[i * 2]!, y0 = p[i * 2 + 1]!, dx = p[i * 2 + 2]! - x0, dy = p[i * 2 + 3]! - y0, d = Math.hypot(dx, dy) || 1;
    const nx = -dy / d, ny = dx / d, sway = Math.sin(f.beat - s * 5) * (0.012 + 0.075 * s * s) * len;
    const x = x0 + dx * m + nx * sway, y = y0 + dy * m + ny * sway;
    for (let r = 0; r <= reach; r += step) {
      const v = shade(k, s, r, fine);
      if (!v) continue;
      put(x + nx * r * len, y + ny * r * len, v);
      if (r) put(x - nx * r * len, y - ny * r * len, v);
    }
  }
}

/** 头挪了，身子一节一节跟上。 */
export function follow(f: Fish): void {
  const { spine: p } = f, gap = f.len / (NODES - 1);
  for (let i = 1; i < NODES; i++) {
    const x = p[i * 2 - 2]!, y = p[i * 2 - 1]!, dx = p[i * 2]! - x, dy = p[i * 2 + 1]! - y, d = Math.hypot(dx, dy) || 1;
    p[i * 2] = x + (dx / d) * gap;
    p[i * 2 + 1] = y + (dy / d) * gap;
  }
}

/** 额度用同一套鱼身截面，静态画一次。 */
export function quotaFish(key: string, left: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 184;
  canvas.setAttribute("aria-hidden", "true");
  const ctx = canvas.getContext("2d")!, shape = SHAPES[kindOf(key)];
  ctx.fillStyle = left < 20 ? getComputedStyle(document.documentElement).getPropertyValue("--amber").trim() : colorOf(key);
  for (let x = 0; x < 80; x++) {
    const s = (x + 0.5) / 80;
    for (let y = -22; y <= 22; y++) {
      const value = shade(shape, s, Math.abs(y) / 80, true);
      if (!value) continue;
      ctx.globalAlpha = s < left / 100 ? value : 0.22;
      ctx.fillRect(x * 4, 92 + y * 4, 3.45, 3.45);
    }
  }
  return canvas;
}
