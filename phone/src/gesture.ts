import type { InputMsg } from "../../shared/remote";
import { pointer, type Scroll } from "./pointer";
import { buzz } from "./feel";
import { physical } from "./crisp";

export type ControlMode = "trackpad" | "direct";

export interface GestureCallbacks {
  onInput: (msg: InputMsg) => void;
  onZoomChange: (zoom: number) => void;
  onDragChange: (dragging: boolean) => void;
  /** 页面坐标：触控板和画面是两块地方，反馈环画在手指底下。 */
  onTapVisual: (clientX: number, clientY: number, kind: "left" | "right" | "drag") => void;
  onActivity: () => void;
  /** 整块电脑画面现在占多少个物理像素。放大、转屏、改窗口大小、换到另一块屏都会变。 */
  onView?: (w: number, h: number) => void;
  /** 触控板模式里估出来的鼠标位置（画面区坐标），null 是收起来。 */
  onPointer: (at: { x: number; y: number } | null) => void;
}

const MAX_ZOOM = 4;
const dots = (): number => globalThis.devicePixelRatio || 1;
/** 对齐到物理像素：差半个点，一比一的画面也会发虚。 */
const snap = (v: number): number => { const d = dots(); return Math.round(v * d) / d; };
const MOVE_SLOP_PX = 7;
const DIRECT_SLOP_PX = 10;
const HOLD_MS = 350;
const DOUBLE_TAP_MS = 320;
const DOUBLE_TAP_PX = 34;
const TWO_TAP_MAX_MS = 350;
const PINCH_START_PX = 18;
const SLIDE_START_PX = 10;
/** 捏到差不多原大就收回到整屏，不留一点点放大。 */
const ZOOM_SNAP = 1.1;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

type GestureState =
  | "idle"
  | "one-pending"
  | "one-move"
  | "one-drag"
  | "one-held"
  | "one-scroll"
  | "two"
  | "cooldown";

export class StageController {
  private readonly stage: HTMLElement;
  private readonly pad: HTMLElement;
  private readonly surface: HTMLElement;
  private readonly cb: GestureCallbacks;

  private mode: ControlMode = "trackpad";
  /** 这次手势落在哪块：电脑画面，还是画面下面的触控板。 */
  private on: HTMLElement;
  private pointerTimer: number | null = null;
  private screenW = 1280;
  private screenH = 800;
  private stageW = 390;
  private stageH = 700;
  private baseW = 390;
  private baseH = 244;

  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private typing = false;
  /** 现在的放大是键盘弹出来时借的，不是人捏的。 */
  private lent = false;
  /** 电脑那块屏的长边有多少个像素。4 倍还看不全的大屏，放大上限跟着提。 */
  private detail = 0;
  private viewW = 0;
  private viewH = 0;

  // 光标位置（0–1），放大时用来让画面跟着鼠标走。平时用电脑报来的真位置；
  // 自己刚挪过的这一会儿用自己估的（报来的还是挪之前的，跟着它会往回跳）
  private cursorX = 0.5;
  private cursorY = 0.5;
  private reportedX = -1;
  private reportedY = -1;
  private localT = 0;

  private state: GestureState = "idle";
  private holdTimer: number | null = null;
  private oneId = -1;
  private oneStartX = 0;
  private oneStartY = 0;
  private oneLastX = 0;
  private oneLastY = 0;
  private oneLastT = 0;
  private oneStartT = 0;

  // 合并高频移动，控制在合理发送节奏
  private fine?: { dx: number; dy: number; dt: number; timer: number };
  private scrolling = false;
  private lastScroll = 0;
  private vx = 0;
  private vy = 0;
  private pendingMoveX = 0;
  private pendingMoveY = 0;
  private moveFlushTimer: number | null = null;
  private lastMoveSendT = 0;

  // 合并滚动事件
  private pendingScrollX = 0;
  private pendingScrollY = 0;
  private scrollFlushTimer: number | null = null;

  // 连点状态（双击/三击）
  private lastTapT = -Infinity;
  private lastTapX = 0;
  private lastTapY = 0;
  private tapCount: 1 | 2 | 3 = 1;

  // 双指状态
  private twoStartT = 0;
  private twoStartDist = 0;
  private twoPrevDist = 0;
  private twoPrevMidX = 0;
  private twoPrevMidY = 0;
  private twoStartMidX = 0;
  private twoStartMidY = 0;
  private twoKind: "slide" | "pinch" | null = null;
  private twoPlaced = false;

  constructor(stage: HTMLElement, pad: HTMLElement, surface: HTMLElement, cb: GestureCallbacks) {
    this.stage = stage;
    this.pad = pad;
    this.on = stage;
    this.surface = surface;
    this.cb = cb;
    pointer.layer.attach(surface);
    pointer.onMove = ({x, y}) => {
      this.cursorX = x;
      this.cursorY = y;
      if (!this.surface.closest("[data-mouse]") && (this.mode === "trackpad" || this.state === "idle")) this.followCursor();
    };

    document.addEventListener("touchstart", e => {
      // 另一只手按游戏键时，画面上已有的拖动要继续。
      if ((e.target as Element).closest?.("#game-keys")) return;
      if (this.state !== "idle" && !this.on.contains(e.target as Node)) this.interrupt();
    }, { passive: true, capture: true });
    for (const el of [stage, pad]) {
      el.addEventListener("touchstart", this.onTouchStart, { passive: false });
      el.addEventListener("touchmove", this.onTouchMove, { passive: false });
      el.addEventListener("touchend", this.onTouchEnd, { passive: false });
      el.addEventListener("touchcancel", this.onTouchCancel, { passive: false });
      el.addEventListener("contextmenu", (e) => e.preventDefault());
      // 禁止 Safari 自己的双指页面缩放手势
      el.addEventListener("gesturestart", (e) => e.preventDefault());
      el.addEventListener("gesturechange", (e) => e.preventDefault());
      el.addEventListener("gestureend", (e) => e.preventDefault());
    }

    this.layout();
  }

  setMode(mode: ControlMode): void {
    if (this.mode === mode) return;
    this.interrupt();
    this.mode = mode;
    pointer.direct = mode === "direct";
  }

  getMode(): ControlMode {
    return this.mode;
  }

  setScreenSize(w: number, h: number): void {
    if (w > 0 && h > 0 && (w !== this.screenW || h !== this.screenH)) {
      this.screenW = w;
      this.screenH = h;
      this.layout();
    }
  }

  setDetail(px: number): void { this.detail = px; }
  private get maxZoom(): number { return Math.max(MAX_ZOOM, this.detail / (Math.max(this.baseW, this.baseH) * dots())); }

  /** 电脑报来鼠标的真位置。鼠标挪了（比如有人在电脑上动了鼠标）而手上没在操作，放大着的画面就跟过去。 */
  syncCursor(x: number, y: number): void {
    const moved = Math.abs(x - this.reportedX) > 1e-4 || Math.abs(y - this.reportedY) > 1e-4;
    this.reportedX = x;
    this.reportedY = y;
    if (this.state === "one-move" || this.state === "one-drag" || performance.now() - this.localT < 400) return;
    this.cursorX = x;
    this.cursorY = y;
    if (moved && (this.state === "idle" || this.state === "cooldown")) this.followCursor();
  }

  /** 键盘弹出来，画面只剩一窄条：放大到占满宽度，停在正在打字的地方（鼠标那里）。收起键盘就还原。 */
  setTyping(on: boolean): void {
    if (on === this.typing) return;
    this.typing = on;
    this.fitTyping();
  }
  private fitTyping(): void {
    if (this.typing) {
      const zoom = clamp(this.stageW / this.baseW, 1, this.maxZoom);
      // 竖着的时候整个屏幕还看得见，自己放大过的也不动
      if (zoom < 1.25 || this.zoom > 1.02) return;
      this.zoom = zoom;
      this.lent = true;
      this.panY = (0.5 - this.cursorY) * this.baseH * zoom;
      this.panX = 0;
      this.clampPan();
      this.applyTransform();
      this.cb.onZoomChange(this.zoom);
    } else if (this.lent) this.resetZoom();
  }

  resetZoom(): void {
    this.lent = false;
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.applyTransform();
    this.cb.onZoomChange(this.zoom);
  }

  layout(): void {
    const rect = this.stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.stageW = rect.width;
    this.stageH = rect.height;

    const stageRatio = this.stageW / this.stageH;
    const screenRatio = this.screenW / this.screenH;
    if (screenRatio > stageRatio) {
      this.baseW = this.stageW;
      this.baseH = this.stageW / screenRatio;
    } else {
      this.baseH = this.stageH;
      this.baseW = this.stageH * screenRatio;
    }

    this.baseW = snap(this.baseW);
    this.baseH = snap(this.baseH);
    this.surface.style.width = `${this.baseW}px`;
    this.surface.style.height = `${this.baseH}px`;
    // 键盘升起来要一会儿，高度还在变：借来的放大跟着重算
    if (this.typing && (this.lent || this.zoom <= 1.02)) { this.zoom = 1; this.fitTyping(); this.cb.onZoomChange(this.zoom); }
    this.clampPan();
    this.applyTransform();
  }

  private surfaceOrigin(): { tx: number; ty: number } {
    return {
      tx: (this.stageW - this.baseW * this.zoom) / 2 + this.panX,
      ty: (this.stageH - this.baseH * this.zoom) / 2 + this.panY,
    };
  }

  private clampPan(): void {
    const maxPanX = Math.max(0, (this.baseW * this.zoom - this.stageW) / 2);
    const maxPanY = Math.max(0, (this.baseH * this.zoom - this.stageH) / 2);
    this.panX = clamp(this.panX, -maxPanX, maxPanX);
    this.panY = clamp(this.panY, -maxPanY, maxPanY);
  }

  private applyTransform(): void {
    const { tx, ty } = this.surfaceOrigin();
    this.surface.style.transform = `translate3d(${snap(tx)}px, ${snap(ty)}px, 0) scale(${this.zoom})`;
    const { w, h } = physical(this.baseW, this.baseH, this.zoom, dots());
    if (w === this.viewW && h === this.viewH) return;
    this.viewW = w;
    this.viewH = h;
    this.cb.onView?.(w, h);
  }

  /** 手势所在那一块里的坐标。 */
  private point(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.on.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  private toNormalized(stageX: number, stageY: number): { x: number; y: number } {
    const { tx, ty } = this.surfaceOrigin();
    const x = clamp((stageX - tx) / (this.baseW * this.zoom), 0, 1);
    const y = clamp((stageY - ty) / (this.baseH * this.zoom), 0, 1);
    return { x, y };
  }

  private onScreen(stageX: number, stageY: number): boolean {
    const { tx, ty } = this.surfaceOrigin();
    return stageX >= tx && stageY >= ty && stageX <= tx + this.baseW * this.zoom && stageY <= ty + this.baseH * this.zoom;
  }

  /** 触屏模式：把鼠标放到手指底下。 */
  private place(stageX: number, stageY: number): void {
    const { x, y } = this.toNormalized(stageX, stageY);
    this.cursorX = x;
    this.cursorY = y;
    this.localT = performance.now();
    this.cb.onInput({ k: "to", x, y });
  }

  private tapVisual(x: number, y: number, kind: "left" | "right" | "drag"): void {
    // 按住那一下在认出来的时候已经震过，抬手时不再重复
    if (kind !== "drag" && this.state !== "one-held") buzz(kind === "right" ? 12 : 6);
    const rect = this.on.getBoundingClientRect();
    this.cb.onTapVisual(rect.left + x, rect.top + y, kind);
  }

  /** 画面传回来要时间，画面里的鼠标总慢半拍；先在估出来的位置画个圈，手指才有准头。 */
  private showPointer(): void {
    const { tx, ty } = this.surfaceOrigin();
    this.cb.onPointer({ x: tx + this.cursorX * this.baseW * this.zoom, y: ty + this.cursorY * this.baseH * this.zoom });
    if (this.pointerTimer !== null) window.clearTimeout(this.pointerTimer);
    this.pointerTimer = window.setTimeout(() => this.hidePointer(), 450);
  }

  private hidePointer(): void {
    if (this.pointerTimer !== null) window.clearTimeout(this.pointerTimer);
    this.pointerTimer = null;
    this.cb.onPointer(null);
  }

  private followCursor(): void {
    if (this.zoom <= 1.02) return;
    const { tx, ty } = this.surfaceOrigin();
    const cx = tx + this.cursorX * this.baseW * this.zoom;
    const cy = ty + this.cursorY * this.baseH * this.zoom;
    const padX = Math.min(56, this.stageW * 0.14);
    const padY = Math.min(56, this.stageH * 0.14);

    let shifted = false;
    if (cx < padX) {
      this.panX += padX - cx;
      shifted = true;
    } else if (cx > this.stageW - padX) {
      this.panX -= cx - (this.stageW - padX);
      shifted = true;
    }
    if (cy < padY) {
      this.panY += padY - cy;
      shifted = true;
    } else if (cy > this.stageH - padY) {
      this.panY -= cy - (this.stageH - padY);
      shifted = true;
    }
    if (shifted) {
      this.clampPan();
      this.applyTransform();
    }
  }

  private readonly onTouchStart = (e: TouchEvent): void => {
    if ((e.target as Element).closest("button")) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    // 跨区域或第三指打断后，余下的手指不能再拼成一次点击。
    const count = Array.from(e.touches).filter(t => !(t?.target as Element | undefined)?.closest?.("#game-keys")).length;
    if (count !== e.targetTouches.length || count > 2) {
      this.interrupt();
      this.state = "cooldown";
      return;
    }
    this.on = el;
    this.cb.onActivity();
    if (pointer.epoch && count === 1) this.endScroll(true);

    if (e.targetTouches.length === 1) {
      const t = e.targetTouches[0]!;
      const p = this.point(t.clientX, t.clientY);
      this.clearHoldTimer();
      // 触控板模式下画面只用来看；触屏模式下黑边不是电脑屏幕，都不响应
      if (el === this.stage && (this.mode === "trackpad" || !this.onScreen(p.x, p.y))) {
        this.state = "cooldown";
        return;
      }
      this.state = "one-pending";
      this.oneId = t.identifier;
      this.oneStartX = p.x;
      this.oneStartY = p.y;
      this.oneLastX = p.x;
      this.oneLastY = p.y;
      this.oneStartT = performance.now();
      this.oneLastT = this.oneStartT;

      // 两种模式一样：按住以后接着滑是拖拽，原地松手是右键，到底是哪个要等下一步
      this.holdTimer = window.setTimeout(() => {
        this.holdTimer = null;
        if (this.state !== "one-pending") return;
        this.state = "one-held";
        buzz(15);
        this.tapVisual(this.oneStartX, this.oneStartY, "drag");
      }, HOLD_MS);
      return;
    }

    if (e.targetTouches.length === 2) {
      this.clearHoldTimer();
      if (this.state === "one-drag") {
        this.flushMove();
        this.cb.onInput({ k: "up", b: "left" });
        this.cb.onDragChange(false);
      }
      this.discardFine();
      this.flushMove();
      if (this.scrolling) this.endScroll(true);
      this.enterTwoFinger(e.targetTouches[0]!, e.targetTouches[1]!);
      return;
    }


  };

  private enterTwoFinger(t0: Touch, t1: Touch): void {
    const p0 = this.point(t0.clientX, t0.clientY);
    const p1 = this.point(t1.clientX, t1.clientY);
    const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const midX = (p0.x + p1.x) / 2;
    const midY = (p0.y + p1.y) / 2;

    this.state = "two";
    this.twoStartT = performance.now();
    this.twoStartDist = dist;
    this.twoPrevDist = dist;
    this.twoPrevMidX = midX;
    this.twoPrevMidY = midY;
    this.twoStartMidX = midX;
    this.twoStartMidY = midY;
    this.twoKind = null;
    this.twoPlaced = false;
  }

  private readonly onTouchMove = (e: TouchEvent): void => {
    e.preventDefault();
    if (e.currentTarget !== this.on) return;
    const now = performance.now();

    if (this.state === "two" && e.targetTouches.length === 2) {
      this.handleTwoMove(e.targetTouches[0]!, e.targetTouches[1]!);
      return;
    }

    if (
      (this.state === "one-pending" ||
        this.state === "one-move" ||
        this.state === "one-drag" ||
        this.state === "one-held" ||
        this.state === "one-scroll") &&
      e.targetTouches.length === 1
    ) {
      const t = e.targetTouches[0]!;
      if (t.identifier !== this.oneId) return;
      const p = this.point(t.clientX, t.clientY);
      let dxPx = p.x - this.oneLastX;
      let dyPx = p.y - this.oneLastY;
      const dtMs = Math.max(4, Math.min(50, now - this.oneLastT));

      const crossing = this.state === "one-pending";
      if (crossing) {
        const slop = this.mode === "trackpad" ? MOVE_SLOP_PX : DIRECT_SLOP_PX;
        if (Math.hypot(p.x - this.oneStartX, p.y - this.oneStartY) <= slop) {
          return;
        }
        this.clearHoldTimer();
        if (this.mode === "trackpad") {
          // 刚越过死区时只走多出来的距离。
          const excess = 1 - slop / Math.hypot(dxPx, dyPx);
          dxPx *= excess;
          dyPx *= excess;
          this.state = "one-move";
        } else {
          // 直接点模式：单指滑动就是滚轮，滚的是手指按着的那个窗口
          this.state = "one-scroll";
          this.place(this.oneStartX, this.oneStartY);
        }
      }

      if (this.state === "one-held") {
        if (Math.hypot(p.x - this.oneStartX, p.y - this.oneStartY) <= MOVE_SLOP_PX) return;
        if (this.mode === "direct") this.place(this.oneStartX, this.oneStartY);
        this.cb.onInput({ k: "down", b: "left" });
        this.cb.onDragChange(true);
        this.state = "one-drag";
      }

      this.oneLastX = p.x;
      this.oneLastY = p.y;
      this.oneLastT = now;

      if (this.state === "one-scroll") {
        this.localT = now;
        // 除以放大倍数：内容正好跟着手指走
        this.queueScroll(dxPx / (this.baseW * this.zoom), dyPx / (this.baseH * this.zoom));
        return;
      }

      if (this.mode === "direct") {
        // 触屏模式拖东西：东西就在手指底下
        this.place(p.x, p.y);
        return;
      }

      // 微动只留最后一个样本。连续细调每帧放行上一个，抬手前 32 ms 的孤立抖动丢掉。
      if (this.fine) {
        const {dx, dy, dt} = this.fine;
        this.discardFine();
        this.track(dx, dy, dt);
      }
      if (!crossing && this.state === "one-move" && Math.hypot(dxPx, dyPx) <= 2.5) {
        this.fine = {dx:dxPx, dy:dyPx, dt:dtMs, timer:window.setTimeout(() => {
          this.fine = undefined;
          this.track(dxPx, dyPx, dtMs);
        }, 32)};
        return;
      }
      this.track(dxPx, dyPx, dtMs);
    }
  };

  private discardFine() {
    if (this.fine) window.clearTimeout(this.fine.timer);
    this.fine = undefined;
  }

  private track(dxPx: number, dyPx: number, dtMs: number) {
    // 触控板移动 / 拖拽移动：带速度加速度，慢滑精确、快滑走得远
    const speed = Math.hypot(dxPx, dyPx) / dtMs;
    // 整块屏幕缩在手机宽度里，慢滑也按画面一比一走的话，小按钮会一滑就过；放大以后已经够细，不再压
    const slow = Math.min(0.85, 0.32 * this.zoom);
    const gain = slow + (3 - slow) * Math.min(1, Math.pow(speed / 1.3, 1.25));
    // 放大以后手指挪多远，画面上的鼠标也只挪差不多那么远：放大就是为了点准小东西
    const dx = clamp((dxPx * gain) / (this.baseW * this.zoom), -0.5, 0.5);
    const dy = clamp((dyPx * gain) / (this.baseH * this.zoom), -0.5, 0.5);
    this.localT = performance.now();

    if (pointer.epoch) {
      this.cb.onInput({k:"move", dx, dy});
      return;
    }
    this.cursorX = clamp(this.cursorX + dx, 0, 1);
    this.cursorY = clamp(this.cursorY + dy, 0, 1);
    this.followCursor();
    this.showPointer();
    this.queueMove(dx, dy);
  }

  private handleTwoMove(t0: Touch, t1: Touch): void {
    const p0 = this.point(t0.clientX, t0.clientY);
    const p1 = this.point(t1.clientX, t1.clientY);
    const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const midX = (p0.x + p1.x) / 2;
    const midY = (p0.y + p1.y) / 2;

    if (this.twoKind === null) {
      // 两指并着滑时间距总会变一点，不能一变就当缩放。比一比是一起走得多还是分开得多，
      // 定下来以后这一次手势就不再变：滑动途中不缩放，缩放途中不滚动
      const apart = Math.abs(dist - this.twoStartDist);
      const along = Math.hypot(midX - this.twoStartMidX, midY - this.twoStartMidY);
      if (apart >= PINCH_START_PX && apart > along * 1.5) this.twoKind = "pinch";
      else if (along >= SLIDE_START_PX) this.twoKind = "slide";
    }

    const mdx = midX - this.twoPrevMidX;
    const mdy = midY - this.twoPrevMidY;

    if (this.twoKind === "pinch" && this.twoPrevDist > 10) {
      const oldZoom = this.zoom;
      const nextZoom = clamp(oldZoom * (dist / this.twoPrevDist), 1, this.maxZoom);
      if (Math.abs(nextZoom - oldZoom) > 0.001) {
        const { tx, ty } = this.surfaceOrigin();
        // 在触控板上捏合：手指不在画面上，以鼠标所在的地方为中心放大
        const pad = this.on === this.pad;
        const atX = pad ? tx + this.cursorX * this.baseW * oldZoom : midX;
        const atY = pad ? ty + this.cursorY * this.baseH * oldZoom : midY;
        const nx = (atX - tx) / (this.baseW * oldZoom);
        const ny = (atY - ty) / (this.baseH * oldZoom);
        this.zoom = nextZoom;
        this.lent = false;
        const nextTx = atX - nx * this.baseW * nextZoom;
        const nextTy = atY - ny * this.baseH * nextZoom;
        this.panX = nextTx - (this.stageW - this.baseW * nextZoom) / 2;
        this.panY = nextTy - (this.stageH - this.baseH * nextZoom) / 2;
        this.clampPan();
        this.applyTransform();
        this.cb.onZoomChange(this.zoom);
      }
    }

    if (this.twoKind !== null) {
      // 在画面上：放大了就平移。在触控板上：画面跟着鼠标走，双指只管滚动
      if (this.on === this.pad) {
        if (this.twoKind === "slide") this.queueScroll(mdx / (this.baseW * this.zoom), mdy / (this.baseH * this.zoom));
      } else if (this.zoom > 1.02) {
        const oldPanX = this.panX;
        const oldPanY = this.panY;
        this.panX += mdx;
        this.panY += mdy;
        this.clampPan();
        this.applyTransform();

        // 放大时双指先平移画面，到边后剩余位移转为滚动
        const appliedX = this.panX - oldPanX;
        const appliedY = this.panY - oldPanY;
        const remX = mdx - appliedX;
        const remY = mdy - appliedY;
        if (this.twoKind === "slide" && (Math.abs(remX) > 0.5 || Math.abs(remY) > 0.5)) {
          this.scrollUnder(midX, midY, remX, remY);
        }
      } else if (this.twoKind === "slide") {
        this.scrollUnder(midX, midY, mdx, mdy);
      }
    }

    this.twoPrevDist = dist;
    this.twoPrevMidX = midX;
    this.twoPrevMidY = midY;
  }

  /** 双指在画面上滚动：滚的是手指底下那个窗口。触控板模式下画面只用来看，不滚。 */
  private scrollUnder(midX: number, midY: number, dx: number, dy: number): void {
    if (this.mode !== "direct" || (!this.twoPlaced && !this.onScreen(midX, midY))) return;
    if (!this.twoPlaced) {
      this.twoPlaced = true;
      this.place(midX, midY);
    }
    this.queueScroll(dx / (this.baseW * this.zoom), dy / (this.baseH * this.zoom));
  }

  private readonly onTouchEnd = (e: TouchEvent): void => {
    if ((e.target as Element).closest("button")) return;
    e.preventDefault();
    if (e.currentTarget !== this.on) return;
    const now = performance.now();

    this.discardFine();
    if (this.scrolling) this.endScroll(false);
    if (this.state === "two") {
      if (this.twoKind === "pinch" && this.zoom > 1 && this.zoom < ZOOM_SNAP) this.resetZoom();
      if (e.targetTouches.length === 0) {
        this.flushScroll();
        const direct = this.mode === "direct";
        const lands = direct ? this.onScreen(this.twoPrevMidX, this.twoPrevMidY) : this.on === this.pad;
        if (lands && this.twoKind === null && now - this.twoStartT < TWO_TAP_MAX_MS) {
          this.tapVisual(this.twoPrevMidX, this.twoPrevMidY, "right");
          if (direct) this.place(this.twoPrevMidX, this.twoPrevMidY);
          this.cb.onInput({ k: "click", b: "right", n: 1 });
        }
        this.state = "idle";
      } else {
        // 一根手指先抬起时，若未移动且短时间内另一根也会抬起，保留右键判定
        if (this.twoKind !== null) {
          this.flushScroll();
          this.state = "cooldown";
        }
      }
      return;
    }

    if (this.state === "one-pending" && e.targetTouches.length === 0) {
      this.clearHoldTimer();
      this.state = "idle";

      const isRepeat =
        now - this.lastTapT <= DOUBLE_TAP_MS &&
        Math.hypot(this.oneStartX - this.lastTapX, this.oneStartY - this.lastTapY) <= DOUBLE_TAP_PX;
      this.tapCount = isRepeat ? (this.tapCount >= 3 ? 3 : ((this.tapCount + 1) as 2 | 3)) : 1;
      this.lastTapT = now;
      // 连点时手指总会偏一点：都算在第一下的位置，双击才不会点到旁边去
      if (!isRepeat) {
        this.lastTapX = this.oneStartX;
        this.lastTapY = this.oneStartY;
      }

      if (this.mode === "trackpad") {
        this.tapVisual(this.oneStartX, this.oneStartY, "left");
        this.cb.onInput({ k: "click", b: "left", n: this.tapCount });
      } else {
        this.tapVisual(this.lastTapX, this.lastTapY, "left");
        this.place(this.lastTapX, this.lastTapY);
        this.cb.onInput({ k: "click", b: "left", n: this.tapCount });
      }
      return;
    }

    if (this.state === "one-held" && e.targetTouches.length === 0) {
      this.tapVisual(this.oneStartX, this.oneStartY, "right");
      if (this.mode === "direct") this.place(this.oneStartX, this.oneStartY);
      this.cb.onInput({ k: "click", b: "right", n: 1 });
      this.state = "idle";
      return;
    }

    if (this.state === "one-move" && e.targetTouches.length === 0) {
      if (pointer.epoch) {
        const last = {k:"to", ...pointer.at, settle:true} as const;
        this.cb.onInput(last);
      }
      this.flushMove();
      this.state = "idle";
      return;
    }

    if (this.state === "one-drag" && e.targetTouches.length === 0) {
      this.flushMove();
      this.cb.onInput({ k: "up", b: "left" });
      this.cb.onDragChange(false);
      this.state = "idle";
      return;
    }

    if (e.targetTouches.length === 0) {
      this.clearHoldTimer();
      this.flushMove();
      this.flushScroll();
      this.state = "idle";
    }
  };

  private readonly onTouchCancel = (e: TouchEvent): void => {
    if (e.currentTarget !== this.on) return;
    this.interrupt();
  };

  /** 切屏或打开进度时丢掉排队的移动，只补发必要的松手。 */
  interrupt(): void {
    this.discardFine();
    if (this.scrolling) this.endScroll(true);
    this.lastTapT = -Infinity;
    this.pendingMoveX = this.pendingMoveY = this.pendingScrollX = this.pendingScrollY = 0;
    this.cancelGesture();
    this.hidePointer();
  }

  private cancelGesture(): void {
    this.clearHoldTimer();
    this.flushMove();
    this.flushScroll();
    if (this.state === "one-drag") {
      this.cb.onInput({ k: "up", b: "left" });
      this.cb.onDragChange(false);
    }
    this.state = "idle";
  }

  private queueMove(dx: number, dy: number): void {
    this.pendingMoveX += dx;
    this.pendingMoveY += dy;
    const elapsed = performance.now() - this.lastMoveSendT;
    if (elapsed >= 8) {
      this.flushMove();
    } else if (this.moveFlushTimer === null) {
      this.moveFlushTimer = window.setTimeout(() => {
        this.moveFlushTimer = null;
        this.flushMove();
      }, 8 - elapsed);
    }
  }

  private flushMove(): void {
    if (this.moveFlushTimer !== null) {
      window.clearTimeout(this.moveFlushTimer);
      this.moveFlushTimer = null;
    }
    if (Math.abs(this.pendingMoveX) < 1e-6 && Math.abs(this.pendingMoveY) < 1e-6) return;
    const dx = clamp(this.pendingMoveX, -1, 1);
    const dy = clamp(this.pendingMoveY, -1, 1);
    this.pendingMoveX = 0;
    this.pendingMoveY = 0;
    this.lastMoveSendT = performance.now();
    this.cb.onInput({ k: "move", dx, dy });
  }

  private endScroll(cancel: boolean) {
    const fling = !cancel && performance.now() - this.lastScroll < 65;
    this.scroll(cancel ? "cancel" : "end", 0, 0, fling ? this.vx : 0, fling ? this.vy : 0);
    this.scrolling = false;
    this.vx = this.vy = 0;
  }

  private scroll(phase: Scroll["phase"], dx: number, dy: number, vx = 0, vy = 0) {
    const msg = {k:"scroll", dx:clamp(dx,-1,1), dy:clamp(dy,-1,1), originalX:dx, originalY:dy, phase, vx, vy} as const;
    this.cb.onInput(msg);
  }

  private queueScroll(dx: number, dy: number): void {
    if (pointer.epoch) {
      const now = performance.now();
      const dt = this.scrolling ? clamp(now - this.lastScroll, 8, 80) : 20;
      this.vx = clamp(.4*this.vx + .6*dx*1000/dt, -8, 8);
      this.vy = clamp(.4*this.vy + .6*dy*1000/dt, -8, 8);
      this.lastScroll = now;
      this.scroll(this.scrolling ? "change" : "begin", dx, dy, this.vx, this.vy);
      this.scrolling = true;
      return;
    }
    this.pendingScrollX += dx;
    this.pendingScrollY += dy;
    if (this.scrollFlushTimer === null) {
      this.scrollFlushTimer = window.setTimeout(() => {
        this.scrollFlushTimer = null;
        this.flushScroll();
      }, 16);
    }
  }

  private flushScroll(): void {
    if (this.scrollFlushTimer !== null) {
      window.clearTimeout(this.scrollFlushTimer);
      this.scrollFlushTimer = null;
    }
    if (Math.abs(this.pendingScrollX) < 1e-5 && Math.abs(this.pendingScrollY) < 1e-5) return;
    const dx = clamp(this.pendingScrollX, -1, 1);
    const dy = clamp(this.pendingScrollY, -1, 1);
    this.pendingScrollX = 0;
    this.pendingScrollY = 0;
    this.cb.onInput({ k: "scroll", dx, dy });
  }

  private clearHoldTimer(): void {
    if (this.holdTimer !== null) {
      window.clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
  }
}
