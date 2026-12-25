// 每个 iframe 第一个跑的脚本。把时间、存储、联网、焦点都换成外面给的，后面的真界面照常跑，不知道自己在官网里。
import { wind } from "../clock";
import type { Host, Inside, PressType } from "../wire";

const host: Host | undefined = (window.frameElement as HTMLIFrameElement | null)?.shoal;
if (host) boot(host);

function boot(host: Host) {
  const { lane } = host, { clock } = lane, set = (o: object, k: string, value: unknown) => Object.defineProperty(o, k, { value, configurable: true, writable: true });

  // ---------- 时间 ----------
  const Real = Date;
  class Then extends Real { constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(clock.date()); } static override now() { return clock.date(); } }
  set(window, "Date", Then);
  set(performance, "now", () => clock.now);
  Object.defineProperty(Event.prototype, "timeStamp", { get: () => clock.now, configurable: true });
  set(window, "setTimeout", lane.timeout); set(window, "setInterval", lane.interval); set(window, "clearTimeout", lane.clear); set(window, "clearInterval", lane.clear);
  set(window, "requestAnimationFrame", lane.raf); set(window, "cancelAnimationFrame", lane.cancel);
  set(window, "requestIdleCallback", (fn: (d: IdleDeadline) => void) => lane.timeout(() => fn({ didTimeout: false, timeRemaining: () => 8 }), 1)); set(window, "cancelIdleCallback", lane.clear);
  set(AbortSignal, "timeout", (ms: number) => { const c = new AbortController(); lane.timeout(() => c.abort(new DOMException("timeout", "TimeoutError")), ms); return c.signal; });
  Math.random = host.random;
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(host.random() * 16).toString(16)).join("");
  set(crypto, "randomUUID", () => `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`);

  // ---------- 玻璃的折射图 ----------
  // 软件里每块玻璃一变大小就现编一张 PNG，换场时一次好几张。从显卡上的画布往回读，一张能卡 20 毫秒，
  // 所以改在内存画布上编；来回就那几种大小，编过的记着
  const soft = document.createElement("canvas"), pen = soft.getContext("2d", { willReadFrequently: true })!;
  const last = new WeakMap<HTMLCanvasElement, ImageData>(), made = new Map<string, string>(), put = CanvasRenderingContext2D.prototype.putImageData, encode = HTMLCanvasElement.prototype.toDataURL;
  CanvasRenderingContext2D.prototype.putImageData = function (this: CanvasRenderingContext2D, img: ImageData, x: number, y: number, ...rest: number[]) { if (!x && !y && !rest.length && img.width === this.canvas.width && img.height === this.canvas.height) last.set(this.canvas, img); else last.delete(this.canvas); (put as (...a: unknown[]) => void).call(this, img, x, y, ...rest); } as typeof put;
  HTMLCanvasElement.prototype.toDataURL = function (type?: string, q?: number) {
    const img = type === "image/png" ? last.get(this) : undefined; if (!img || img.width !== this.width || img.height !== this.height) return encode.call(this, type, q);
    last.delete(this); const u = new Uint32Array(img.data.buffer); let a = 2166136261, b = 5381; for (let i = 0; i < u.length; i++) { a = Math.imul(a ^ u[i]!, 16777619); b = Math.imul(b, 33) + u[i]! | 0; }
    const key = `${img.width}x${img.height} ${a} ${b}`; let v = made.get(key); if (!v) { if (made.size > 60) made.clear(); soft.width = img.width; soft.height = img.height; (put as (...a: unknown[]) => void).call(pen, img, 0, 0); made.set(key, v = encode.call(soft, type)); } return v;
  };

  // ---------- 存储只在内存里 ----------
  const memory = (first: Record<string, string>): Storage => { const m = new Map(Object.entries(first)); return { get length() { return m.size; }, key: i => [...m.keys()][i] ?? null, getItem: k => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: k => void m.delete(k), clear: () => m.clear() }; };
  set(window, "localStorage", memory(host.store)); set(window, "sessionStorage", memory({ "shark-opened": "1" }));
  set(window, "indexedDB", undefined); set(window, "caches", undefined);
  Object.defineProperty(document, "cookie", { get: () => "", set: () => {}, configurable: true });
  let clip = "";
  // 不注册 service worker。手机网页靠它转来「点了哪条提醒」，留一个收话的口，换场翻页就走这条路
  const desk = host.kind === "phone" ? Object.assign(new EventTarget(), { register: () => Promise.reject(new Error("off")), ready: new Promise(() => {}) }) : undefined;
  for (const [k, v] of Object.entries({ clipboard: { writeText: async (s: string) => { clip = s; }, readText: async () => clip }, serviceWorker: desk, wakeLock: undefined, mediaDevices: undefined, vibrate: (): boolean => false, sendBeacon: (): boolean => false })) set(navigator, k, v);
  set(window, "Notification", undefined);
  // 手机页开一层就往历史里加一格：在官网里会把来访者的「后退」占掉，换成自己记
  const trail: unknown[] = [null]; let at = 0;
  set(history, "pushState", (s: unknown) => { trail.length = ++at; trail.push(s); }); set(history, "replaceState", (s: unknown) => { trail[at] = s; });
  const go = (n = 0) => { const to = Math.max(0, Math.min(trail.length - 1, at + n)); if (to !== at) { at = to; lane.timeout(() => dispatchEvent(new PopStateEvent("popstate", { state: trail[at] })), 0); } };
  set(history, "go", go); set(history, "back", () => go(-1)); set(history, "forward", () => go(1));

  // 窗口那一份以为自己真连着另一台 Mac
  if (host.win) set(window, "shoalFar", { id: "studio", name: "Mac Studio", base: "", look: { ...host.first }, onLook() {}, keep() {}, lost() {}, nets() {}, wake: async () => ({ sent: 1 }), stage() {}, full() {}, keys() {} });

  // ---------- 解图 ----------
  const bitmap = window.createImageBitmap?.bind(window) as undefined | ((...a: unknown[]) => Promise<ImageBitmap>), Picture = window.Image;
  if (bitmap) set(window, "createImageBitmap", (...a: unknown[]) => clock.hold(bitmap(...a)));
  set(window, "Image", class extends Picture {
    override set src(v: string) { void clock.hold(new Promise(f => { this.addEventListener("load", f, { once: true }); this.addEventListener("error", f, { once: true }); })); super.src = v; }
    override get src() { return super.src; }
  });

  // ---------- 量尺寸 ----------
  // 界面一量到输入框变高就往根节点写一个变量，整页样式重算一遍；卡片收起的那半秒里格格都来一次。
  // 没人点进来时和画画一样降下来，攒到谁都不画的那一格再告诉它。头一回量到的照旧马上说，不然新页面会先空一下
  const Sizes = window.ResizeObserver;
  set(window, "ResizeObserver", class extends Sizes {
    #late = new Map<Element, ResizeObserverEntry>(); #seen = new WeakSet<Element>();
    constructor(tell: ResizeObserverCallback) {
      super((list, me) => {
        const now = lane.every === 1 ? list : list.filter(e => !this.#seen.has(e.target)), wait = this.#late.size > 0;
        for (const e of list) { this.#seen.add(e.target); if (now.includes(e)) this.#late.delete(e.target); else this.#late.set(e.target, e); }
        if (now.length) tell(now, me);
        if (wait || !this.#late.size) return;
        const say = () => { if (!this.#late.size) return; if (!lane.clock.spare) { lane.timeout(say, 8); return; } const all = [...this.#late.values()]; this.#late.clear(); tell(all, me); };
        lane.timeout(say, 120);
      });
    }
    disconnect() { this.#late.clear(); super.disconnect(); }
    unobserve(el: Element) { this.#late.delete(el); super.unobserve(el); }
  });

  // ---------- 不出这扇窗 ----------
  set(window, "fetch", async (url: unknown, o?: RequestInit) => {
    const name = /\/api\/([\w.]+)$/.exec(String(url))?.[1];
    if (!name) throw new TypeError("offline");
    const reply = host.call(name, JSON.parse(String(o?.body ?? "{}"))).then(v => ({ ok: true, v }), (e: Error) => ({ ok: false, v: { error: e.message } }));
    const { ok, v } = await new Promise<{ ok: boolean; v: unknown }>((done, no) => { o?.signal?.addEventListener("abort", () => no(o.signal!.reason)); void reply.then(r => lane.timeout(() => done(r), 8)); });
    return new Response(JSON.stringify(v ?? {}), { status: ok ? 200 : 400, headers: { "content-type": "application/json" } });
  });
  set(window, "WebSocket", class { onmessage?: (e: { data: string }) => void; onclose?: () => void; readyState = 1; #off: () => void; constructor() { this.#off = host.connect(data => this.onmessage?.({ data })); } send() {} close() { this.#off(); } });
  for (const k of ["XMLHttpRequest", "EventSource", "RTCPeerConnection", "Worker", "SharedWorker"]) set(window, k, undefined);
  set(window, "open", () => null);
  document.addEventListener("click", e => { if ((e.target as Element).closest?.("a[href]:not([href^='#'])")) e.preventDefault(); }, true);
  // 选文件不去翻来访者的电脑，给一份演示用的
  const pickClick = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () {
    if (this.type !== "file") return pickClick.call(this);
    const image = this.accept.includes("image"), bytes = new Uint8Array(420_000).map((_, i) => (i * 31 + (i >> 8)) & 255), box = new DataTransfer();
    box.items.add(new File([bytes], image ? "week-card.png" : "forecast.csv", { type: image ? "image/png" : "text/csv" }));
    this.files = box.files; this.dispatchEvent(new Event("change", { bubbles: true }));
  };

  // ---------- 焦点和滚动不许带着整个官网跑 ----------
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (o) { if (host.live()) focus.call(this, { ...o, preventScroll: true }); };
  document.hasFocus = () => true;
  let frozen = false;
  for (const k of ["scrollTo", "scrollBy", "scroll"] as const) { const was = Element.prototype[k] as (...a: unknown[]) => void; (Element.prototype as unknown as Record<string, unknown>)[k] = function (this: Element, ...a: unknown[]) { was.apply(this, frozen && a[0] && typeof a[0] === "object" ? [{ ...a[0], behavior: "instant" }] : a); }; }
  Element.prototype.scrollIntoView = function (o) {
    const want = typeof o === "object" ? o : { block: o === false ? "end" as const : "start" as const }; let el: Element | null = this.parentElement;
    for (; el && el !== document.documentElement; el = el.parentElement) {
      const css = getComputedStyle(el), y = /auto|scroll/.test(css.overflowY) && el.scrollHeight > el.clientHeight, x = /auto|scroll/.test(css.overflowX) && el.scrollWidth > el.clientWidth;
      if (!x && !y) continue;
      const a = this.getBoundingClientRect(), b = el.getBoundingClientRect();
      const move = (from: number, to: number, low: number, high: number, how: ScrollLogicalPosition = "nearest") => how === "start" ? from - low : how === "end" ? to - high : how === "center" ? (from + to - low - high) / 2 : from < low ? from - low : to > high ? to - high : 0;
      el.scrollBy({ top: y ? move(a.top, a.bottom, b.top, b.bottom, want.block ?? "start") : 0, left: x ? move(a.left, a.right, b.left, b.right, want.inline) : 0, behavior: want.behavior });
    }
  };
  for (const k of ["setPointerCapture", "releasePointerCapture"] as const) { const was = Element.prototype[k]; Element.prototype[k] = function (id) { try { was.call(this, id); } catch { /* 替人按下的那一下没有真指针 */ } }; }

  // ---------- 动画 ----------
  const born = new Map<Animation, number>(), held = new Set<Animation>();
  const all = () => document.getAnimations();
  let hour = "";
  const inside: Inside = {
    freeze() { frozen = true; this.step(); },
    step() { wind(all(), born, clock.now); },
    // 元素已经拿掉的动画是 idle，再叫它放会变成停不下来的一条
    free() { frozen = false; for (const a of born.keys()) if (a.playState === "paused") a.play(); born.clear(); },
    hold(on) { if (on) for (const a of all()) { if (a.playState === "running") { a.pause(); held.add(a); } } else { for (const a of held) if (a.playState === "paused") a.play(); held.clear(); } },
    press, active(on) { if (!on) { (document.activeElement as HTMLElement | null)?.blur(); send("cancel", 0, 0, false); } },
    cursor(x, y) { const el = document.elementFromPoint(x, y); return el ? getComputedStyle(el).cursor : ""; },
    bar(text) { hour = text; const el = document.getElementById("live-clock"); if (el) el.textContent = text; },
  };

  // ---------- 替人按 ----------
  let on: Element | null = null, from = { x: 0, y: 0 }, far = false;
  const finger = (type: string, target: Element, x: number, y: number, over: boolean) => {
    const t = { identifier: 1, target, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y, radiusX: 12, radiusY: 12, force: 1 }, list = over ? [] : [t], e = new UIEvent(type, { bubbles: true, cancelable: true, view: window });
    for (const [k, v] of Object.entries({ touches: list, targetTouches: list, changedTouches: [t], shiftKey: false, ctrlKey: false, metaKey: false, altKey: false })) set(e, k, v);
    target.dispatchEvent(e); return e.defaultPrevented;
  };
  /** 手机网页听的是手指。鼠标在电脑画面上另有一套真的用法，那一块不替。 */
  const wants = (el: Element) => host.kind === "phone" && !el.closest("#surface");
  let touching: Element | null = null;
  const touch = (type: PressType, x: number, y: number, el?: Element | null) => {
    if (type === "down") { if (el && wants(el)) finger("touchstart", touching = el, x, y, false); return; }
    if (!touching) return;
    if (type === "move") finger("touchmove", touching, x, y, false); else { finger(type === "up" ? "touchend" : "touchcancel", touching, x, y, true); touching = null; }
  };
  function send(type: PressType, x: number, y: number, byTouch: boolean) {
    const o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons: type === "down" || type === "move" ? 1 : 0, detail: 1 };
    const p = { ...o, pointerId: 1, isPrimary: true, pointerType: byTouch ? "touch" : "mouse", width: 1, height: 1, pressure: o.buttons ? 0.5 : 0 };
    if (type === "down") { on = document.elementFromPoint(x, y); from = { x, y }; far = false; }
    const el = on; if (!el) return;
    if (Math.hypot(x - from.x, y - from.y) > 8) far = true;
    el.dispatchEvent(new PointerEvent({ down: "pointerdown", move: "pointermove", up: "pointerup", cancel: "pointercancel" }[type], p));
    touch(type, x, y, el);
    if (type === "cancel") { on = null; return; }
    if (!byTouch) el.dispatchEvent(new MouseEvent({ down: "mousedown", move: "mousemove", up: "mouseup" }[type], o));
    if (type === "down") (el.closest<HTMLElement>("input,textarea,button,[tabindex],[contenteditable]"))?.focus();
    if (type !== "up") return;
    on = null;
    const there = document.elementFromPoint(x, y);
    if (!far && there) (el.isConnected && el.contains(there) ? there : there).dispatchEvent(new MouseEvent("click", { ...o, buttons: 0 }));
  }
  function press(type: PressType, x: number, y: number, byTouch: boolean) { send(type, x, y, byTouch); }
  // 点进来以后是真鼠标：手机那边照样要变成手指
  if (host.kind === "phone") {
    addEventListener("pointerdown", e => { if (e.isTrusted && e.pointerType === "mouse" && e.button === 0) touch("down", e.clientX, e.clientY, e.target as Element); }, true);
    addEventListener("pointermove", e => { if (e.isTrusted && e.pointerType === "mouse") touch("move", e.clientX, e.clientY); }, true);
    addEventListener("pointerup", e => { if (e.isTrusted && e.pointerType === "mouse") touch("up", e.clientX, e.clientY); }, true);
  }
  // iframe 已经不进 Tab 顺序；有的浏览器还是会进来，那就不接
  addEventListener("focusin", e => { if (!host.live()) (e.target as HTMLElement).blur?.(); });

  // ---------- 系统画的那一点：三个圆点，手机的状态栏和底部横条 ----------
  if (host.kind === "mac") document.documentElement.classList.add("mac");
  if (!host.win) addEventListener("DOMContentLoaded", () => {
    const el = document.createElement("div"); el.id = "live-system"; el.setAttribute("aria-hidden", "true");
    el.innerHTML = host.kind === "mac" ? "<i></i><i></i><i></i>"
      : `<b id="live-clock">${hour}</b><span><svg viewBox="0 0 18 12"><path d="M1 8h2.500v3H1zM5.500 6H8v5H5.500zM10 3.500h2.500V11H10zM14.500 1H17v10h-2.500z"/></svg><svg viewBox="0 0 26 12"><rect x=".6" y=".6" width="21.800" height="10.800" rx="3.200" fill="none" stroke="currentColor" stroke-opacity=".5"/><rect x="2.200" y="2.200" width="15" height="7.600" rx="1.900"/><path d="M24 4v4" stroke="currentColor" stroke-opacity=".5" stroke-width="1.600" stroke-linecap="round"/></svg></span><em></em>`;
    el.className = host.kind; document.body.append(el);
  });
  host.up(inside);
}
