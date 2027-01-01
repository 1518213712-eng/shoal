import type { InputKey, InputMsg, Mod } from "../../shared/remote";

export interface KeyboardCallbacks {
  gameActive?: () => boolean;
  onInput: (msg: InputMsg) => void;
  onVisibilityChange: (open: boolean) => void;
  onViewportChange: () => void;
}

type ModState = "off" | "once" | "locked";

const SENTINEL = "\u200b";
const MAX_TEXT_CHUNK = 2000;
const MAX_HISTORY = 2000;
const MAX_BACKSPACES = 200;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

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
  /** 键盘真的弹出来过：可视高度比没键盘时矮下去过一截。 */
  private raised = false;
  private wide = 0;
  private tall = 0;
  private composing = false;
  private sent = "";
  private remote = "";
  private detached = false;
  private afterCommit = false;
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
      // 有些浏览器失焦后不再派发上一轮的 compositionend。
      this.composing = false;
      this.open = true;
      this.textarea.focus({ preventScroll: true });
      this.cb.onVisibilityChange(true);
      this.syncViewport();
    }
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.raised = false;
    this.textarea.blur();
    this.endSegment();
    this.clearMods();
    this.cb.onVisibilityChange(false);
    this.syncViewport();
  }

  /** 光标可能已经移走。拼字中的框要留给输入法，选完也不能再退旧位置的字。 */
  endSegment(): void {
    this.afterCommit = false;
    if (this.composing) {
      this.detached = true;
      return;
    }
    this.sent = "";
    this.remote = "";
    this.detached = false;
    this.resetSentinel();
  }

  private bindTextarea(): void {
    this.textarea.addEventListener("focus", () => {
      if (!this.composing) this.endSegment();
      if (!this.open) {
        this.open = true;
        this.cb.onVisibilityChange(true);
      }
      this.syncViewport();
    });

    // 键盘上的「完成」、点到别处：系统已经把键盘收了，这边的快捷键条也得跟着收。
    // 等一下再看：点快捷键条时焦点会先丢再回来；切到别的应用回来时系统会自己还焦点
    this.textarea.addEventListener("blur", () => {
      window.setTimeout(() => { if (this.open && !document.hidden && document.hasFocus() && document.activeElement !== this.textarea) this.close(); }, 120);
    });

    this.textarea.addEventListener("compositionstart", () => {
      this.composing = true;
      this.afterCommit = false;
    });

    this.textarea.addEventListener("compositionend", (ev) => {
      if (!this.composing) return;
      this.composing = false;
      if (!this.open) return this.endSegment();
      this.syncText();
      this.afterCommit = !!ev.data;
    });

    // Safari 可能先结束组字，再给选词那次回车。松键或下一次编辑后恢复正常。
    this.textarea.addEventListener("keyup", () => { this.afterCommit = false; });
    this.textarea.addEventListener("keydown", (ev) => {
      if (!this.open || this.composing || ev.isComposing || ev.keyCode === 229) return;
      const key = ev.key === "Enter" || ev.key === "Backspace" ? ev.key : mapSpecialKey(ev.key);
      if (!key) return;
      // 有文字时让系统编辑，保留前文供候选词替换。
      if (key === "Backspace" && this.sent && !this.activeMods().length) return;
      ev.preventDefault();
      if (this.afterCommit && key === "Enter") {
        this.afterCommit = false;
        return;
      }
      this.sendKey(key);
    });

    this.textarea.addEventListener("input", (ev) => {
      const ie = ev as InputEvent;
      if (!this.open || this.composing || ie.isComposing) return;
      if (this.afterCommit && (ie.inputType === "insertLineBreak" || ie.inputType === "insertParagraph")) {
        return this.endSegment();
      }
      // 空框时只有占位字真的被删掉才转发，长按会反复删掉补上的占位字。
      if (!this.sent && !this.textarea.value && (!ie.inputType || ie.inputType === "deleteContentBackward")) {
        return this.sendKey("Backspace");
      }
      // 游戏时逐键清空上下文，避免输入法把前几个字母当作一个词回改。
      if (this.cb.gameActive?.() && ie.inputType === "insertText" &&
          !this.sent && !this.afterCommit && !this.activeMods().length && /^[a-zA-Z]$/.test(ie.data ?? "")) {
        this.cb.onInput({ k: "text", s: ie.data! });
        return this.endSegment();
      }
      this.syncText(ie.inputType);
    });
  }

  private syncText(inputType?: string): void {
    const value = this.textarea.value.replaceAll(SENTINEL, "");
    if (value === this.sent) {
      if (this.detached || !this.textarea.value) this.endSegment();
      return;
    }
    if (inputType === "deleteContentBackward" && this.activeMods().length) return this.sendKey("Backspace");
    this.afterCommit = false;
    // 比较完整字素，连公共前缀也不能切在组合表情中间。
    const old = Array.from(graphemes.segment(this.sent), part => part.segment);
    let common = 0, offset = 0;
    for (const { segment } of graphemes.segment(value)) {
      if (old[common] !== segment) break;
      common++;
      offset += segment.length;
    }
    const requested = this.detached ? 0 : old.length - common;
    const added = value.slice(offset);
    const aligned = this.remote === this.sent;
    this.sent = value;
    const clear = this.detached || !value || value.length > MAX_HISTORY;
    // 大改写只更新输入法的基准。以后能退多少，仍按电脑上实际打出的字算。
    if (requested > MAX_BACKSPACES) {
      if (clear) this.endSegment();
      return;
    }
    // 跳过改写后，新字可能和电脑上的末字组成一个表情。
    const remote = aligned ? old : Array.from(graphemes.segment(this.remote), part => part.segment);
    const remove = Math.min(requested, remote.length);
    if (!clear) {
      this.remote = aligned ? value : remote.slice(0, remote.length - remove).join("") + added;
      const excess = this.remote.length - MAX_HISTORY;
      if (excess > 0) {
        const cut = graphemes.segment(this.remote).containing(excess - 1);
        this.remote = cut ? this.remote.slice(cut.index + cut.segment.length) : "";
      }
    }
    for (let i = 0; i < remove; i++) this.cb.onInput({ k: "key", key: "Backspace" });

    const lines = added.split(/\r\n?|\n/);
    for (const [i, line] of lines.entries()) {
      if (i) this.sendKey("Enter");
      if (!line) continue;
      if (!remove && inputType !== "insertReplacementText" && line.length === 1 && this.activeMods().length) {
        this.sendKey(line === " " ? "Space" : line.toLowerCase());
      } else {
        for (const chunk of splitTextChunks(line)) this.cb.onInput({ k: "text", s: chunk });
      }
    }
    if (clear) this.endSegment();
  }

  private bindKeybar(): void {
    const buttons = this.keybar.querySelectorAll<HTMLButtonElement>("button");
    let touchHandledAt = -Infinity;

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
          moved = e.touches.length !== 1;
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
          if (moved || e.touches.length || !this.open) return;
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

  private sendKey(key: InputKey, extraMods: Mod[] = []): void {
    this.endSegment();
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

  private clearMods(): void {
    let changed = false;
    for (const m of MODS) {
      if (this.modStates[m] !== "off") {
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
    this.appRoot.style.setProperty("--app-h", `${height}px`);
    const dialog = document.getElementById?.("pocket-layer");
    dialog?.style.setProperty("--panel-height",height+"px");
    dialog?.style.setProperty("--panel-offset",Math.max(0,window.innerHeight-height-offsetTop)+"px");
    this.watchDismiss(height);
    this.cb.onViewportChange();
  };

  /** 安卓按返回键收键盘时焦点还在输入框里，不会有 blur，只能看高度又长回去了。 */
  private watchDismiss(height: number): void {
    const width = window.innerWidth;
    // 转屏了：原来多高不作数
    if (width !== this.wide) { this.wide = width; this.tall = height; this.raised = false; return; }
    this.tall = Math.max(this.tall, height);
    if (!this.open || (window.visualViewport?.scale ?? 1) > 1.01) return;
    if (this.tall - height > 120) this.raised = true;
    else if (this.raised && this.tall - height < 60) this.close();
  }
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
