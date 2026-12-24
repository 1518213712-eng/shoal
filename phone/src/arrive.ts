import { pool } from "./gen";
// 连接那一屏：一条大点阵鲨鱼在水里来回游，连上了水往两边分开，露出电脑画面。
import { NODES, type Fish } from "./fish";
import { Loop, Tank } from "./tank";
import { calm, mix, onTheme, theme } from "./theme";

const PART_MS = pool.partMs;
/** 露面不到这么久就连上了：直接淡掉，不演一遍分开，断一下网不该看一场戏。 */
const SEEN_MS = pool.seenMs;

export class Arrival {
  private readonly tank: Tank;
  private readonly loop = new Loop((dt) => this.frame(dt));
  private readonly fish: Fish = { spine: new Float32Array(NODES * 2), len: 34, kind: "classic", skin: [0, 0, 0], alpha: 1, beat: 0 };
  private t = 0;
  /** 游到 8 字的哪了。起点是一侧的弧顶：头朝外、身子是弯的，停着也好看。 */
  private at = Math.PI * pool.start;
  private pace = 0;
  private busy = false;
  private shown = false;
  private since = 0;
  private sim = 0;
  /** 水分开走了多少，-1 是没在分。 */
  private open = -1;
  private leave = 0;

  constructor(private readonly layer: HTMLElement, canvas: HTMLCanvasElement) {
    this.tank = new Tank(canvas, pool.opening);
    onTheme(() => { this.tank.rebake(); this.still(); });
    new ResizeObserver(() => this.still()).observe(layer);
  }

  /** busy：还在连，鲨鱼游着。不是的话它慢慢停下，停稳了就不再出帧。 */
  show(busy: boolean): void {
    if (!this.shown) {
      this.shown = true;
      this.since = performance.now();
      this.cancelLeave();
      this.layer.hidden = false;
      this.pace = busy ? 1 : 0;
    }
    this.busy = busy;
    this.still();
    this.loop.set(!calm());
    this.loop.wake();
  }

  /** 画面来了，让开。 */
  hide(): void {
    if (!this.shown) {
      if (!this.layer.dataset.leaving) this.layer.hidden = true;
      return;
    }
    this.shown = false;
    this.layer.dataset.leaving = "true";
    if (!calm() && this.tank.cols && performance.now() - this.since > SEEN_MS && !document.hidden) {
      this.open = 0;
      this.layer.dataset.parting = "true";
      this.tank.drop(this.tank.cols / 2, this.tank.rows * 0.4, 7, 1.6);
      this.loop.set(true);
      this.loop.wake();
      this.leave = window.setTimeout(() => this.gone(), PART_MS + 500);
    } else {
      this.loop.set(false);
      this.leave = window.setTimeout(() => this.gone(), 240);
    }
  }

  private cancelLeave(): void {
    window.clearTimeout(this.leave);
    this.open = -1;
    this.layer.style.clipPath = "";
    delete this.layer.dataset.leaving;
    delete this.layer.dataset.parting;
  }
  private gone(): void {
    this.cancelLeave();
    this.loop.set(false);
    this.layer.hidden = true;
  }

  private still(): void {
    if (this.layer.hidden) return;
    const r = this.layer.getBoundingClientRect();
    this.tank.fit(r.width, r.height);
    if (!this.tank.cols) return;
    this.pose();
    this.paint();
  }

  /** 身子照着游过的那条线摆：从头往回量，一节一节放。 */
  private pose(): void {
    const { cols, rows } = this.tank, side = cols > rows, f = this.fish, p = f.spine;
    f.len = Math.min(pool.max, Math.max(pool.min, (side ? rows : cols) * pool.length));
    const cx = cols * (side ? pool.center : 0.5), cy = rows * (side ? 0.5 : pool.wide), a = Math.min(side ? cols * pool.landscape : cols * pool.wide, 46), b = Math.min(rows * pool.high, a * 0.42);
    const x = (k: number) => cx + a * Math.sin(k), y = (k: number) => cy + b * Math.sin(k * 2), gap = f.len / (NODES - 1);
    let k = this.at, px = x(k), py = y(k);
    p[0] = px; p[1] = py;
    for (let i = 1; i < NODES; i++) {
      let left = gap;
      while (left > 0) {
        k -= 0.012;
        const nx = x(k), ny = y(k);
        left -= Math.hypot(nx - px, ny - py);
        px = nx; py = ny;
      }
      p[i * 2] = px; p[i * 2 + 1] = py;
    }
  }

  private paint(): void {
    const { mid, lit, accent, bg } = theme.ink, rest = 1 - this.pace, f = this.fish, { cols } = this.tank;
    // 停着的时候暗下去一点：一眼看得出现在没在连
    f.skin = mix(theme.night ? mix(lit, mid, 0.12) : mix(accent, mid, 0.18), mix(mid, bg, 0.25), rest * 0.7);
    f.alpha = 0.98;
    if (this.open < 0) return this.tank.paint(this.t, [f], 0.09);
    const k = this.open, wide = (cols / 2 + 8) * k;
    const edge = (row: number): [number, number] => {
      const w = wide * (1 + 0.16 * Math.sin(row * 0.13 + 1) + 0.09 * Math.sin(row * 0.31 + this.t * 6)) - 2;
      return [Math.round(cols / 2 - w), Math.round(cols / 2 + w)];
    };
    f.alpha = Math.max(0, 1 - k * 2.4);
    this.tank.paint(this.t, [f], 0.09, edge);
    this.clip(edge);
  }

  /** 网线那层和底色也要一起让开：整层按同一条边剪，边上一格一格的。 */
  private clip(edge: (row: number) => [number, number]): void {
    const { rows, cell } = this.tank, a: string[] = [], b: string[] = [], STEP = 3;
    for (let j = 0; j < rows; j += STEP) {
      const [l, r] = edge(j), y0 = j * cell, y1 = Math.min(rows, j + STEP) * cell;
      a.push(`${Math.max(0, l) * cell}px ${y0}px`, `${Math.max(0, l) * cell}px ${y1}px`);
      b.unshift(`${r * cell}px ${y1}px`, `${r * cell}px ${y0}px`);
    }
    // 左半块、右半块画成一笔，中间在底边上走一条零宽的线接过去
    this.layer.style.clipPath = `polygon(0px 0px, ${a.join(", ")}, ${b.join(", ")}, 100% 0px, 100% 100%, 0px 100%)`;
  }

  private frame(dt: number): number {
    this.t += dt;
    this.sim += dt * 60;
    for (let n = Math.min(4, this.sim | 0); n > 0; n--) this.tank.step();
    this.sim %= 1;
    if (this.open >= 0) {
      this.open += dt;
      const k = Math.min(1, (this.open * 1000) / PART_MS), seen = this.open;
      this.open = 1 - (1 - k) ** 2.2;
      this.paint();
      this.open = seen;
      if (k >= 1) { this.gone(); return 0; }
      return 60;
    }
    this.pace += ((this.busy ? 1 : 0) - this.pace) * Math.min(1, dt * 1.6);
    this.at += dt * pool.pace * this.pace;
    this.fish.beat -= dt * pool.beat * this.pace;
    this.pose();
    const p = this.fish.spine, tail = (NODES - 2) * 2;
    if (this.pace > 0.3) this.tank.drop(p[tail]!, p[tail + 1]!, 2.1, 0.05 * this.pace);
    this.paint();
    return this.busy || this.pace > 0.02 ? 30 : 0;
  }
}
