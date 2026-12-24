import { KEYS, type Mod } from "../../../shared/remote";
import type { ClientLike } from "../demo";
import type { Position } from "../../../product/phone";
import { pointer } from "../pointer";
import { by, button, t } from "./base";

const symbols: Record<string, string> = {
  Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\",
  Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", NumpadEnter: "Enter",
  NumpadAdd: "+", NumpadSubtract: "-", NumpadMultiply: "*", NumpadDivide: "/", NumpadDecimal: "."
};
function physical(e: KeyboardEvent) {
  // 本机输入法可能只给 Process / 229，code 仍是输入法转换前的键位。
  if (/^(Key[A-Z]|Digit\d|Numpad\d)$/.test(e.code)) return e.code.slice(-1).toLowerCase();
  if (KEYS.some(key => key === e.code)) return e.code;
  return symbols[e.code] ?? (!e.code && e.key.length === 1 ? e.key : undefined);
}
function flags(e: KeyboardEvent | MouseEvent) {
  const mods: Mod[] = [];
  if (e.metaKey) mods.push("cmd");
  if (e.shiftKey) mods.push("shift");
  if (e.altKey) mods.push("alt");
  if (e.ctrlKey) mods.push("ctrl");
  return mods.length ? { mods } : {};
}

export function hardware(client: ClientLike, ready: () => boolean) {
  const app = by("app"), surface = by("surface"), fine = matchMedia("(any-pointer: fine)");
  const far = window.shoalFar;
  let active = false, ctrl = false, lastCtrl = -Infinity, wheel = 0;
  type Press = { id: number; b: "left" | "right"; at: Position; event: PointerEvent; dragging: boolean };
  let press: Press | undefined, last: { x: number; y: number; time: number; n: 1 | 2 | 3 } | undefined;
  const keys = button("", () => active ? release() : take(), "key-owner");
  keys.onpointerdown = e => e.preventDefault();
  by("topbar").append(keys);
  surface.tabIndex = -1;
  function labels() {
    keys.hidden = !far && !fine.matches && !client.snapshot().can?.includes("keys");
    keys.textContent = t(active ? "取回键盘" : "键盘在本机");
    keys.setAttribute("aria-label", keys.textContent);
    keys.title = t("按两下 ⌃ 取回键盘");
    app.dataset.remote = String(active);
  }
  fine.addEventListener("change", () => { release(); labels(); });
  function take() {
    if (active || keys.hidden || !ready()) return;
    surface.focus({ preventScroll: true });
    if (document.activeElement !== surface) return;
    active = true;
    far?.keys(true);
    labels();
  }
  function endWheel() {
    if (!wheel) return;
    clearTimeout(wheel);
    wheel = 0;
    client.sendInput({ k: "scroll", dx: 0, dy: 0, vx: 0, vy: 0, phase: "end" });
  }
  const held = new Set<string>();
  client.releaseKeys = release;
  function release() {
    for (const code of held) client.sendInput({ k: "raw", code, down: false });
    held.clear();
    endWheel();
    const pending = press;
    press = last = undefined;
    if (pending?.dragging) client.sendInput({ k: "up", b: pending.b });
    if (pending && surface.hasPointerCapture(pending.id)) surface.releasePointerCapture(pending.id);
    ctrl = false;
    lastCtrl = -Infinity;
    if (!active) return;
    active = false;
    far?.keys(false);
    labels();
    surface.blur();
  }
  surface.onblur = release;
  window.addEventListener("blur", release);
  window.addEventListener("pagehide", release);
  document.addEventListener("visibilitychange", () => { if (document.hidden) release(); }, true);
  document.addEventListener("pointerdown", e => { if (e.target !== surface && e.target !== keys) release(); }, true);
  document.addEventListener("viewchange", release);
  const key = (e: KeyboardEvent) => {
    if (!active) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!ready()) return release();
    const raw=client.snapshot().can?.includes("keys");
    if (raw && e.code) {
      const down = e.type === "keydown";
      if (down || held.has(e.code)) {
        if (down) held.add(e.code);
        else held.delete(e.code);
        client.sendInput({ k: "raw", code: e.code, down, ...(down && e.repeat ? { again: true } : {}) });
      }
    }
    if (e.code === "ControlLeft" || e.code === "ControlRight") {
      if (e.type === "keydown" && !e.repeat) ctrl = !e.metaKey && !e.altKey && !e.shiftKey;
      if (e.type === "keyup" && ctrl) {
        ctrl = false;
        if (e.timeStamp - lastCtrl < 450) return release();
        lastCtrl = e.timeStamp;
      }
      return;
    }
    ctrl = false;
    lastCtrl = -Infinity;
    if (raw) return;
    // 协议的 key 自带一次按下和放开。系统连发每次送一对，修饰键随事件走。
    const code = physical(e);
    if (e.type === "keydown" && code) client.sendInput({ k: "key", key: code, ...flags(e) });
  };
  window.addEventListener("keydown", key, true);
  window.addEventListener("keyup", key, true);
  pointer.onShape = shape => surface.style.cursor = shape === "hand" ? "pointer" : shape === "text" ? "text" : "default";
  const limit = (n: number) => Math.max(0, Math.min(1, n));
  function position(e: MouseEvent): Position {
    const r = surface.getBoundingClientRect();
    return { x: limit((e.clientX - r.left) / r.width), y: limit((e.clientY - r.top) / r.height) };
  }
  function move(at: Position) {
    client.sendInput({ k: "to", ...at });
  }
  surface.onpointerdown = e => {
    if (e.pointerType === "touch") { delete app.dataset.mouse; release(); return; }
    if (keys.hidden || !ready() || press || (e.button !== 0 && e.button !== 2)) return;
    e.preventDefault();
    take();
    ctrl = false;
    lastCtrl = -Infinity;
    if (!app.dataset.mouse) app.dataset.mouse = "true";
    surface.setPointerCapture(e.pointerId);
    press = { id: e.pointerId, b: e.button === 2 ? "right" : "left", at: position(e), event: e, dragging: false };
  };
  surface.onpointermove = e => {
    if (e.pointerType === "touch" || keys.hidden || !ready()) return;
    if (!app.dataset.mouse) app.dataset.mouse = "true";
    if (press && !press.dragging) {
      const start = press.event;
      if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < 2) return;
      move(press.at);
      client.sendInput({ k: "down", b: press.b, ...flags(start) });
      press.dragging = true;
    }
    move(position(e));
  };
  surface.onpointerup = e => {
    if (!press || press.id !== e.pointerId) return;
    const { b, at, event, dragging } = press;
    press = undefined;
    if (dragging) {
      last = undefined;
      move(position(e));
      client.sendInput({ k: "up", b, ...flags(e) });
    } else {
      const { clientX: x, clientY: y, timeStamp: time } = event;
      const n = b === "left" && last && time - last.time < 500 && Math.hypot(last.x - x, last.y - y) < 5
        ? (last.n === 1 ? 2 : last.n === 2 ? 3 : 1) : 1;
      last = b === "left" ? { x, y, time, n } : undefined;
      move(at);
      client.sendInput({ k: "click", b, n, snap: false, ...flags(event) });
    }
  };
  surface.onlostpointercapture = surface.onpointercancel = () => { if (press) release(); };
  surface.addEventListener("wheel", e => {
    if (keys.hidden || !ready()) return;
    e.preventDefault();
    if (!app.dataset.mouse) app.dataset.mouse = "true";
    move(position(e));
    const r = surface.getBoundingClientRect();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
    const dx = -e.deltaX * unit / r.width, dy = -e.deltaY * unit / r.height;
    const parts = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
    for (let i = 0; i < parts; i++)
      client.sendInput({ k: "scroll", phase: wheel || i ? "change" : "begin", dx: dx / parts, dy: dy / parts, vx: 0, vy: 0 });
    clearTimeout(wheel);
    wheel = window.setTimeout(endWheel, 110);
  }, { passive: false });
  return { release, labels };
}
