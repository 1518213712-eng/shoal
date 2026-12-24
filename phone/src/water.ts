import { pool } from "./gen";
// 触控板的水：手指划过有尾迹，点一下一圈波，正在做事的每个 agent 是一条小鲨鱼。
// 只是背景：自己另外挂被动的监听，手势那边（gesture.ts）不等它、也不知道有它。
import type { PhoneTalk } from "../../shared/remote";
import { follow, kindOf, NODES, skinOf, type Fish } from "./fish";
import { resolveFace } from "./icons";
import { Loop, Tank } from "./tank";
import { calm, onTheme } from "./theme";

const IDLE_MS = pool.idleMs;
/** 水里最多几条，再多就挤了。 */
const MOST = pool.capacity;
/** 手指多近开始让（格）。 */
const SHY = pool.shy;

interface Swimmer extends Fish { id: string; face: string; way: number; speed: number; turn: number; bye: boolean }

/** 正在做事的都有谁：总控自己，和派出去还没做完的活。 */
export function busyFaces(talks: readonly PhoneTalk[]): { id: string; face: string }[] {
  return talks.filter((t) => t.state === "work").flatMap((t) => [{ id: t.id, face: t.face }, ...t.jobs.filter((j) => j.state === "work").map((j, i) => ({ id: `${t.id}/${j.who}/${i}`, face: j.face }))]).slice(0, MOST);
}

export class PadWater {
  private readonly tank: Tank;
  private readonly loop = new Loop((dt) => this.frame(dt));
  private school: Swimmer[] = [];
  private t = Math.random() * 60;
  private sim = 0;
  private seen = false;
  private touched = performance.now();
  private box = { left: 0, top: 0 };
  /** 手指现在在哪（格子）；没碰是空的。 */
  private readonly fingers = new Map<number, { x: number; y: number; px: number; py: number }>();

  constructor(private readonly pad: HTMLElement, canvas: HTMLCanvasElement) {
    this.tank = new Tank(canvas, pool.pad);
    const opt = { passive: true };
    const clear = () => this.fingers.clear();
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", clear);
    pad.addEventListener("touchstart", this.touch, opt);
    pad.addEventListener("touchmove", this.touch, opt);
    pad.addEventListener("touchend", this.lift, opt);
    pad.addEventListener("touchcancel", this.lift, opt);
    onTheme(() => {
      this.tank.rebake();
      for (const f of this.school) f.skin = skinOf(f.face);
      this.still();
    });
    new ResizeObserver(() => this.layout()).observe(pad);
  }

  /** 看得见才动。 */
  show(on: boolean): void {
    this.loop.set(on && !calm());
    if (on === this.seen) return;
    this.seen = on;
    if (on) { this.layout(); this.still(); }
    else this.fingers.clear();
  }

  /** 点中了：手势那边认定是什么以后才叫，颜色深一点的一圈。 */
  ring(clientX: number, clientY: number, kind: "left" | "right" | "drag"): void {
    if (calm()) return;
    const x = (clientX - this.box.left) / this.tank.cell, y = (clientY - this.box.top) / this.tank.cell;
    this.tank.drop(x, y, kind === "drag" ? 4 : 2.6, kind === "right" ? -1.5 : 1.5);
    if (kind === "right") this.tank.drop(x, y, 5.5, 0.7);
    this.poke();
  }

  crew(list: { id: string; face: string }[]): void {
    const want = new Map(list.map((x) => [x.id, x]));
    for (const f of this.school) { f.bye = !want.has(f.id); want.delete(f.id); }
    // 不动的时候没有淡出那几帧，走了的直接拿掉
    if ((!this.seen || calm()) && this.school.some((f) => f.bye)) { this.school = this.school.filter((f) => !f.bye); this.still(); }
    const fresh = [...want.values()];
    if (!fresh.length) return;
    if (!this.tank.cols) this.layout();
    for (const { id, face } of fresh) this.school.push(this.spawn(id, resolveFace(face).key));
    this.still();
    this.loop.wake();
  }

  private spawn(id: string, face: string): Swimmer {
    // 起点由编号定：同一个 agent 每次出来都在差不多的地方
    let h = 7;
    for (const c of id) h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0;
    const { cols, rows } = this.tank, a = (h % 997) / 997, b = ((h >>> 9) % 991) / 991, way = a > 0.5 ? Math.PI + (b - 0.5) : b - 0.5;
    const kind = kindOf(face), len = kind === "thresher" ? 25 : kind === "whale" ? 24 : 20;
    // 三个地方挑离别的鱼最远的，不一出来就叠在一起
    const spots = [0, 1, 2].map((n) => ({ x: cols * (0.2 + 0.6 * ((a + n * 0.37) % 1)), y: rows * (0.14 + 0.6 * ((b + n * 0.41) % 1)) }));
    const room = (s: { x: number; y: number }) => Math.min(99, ...this.school.map((f) => Math.hypot(f.spine[6]! - s.x, f.spine[7]! - s.y)));
    const { x, y } = spots.reduce((m, s) => (room(s) > room(m) ? s : m)), spine = new Float32Array(NODES * 2);
    for (let i = 0; i < NODES; i++) { spine[i * 2] = x - (Math.cos(way) * len * i) / (NODES - 1); spine[i * 2 + 1] = y - (Math.sin(way) * len * i) / (NODES - 1); }
    return { id, face, kind, len, spine, way, skin: skinOf(face), alpha: calm() ? 0.9 : 0, beat: a * 6, speed: 5, turn: b * 9, bye: false };
  }

  private layout(): void {
    const r = this.pad.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.box = { left: r.left, top: r.top };
    const { cols, rows } = this.tank;
    if (!this.tank.fit(r.width, r.height)) return;
    // 转屏、键盘弹出：鱼按比例挪进新的水里
    if (cols) for (const f of this.school) for (let i = 0; i < f.spine.length; i += 2) {
      f.spine[i]! *= this.tank.cols / cols;
      f.spine[i + 1]! *= this.tank.rows / rows;
    }
    this.still();
  }

  /** 不动的时候（减少动态效果、刚摆好）也得有一帧。 */
  private still(): void {
    if (this.seen && !document.hidden && this.tank.cols && !this.pad.hidden) this.tank.paint(this.t, this.school);
  }

  private poke(): void {
    this.touched = performance.now();
    this.loop.wake();
  }

  private readonly touch = (e: TouchEvent): void => {
    if (!this.seen || calm()) return;
    const start = e.type === "touchstart";
    if (start) { const r = this.pad.getBoundingClientRect(); this.box = { left: r.left, top: r.top }; }
    for (const t of Array.from(e.changedTouches)) {
      const x = (t.clientX - this.box.left) / this.tank.cell, y = (t.clientY - this.box.top) / this.tank.cell, f = this.fingers.get(t.identifier);
      if (f) { f.x = x; f.y = y; }
      else {
        this.fingers.set(t.identifier, { x, y, px: x, py: y });
        // 手指一落水面就有反应，不等认出是点还是滑
        this.tank.drop(x, y, 2.2, 0.55);
      }
    }
    this.poke();
  };
  private readonly lift = (e: TouchEvent): void => {
    for (const t of Array.from(e.changedTouches)) this.fingers.delete(t.identifier);
    // 有的浏览器在手势被系统抢走时漏报，手上已经没有了就都清掉
    if (!e.targetTouches.length) this.fingers.clear();
    this.poke();
  };

  private frame(dt: number): number {
    const tank = this.tank, quiet = performance.now() - this.touched > IDLE_MS && !this.fingers.size;
    this.t += dt;
    for (const f of this.fingers.values()) {
      const dx = f.x - f.px, dy = f.y - f.py, d = Math.hypot(dx, dy);
      if (d > 0.4) {
        const n = Math.min(12, Math.ceil(d / 1.5)), power = Math.min(0.5, 0.12 + d * 0.07);
        for (let i = 1; i <= n; i++) tank.drop(f.px + (dx * i) / n, f.py + (dy * i) / n, 1.9, power);
        f.px = f.x; f.py = f.y;
      }
    }
    this.sim += dt * 60;
    for (let n = Math.min(4, this.sim | 0); n > 0; n--) tank.step();
    this.sim %= 1;
    for (const f of this.school) this.swim(f, dt);
    this.school = this.school.filter((f) => !f.bye || f.alpha > 0.02);
    tank.paint(this.t, this.school, quiet ? 0.2 : 0.09);
    return this.fingers.size || tank.stir > 0.02 ? 60 : quiet ? 8 : 30;
  }

  private swim(f: Swimmer, dt: number): void {
    const { cols, rows } = this.tank, p = f.spine, x = p[0]!, y = p[1]!, edge = 9;
    let ax = 0, ay = 0, near = 0;
    for (const t of this.fingers.values()) {
      const dx = x - t.x, dy = y - t.y, d = Math.hypot(dx, dy) || 1, k = Math.max(0, 1 - d / SHY);
      if (k > near) near = k;
      ax += (dx / d) * k * 3; ay += (dy / d) * k * 3;
    }
    for (const o of this.school) if (o !== f) {
      const dx = x - o.spine[6]!, dy = y - o.spine[7]!, d = Math.hypot(dx, dy) || 1;
      if (d < 17) { ax += (dx / d) * (1 - d / 17) * 1.6; ay += (dy / d) * (1 - d / 17) * 1.6; }
    }
    if (x < edge) ax += (edge - x) / edge; else if (x > cols - edge) ax -= (x - cols + edge) / edge;
    if (y < edge) ay += (edge - y) / edge; else if (y > rows - edge) ay -= (y - rows + edge) / edge;
    f.turn += dt;
    // 平时偏着头慢慢绕，少往正上正下钻
    let bend = Math.sin(f.turn * 0.37) * 0.28 + Math.sin(f.turn * 0.83 + 2) * 0.16 - Math.sin(f.way * 2) * 0.12;
    const pull = Math.hypot(ax, ay);
    if (pull > 0.02) {
      let off = Math.atan2(ay, ax) - f.way;
      off = Math.atan2(Math.sin(off), Math.cos(off));
      bend = bend * (1 - Math.min(1, pull)) + Math.max(-1, Math.min(1, off * 1.6)) * Math.min(1, pull * 1.4) * (near ? 3.2 : 1.1);
    }
    f.way += bend * dt;
    const want = f.bye ? 12 : 5 + near * 26;
    f.speed += (want - f.speed) * Math.min(1, dt * (want > f.speed ? 7 : 1.4));
    p[0] = x + Math.cos(f.way) * f.speed * dt;
    p[1] = y + Math.sin(f.way) * f.speed * dt;
    follow(f);
    f.beat -= dt * (2.2 + f.speed * 0.42);
    f.alpha += ((f.bye ? 0 : 0.95) - f.alpha) * Math.min(1, dt * 1.6);
  }
}
