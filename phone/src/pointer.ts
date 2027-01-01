import type { Cursor, Media, RawKey, PointInput, Position, Shape } from "../../product/phone";
import type { Display, InputMsg, Mod } from "../../shared/remote";

const icons: Record<Shape, string> = {
  arrow: "M1 1L19 14H11L15 22L11 24L7 16L1 22Z",
  hand: "M7 13V3Q9 -1 11 3V9Q13 6 15 10Q18 8 19 11Q23 10 22 15L20 23H9L2 14Q2 10 7 13Z",
  text: "M7 2H17M12 2V22M7 22H17M9 12H15",
};

/** 挂在和视频一起缩放的画面容器。热点用比例，图标本身不截获手势。 */
export class PointerLayer {
  private node?: SVGSVGElement;
  private shape?: Shape;

  attach(surface: HTMLElement) {
    if (!this.node) {
      const svg = this.node = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 24 25");
      svg.setAttribute("aria-hidden", "true");
      Object.assign(svg.style, { position: "absolute", pointerEvents: "none", width: "20px", height: "21px",
        display: "none", zIndex: "2", overflow: "visible", filter: "drop-shadow(0 1px 1px #0008)" });
    }
    surface.append(this.node);
    return this;
  }

  show({x, y}: Position, shape: Shape = "arrow") {
    const node = this.node;
    if (!node) return;
    if (this.shape !== shape) {
      this.shape = shape;
      node.replaceChildren();
      for (const outline of [true, false]) {
        const path = document.createElementNS(node.namespaceURI!, "path");
        path.setAttribute("d", icons[shape]);
        path.setAttribute("fill", shape === "text" ? "none" : shape === "hand" ? "white" : "black");
        path.setAttribute("stroke", outline ? "white" : "black");
        path.setAttribute("stroke-width", outline ? "3.5" : "1.6");
        path.setAttribute("stroke-linejoin", "round");
        node.append(path);
      }
      node.style.transform = shape === "text" ? "translate(-50%,-48%)" : shape === "hand" ? "translate(-37%,-6%)" : "translate(-4%,-4%)";
    }
    Object.assign(node.style, { left: x * 100 + "%", top: y * 100 + "%", display: "block" });
  }
  hide() { if (this.node) this.node.style.display = "none"; }
  detach() { this.node?.remove(); this.node = undefined; this.shape = undefined; }
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));
export type Scroll = { originalX?: number; originalY?: number; phase: "begin" | "change" | "end" | "cancel"; vx: number; vy: number };

type PointerEventInput = InputMsg & Partial<Scroll> & { settle?: boolean; mods?: Mod[]; snap?: boolean };
export type LocalInput = RawKey | PointerEventInput | { k: "media"; key: Media };

/** 一张网页只有一个控制会话。按键时冻结当前所见的位置，不能拿尚未画出的校正目标去点。 */
export class PointerSession {
  readonly layer = new PointerLayer();
  at: Position = { x: .5, y: .5 };
  epoch = 0;
  local = false;
  direct = false;
  snap = true;
  private shape: Shape = "arrow";
  private seq = 0;
  private after = 0;
  private drag = false;
  private frame?: number;
  private display = "";
  private max = {x:1,y:1};
  private reversed = false;
  onShape?: (shape: Shape) => void;
  onMove?: (at: Position) => void;

  begin(display: string, epoch: number, local: boolean, size?: Pick<Display,"w"|"h">) {
    if (epoch === this.epoch && display === this.display && epoch) return;
    this.stopCorrection();
    this.layer.hide();
    this.display = display;
    // 屏幕最右和最下的一个逻辑点仍在这块屏内，比例 1 已经到了相邻屏幕。
    this.max = size ? {x:1-1/size.w, y:1-1/size.h} : {x:1,y:1};
    this.epoch = epoch;
    this.local = local;
    this.seq = this.after = 0;
    this.drag = false;
    this.shape = "arrow";
    this.onShape?.(this.shape);
    this.at = {x:.5, y:.5};
  }

  private stopCorrection() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }
  private draw(at: Position) {
    this.at = at;
    if (this.local) this.layer.show(at, this.shape);
    this.onMove?.(at);
  }
  report(c: Cursor) {
    if (!this.epoch || c.epoch !== this.epoch || c.seq > this.seq) return;
    this.onShape?.(c.shape);
    if (c.seq < this.seq) {
      // 位置不能倒退。形状仍由电脑决定，连续移动时也要及时变化。
      if (this.local && c.shape !== this.shape) this.layer.show(this.at, this.shape = c.shape);
      return;
    }
    this.stopCorrection();
    this.shape = c.shape;
    const {x, y} = this.at;
    const d = Math.hypot(c.x - x, c.y - y);
    if (d < .0001 || d > .025 || !this.seq || !this.local) return this.draw({x:c.x,y:c.y});
    let i = 0;
    const step = () => {
      const t = ++i / 5;
      this.draw({x:x+(c.x-x)*t, y:y+(c.y-y)*t});
      this.frame = i < 5 ? requestAnimationFrame(step) : undefined;
    };
    this.frame = requestAnimationFrame(step);
  }

  encode(e: PointerEventInput): PointInput | InputMsg {
    if (e.k === "press" || e.k === "text" || e.k === "key") return e;
    // 旧网关按字段白名单收包，多带一个修饰键也会整次拒掉。
    if (!this.epoch) {
      if (e.k === "scroll") return { k: e.k, dx: e.dx, dy: e.dy };
      if (e.k === "click") return { k: e.k, b: e.b, n: e.n };
      if (e.k === "down" || e.k === "up") return { k: e.k, b: e.b };
      return e;
    }
    this.stopCorrection();
    const seq = ++this.seq, epoch = this.epoch;
    if (e.k === "move" || e.k === "to") {
      const x = e.k === "move" ? this.at.x+e.dx : e.x;
      const y = e.k === "move" ? this.at.y+e.dy : e.y;
      this.draw({x:Math.min(this.max.x,clamp(x)), y:Math.min(this.max.y,clamp(y))});
      if (!e.settle) return {k:this.drag ? "drag" : "point", ...this.at, seq, epoch, after:this.after};
      this.after = seq;
      return {k:"settle", ...this.at, seq, epoch};
    }
    this.after = seq;
    const pos = {...this.at, seq, epoch};
    if (e.k === "scroll") {
      // 页面可能把滚动方向反过来；末帧位移是零，得沿用上一帧的方向。
      if (e.phase === "begin" || e.phase === "change") this.reversed = (e.originalX ?? e.dx)*e.dx + (e.originalY ?? e.dy)*e.dy < 0;
      const sign = this.reversed ? -1 : 1;
      return {k:"scroll", ...pos, dx:e.dx, dy:e.dy, phase:e.phase ?? "change",
        vx:sign*(e.vx ?? 0), vy:sign*(e.vy ?? 0)};
    }
    if (e.k === "click") return {...e, ...pos, snap:e.snap ?? (this.direct && this.snap)};
    this.drag = e.k === "down";
    return {...e, ...pos};
  }
}

export const pointer = new PointerSession();
