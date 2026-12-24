import { pool } from "./gen";
// 一缸水：一格一个像素的小画布，放大了看，格子之间的缝由上面那层网线盖出来（style.css 的 .cells）。
// 为什么不直接按屏幕分辨率画：手机屏有几百万像素，这样每帧只写几千个，剩下的交给合成器，才省电。
import { rasterize, type Fish } from "./fish";
import { mix, theme, type Rgb } from "./theme";

const PITCH = pool.pitch;

export class Tank {
  cols = 0;
  rows = 0;
  /** 一格在页面上多大。取整到屏幕真实像素，不然缝会一宽一窄。 */
  cell = PITCH;
  /** 水面还在动吗：没人碰、波纹也散了，就不用一秒算六十次。 */
  stir = 0;
  private readonly g: CanvasRenderingContext2D | null;
  private img!: ImageData;
  /** 光网，慢慢变，不用每帧算。 */
  private base = new Uint8ClampedArray(0);
  private now = new Float32Array(0);
  private was = new Float32Array(0);
  private ink = new Float32Array(0);
  private baked = -1;

  /** top/low：水面和水底各取多少水的颜色。glow：光网多亮。 */
  constructor(private readonly canvas: HTMLCanvasElement, private readonly look: { top: number; low: number; glow: number }) {
    this.g = canvas.getContext("2d");
  }

  /** 尺寸变了返回 true。 */
  fit(w: number, h: number): boolean {
    const dpr = window.devicePixelRatio || 1, cell = Math.max(1, Math.round(PITCH * dpr)) / dpr;
    const cols = Math.ceil(w / cell), rows = Math.ceil(h / cell);
    if (!this.g || cols < 2 || rows < 2 || (cols === this.cols && rows === this.rows && cell === this.cell)) return false;
    this.cols = this.canvas.width = cols;
    this.rows = this.canvas.height = rows;
    this.cell = cell;
    this.canvas.style.width = `${cols * cell}px`;
    this.canvas.style.height = `${rows * cell}px`;
    const holder = this.canvas.parentElement!;
    holder.style.setProperty("--cell", `${cell}px`);
    holder.style.setProperty("--gap", `${Math.max(1, Math.round(dpr)) / dpr}px`);
    this.img = this.g.createImageData(cols, rows);
    this.base = new Uint8ClampedArray(cols * rows * 4);
    this.now = new Float32Array(cols * rows);
    this.was = new Float32Array(cols * rows);
    this.ink = new Float32Array(cols * rows);
    this.stir = 0;
    this.baked = -1;
    return true;
  }

  rebake(): void { this.baked = -1; }

  /** 往水里按一下。x、y 是格子。 */
  drop(x: number, y: number, r: number, power: number): void {
    const { cols, rows, now } = this;
    for (let j = Math.max(1, Math.floor(y - r)); j <= Math.min(rows - 2, y + r); j++)
      for (let i = Math.max(1, Math.floor(x - r)); i <= Math.min(cols - 2, x + r); i++) {
        const d = Math.hypot(i - x, j - y) / r;
        if (d < 1) now[j * cols + i]! += power * (1 - d * d);
      }
    this.stir = Math.max(this.stir, Math.abs(power));
  }

  /** 波往外走一步（1/60 秒）。 */
  step(): void {
    if (this.stir < 0.004) return;
    const { cols, rows, now, was } = this;
    let most = 0;
    for (let j = 1; j < rows - 1; j++) for (let i = j * cols + 1, end = i + cols - 2; i < end; i++) {
      const v = ((now[i - 1]! + now[i + 1]! + now[i - cols]! + now[i + cols]!) * 0.5 - was[i]!) * 0.955;
      was[i] = v;
      if (v > most) most = v;
    }
    this.now = was;
    this.was = now;
    this.stir = most;
    if (most < 0.004) { now.fill(0); was.fill(0); }
  }

  private bake(t: number): void {
    const { cols, rows, base } = this, { bg, deep, mid, lit } = theme.ink, night = theme.night;
    const floor = mix(bg, deep, night ? 0.6 : 0.75);
    this.baked = t;
    for (let j = 0, o = 0; j < rows; j++) {
      const y = j / rows, k = this.look.top + (this.look.low - this.look.top) * Math.sqrt(y);
      const wx = Math.sin(j * 0.085 + t * 0.29) * 1.5 + Math.sin(j * 0.21 - t * 0.17) * 0.5 + t * 0.12, wy = j * 0.2 - t * 0.21;
      for (let i = 0; i < cols; i++, o += 4) {
        // 两道弯过的波加起来正好是零的地方连成一张网，就是照到水底的光
        const c = 1 - Math.abs(Math.sin(i * 0.155 + wx) + Math.sin(wy + Math.sin(i * 0.07 - t * 0.23) * 1.5)) * 1.15;
        const crest = c > 0 ? c * c * c * this.look.glow * (0.8 - y * 0.45) : 0, a = k + crest * 0.45, b = crest * (night ? 0.34 : 0.5);
        for (let n = 0; n < 3; n++) {
          const v = floor[n]! + (mid[n]! - floor[n]!) * a;
          base[o + n] = v + (lit[n]! - v) * b;
        }
        base[o + 3] = 255;
      }
    }
  }

  /** 画一帧。open：水分到哪了，每一行左右两条边（格子），中间是空的。 */
  paint(t: number, fish: readonly Fish[], bake = 0.1, open?: (row: number) => [number, number]): void {
    if (!this.cols) return;
    if (this.baked < 0 || Math.abs(t - this.baked) >= bake) this.bake(t);
    const { cols, rows, now, img } = this, d = img.data, { lit, bg, deep } = theme.ink, low = mix(bg, deep, 0.3);
    d.set(this.base);
    if (this.stir >= 0.004) for (let i = 0, o = 0; i < now.length; i++, o += 4) {
      const v = now[i]!;
      if (v > 0.012) blend(d, o, lit, Math.min(0.92, v * 1.35));
      else if (v < -0.02) blend(d, o, low, Math.min(0.5, -v));
    }
    for (const f of fish) if (f.alpha > 0.02) this.stamp(d, f);
    if (open) for (let j = 0; j < rows; j++) {
      const [a, b] = open(j);
      // 分开的边上翻起一道光
      for (let i = 0; i < cols; i++) {
        const o = (j * cols + i) * 4, off = i < a ? a - i : i > b ? i - b : 0;
        if (off <= 0) d[o + 3] = 0;
        else if (off < 5) blend(d, o, lit, (1 - off / 5) * 0.9);
      }
    }
    this.g?.putImageData(img, 0, 0);
  }

  private stamp(d: Uint8ClampedArray, f: Fish): void {
    const { cols, rows, ink } = this;
    let x0 = cols, y0 = rows, x1 = -1, y1 = -1;
    rasterize(f, (x, y, v) => {
      const i = Math.round(x), j = Math.round(y);
      if (i < 0 || j < 0 || i >= cols || j >= rows) return;
      const at = j * cols + i;
      if (v <= ink[at]!) return;
      ink[at] = v;
      if (i < x0) x0 = i; if (i > x1) x1 = i;
      if (j < y0) y0 = j; if (j > y1) y1 = j;
    });
    const hi = theme.night ? mix(f.skin, [255, 255, 255], 0.4) : mix(f.skin, [0, 0, 0], 0.24), night = theme.night;
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const at = j * cols + i, v = ink[at]!;
      if (!v) continue;
      ink[at] = 0;
      blend(d, at * 4, f.skin, f.alpha * (night ? v : 0.34 + v * 0.66));
      if (v > 0.94) blend(d, at * 4, hi, f.alpha * 0.8);
    }
  }
}

function blend(d: Uint8ClampedArray, o: number, c: Rgb, k: number): void {
  d[o] = d[o]! + (c[0] - d[o]!) * k;
  d[o + 1] = d[o + 1]! + (c[1] - d[o + 1]!) * k;
  d[o + 2] = d[o + 2]! + (c[2] - d[o + 2]!) * k;
}

/**
 * 按需要的快慢出帧。next 返回每秒几帧：60 跟着屏幕走，低的先睡够了再要下一帧（不是空转着数帧），0 停。
 * 看不见、被盖住时一帧都不走。
 */
export class Loop {
  private raf = 0;
  private nap = 0;
  private last = 0;
  private on = false;
  constructor(private readonly frame: (dt: number) => number) {
    document.addEventListener("visibilitychange", () => (document.hidden ? this.halt() : this.on && this.wake()));
  }
  set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    if (on) this.wake();
    else this.halt();
  }
  /** 有动静了：正睡着的马上醒。 */
  wake(): void {
    if (!this.on || document.hidden || this.raf) return;
    window.clearTimeout(this.nap);
    this.nap = 0;
    this.raf = requestAnimationFrame(this.tick);
  }
  private halt(): void {
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.nap);
    this.raf = this.nap = this.last = 0;
  }
  private readonly tick = (at: number): void => {
    this.raf = 0;
    // 120 赫兹的屏幕也只画 60：水不用那么细
    if (this.last && at - this.last < 14) { this.raf = requestAnimationFrame(this.tick); return; }
    const dt = this.last ? Math.min(0.15, (at - this.last) / 1000) : 1 / 60;
    this.last = at;
    const fps = this.frame(dt);
    if (!this.on || fps <= 0) { this.last = 0; return; }
    if (fps >= 60) this.raf = requestAnimationFrame(this.tick);
    else this.nap = window.setTimeout(() => { this.nap = 0; this.raf = requestAnimationFrame(this.tick); }, 1000 / fps - 8);
  };
}
