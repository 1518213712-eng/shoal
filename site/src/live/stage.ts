// 一块屏在页面上的那几层：真界面的 iframe、熄屏的黑、电脑上的指针、最上面一层玻璃。
// 玻璃在，滚轮和竖划都归页面；按下去的那一下由它替人转进屏里。点进来以后玻璃让开，点到外面或移开再盖回来。
import { Lane } from "./clock";
import { clock } from "./globals";
import { dice } from "./clock";
import type { Host, Inside, Kind } from "./wire";

const NATURAL = { mac: { w: 1120, h: 720 }, phone: { w: 390, h: 844 } };
const ARROW = '<svg viewBox="0 0 24 25" width="22" height="23"><path d="M1 1L19 14H11L15 22L11 24L7 16L1 22Z" fill="#000" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>';
export const narrow = matchMedia("(max-width: 700px)");

export class Screen {
  readonly box = document.createElement("div");
  readonly frame = document.createElement("iframe");
  readonly glass = document.createElement("div");
  private readonly black = document.createElement("div");
  private readonly arrow = document.createElement("div");
  readonly lane: Lane;
  /** 页面还没载完时是空的。 */
  inside!: Inside;
  /** 里面的界面起来了、外面拿到把手了。 */
  readonly up: Promise<void>;
  active = false;
  size: { w: number; h: number };
  private scale = 1;
  /** 没人点进来时隔一帧画一次，两块屏错开；点进来就跟满。 */
  calm = 1;
  private held = false;
  private off: (() => void)[] = [];
  onPress?: () => void;

  constructor(readonly at: HTMLElement, readonly kind: Kind, base: string, title: string, seed: number, host: Omit<Host, "kind" | "lane" | "random" | "store" | "live" | "up">, every = 1) {
    this.lane = new Lane(clock, every); this.size = { ...NATURAL[kind] };
    this.box.style.cssText = "position:absolute;inset:0;overflow:hidden;contain:strict";
    this.frame.title = title; this.frame.tabIndex = -1;
    this.frame.style.cssText = "position:absolute;left:0;top:0;border:0;transform-origin:0 0;background:transparent;color-scheme:normal";
    this.black.style.cssText = "position:absolute;inset:0;background:#000;opacity:0;pointer-events:none;display:grid;place-items:center;color:#cfd6e6;font:600 72px/1 system-ui;letter-spacing:-.03em;transition:opacity .5s";
    this.arrow.style.cssText = "position:absolute;left:0;top:0;pointer-events:none;opacity:0;transition:opacity .3s;filter:drop-shadow(0 1px 1px #0008)"; this.arrow.innerHTML = ARROW; this.arrow.setAttribute("aria-hidden", "true");
    this.glass.style.cssText = "position:absolute;inset:0;touch-action:pan-y;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none";
    this.up = new Promise(done => {
      this.frame.shoal = { ...host, kind, lane: this.lane, random: dice(seed), store: kind === "mac" ? { "sharkpool.tray.seen": String(this.lane.clock.date()) } : {}, live: () => this.active, up: inside => { this.inside = inside; }, ...(kind === "mac" ? { mac: m => { host.mac?.(m); done(); } } : { phone: p => { host.phone?.(p); done(); } }) };
    });
    void clock.hold(this.up);
    this.frame.src = new URL(`${kind}.html`, base).href;
    this.box.append(this.frame, this.black, this.arrow, this.glass); at.append(this.box);
    this.fit(); const watch = new ResizeObserver(() => this.fit()); watch.observe(at); this.off.push(() => watch.disconnect());
    this.wire();
  }
  /** 换个排版大小。 */
  resize(w: number, h: number) { this.size = { w, h }; this.fit(); }
  private fit() {
    const w = this.at.clientWidth, h = this.at.clientHeight; if (!w || !h) return;
    // 页面自己就是手机宽时，手机屏不缩放，按来访者真手机的宽铺满
    const real = this.kind === "phone" && narrow.matches; this.scale = real ? 1 : w / this.size.w;
    const iw = real ? w : this.size.w, ih = real ? h : this.size.h;
    Object.assign(this.frame.style, { width: `${iw}px`, height: `${ih}px`, transform: this.scale === 1 ? "none" : `scale(${this.scale})` });
  }
  point(e: { offsetX: number; offsetY: number }) { return { x: e.offsetX / this.scale, y: e.offsetY / this.scale }; }
  enter() { if (this.active) return; this.active = true; this.lane.every = 1; this.inside.active(true); }
  /** 只把滚轮还给页面；人还在里面打字的话，焦点留着。 */
  private cover() { this.glass.style.display = ""; }
  leave() { this.cover(); if (!this.active) return; this.active = false; this.lane.every = this.calm; this.inside.active(false); if (document.activeElement === this.frame) this.frame.blur(); }
  private wire() {
    const g = this.glass, on = <K extends keyof HTMLElementEventMap>(k: K, f: (e: HTMLElementEventMap[K]) => void) => g.addEventListener(k, f);
    let id = -1, seen = 0;
    on("pointerdown", e => {
      if (!this.inside || e.button) return;
      id = e.pointerId; try { g.setPointerCapture(id); } catch { /* 合成的那一下没有真指针 */ }
      this.enter(); this.onPress?.(); const { x, y } = this.point(e); this.held = true; this.inside.press("down", x, y, e.pointerType !== "mouse");
      // 不拦默认动作的话，焦点会跟着这一下跑到页面上，屏里的输入框就拿不到了
      if (e.pointerType === "mouse") e.preventDefault();
    });
    on("mousedown", e => e.preventDefault());
    on("pointermove", e => {
      if (!this.inside) return;
      const { x, y } = this.point(e);
      if (this.held && e.pointerId === id) this.inside.press("move", x, y, e.pointerType !== "mouse");
      else if (e.pointerType === "mouse" && e.timeStamp - seen > 60) { seen = e.timeStamp; g.style.cursor = this.inside.cursor(x, y); }
    });
    const end = (type: "up" | "cancel") => (e: PointerEvent) => {
      if (!this.held || e.pointerId !== id) return; this.held = false;
      const { x, y } = this.point(e); this.inside.press(type, x, y, e.pointerType !== "mouse");
      if (type === "up" && !narrow.matches) g.style.display = "none";
    };
    on("pointerup", end("up")); on("pointercancel", end("cancel"));
    this.box.addEventListener("pointerleave", e => { if (this.held) return; const el = this.frame.contentDocument?.activeElement; if (e.pointerType === "mouse" && el?.matches("input,textarea")) this.cover(); else if (e.pointerType === "mouse") this.leave(); });
    const outside = (e: PointerEvent) => { if (!this.box.contains(e.target as Node)) this.leave(); };
    document.addEventListener("pointerdown", outside, true); this.off.push(() => document.removeEventListener("pointerdown", outside, true));
  }
  dark(on: boolean, text = "", quick = false) { this.black.style.transitionDuration = quick ? "0s" : on ? "1.1s" : ".5s"; this.black.style.opacity = on ? "1" : "0"; this.black.textContent = text; }
  /** 电脑上的指针。手机那边划一下，这里跟着动。 */
  cursor(at: { x: number; y: number } | null) { this.arrow.style.opacity = at ? "1" : "0"; if (at) this.arrow.style.transform = `translate(${at.x * this.at.clientWidth}px,${at.y * this.at.clientHeight}px)`; }
  /** 屏里某样东西此刻在页面上的位置。外面可能给这块屏加了透视，按外框的比例折算。 */
  rect(el: Element | null | undefined): DOMRect | null {
    if (!el) return null;
    const r = el.getBoundingClientRect(), b = this.at.getBoundingClientRect(), w = this.frame.offsetWidth, h = this.frame.offsetHeight;
    const x0 = Math.max(0, r.left), y0 = Math.max(0, r.top), x1 = Math.min(w, r.right), y1 = Math.min(h, r.bottom);
    if (!r.width || !r.height || x1 <= x0 || y1 <= y0 || !b.width) return null;
    return new DOMRect(b.x + x0 / w * b.width, b.y + y0 / h * b.height, (x1 - x0) / w * b.width, (y1 - y0) / h * b.height);
  }
  find(q: string) { return this.frame.contentDocument?.querySelector<HTMLElement>(q) ?? null; }
  all(q: string) { return [...this.frame.contentDocument?.querySelectorAll<HTMLElement>(q) ?? []]; }
  end() { this.lane.end(); for (const f of this.off) f(); this.frame.src = "about:blank"; this.box.remove(); }
}
