import type { InputKey, InputMsg, Mod } from "../../shared/remote";

export interface KeyboardCallbacks {
  onInput: (msg: InputMsg) => void;
  onVisibilityChange: (open: boolean) => void;
  onViewportChange: () => void;
}

type ModState = "off" | "once" | "locked";

const SENTINEL = "\u200b";
const MAX_TEXT_CHUNK = 2000;

const MODS: readonly Mod[] = ["cmd", "alt", "ctrl", "shift"];

/** 按 UTF-16 单元限长，但保留每个代理对在同一条消息里。 */
export function splitTextChunks(raw: string): string[] {
  const chunks: string[] = [];
  let chunk = "";
  let units = 0;
  for (const character of raw) {
    const size = character.length;
    if (chunk && units + size > MAX_TEXT_CHUNK) {
      chunks.push(chunk);
      chunk = "";
      units = 0;
    }
    chunk += character;
    units += size;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

export class KeyboardController {
  private readonly textarea: HTMLTextAreaElement;
  private readonly keybar: HTMLElement;
  private readonly appRoot: HTMLElement;
  private readonly cb: KeyboardCallbacks;

  private open = false;
  private composing = false;
  private modStates: Record<Mod, ModState> = {
    cmd: "off",
    alt: "off",
    ctrl: "off",
    shift: "off",
  };
  private modButtons: Map<Mod, HTMLButtonElement> = new Map();

  constructor(
    textarea: HTMLTextAreaElement,
    keybar: HTMLElement,
    appRoot: HTMLElement,
    cb: KeyboardCallbacks,
  ) {
    this.textarea = textarea;
    this.keybar = keybar;
    this.appRoot = appRoot;
    this.cb = cb;

    this.resetSentinel();
    this.bindTextarea();
    this.bindKeybar();
    this.bindVisualViewport();
  }

  isOpen(): boolean {
    return this.open;
  }

  /** 必须在点击事件里同步调用，iOS Safari 才会弹出系统键盘。 */
  toggleFromClick(): void {
    if (this.open) {
      this.close();
    } else {
      this.open = true;
      this.resetSentinel();
      this.textarea.focus({ preventScroll: true });
      this.cb.onVisibilityChange(true);
      this.syncViewport();
    }
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.composing = false;
    this.textarea.blur();
    this.resetSentinel();
    this.clearOneShotMods();
    this.cb.onVisibilityChange(false);
    this.syncViewport();
  }

  private bindTextarea(): void {
    this.textarea.addEventListener("focus", () => {
      this.resetSentinel();
      if (!this.open) {
        this.open = true;
        this.cb.onVisibilityChange(true);
      }
      this.syncViewport();
    });

    this.textarea.addEventListener("compositionstart", () => {
      this.composing = true;
    });

    this.textarea.addEventListener("compositionend", (ev) => {
      this.composing = false;
      const cleaned = this.textarea.value.replaceAll(SENTINEL, "");
      const committed = cleaned || ev.data || "";
      this.resetSentinel();
      if (committed) {
        this.emitText(committed);
      }
    });

    this.textarea.addEventListener("keydown", (ev) => {
      if (this.composing || ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === "Backspace") {
        ev.preventDefault();
        this.sendKey("Backspace");
        this.resetSentinel();
        return;
      }
      if (ev.key === "Enter") {
        ev.preventDefault();
        this.sendKey("Enter");
        this.resetSentinel();
        return;
      }
      const mapped = mapSpecialKey(ev.key);
      if (mapped) {
        ev.preventDefault();
        this.sendKey(mapped);
      }
    });

    this.textarea.addEventListener("input", (ev) => {
      const ie = ev as InputEvent;
      if (this.composing || ie.isComposing) return;

      // iOS 软键盘删除占位字符时，keydown 可能不给 Backspace，靠这里兜底
      if (ie.inputType === "deleteContentBackward" || this.textarea.value.length === 0) {
        this.sendKey("Backspace");
        this.resetSentinel();
        return;
      }

      if (ie.inputType === "insertLineBreak" || ie.inputType === "insertParagraph") {
        this.sendKey("Enter");
        this.resetSentinel();
        return;
      }

      const added = this.textarea.value.replaceAll(SENTINEL, "");
      this.resetSentinel();
      if (!added) return;
      if (added === "\n" || added === "\r\n") {
        this.sendKey("Enter");
      } else {
        this.emitText(added);
      }
    });
  }

  private bindKeybar(): void {
    const buttons = this.keybar.querySelectorAll<HTMLButtonElement>("button");
    let touchHandledAt = 0;

    buttons.forEach((btn) => {
      const mod = btn.dataset.mod as Mod | undefined;
      if (mod && MODS.includes(mod)) {
        this.modButtons.set(mod, btn);
      }

      let startX = 0;
      let startY = 0;
      let moved = false;

      // 桌面鼠标点击不让 textarea 失焦
      btn.addEventListener("mousedown", (e) => e.preventDefault());

      // 触摸时不拦截 touchstart，保证快捷键条可以顺畅左右滑动
      btn.addEventListener(
        "touchstart",
        (e) => {
          const t = e.touches[0];
          if (!t) return;
          startX = t.clientX;
          startY = t.clientY;
          moved = false;
        },
        { passive: true },
      );

      btn.addEventListener(
        "touchmove",
        (e) => {
          const t = e.touches[0];
          if (!t) return;
          if (Math.hypot(t.clientX - startX, t.clientY - startY) > 8) {
            moved = true;
          }
        },
        { passive: true },
      );

      btn.addEventListener(
        "touchend",
        (e) => {
          if (moved) return;
          touchHandledAt = performance.now();
          e.preventDefault();
          if (btn.dataset.action === "hide-kb") {
            this.close();
            return;
          }
          this.handleKeybarButton(btn);
          if (this.open && document.activeElement !== this.textarea) {
            this.textarea.focus({ preventScroll: true });
          }
        },
        { passive: false },
      );

      btn.addEventListener("click", (e) => {
        if (performance.now() - touchHandledAt < 400) return;
        e.preventDefault();
        if (btn.dataset.action === "hide-kb") {
          this.close();
          return;
        }
        this.handleKeybarButton(btn);
        if (this.open && document.activeElement !== this.textarea) {
          this.textarea.focus({ preventScroll: true });
        }
      });
    });
    this.renderMods();
  }

  private handleKeybarButton(btn: HTMLButtonElement): void {
    const mod = btn.dataset.mod as Mod | undefined;
    if (mod && MODS.includes(mod)) {
      const cur = this.modStates[mod];
      this.modStates[mod] = cur === "off" ? "once" : cur === "once" ? "locked" : "off";
      this.renderMods();
      return;
    }

    const key = btn.dataset.key as InputKey | undefined;
    if (!key) return;

    const presetMods = btn.dataset.mods
      ? (btn.dataset.mods.split(",").filter(Boolean) as Mod[])
      : [];
    this.sendKey(key, presetMods);
  }

  private emitText(raw: string): void {
    const activeMods = this.activeMods();
    if (activeMods.length > 0 && raw.length === 1) {
      const key = raw === " " ? "Space" : raw.toLowerCase();
      this.cb.onInput({ k: "key", key, mods: this.consumeMods([]) });
      return;
    }

    for (const chunk of splitTextChunks(raw)) this.cb.onInput({ k: "text", s: chunk });
  }

  private sendKey(key: InputKey, extraMods: Mod[] = []): void {
    const mods = this.consumeMods(extraMods);
    if (mods.length > 0) {
      this.cb.onInput({ k: "key", key, mods });
    } else {
      this.cb.onInput({ k: "key", key });
    }
  }

  private activeMods(): Mod[] {
    return MODS.filter((m) => this.modStates[m] !== "off");
  }

  private consumeMods(extraMods: Mod[]): Mod[] {
    const merged = new Set<Mod>(extraMods);
    let changed = false;
    for (const m of MODS) {
      if (this.modStates[m] !== "off") {
        merged.add(m);
        if (this.modStates[m] === "once") {
          this.modStates[m] = "off";
          changed = true;
        }
      }
    }
    if (changed) this.renderMods();
    return Array.from(merged);
  }

  private clearOneShotMods(): void {
    let changed = false;
    for (const m of MODS) {
      if (this.modStates[m] === "once") {
        this.modStates[m] = "off";
        changed = true;
      }
    }
    if (changed) this.renderMods();
  }

  private renderMods(): void {
    for (const m of MODS) {
      const btn = this.modButtons.get(m);
      if (!btn) continue;
      const st = this.modStates[m];
      btn.dataset.state = st;
      btn.setAttribute("aria-pressed", st === "off" ? "false" : "true");
    }
  }

  private resetSentinel(): void {
    this.textarea.value = SENTINEL;
    try {
      this.textarea.setSelectionRange(SENTINEL.length, SENTINEL.length);
    } catch {
      // 忽略未聚焦时的光标设置异常
    }
  }

  private bindVisualViewport(): void {
    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener("resize", this.syncViewport);
      vv.addEventListener("scroll", this.syncViewport);
    }
    window.addEventListener("resize", this.syncViewport);
    this.syncViewport();
  }

  private readonly syncViewport = (): void => {
    const vv = window.visualViewport;
    const height = vv ? Math.round(vv.height) : window.innerHeight;
    const offsetTop = vv ? Math.round(vv.offsetTop) : 0;
    this.appRoot.style.top = `${offsetTop}px`;
    this.appRoot.style.height = `${height}px`;
    this.cb.onViewportChange();
  };
}

function mapSpecialKey(key: string): InputKey | null {
  switch (key) {
    case "Delete":
    case "Tab":
    case "Escape":
    case "ArrowUp":
    case "ArrowDown":
    case "ArrowLeft":
    case "ArrowRight":
    case "Home":
    case "End":
    case "PageUp":
    case "PageDown":
      return key;
    default:
      return null;
  }
}
