import type { Quality } from "../../product/phone";

/** 停下多久才算停：双指还在捏的时候不发。 */
export const REST_MS = 150;
/** 差得不多就不麻烦电脑重新缩一遍。 */
const NEAR = .08;

export const isQuality = (v: unknown): v is Quality => v === "auto" || v === "smooth" || v === "sharp";

/** 整块电脑画面此刻占多少个物理像素，放大倍数算在内。 */
export const physical = (w: number, h: number, zoom: number, dpr: number) => ({ w: Math.max(1, Math.round(w * zoom * dpr)), h: Math.max(1, Math.round(h * zoom * dpr)) });
export const askPx = (w: number, h: number) => Math.min(16384, Math.max(320, Math.round(Math.max(w, h))));

/** 什么时候把「要多细」告诉电脑。send 不带 px 是这一页还没排好版，只说清晰度。 */
export class Asker {
  private px = 0;
  private sent = 0;
  private again = false;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private send: (px: number | undefined, again: boolean) => void) {}
  get now(): number | undefined { return this.px || undefined; }

  want(px: number): void {
    // 画面一换尺寸就会重排一次，大小没变的不能把倒数往后推
    if (px === this.px) return;
    this.px = px;
    this.arm();
  }
  /** 新连上、换屏、回来：电脑那边可能重新开始了，一样大也要说一遍。 */
  repeat(): void { this.again = true; this.arm(); }
  /** 已经随别的话一起说过了。 */
  told(): void { this.stop(); this.sent = this.px; }
  stop(): void { clearTimeout(this.timer); this.timer = undefined; this.again = false; }

  private arm(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const again = this.again;
      this.again = false;
      this.timer = undefined;
      if (!again && this.sent && Math.abs(this.px / this.sent - 1) < NEAR) return;
      this.sent = this.px;
      this.send(this.now, again);
    }, REST_MS);
  }
}

/** 两倍大的中间那张最多多少个点。 */
const DOUBLE = 9e6;
type Source = HTMLCanvasElement | HTMLVideoElement;
/**
 * 源图比屏幕细的时候，浏览器自己缩（画布和视频都是）只取邻近几个点，细线和小字会断、会起花纹。
 * 这里先一半一半地缩，最后那一下正好减半，每个点都算进去，缩完一个点对一个物理像素。源图不比屏幕细时收起来，直接看原来那张。
 */
export class Fine {
  private steps: HTMLCanvasElement[] = [];
  constructor(readonly canvas: HTMLCanvasElement) {}

  paint(from: Source, sw: number, sh: number, w: number, h: number): void {
    let image: CanvasImageSource = from, cw = sw, ch = sh, i = 0;
    const next = (nw: number, nh: number): boolean => {
      const step = this.steps[i++] ??= document.createElement("canvas");
      if (!draw(step, image, cw = nw, ch = nh)) return false;
      image = step;
      return true;
    };
    while (cw >= w * 4) if (!next(Math.ceil(cw / 2), Math.ceil(ch / 2))) return this.hide();
    // 只差一点点的看不出来，太大的又费内存，都直接缩
    if (cw > w * 1.2 && w * h * 4 <= DOUBLE && !next(w * 2, h * 2)) return this.hide();
    if (!draw(this.canvas, image, w, h)) return this.hide();
    this.canvas.hidden = false;
  }
  hide(): void {
    if (this.canvas.hidden && !this.canvas.width) return;
    this.canvas.hidden = true;
    for (const c of [this.canvas, ...this.steps]) c.width = c.height = 0;
    this.steps = [];
  }
}
function draw(to: HTMLCanvasElement, from: CanvasImageSource, w: number, h: number): boolean {
  if (to.width !== w || to.height !== h) { to.width = w; to.height = h; }
  const ctx = to.getContext("2d");
  if (!ctx) return false;
  ctx.imageSmoothingQuality = "high";
  try { ctx.drawImage(from, 0, 0, w, h); return true; } catch { return false; }
}

/** 手机给一张画布的面积有上限（iPhone 是 4096×4096），超过就一片空白。 */
const AREA = 4096 * 4096;
export function canvasSize(w: number, h: number): { w: number; h: number } {
  const scale = Math.min(1, Math.sqrt(AREA / (w * h)));
  return { w: Math.floor(w * scale), h: Math.floor(h * scale) };
}
/** 解一张图最多等多久。几 MB 的原图在旧手机上解得慢，等不及丢掉的话电脑不会再补一张。 */
export const patience = (bytes: number): number => 2400 + Math.round(bytes / 1e6 * 1500);
