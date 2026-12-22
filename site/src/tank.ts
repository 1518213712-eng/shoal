// 用软件里那套真的鲨鱼画法，但姿势由页面来摆：滚到哪，鱼就游到哪。
import { AsciiRenderer, type SharkLook } from "../../app/src/ascii-sharks/renderer";
import { SHARK_NODES, type SharkKind, type World } from "../../app/src/ascii-sharks/world";
import { Pool } from "../../app/src/pool";
import { isNight } from "./prefs";

export interface Pose { x: number; y: number; length: number; /** 朝哪边，弧度，0 朝右。 */ face?: number; alpha?: number; /** 身子摆得多厉害。 */ swim?: number; /** 亮到哪里（从头 0 到尾 1），后面是灰的。 */ fill?: number; glow?: number }

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

export class Tank {
  private readonly pool = new Pool();
  private readonly paint: AsciiRenderer;
  W = 0; H = 0;
  constructor(readonly canvas: HTMLCanvasElement) {
    this.paint = new AsciiRenderer(canvas, true);
    this.paint.setFontFamily('"SF Mono", ui-monospace, Menlo, monospace');
    this.paint.deep = true;
  }
  set over(draw: (g: CanvasRenderingContext2D) => void) { this.paint.over = draw; }
  resize(w: number, h: number, cell: number, dpr = Math.min(2, devicePixelRatio || 1)) { this.W = w; this.H = h; this.paint.resize(w, h, dpr, cell); this.wipe(); }
  theme() { this.paint.setTheme(isNight() ? "dark" : "light"); this.wipe(); }
  /** 画法自带一层底色和网格；这里要透明的，让整页的水色透上来。 */
  private wipe() { const bg = (this.paint as unknown as { bg: HTMLCanvasElement }).bg, g = bg.getContext("2d")!; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, bg.width, bg.height); }
  put(key: string, kind: SharkKind) { this.pool.add(key, kind, 100, -9999, -9999); }
  pose(key: string, color: string, p: Pose, t: number) {
    const s = this.pool.get(key); if (!s) return;
    const face = p.face ?? 0, cos = Math.cos(face), sin = Math.sin(face), swim = p.swim ?? 1, hide = (p.alpha ?? 1) < 0.01;
    s.length = s.want = p.length; s.heading = face; s.speed = 40;
    for (let i = 0; i < SHARK_NODES; i++) {
      const k = i / (SHARK_NODES - 1), wag = Math.sin(k * 5.2 - t * 2.4 + s.id * 1.7) * p.length * 0.055 * Math.pow(k, 1.5) * swim;
      s.nodes[i * 2] = hide ? -9999 : p.x - cos * k * p.length - sin * wag; s.nodes[i * 2 + 1] = hide ? -9999 : p.y - sin * k * p.length + cos * wag;
    }
    const skin = rgb(color), look: SharkLook = this.paint.looks.get(s.id) ?? { alpha: 1, glow: skin, amount: 0, pulse: -1 };
    look.skin = skin; look.glow = isNight() ? skin.map((c) => Math.round(c + (255 - c) * 0.72)) as [number, number, number] : skin;
    look.alpha = p.alpha ?? 1; look.amount = p.glow ?? 0.2; look.fill = p.fill;
    this.paint.looks.set(s.id, look);
  }
  draw(t: number, dt: number) { if (!this.W) return; const g = this.canvas.getContext("2d")!; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.canvas.width, this.canvas.height); this.pool.time = t; this.paint.render(this.pool as unknown as World, dt || 0.016); }
}
