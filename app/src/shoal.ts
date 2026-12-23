// 鱼群阵列：ultracode 的开关。关着，水里一条；开了，它身边游出一群，排成队跟着走。
// 和水面、鲨鱼用同一种格子：没亮的格子也看得见，亮起来的才是鱼。
import { hash3 } from "./ascii-sharks/math";

export const COLS = 53, ROWS = 11, PITCH = 5;
/** 头鱼和小鱼：相对头的格子和亮度，朝右游。尾巴单列出来，摆动时上下换。 */
const LEAD: [number, number, number][] = [
  [0, 0, 1], [-1, 0, 1], [-2, 0, 0.95], [-3, 0, 0.95], [-4, 0, 0.9], [-5, 0, 0.85], [-6, 0, 0.75], [-7, 0, 0.6],
  [-2, -1, 0.7], [-3, -1, 0.85], [-4, -1, 0.8], [-5, -1, 0.6], [-3, 1, 0.7], [-4, 1, 0.75], [-5, 1, 0.5], [-4, -2, 0.55], [-3, 2, 0.4],
];
const LEAD_TAIL: [number, number][] = [[-8, 1], [-9, 2]];
const SMALL: [number, number, number][] = [[0, 0, 0.95], [-1, 0, 0.7], [-2, 0, 0.45]];
/** 队形：每条小鱼的头离头鱼的头多远。前排先出来。 */
const SCHOOL: [number, number][] = [[-10, -3], [-11, 3], [-14, 0], [-17, -4], [-18, 4], [-20, -2], [-21, 1], [-25, -4], [-25, 3], [-27, -1], [-31, -3], [-31, 1], [-33, 4], [-37, -1]];
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => { const k = clamp(v); return k * k * (3 - 2 * k); };

/**
 * 这一刻每一格多亮。k：0 是一条，1 是一整群；flow 是水流走了多远；burst 是按下去以后过了几秒（一圈波从头鱼散开）。
 */
export function field(t: number, k: number, flow: number, burst = 9, out = new Float32Array(COLS * ROWS)): Float32Array {
  out.fill(0);
  const put = (x: number, y: number, v: number) => { const c = Math.round(x), r = Math.round(y); if (c >= 0 && r >= 0 && c < COLS && r < ROWS) out[r * COLS + c] = Math.max(out[r * COLS + c]!, v); };
  // 水流：一行一两粒，开得越满走得越快
  for (let r = 0; r < ROWS; r++) for (let n = 0; n < 2; n++) {
    const h = hash3(r, n, 61), x = (((h * COLS - flow * (0.6 + hash3(r, n, 62) * 0.8)) % COLS) + COLS) % COLS;
    put(x, r, 0.16 + 0.12 * k);
    if (k > 0.5) put(x + 1, r, 0.1 * k);
  }
  const hx = 30 + 14 * smooth(k), hy = 5 + 0.45 * Math.sin(t * 1.5);
  SCHOOL.forEach(([dx, dy], i) => {
    const p = smooth(k * 2.1 - i * 0.078); if (p <= 0.02) return;
    const x = hx - 5 + (dx + 5) * p + 0.8 * Math.sin(t * 1.9 + i * 1.7), y = hy + dy * p + 0.5 * Math.sin(t * 2.3 + i * 2.1);
    for (const [a, b, v] of SMALL) put(x + a, y + b, v * p);
    put(x - 3, y + (Math.sin(t * 9 + i * 1.3) > 0 ? 1 : -1) * 0.6, 0.3 * p);
  });
  const wag = Math.sin(t * (4 + 4 * k)) > 0 ? 1 : -1;
  for (const [a, b, v] of LEAD) put(hx + a, hy + b, v);
  for (const [a, b] of LEAD_TAIL) { put(hx + a, hy + b * wag, 0.7); put(hx + a, hy - b * wag, 0.35); }
  if (burst < 0.75) for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const off = Math.abs(Math.hypot(c - hx, (r - 5) * 1.3) - burst * 74);
    if (off < 2.4) out[r * COLS + c] = Math.max(out[r * COLS + c]!, (1 - off / 2.4) * (1 - burst / 0.75) * 0.8);
  }
  return out;
}

const cells = new Float32Array(COLS * ROWS);
let seen: HTMLCanvasElement | null = null, on = false, k = 0, t = 0, flow = 0, burst = 9, look = "";
/** 每帧看一眼面板里有没有这块阵列；没有就什么都不做。面板重画会换一张新画布，进度留在这里接着走。 */
export function stepShoal(dt: number, calm: boolean) {
  const c = document.querySelector<HTMLCanvasElement>("#pop:not([hidden]) canvas.shoal");
  if (!c) { seen = null; return; }
  const now = c.dataset.on === "true", key = `${now}|${document.documentElement.dataset.theme}|${c.dataset.who}`;
  if (c !== seen) {
    if (!seen) { on = now; k = now ? 1 : 0; burst = 9; } // 刚打开面板：直接是现在的样子
    const d = Math.min(2, devicePixelRatio || 1);
    c.width = (COLS * PITCH - 1) * d; c.height = (ROWS * PITCH - 1) * d;
    seen = c; look = "";
  }
  if (now !== on) { on = now; if (on) burst = 0; }
  if (calm) { k = on ? 1 : 0; burst = 9; if (look === key) return; look = key; t = 0; }
  else { t += dt; k += (Number(on) - k) * Math.min(1, dt * (on ? 3.4 : 7)); if (Math.abs(Number(on) - k) < 0.002) k = Number(on); flow += dt * (2.2 + 11 * k); burst += dt; }
  const g = c.getContext("2d"); if (!g) return;
  const css = getComputedStyle(c), d = c.width / (COLS * PITCH - 1), night = document.documentElement.dataset.theme !== "white";
  field(t, k, flow, burst, cells);
  g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, COLS * PITCH, ROWS * PITCH);
  for (let i = 0; i < cells.length; i++) {
    const v = cells[i]!, x = (i % COLS) * PITCH, y = ((i / COLS) | 0) * PITCH;
    g.fillStyle = css.color; g.globalAlpha = 0.07; g.fillRect(x, y, PITCH - 1, PITCH - 1);
    if (v <= 0) continue;
    g.fillStyle = c.dataset.who!; g.globalAlpha = night ? v : 0.2 + v * 0.8; g.fillRect(x, y, PITCH - 1, PITCH - 1);
    if (night && v > 0.9) { g.fillStyle = "#fff"; g.globalAlpha = (v - 0.9) * 5; g.fillRect(x, y, PITCH - 1, PITCH - 1); }
  }
  g.globalAlpha = 1;
}

/** 收起来以后的记号：一小队，排成箭头。 */
export const shoalMark = `<svg class="shoal-mark" viewBox="0 0 16 12" aria-hidden="true"><path d="M10 5h6v2h-6z"/><path d="M5 2h4v2H5zM5 8h4v2H5z" opacity=".75"/><path d="M0 5h4v2H0zM0 0h3v2H0zM0 10h3v2H0z" opacity=".45"/></svg>`;
