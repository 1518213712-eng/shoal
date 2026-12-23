import { KEYS, type HostOut, type InputMsg, type PhoneHello, type PhoneMsg } from "../../../shared/remote";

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

export function hello(v: unknown): v is PhoneHello {
  return object(v) && only(v, "name", "token", "was") && !!name(v.name) && (v.token === undefined || str(v.token)) && (v.was === undefined || str(v.was, 24));
}

export function input(v: unknown): v is InputMsg {
  if (!object(v)) return false;
  switch (v.k) {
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
    case "text":
      return only(v, "k", "s") && str(v.s, 2000) && !/\p{Cs}/u.test(v.s);
    case "key":
      return (
        only(v, "k", "key", "mods") &&
        str(v.key) &&
        (KEYS.some((k) => k === v.key) || /^[\p{L}\p{N}\p{P}\p{S}]$/u.test(v.key)) &&
        (v.mods === undefined ||
          (Array.isArray(v.mods) &&
            v.mods.length <= 4 &&
            new Set(v.mods).size === v.mods.length &&
            v.mods.every((m) => ["cmd", "alt", "shift", "ctrl"].includes(m))))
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
    case "rtc":
      return rtc(v, "answer");
    case "input":
      return only(v, "t", "e") && input(v.e);
    case "home":
    case "bye":
    case "rest":
    case "relay":
      return only(v, "t");
    case "ping":
      return only(v, "t", "at") && Number.isFinite(v.at);
    case "ack":
      return only(v, "t", "n") && Number.isSafeInteger(v.n) && Number(v.n) >= 0;
    case "look":
      return (
        only(v, "t", "display", "quality") &&
        (v.display === undefined || id(v.display)) &&
        (v.quality === undefined || v.quality === "smooth" || v.quality === "sharp")
      );
    case "watch":
      return only(v, "t", "talk") && (v.talk === null || (str(v.talk, 256) && v.talk.length > 0));
    case "answer":
      return (
        only(v, "t", "id", "ok", "picks") &&
        str(v.id, 256) &&
        typeof v.ok === "boolean" &&
        (v.picks === undefined || (Array.isArray(v.picks) && v.picks.length <= 32 && v.picks.every((p) => str(p, 4096))))
      );
    default:
      return false;
  }
}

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
        only(v, "t", "display", "w", "h", "link") &&
        id(v.display) &&
        size(v.w) &&
        size(v.h) &&
        (v.link === "direct" || v.link === "relay")
      );
    case "input":
      return phone(v);
    case "failed":
      return str(v.why, 1024);
    default:
      return false;
  }
}
