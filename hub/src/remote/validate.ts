import { KEYS } from "../../../shared/remote";

import { STILL_MAX, type Hello, type FromCapture as HostOut, type Control as InputMsg, type FromPhone as PhoneMsg } from "../../../product/phone";

export function parse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}
export function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
const str = (s: unknown, max = 128): s is string => typeof s === "string" && s.length <= max;
const name = (s: unknown) => str(s) && s.trim() && !/[\p{Cc}\p{Cf}]/u.test(s);
const range = (n: unknown, min: number, max: number) =>
  typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
const size = (n: unknown) => Number.isInteger(n) && range(n, 1, 65536);
const id = (s: unknown) => str(s) && /^(0|[1-9]\d{0,9})$/.test(s) && Number(s) <= 0xffffffff;
const only = (v: object, ...keys: string[]) => Object.keys(v).every((k) => keys.includes(k));

/** 局域网候选只接受私网 IPv4，避免把隧道、回环或链路本地地址带进监听。 */
export function lanAddress(v: unknown): v is string {
  if (typeof v !== "string" || v.length > 15) return false;
  const parts = v.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
  const [a, b] = parts.map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export function hello(v: unknown): v is Hello {
  return object(v) && only(v, "name", "token", "was", "kind") && (v.kind === undefined || v.kind === "app" || v.kind === "mac") && !!name(v.name) && (v.token === undefined || str(v.token)) && (v.was === undefined || str(v.was, 24));
}

const serial = (n: unknown) => Number.isSafeInteger(n) && Number(n) > 0;

const mods = (v: Record<string, unknown>) => v.mods === undefined ||
  (Array.isArray(v.mods) && v.mods.length <= 4 && new Set(v.mods).size === v.mods.length &&
    v.mods.every(m => ["cmd", "alt", "shift", "ctrl"].includes(m)));

function point(v: Record<string, unknown>): boolean {
  const keys = ["k", "seq", "epoch", "x", "y"];
  if (!serial(v.seq) || !serial(v.epoch) || !range(v.x, 0, 1) || !range(v.y, 0, 1)) return false;
  switch (v.k) {
    case "point":
    case "drag":
      return only(v, ...keys, "after") && Number.isSafeInteger(v.after) && range(v.after, 0, Number(v.seq) - 1);
    case "settle": return only(v, ...keys);
    case "down":
    case "up": return only(v, ...keys, "b", "mods") && mods(v) && (v.b === "left" || v.b === "right");
    case "click":
      return only(v, ...keys, "b", "n", "snap", "mods") && mods(v) && (v.b === "left" || v.b === "right") &&
        (v.n === undefined || v.n === 1 || v.n === 2 || v.n === 3) &&
        (v.snap === undefined || typeof v.snap === "boolean");
    case "scroll":
      return only(v, ...keys, "phase", "dx", "dy", "vx", "vy") &&
        ["begin", "change", "end", "cancel"].some(p => p === v.phase) &&
        range(v.dx, -1, 1) && range(v.dy, -1, 1) && range(v.vx, -8, 8) && range(v.vy, -8, 8);
    default: return false;
  }
}

// 与输入助手的虚拟键码表逐项核对。只传位置，不在这里翻译字符。
export const rawCodes = {
  KeyA: 0, KeyS: 1, KeyD: 2, KeyF: 3, KeyH: 4, KeyG: 5,
  KeyZ: 6, KeyX: 7, KeyC: 8, KeyV: 9, IntlBackslash: 10, KeyB: 11,
  KeyQ: 12, KeyW: 13, KeyE: 14, KeyR: 15, KeyY: 16, KeyT: 17,
  Digit1: 18, Digit2: 19, Digit3: 20, Digit4: 21, Digit6: 22, Digit5: 23,
  Equal: 24, Digit9: 25, Digit7: 26, Minus: 27, Digit8: 28, Digit0: 29,
  BracketRight: 30, KeyO: 31, KeyU: 32, BracketLeft: 33, KeyI: 34, KeyP: 35,
  Enter: 36, KeyL: 37, KeyJ: 38, Quote: 39, KeyK: 40, Semicolon: 41,
  Backslash: 42, Comma: 43, Slash: 44, KeyN: 45, KeyM: 46, Period: 47,
  Tab: 48, Space: 49, Backquote: 50, Backspace: 51, Escape: 53, MetaRight: 54,
  MetaLeft: 55, ShiftLeft: 56, CapsLock: 57, AltLeft: 58, ControlLeft: 59, ShiftRight: 60,
  AltRight: 61, ControlRight: 62, Fn: 63, F17: 64, NumpadDecimal: 65, NumpadMultiply: 67,
  NumpadAdd: 69, NumLock: 71, AudioVolumeUp: 72, AudioVolumeDown: 73, AudioVolumeMute: 74, NumpadDivide: 75,
  NumpadEnter: 76, NumpadSubtract: 78, F18: 79, F19: 80, NumpadEqual: 81, Numpad0: 82,
  Numpad1: 83, Numpad2: 84, Numpad3: 85, Numpad4: 86, Numpad5: 87, Numpad6: 88,
  Numpad7: 89, F20: 90, Numpad8: 91, Numpad9: 92, IntlYen: 93, IntlRo: 94,
  NumpadComma: 95, F5: 96, F6: 97, F7: 98, F3: 99, F8: 100,
  F9: 101, Lang2: 102, F11: 103, Lang1: 104, F13: 105, F16: 106,
  F14: 107, F10: 109, ContextMenu: 110, F12: 111, F15: 113, Insert: 114,
  Home: 115, PageUp: 116, Delete: 117, F4: 118, End: 119, F2: 120,
  PageDown: 121, F1: 122, ArrowLeft: 123, ArrowRight: 124, ArrowDown: 125, ArrowUp: 126,
  Help: 114, KanaMode: 104, NumpadClear: 71,
} as const;

export function input(v: unknown): v is InputMsg {
  if (!object(v)) return false;
  if ("seq" in v) return point(v);
  switch (v.k) {
    // 未知键位也要按序确认，不能把它当成丢包而松掉其他键。
    case "press":
      return only(v, "k", "code", "down") && typeof v.code === "string" && typeof v.down === "boolean";
    case "raw":
      return only(v, "k", "code", "down", "again") && str(v.code, 32) && Object.hasOwn(rawCodes, v.code) &&
        typeof v.down === "boolean" && (!("again" in v) || v.down && v.again === true);
    case "move":
    case "scroll":
      return only(v, "k", "dx", "dy") && range(v.dx, -1, 1) && range(v.dy, -1, 1);
    case "to":
      return only(v, "k", "x", "y") && range(v.x, 0, 1) && range(v.y, 0, 1);
    case "down":
    case "up":
    case "click":
      return (
        (v.b === "left" || v.b === "right") &&
        only(v, "k", "b", "n") &&
        (v.n === undefined || (v.k === "click" && (v.n === 1 || v.n === 2 || v.n === 3)))
      );
    case "media":
      return only(v, "k", "key") && ["play", "prev", "next", "louder", "quieter", "mute"].some(k => k === v.key);
    case "text":
      return only(v, "k", "s") && str(v.s, 2000) && !/\p{Cs}/u.test(v.s);
    case "key":
      return (
        only(v, "k", "key", "mods") &&
        str(v.key) &&
        (KEYS.some((k) => k === v.key) || /^[\p{L}\p{N}\p{P}\p{S}]$/u.test(v.key)) &&
        mods(v)
      );
    default:
      return false;
  }
}

function rtc(v: Record<string, unknown>, type: string) {
  if (v.sdp !== undefined)
    return (
      only(v, "t", "sdp") &&
      object(v.sdp) &&
      only(v.sdp, "type", "sdp") &&
      v.sdp.type === type &&
      str(v.sdp.sdp, 256 * 1024)
    );
  const c = v.ice;
  return (
    only(v, "t", "ice") &&
    (c === null ||
      (object(c) &&
        only(c, "candidate", "sdpMid", "sdpMLineIndex", "usernameFragment") &&
        str(c.candidate, 4096) &&
        (c.sdpMid == null || str(c.sdpMid)) &&
        (c.usernameFragment == null || str(c.usernameFragment, 256)) &&
        (c.sdpMLineIndex == null || (Number.isInteger(c.sdpMLineIndex) && range(c.sdpMLineIndex, 0, 65535)))))
  );
}

export function phone(v: unknown): v is PhoneMsg {
  if (!object(v)) return false;
  switch (v.t) {
    case "eyes": return only(v, "t", "on") && typeof v.on === "boolean";
    case "call":
      return only(v, "t", "n", "do", "arg") && Number.isSafeInteger(v.n) && Number(v.n) > 0 &&
        str(v.do, 64) && v.do.length > 0 && object(v.arg);
    case "rtc":
      return rtc(v, "answer");
    case "input":
      return only(v, "t", "e", "id", "epoch") && (v.id === undefined || serial(v.id)) &&
        (v.epoch === undefined || (v.id !== undefined && serial(v.epoch))) && input(v.e);
    case "rest":
      return only(v, "t", "tell") && (v.tell === undefined || v.tell === true);
    case "able":
      return only(v, "t", "parts") && v.parts === true;
    case "got":
      return only(v, "t", "n", "at") && serial(v.n) && serial(v.at);
    case "bye":
    case "retry":
    case "relay":
      return only(v, "t");
    case "ping":
      return only(v, "t", "at", "point") && (v.point === undefined || v.point === true) && Number.isFinite(v.at);
    case "ack":
      return only(v, "t", "n") && Number.isSafeInteger(v.n) && Number(v.n) >= 0;
    case "look":
      return (
        only(v, "t", "display", "quality") &&
        (v.display === undefined || id(v.display)) &&
        (v.quality === undefined || v.quality === "smooth" || v.quality === "sharp" || v.quality === "auto")
      );
    case "fit":
      return only(v, "t", "px", "quality") && (v.px === undefined || (Number.isInteger(v.px) && range(v.px, 320, 16384))) &&
        (v.quality === undefined || v.quality === "smooth" || v.quality === "sharp" || v.quality === "auto");
    case "watch":
      return only(v, "t", "talk") && (v.talk === null || (str(v.talk, 256) && v.talk.length > 0));
    case "answer":
      return (
        only(v, "t", "id", "ok", "picks", "keep") &&
        (v.keep === undefined || (v.ok === true && v.picks === undefined && (v.keep === "talk" || v.keep === "always"))) &&
        str(v.id, 256) &&
        typeof v.ok === "boolean" &&
        (v.picks === undefined || (Array.isArray(v.picks) && v.picks.length <= 32 && v.picks.every((p) => str(p, 4096))))
      );
    default:
      return false;
  }
}

/** 地址的种类会进日志：只许是这几个词，免得把地址带进去。 */
const kinds = (s: unknown) => str(s, 64) && /^((host|srflx|prflx|relay)([+/]|$))*$/.test(s);

export function host(v: unknown): v is HostOut {
  if (!object(v)) return false;
  switch (v.t) {
    case "ready":
      return (
        Array.isArray(v.displays) &&
        v.displays.length <= 64 &&
        v.displays.every(
          (d) => object(d) && only(d, "id", "name", "w", "h") && id(d.id) && name(d.name) && size(d.w) && size(d.h),
        )
      );
    case "rtc":
      return rtc(v, "offer");
    case "look":
      return (
        only(v, "t", "display", "w", "h", "link", "epoch", "local") &&
        (v.epoch === undefined || serial(v.epoch)) && (v.local === undefined || typeof v.local === "boolean") &&
        id(v.display) &&
        size(v.w) &&
        size(v.h) &&
        (v.link === "direct" || v.link === "relay")
      );
    case "input":
      return phone(v);
    case "pace":
      return only(v, "t", "epoch", "edge", "gap") && serial(v.epoch) && Number.isInteger(v.edge) && range(v.edge, 320, STILL_MAX) &&
        Number.isInteger(v.gap) && range(v.gap, 0, 1000);
    case "failed":
      return str(v.why, 1024);
    case "cut":
      return only(v, "t");
    case "route": {
      const r = v.route;
      return only(v, "t", "route", "mine", "theirs", "tries") && kinds(v.mine) && kinds(v.theirs) && Number.isInteger(v.tries) && range(v.tries, 0, 1e6) && object(r) &&
        (r.link === "direct" ? only(r, "link", "pair") && (r.pair === undefined || kinds(r.pair))
          : r.link === "relay" && only(r, "link", "why", "same") && ["slow", "failed", "lost"].some(w => w === r.why) && (r.same === undefined || r.same === true));
    }
    case "stats":
      return only(v, "t", "link", "frames", "ms") && (v.link === "direct" || v.link === "relay") && Number.isInteger(v.frames) && range(v.frames, 0, 1e6) &&
        object(v.ms) && Object.keys(v.ms).length <= 12 && Object.entries(v.ms).every(([k, p]) => /^[a-z]{1,12}$/.test(k) && Array.isArray(p) && p.length === 2 && p.every(n => range(n, 0, 1e6)));
    default:
      return false;
  }
}
