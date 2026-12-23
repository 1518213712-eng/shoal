// 菜单和小面板的开关：有进有出、Esc 和返回键能关、关了焦点回到原来的按钮。
import { dropLayer, modal, pushLayer } from "./feel";

export class Pop {
  private shown = false;
  private timer = 0;
  private last: HTMLElement | null = null;
  constructor(private readonly layer: HTMLElement, private readonly panel: HTMLElement, backdrop: HTMLElement, private readonly onToggle: (open: boolean) => void) {
    backdrop.addEventListener("click", () => this.close());
    layer.addEventListener("keydown", (e) => { if (e.key === "Escape") this.close(); });
    panel.addEventListener("transitionend", (e) => { if (e.target === panel && e.propertyName === "opacity") this.settled(); });
  }
  isOpen(): boolean { return this.shown; }
  open(): void {
    if (this.shown) return;
    this.shown = true;
    window.clearTimeout(this.timer);
    this.last = document.activeElement as HTMLElement | null;
    this.layer.hidden = false;
    void this.panel.offsetHeight;
    this.layer.dataset.open = "true";
    this.panel.focus({ preventScroll: true });
    modal(this.layer, true);
    pushLayer(this.back);
    this.onToggle(true);
  }
  close(): void {
    if (!this.shown) return;
    this.shown = false;
    modal(this.layer, false);
    this.layer.dataset.open = "false";
    this.timer = window.setTimeout(() => this.settled(), 320);
    if (this.last?.isConnected) this.last.focus({ preventScroll: true });
    this.last = null;
    dropLayer(this.back);
    this.onToggle(false);
  }
  private readonly back = (): void => this.close();
  private settled(): void {
    window.clearTimeout(this.timer);
    if (this.shown) return;
    // 掉帧、慢放时动画还没走完：兜底的定时器再等等，不半路把它掐掉
    if (this.panel.getAnimations().some((a) => a.playState === "running")) { this.timer = window.setTimeout(() => this.settled(), 160); return; }
    this.layer.hidden = true;
  }
}
