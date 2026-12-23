// 从底下拉上来的面板：半屏、全屏两档，跟着手指走，松手时按快慢决定去哪一档还是关掉。横着拿的时候从右边出来，只有一档。
import { buzz, dropLayer, modal, pushLayer } from "./feel";
import { calm } from "./theme";

type Stop = "half" | "full";
const EASE = "cubic-bezier(.22,1,.36,1)";
/** 每毫秒多少像素算甩：甩了就去下一档，不看停在哪。 */
const FLING = 0.45;

export class Sheet {
  private shown = false;
  private stop: Stop = "half";
  private side = false;
  private pos = 0;
  private hideTimer = 0;
  private last: HTMLElement | null = null;
  private dragged = -Infinity;

  constructor(
    private readonly layer: HTMLElement,
    private readonly panel: HTMLElement,
    private readonly backdrop: HTMLElement,
    /** 现在能滚的是哪块。 */
    private readonly scroller: () => HTMLElement,
    private readonly onToggle: (open: boolean) => void,
    private readonly sideways: () => boolean,
  ) {
    panel.tabIndex = -1;
    backdrop.addEventListener("click", () => this.close());
    layer.addEventListener("keydown", (e) => { if (e.key === "Escape") this.close(); });
    // 拖完松手时手指底下的那一行不算点中
    panel.addEventListener("click", (e) => { if (performance.now() - this.dragged < 300) { e.stopPropagation(); e.preventDefault(); } }, true);
    panel.addEventListener("transitionend", (e) => { if (e.target === panel) this.settled(); });
    this.bindDrag();
    new ResizeObserver(() => { if (this.shown) this.move(this.place(), 0); }).observe(layer);
  }

  isOpen(): boolean { return this.shown; }

  open(): void {
    if (this.shown) return;
    this.shown = true;
    this.last = document.activeElement as HTMLElement | null;
    this.stop = "half";
    window.clearTimeout(this.hideTimer);
    if (this.layer.hidden) {
      this.layer.hidden = false;
      this.layer.dataset.open = "false";
      this.measure();
      this.move(this.away(), 0);
      this.backdrop.style.opacity = "0";
      void this.panel.offsetHeight;
    }
    this.layer.dataset.open = "true";
    this.layer.dataset.stop = this.stop;
    this.move(this.place(), 420);
    this.panel.focus({ preventScroll: true });
    modal(this.layer, true);
    pushLayer(this.back);
    this.onToggle(true);
  }

  close(speed = 0): void {
    if (!this.shown) return;
    this.shown = false;
    modal(this.layer, false);
    this.layer.dataset.open = "false";
    this.move(this.away(), 260, speed);
    this.last?.focus({ preventScroll: true });
    this.last = null;
    dropLayer(this.back);
    this.onToggle(false);
  }

  private readonly back = (): void => this.close();
  /** 返回键已经把这一层退掉了，close 里的 dropLayer 找不到它，正好什么都不做。 */

  private measure(): void { this.side = this.sideways(); this.layer.dataset.side = String(this.side); }
  private size(): number { return this.side ? this.panel.offsetWidth : this.panel.offsetHeight; }
  private away(): number { return this.size() + 24; }
  private place(stop = this.stop): number {
    this.measure();
    if (this.side || stop === "full") return 0;
    const full = this.panel.offsetHeight;
    return Math.max(0, full - Math.max(340, this.layer.offsetHeight * 0.58));
  }

  private now(): number {
    const m = new DOMMatrixReadOnly(getComputedStyle(this.panel).transform);
    return this.side ? m.m41 : m.m42;
  }

  /** 去 to。speed 是松手时的速度：时长按它算，动画一开头正好接着手的快慢，不会顿一下。 */
  private move(to: number, ms: number, speed = 0): void {
    const { panel, backdrop } = this, from = ms ? this.now() : to, gap = Math.abs(to - from);
    // 这条曲线起步的斜率是 4.5，按它反推
    const time = !ms ? 0 : speed ? Math.min(440, Math.max(190, (4.5 * gap) / Math.max(0.2, Math.abs(speed)))) : ms;
    this.pos = to;
    window.clearTimeout(this.hideTimer);
    if (calm()) {
      panel.style.transition = backdrop.style.transition = ms ? "opacity 160ms linear" : "none";
      panel.style.opacity = this.shown ? "1" : "0";
      if (this.shown) panel.style.transform = this.at(to);
    } else {
      panel.style.opacity = "";
      panel.style.transition = time ? `transform ${Math.round(time)}ms ${EASE}` : "none";
      backdrop.style.transition = time ? `opacity ${Math.round(time)}ms ${EASE}` : "none";
      panel.style.transform = this.at(to);
    }
    backdrop.style.opacity = this.shown ? "1" : "0";
    if (!this.shown) this.hideTimer = window.setTimeout(() => this.settled(), time + 160);
  }
  private at(v: number): string { return this.side ? `translate3d(${v}px,0,0)` : `translate3d(0,${v}px,0)`; }
  private settled(): void {
    window.clearTimeout(this.hideTimer);
    if (this.shown) return;
    // 掉帧、慢放时动画还没走完：兜底的定时器再等等，不半路把它掐掉
    if (this.panel.getAnimations().some((a) => a.playState === "running")) { this.hideTimer = window.setTimeout(() => this.settled(), 160); return; }
    this.layer.hidden = true;
  }

  private bindDrag(): void {
    let mode: "ask" | "drag" | "scroll" = "scroll", x0 = 0, y0 = 0, base = 0, head = false, id = -1, trail: { at: number; v: number }[] = [];
    const cancel = () => {
      if (mode === "drag") {
        this.panel.style.willChange = "";
        this.dragged = performance.now();
        if (this.shown) this.move(this.place(), 0);
      }
      mode = "scroll";
    };
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", cancel);
    this.panel.addEventListener("touchstart", (e) => {
      if (!this.shown || e.touches.length !== 1) return cancel();
      const t = e.touches[0]!;
      mode = "ask"; id = t.identifier; x0 = t.clientX; y0 = t.clientY;
      head = !!(e.target as HTMLElement).closest(".sheet-head");
      base = this.now();
      trail = [];
    }, { passive: true });
    this.panel.addEventListener("touchmove", (e) => {
      const t = Array.from(e.touches).find((x) => x.identifier === id);
      if (!this.shown || !t || e.touches.length !== 1) return cancel();
      if (mode === "scroll") return;
      const dx = t.clientX - x0, dy = t.clientY - y0, along = this.side ? dx : dy, across = this.side ? dy : dx;
      if (mode === "ask") {
        // 头一下就得定归谁：浏览器一旦开始自己滚，就拦不住了
        const free = head || this.side || this.stop === "half" || (along > 0 && this.scroller().scrollTop <= 0);
        if (!free) { mode = "scroll"; return; }
        if (this.side && !head && Math.abs(across) >= Math.abs(along)) { if (Math.abs(across) > 3) mode = "scroll"; return; }
        e.preventDefault();
        if (Math.hypot(dx, dy) < 5) return;
        if (Math.abs(across) > Math.abs(along) * 1.2) { mode = "scroll"; return; }
        mode = "drag";
        x0 = t.clientX; y0 = t.clientY;
        this.panel.style.transition = this.backdrop.style.transition = "none";
        this.panel.style.willChange = "transform";
      }
      e.preventDefault();
      const v = this.side ? t.clientX - x0 : t.clientY - y0, to = base + v;
      // 拉过头了：越拉越沉
      this.pos = to < 0 ? -(Math.abs(to) ** 0.7) : to;
      trail.push({ at: e.timeStamp, v: this.side ? t.clientX : t.clientY });
      if (trail.length > 8) trail.shift();
      if (!calm()) {
        this.panel.style.transform = this.at(this.pos);
        const from = this.place("half");
        this.backdrop.style.opacity = String(Math.max(0, Math.min(1, 1 - (this.pos - from) / Math.max(1, this.size() - from))));
      }
    }, { passive: false });
    const end = (e: TouchEvent) => {
      if (!this.shown) return cancel();
      if (mode !== "drag" || Array.from(e.touches).some((x) => x.identifier === id)) return;
      mode = "scroll";
      this.dragged = performance.now();
      this.panel.style.willChange = "";
      const fresh = trail.filter((p) => e.timeStamp - p.at < 90), a = fresh[0], b = fresh[fresh.length - 1];
      const speed = a && b && b.at > a.at ? (b.v - a.v) / (b.at - a.at) : 0, half = this.place("half"), size = this.size();
      // 照松手时的快慢再滑一小段会到哪，就去离那儿最近的一档；甩了的至少走一档
      const aim = this.pos + speed * 220;
      let to: Stop | null;
      if (this.side) to = speed > FLING || aim > size * 0.45 ? null : "full";
      else {
        to = aim > (half + size) / 2 ? null : aim > half / 2 ? "half" : "full";
        if (speed > FLING && to === this.stop) to = to === "full" ? "half" : null;
        else if (speed < -FLING) to = "full";
      }
      if (e.type === "touchcancel") to = this.stop;
      if (!to) return this.close(speed);
      if (to !== this.stop) buzz(6);
      this.stop = to;
      this.layer.dataset.stop = to;
      this.move(this.place(), 340, Math.abs(speed) > 0.1 ? speed : 0);
    };
    this.panel.addEventListener("touchend", end);
    this.panel.addEventListener("touchcancel", end);
  }
}
