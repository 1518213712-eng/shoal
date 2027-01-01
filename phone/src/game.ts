import { externalKeys } from "./external";
import type { InputMsg } from "../../shared/remote";
import { setLang, t } from "../../shared/i18n";

const letters = ["KeyW", "KeyA", "KeyS", "KeyD"];
const arrows = ["ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight"];
const actions = ["KeyQ", "KeyE", "KeyR", "KeyF", "ShiftLeft", "Space"];

export function direction(cell: number, arrow: boolean): string[] {
  const codes = arrow ? arrows : letters;
  return [[0,1],[0],[0,3],[1],[],[3],[2,1],[2],[2,3]][cell]?.map(i => codes[i]!) ?? [];
}

type Send = (msg: Extract<InputMsg, { k: "press" }>) => void;

class HeldKeys {
  private owners = new Map<number | string, string[]>();
  private held = new Set<string>();
  private timer?: number;
  constructor(private send: Send) {}

  update(owner: number | string, codes: string[]) {
    if (codes.length) this.owners.set(owner, codes);
    else this.owners.delete(owner);
    // 手指和外接键盘可能按着同一键，按合并后的差集发消息。
    const next = new Set([...this.owners.values()].flat());
    for (const code of this.held) if (!next.has(code)) this.send({ k: "press", code, down: false });
    for (const code of next) if (!this.held.has(code)) this.send({ k: "press", code, down: true });
    this.held = next;
    if (!next.size) this.stop();
    else if (this.timer === undefined) this.timer = window.setInterval(() => {
      for (const code of this.held) this.send({ k: "press", code, down: true });
    }, 500);
  }

  private stop() {
    window.clearInterval(this.timer);
    this.timer = undefined;
  }

  release = () => {
    this.owners.clear();
    this.update("", []);
  };
}

function saved(key: string) {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}
function save(key: string, value: boolean) {
  try { localStorage.setItem(key, value ? "1" : "0"); } catch { /* 隐私模式仅本页生效 */ }
}

export function gameKeys(send: Send, ready: () => boolean, layout: () => void) {
  const by = (id: string) => document.getElementById(id)!;
  const toggle = by("btn-game"), area = by("game-keys"), change = by("game-layout");
  const pad = by("game-pad"), right = by("game-actions"), ime = by("ime-input");
  let enabled = saved("game.keys"), arrow = saved("game.arrows"), typing = false;
  const fingers = new Map<number, HTMLElement>();
  const held = new HeldKeys(msg => {
    send(msg);
    for (const cap of caps) {
      if (cap.dataset.code === msg.code) cap.setAttribute("aria-pressed", String(msg.down));
    }
  });
  const keyboard = externalKeys(({ code, down }) => held.update(code, down ? [code] : []));
  let blocked = false;
  function release() {
    fingers.clear();
    keyboard.release();
    held.release();
  }
  const caps = Array.from({ length: 15 }, (_, i) => {
    const cap = document.createElement("button");
    cap.type = "button";
    cap.tabIndex = -1;
    (i < 9 ? pad : right).append(cap);
    // 读屏软件的激活没有对应的指针事件。
    cap.onclick = e => {
      if (e.detail || blocked || !ready() || area.hidden) return;
      held.update("tap", i < 9 ? direction(i, arrow) : [actions[i-9]!]);
      held.update("tap", []);
    };
    return cap;
  });
  function labels() {
    toggle.title = t("游戏键");
    toggle.setAttribute("aria-label", toggle.title);
    toggle.querySelector("span")!.textContent = toggle.title;
    change.textContent = arrow ? "WASD" : "↑ ← ↓ →";
    change.setAttribute("aria-label", arrow ? "WASD" : t("方向键"));
    caps.forEach((cap, i) => {
      const codes = i < 9 ? direction(i, arrow) : [actions[i-9]!];
      const names = codes.map(code => code === "Space" ? t("空格") : code === "ShiftLeft" ? "Shift" :
        code.startsWith("Key") ? code.slice(3) : "↑←↓→"[arrows.indexOf(code)]);
      cap.disabled = !codes.length;
      cap.dataset.code = codes.length === 1 ? codes[0]! : "";
      cap.setAttribute("aria-label", names.join(" + "));
      cap.textContent = codes.length > 1 ? "·" : names[0] ?? "";
    });
  }
  function active() { return enabled && !toggle.hidden; }
  let english = false;
  function show() {
    const visible = active() && !typing;
    if (!active() || (!area.hidden && !visible)) release();
    area.hidden = !visible;
    toggle.setAttribute("aria-pressed", String(active()));
    if (active() === english) return;
    english = active();
    if (active()) {
      ime.lang = "en";
      ime.inputMode = "url";
    } else {
      ime.removeAttribute("lang");
      ime.removeAttribute("inputmode");
    }
  }
  toggle.onclick = () => {
    enabled = !enabled;
    save("game.keys", enabled);
    show();
    layout();
  };
  change.onclick = () => {
    release();
    arrow = !arrow;
    save("game.arrows", arrow);
    labels();
  };
  function move(e: PointerEvent) {
    const target = fingers.get(e.pointerId);
    if (!target) return;
    const r = target.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const inside = x >= 0 && x < 1 && y >= 0 && y < 1;
    held.update(e.pointerId, !inside ? [] : target === pad
      ? direction(Math.floor(y * 3) * 3 + Math.floor(x * 3), arrow) : [target.dataset.code!]);
  }
  area.onpointerdown = e => {
    const target = e.target as HTMLElement;
    if (target === change || blocked || !ready() || area.hidden) return;
    const zone = pad.contains(target) ? pad : target;
    if (zone !== pad && !zone.dataset.code) return;
    e.preventDefault();
    zone.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, zone);
    move(e);
  };
  area.onpointermove = move;
  area.onpointerup = area.onlostpointercapture = e => {
    if (fingers.delete(e.pointerId)) held.update(e.pointerId, []);
  };
  area.onpointercancel = release;
  area.oncontextmenu = e => e.preventDefault();
  for (const name of ["blur","pagehide","orientationchange"]) window.addEventListener(name, release, name === "pagehide");
  window.screen?.orientation?.addEventListener("change", release);
  document.addEventListener("visibilitychange", () => { if (document.hidden) release(); }, true);
  document.addEventListener("viewchange", release);
  let language: string | undefined;
  return {
    active, release,
    render(press: true | undefined, open: boolean, lang: "zh" | "en", screen?: { dark: boolean; locked: boolean }) {
      blocked = !!(screen?.locked || screen?.dark);
      if (blocked) release();
      toggle.hidden = press !== true;
      typing = open;
      if (language !== lang) { language = lang; setLang(lang); labels(); }
      show();
    },
    keyboard(e: KeyboardEvent) {
      if (!active() || !e.code || e.code === "Unidentified") return false;
      if (blocked) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return true;
      }
      if (!ready()) { release(); return false; }
      // 软键盘常发 Process/229；有实体键码的松键仍须收回。
      if (e.type === "keydown" && e.target === ime && (e.isComposing || e.keyCode === 229)) return false;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) keyboard.handle(e);
      return true;
    }
  };
}
