// 一片水：水面一格一格的浪、点阵、游来游去的鲨鱼。
// 鲨鱼和池子直接用 app/src/ascii-sharks 的真代码；水面、点阵、波纹抄自 app/src/water.ts（同一套画法）。
import { AsciiRenderer, type SharkLook } from "../../app/src/ascii-sharks/renderer";
import { Pool, type Duty, type Rect, type Swimmer } from "../../app/src/pool";
import { hash3 } from "../../app/src/ascii-sharks/math";
import type { SharkKind, World } from "../../app/src/ascii-sharks/world";

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

interface Ring { x: number; y: number; t: number; color: string; reach: number }

export interface SeaOpts {
  /** 一格多宽。软件的池子是 4。 */
  cell: number;
  /** 水面在画布里的 y；负数表示整块都是水。 */
  surface: number;
}

export class Sea {
  readonly pool = new Pool();
  readonly paint: AsciiRenderer;
  W = 0;
  H = 0;
  surface: number;
  night = true;
  /** 画在水面之上的东西（沉下来的那句话、鲨鱼带着的那几行）。 */
  over: ((g: CanvasRenderingContext2D) => void) | null = null;
  private rings: Ring[] = [];
  private mouse = { x: -999, y: -999 };
  private ink = "#f0f3f6";
  private air = "#0d1014";
  private rope = "240,243,246";
  private wants = new Map<string, { alpha: number; amount: number }>();

  constructor(canvas: HTMLCanvasElement, private cell: number, surface = -1) {
    this.surface = surface;
    this.paint = new AsciiRenderer(canvas);
    this.paint.setFontFamily('"SF Mono", ui-monospace, Menlo, monospace');
    this.paint.deep = true;
    this.paint.under = (g) => this.dots(g);
    this.paint.over = (g) => {
      this.waterline(g);
      this.over?.(g);
    };
    addEventListener("pointermove", (e) => {
      const r = canvas.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      this.mouse.x = inside ? e.clientX - r.left : -999;
      this.mouse.y = inside ? e.clientY - r.top : -999;
    }, { passive: true });
  }

  /** 颜色跟着页面走：黑白两套都从 style.css 的变量里读。 */
  setTheme(night: boolean) {
    this.night = night;
    this.paint.setTheme(night ? "dark" : "light");
    const cs = getComputedStyle(document.documentElement);
    this.ink = cs.getPropertyValue("--ink").trim() || this.ink;
    this.air = cs.getPropertyValue("--air").trim() || this.air;
    this.rope = cs.getPropertyValue("--rope").trim() || this.rope;
  }

  resize(w: number, h: number) {
    if (!w || !h || (w === this.W && h === this.H)) return;
    this.W = w;
    this.H = h;
    this.paint.resize(w, h, Math.min(2, devicePixelRatio || 1), this.cell);
  }

  add(key: string, kind: SharkKind, length: number, x: number, y: number) {
    return this.pool.add(key, kind, length, x, y);
  }
  get(key: string) {
    return this.pool.get(key);
  }
  duty(key: string, duty: Duty) {
    const s = this.pool.get(key);
    if (s) s.duty = duty;
  }
  /** 想让它多亮（0–1）和多显眼（0–1）；实际的值慢慢跟过去。 */
  want(key: string, alpha: number, amount: number) {
    this.wants.set(key, { alpha, amount });
  }
  splash(x: number, y: number, color = this.ink, reach = 420) {
    this.rings.push({ x, y, t: 0, color, reach });
    if (this.rings.length > 6) this.rings.shift();
  }

  step(dt: number) {
    this.pool.step(dt);
    for (const r of this.rings) r.t += dt;
    while (this.rings[0] && this.rings[0].t * 520 > this.rings[0].reach + 60) this.rings.shift();
    for (const s of this.pool.sharks) this.look(s, dt);
  }

  draw(dt: number) {
    if (!this.W) return;
    this.paint.render(this.pool as unknown as World, dt || 0.016);
  }

  private look(s: Swimmer, dt: number) {
    const id = s.key.split("|")[0]!;
    const color = this.colorOf(id);
    const skin = rgb(color);
    const w = this.wants.get(s.key) ?? { alpha: 1, amount: 0.12 };
    const had = this.paint.looks.get(s.id);
    const look: SharkLook = had ?? { alpha: 1, glow: skin, amount: 0, pulse: -1 };
    look.skin = skin;
    look.glow = this.night ? (skin.map((c) => Math.round(c + (255 - c) * 0.72)) as [number, number, number]) : skin;
    const k = Math.min(1, dt * 5);
    look.amount += (w.amount - look.amount) * k;
    look.alpha += (w.alpha - look.alpha) * k;
    this.paint.looks.set(s.id, look);
  }

  /** 每条鲨鱼的颜色由外面给（各家自己的颜色）。 */
  colorOf: (id: string) => string = () => this.ink;

  /** 水面：一格一格的浪。上面是空气，下面是水。 */
  private wave = (x: number) => Math.round((6 + 3 * Math.sin(x * 0.018 + this.pool.time * 1.1) + 2 * Math.sin(x * 0.043 - this.pool.time * 0.8)) / 2) * 2;

  private waterline(g: CanvasRenderingContext2D) {
    if (this.surface < 0) return;
    const cw = this.paint.cellWidth, { W, surface: y0 } = this;
    g.fillStyle = this.air;
    for (let x = 0; x < W; x += cw * 2) g.fillRect(x, 0, cw * 2, Math.max(0, y0 - 8 + this.wave(x)));
    for (let x = 0; x < W; x += cw * 2) {
      const glint = Math.pow(Math.max(0, Math.sin(x * 0.006 - this.pool.time * 0.45)), 10);
      g.fillStyle = `rgba(${this.rope},${(this.night ? 0.2 : 0.22) + glint * 0.6})`;
      g.fillRect(x, y0 - 8 + this.wave(x), cw * 2 - 1, 2);
    }
  }

  /** 水的质感：一层很淡的点阵，水流从左往右带着它亮一下；鼠标和波纹经过的地方会亮。 */
  private dots(g: CanvasRenderingContext2D) {
    const { W, H } = this, now = this.pool.time, gap = 20, dim = this.night ? 1 : 0.85;
    const top = this.surface < 0 ? 14 : this.surface + 14;
    for (let y = top; y < H; y += gap) for (let x = 10; x < W; x += gap) {
      const flow = Math.sin(x * 0.011 - now * 0.5 + Math.sin(y * 0.013 + now * 0.16) * 1.7) * 0.5 + 0.5;
      let a = 0.035 + flow * flow * flow * 0.1, c = this.ink, dx = 0, dy = 0;
      const mx = x - this.mouse.x, my = y - this.mouse.y, md = mx * mx + my * my;
      if (md < 19600) { const k = 1 - md / 19600; a += k * k * 0.34; }
      for (const r of this.rings) {
        const rx = x - r.x, ry = y - r.y, d = Math.sqrt(rx * rx + ry * ry) || 1, off = d - r.t * 520, k = 1 - Math.abs(off) / 46;
        if (k > 0) { const f = k * Math.max(0, 1 - d / r.reach); a += f * 0.9; if (f > 0.12) c = r.color; dx += (rx / d) * f * 7; dy += (ry / d) * f * 7; }
      }
      if (a < 0.04) continue;
      g.globalAlpha = Math.min(0.95, a * dim);
      g.fillStyle = c;
      g.fillRect(x + dx, y + dy, 2, 2);
    }
    g.globalAlpha = 1;
    void hash3;
  }
}

/** 整页共用的循环：画布在视口里、页面在前台才跑；减少动态效果时只画静止的一帧。 */
export class Loop {
  private on = false;
  private last = 0;
  private seen = false;
  private calm = false;
  constructor(el: Element, private tick: (dt: number) => void, private still: () => void) {
    new IntersectionObserver((es) => { this.seen = es[0]!.isIntersecting; this.sync(); }, { threshold: 0 }).observe(el);
    document.addEventListener("visibilitychange", () => this.sync());
    matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", (e) => { this.calm = e.matches; this.sync(); });
    this.calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.sync();
  }
  private sync() {
    const run = this.seen && document.visibilityState === "visible" && !this.calm;
    if (run === this.on) return;
    this.on = run;
    if (run) { this.last = performance.now(); requestAnimationFrame(this.frame); }
    else this.still();
  }
  private frame = (now: number) => {
    if (!this.on) return;
    this.tick(Math.min(0.05, (now - this.last) / 1000));
    this.last = now;
    requestAnimationFrame(this.frame);
  };
}

export const rectOf = (r: DOMRect, box: DOMRect): Rect => ({ x0: r.left - box.left, y0: r.top - box.top, x1: r.right - box.left, y1: r.bottom - box.top });
