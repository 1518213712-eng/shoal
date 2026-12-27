// 「你」：一个戴着光面罩的人。大图活在水里——呼吸、跟着鼠标微微转，后脑和肩膀边上一格一格地散成水；
// 面罩和衣缝里的光是总控的颜色，来回走。小图标是同一张脸。
import bustDark from "../person/bust-dark.webp";
import bustLight from "../person/bust-light.webp";
import headDark from "../person/head-dark.webp";
import headLight from "../person/head-light.webp";
import bustBDark from "../person/bust-b-dark.webp";
import bustBLight from "../person/bust-b-light.webp";
import headBDark from "../person/head-b-dark.webp";
import headBLight from "../person/head-b-light.webp";
import { S } from "./state";
import { hash3 } from "./ascii-sharks/math";

export const headSrc = (avatar: "a" | "b" = S.avatar, night = S.night): string => avatar === "b" ? (night ? headBDark : headBLight) : (night ? headDark : headLight);
const bustSrc = (avatar: "a" | "b", night: boolean): string => avatar === "b" ? (night ? bustBDark : bustBLight) : (night ? bustDark : bustLight);
export const person = (px: number): string => `<img class="person" src="${headSrc()}" width="${px}" height="${px}" alt="">`;

/** 一格：从图上哪儿来、什么颜色、多容易散掉。 */
interface Cell { x: number; y: number; c: string; a: number; loose: number; n: number }
const make = (w: number, h: number) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return [c, c.getContext("2d", { willReadFrequently: true })!] as const; };
const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const C = 6;

export class Figure {
  /** 打字的时候光走得快一点。 */
  rush = 0;
  private g: CanvasRenderingContext2D; private t = 0; private W = 0; private H = 0; private dpr = 1; private x = 0; private y = 0;
  private img = new Image(); private night: boolean | null = null; private avatar: "a" | "b" | null = null; private ready = false; private once = "";
  private w = 0; private h = 0; private pic!: HTMLCanvasElement; private glow!: HTMLCanvasElement; private tint!: readonly [HTMLCanvasElement, CanvasRenderingContext2D]; private body!: readonly [HTMLCanvasElement, CanvasRenderingContext2D];
  private cells: Cell[] = []; private dead = false;
  constructor(private cv: HTMLCanvasElement) { this.g = cv.getContext("2d")!; }
  size(W: number, H: number) {
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (this.W === W && this.H === H && this.dpr === dpr) return;
    this.W = W; this.H = H; this.dpr = dpr;
    this.cv.width = W * this.dpr; this.cv.height = H * this.dpr; this.cv.style.width = `${W}px`; this.cv.style.height = `${H}px`;
    if (this.img.complete && this.img.naturalWidth) this.cut();
  }
  end() { this.dead = true; this.img.onload = null; }
  private load(night: boolean, avatar: "a" | "b") { this.night = night; this.avatar = avatar; this.ready = false; this.img.onload = null; this.img = new Image(); this.img.onload = () => { if (!this.dead) this.cut(); }; this.img.src = bustSrc(avatar, night); }
  /** 换了大小或主题才算一次：把图缩好，挑出那几道发光的线，再切成格子。 */
  private cut() {
    const d = this.dpr, h = this.H * 0.97, w = (h * this.img.naturalWidth) / this.img.naturalHeight; this.w = w; this.h = h;
    const [pic, p] = make(w * d, h * d); p.imageSmoothingQuality = "high"; p.drawImage(this.img, 0, 0, pic.width, pic.height);
    // 光线比周围亮一截：原图减掉糊开的自己，剩下的就是线。只认面罩、领口、肩缝这三块，不然头发丝也会亮
    const [far, f] = make(pic.width / 14, pic.height / 14); f.imageSmoothingQuality = "high"; f.drawImage(pic, 0, 0, far.width, far.height);
    const [soft, s] = make(pic.width, pic.height); s.imageSmoothingQuality = "high"; s.drawImage(far, 0, 0, soft.width, soft.height);
    const W = pic.width, H = pic.height, a = p.getImageData(0, 0, W, H), b = s.getImageData(0, 0, W, H).data, out = p.createImageData(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const u = x / W, v = y / H, face = u > 0.44 && v > 0.27 && v < 0.43, neck = u > 0.24 && u < 0.74 && v > 0.67 && v < 0.89, arm = (u < 0.37 || (this.avatar === "b" && u > 0.68)) && v > 0.74;
      if (!face && !neck && !arm) continue;
      const i = (y * W + x) * 4; if (a.data[i + 3]! < 200) continue;
      const l = (a.data[i]! + a.data[i + 1]! + a.data[i + 2]!) / 3, m = (b[i]! + b[i + 1]! + b[i + 2]!) / 3, k = smooth(face ? 34 : 26, 92, l - m);
      if (k > 0) { out.data[i] = out.data[i + 1] = out.data[i + 2] = 255; out.data[i + 3] = 255 * k; }
    }
    const [line, l] = make(W, H); l.putImageData(out, 0, 0);
    const [glow, o] = make(W, H); o.filter = `blur(${5 * d}px)`; o.globalAlpha = 0.9; o.drawImage(line, 0, 0); o.drawImage(line, 0, 0); o.filter = "none"; o.globalAlpha = 1; o.drawImage(line, 0, 0);
    // 肩膀下沿散进水里，线也要跟着淡掉，不然断成一截硬边
    const fade = o.createLinearGradient(0, H * 0.83, 0, H * 0.95); fade.addColorStop(0, "rgba(0,0,0,0)"); fade.addColorStop(1, "#000"); o.globalCompositeOperation = "destination-out"; o.fillStyle = fade; o.fillRect(0, H * 0.83, W, H);
    this.pic = pic; this.glow = glow; this.tint = make(W, H); this.body = make(W, H);
    // 切格子：只有后脑、肩膀下沿的会散
    const n = Math.floor(w / C), r = Math.floor(h / C), cw = n * C * d, ch = r * C * d; p.clearRect(0, ch, W, H); p.clearRect(cw, 0, W - cw, H); // 底下和右边不够一格的那条边切不成格子，留着会是一道细线
    const [tiny, q] = make(n, r); q.imageSmoothingQuality = "high"; q.drawImage(pic, 0, 0, cw, ch, 0, 0, n, r);
    const px = q.getImageData(0, 0, n, r).data; void tiny; this.cells = [];
    for (let j = 0; j < r; j++) for (let i = 0; i < n; i++) {
      const k = (j * n + i) * 4; if (px[k + 3]! < 12) continue;
      const u = i / n, v = j / r, noise = hash3(i, j, 11), low = smooth(0.8, 1.02, v + (0.5 - Math.abs(u - 0.55)) * -0.1), back = v < 0.68 ? smooth(0.36, 0.16, u - Math.abs(v - 0.34) * 0.1) : smooth(0.34, 0.02, u);
      const loose = Math.max(low * 1.15, back * 0.92) * 0.9 + (noise - 0.5) * 0.42;
      if (loose > 0.16) this.cells.push({ x: i * C, y: j * C, c: `rgb(${px[k]},${px[k + 1]},${px[k + 2]})`, a: px[k + 3]! / 255, loose, n: noise });
    }
    this.ready = true; this.once = "";
  }
  step(dt: number, o: { aim: { x: number; y: number }; who: string; night: boolean; still: boolean }) {
    if (o.night !== this.night || S.avatar !== this.avatar) this.load(o.night, S.avatar);
    if (!this.ready || !this.W) return;
    const { g, w, h, dpr: d } = this, key = `${o.night}|${S.avatar}|${o.who}|${this.W}`; if (o.still && this.once === key) return; this.once = key;
    this.rush = Math.max(0, this.rush - dt * 0.8); this.t += dt * (1 + this.rush * 1.6);
    const t = o.still ? 3.2 : this.t, ease = Math.min(1, dt * 2.4); this.x += (o.aim.x - this.x) * ease; this.y += (o.aim.y - this.y) * ease;
    // 身体：整张图，散掉的格子挖空
    const [bc, b] = this.body; b.globalCompositeOperation = "source-over"; b.clearRect(0, 0, bc.width, bc.height); b.drawImage(this.pic, 0, 0);
    const wave = (c: Cell) => c.loose + (o.still ? 0 : Math.sin(t * 0.55 + c.x * 0.018 - c.y * 0.011) * 0.085 + this.rush * 0.05), gone: Cell[] = [];
    for (const c of this.cells) if (wave(c) > 0.44) { gone.push(c); b.clearRect(c.x * d, c.y * d, C * d, C * d); }
    // 光：总控的颜色在线里来回走，走到哪儿哪儿最亮
    const [tc, q] = this.tint, run = (t * 0.2) % 1.7 - 0.35, beam = q.createLinearGradient(0, 0, tc.width, tc.height * 0.35), hot = (p: number, c: string) => beam.addColorStop(Math.max(0, Math.min(1, p)), c);
    const dim = o.night ? "rgba(214,236,255,.5)" : `color-mix(in srgb, ${o.who} 62%, transparent)`; hot(0, dim); if (run > 0.001 && run < 0.999) { hot(run - 0.2, dim); hot(run - 0.04, o.who); hot(run, o.night ? "#ffffff" : o.who); hot(run + 0.04, o.who); hot(run + 0.2, dim); } hot(1, dim);
    q.globalCompositeOperation = "source-over"; q.clearRect(0, 0, tc.width, tc.height); q.drawImage(this.glow, 0, 0); q.globalCompositeOperation = "source-in"; q.fillStyle = beam; q.fillRect(0, 0, tc.width, tc.height);
    const breath = o.still ? 0 : Math.sin(t * 0.9), k = 1 + breath * 0.0035, ox = (this.W - w) / 2 + w * 0.02 + this.x * 7, oy = this.H - h + 2 + breath * 1.6 + this.y * 4;
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, this.W, this.H);
    g.save(); g.translate(ox + w / 2, oy + h); g.rotate(this.x * 0.006); g.scale(k, k); g.translate(-w / 2, -h);
    g.drawImage(bc, 0, 0, w, h);
    g.globalCompositeOperation = o.night ? "lighter" : "source-over"; g.globalAlpha = (0.74 + (o.still ? 0 : Math.sin(t * 1.7) * 0.08)) * (o.night ? 1 : 0.9); g.drawImage(tc, 0, 0, w, h); if (o.night) g.drawImage(tc, 0, 0, w, h);
    // 散掉的格子：往后、往上飘，越飘越小
    g.globalCompositeOperation = "source-over";
    for (const c of gone) {
      const far = Math.min(1, (wave(c) - 0.44) * 2.1), life = (t * (0.1 + c.n * 0.12) + c.n * 7.3) % 1, go = o.still ? far * 0.5 : life, u = c.x / w;
      const dx = -(10 + far * 74) * go * (u < 0.5 ? 1 : 0.35) + Math.sin(t * 1.3 + c.n * 40) * 2.4 * go, dy = -(4 + far * 22) * go + Math.cos(t * 0.8 + c.n * 23) * 3 * go, s = (C - 1) * (1 - go * 0.62) * (1 - far * 0.2);
      g.globalAlpha = c.a * (1 - go) * (1 - far * 0.55) * Math.min(1, go * 9 + 0.25); g.fillStyle = c.n > 0.93 ? o.who : c.c; g.fillRect(c.x + dx, c.y + dy, s, s);
    }
    g.restore(); g.globalAlpha = 1;
  }
}
