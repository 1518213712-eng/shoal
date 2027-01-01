import { askSignature, type AnswerState } from "./approval";
import type { Can, DeskPush, RemoteCall, RemoteCalls, CallMsg } from "../../product/desk";
import type {} from "../../product/far";
import { ui } from "./gen";
const far = typeof window === "undefined" ? undefined : window.shoalFar;
import { pointer, type LocalInput } from "./pointer";
import { PARCEL, type Hello, type FromPhone as PhoneMsg, type ToPhone as MacMsg, type Quality, type MobileReview, type Route } from "../../product/phone";
import { commit, half, other, PAIR, settle, type PairDown, type PairUp } from "../../product/pair";
import {
  FRAME,
  type Display,
  type PhoneDetail,
  type PhoneTalk,
} from "../../shared/remote";
import {
  Channel,
  b64,
  ephemeral,
  openHello,
  sealHello,
  text,
  unb64,
  utf8,
} from "../../shared/secure";
import { isWater, type Water } from "../../shared/waters";
import type { Lang } from "./text";
import { askPx, Asker } from "./crisp";

export type ClientPhase =
  /** 没有钥匙，屏幕上显示配对码。 */
  | "pair"
  | "invalid-qr"
  | "bad-secret"
  | "connecting"
  | "unsupported"
  | "wait"
  | "live"
  | "reconnecting"
  | "away"
  | "denied"
  | "used"
  | "expired"
  | "busy"
  | "closed"
  | "moved" | "disconnected";

/** 屏幕上那 6 位数字。off 电脑没开门，busy 在等的太多，net 连不上电脑；都会自己再试。 */
export interface PairView { code?: string; matched?: true; why?: "off" | "busy" | "net" }

export interface ClientSnapshot {
  phase: ClientPhase;
  pair?: PairView;
  /** 电脑刚说不认这台设备了，正在重新配对。 */
  forgotten?: boolean;
  /** 连上过，或者有上次存着的内容：断线不换页，在后面自己接。 */
  held?: boolean;
  /** 超过三秒还没接上，该说一声了。 */
  slow?: boolean;
  /** 电脑好几次一听就挂断，多半不认这次的口令了。 */
  stale?: boolean;
  /** 电脑屏幕眼下的样子，由电脑推过来。 */
  screen?: { dark: boolean; locked: boolean; lost: boolean };
  /** 这台设备在电脑上的编号，记住过才有。 */
  me?: string;
  can?: Can[];
  away?: "sleep"|"restart"|"off";
  usingDevice: boolean;
  home?: boolean;
  /** 连着好几次都没连上了：光说「正在重连」不够，要告诉人还能怎么办。 */
  stuck?: boolean;
  /** 电脑上选的水色。 */
  water?: Water;
  press?: true;
  macVersion?: string;
  mac: string;
  lang?: Lang;
  changingDisplay?: boolean;
  displays: Display[];
  display: string;
  screenW: number;
  screenH: number;
  link: "direct" | "relay" | null;
  /** 电脑说的：为什么在走中转。near 是在电脑上打开附近连接会更快。 */
  route?: Route & { near?: true };
  rttMs: number | null;
  perms: { screen: boolean; input: boolean };
  asks: MobileReview[];
  talks: PhoneTalk[];
  detail: PhoneDetail | null;
  quality: Quality;
}

export interface ClientCallbacks {
  onState: (snap: ClientSnapshot) => void;
  /** 画面要换一路了，旧的还没断：先把眼前这一帧留住。 */
  onSwap?: () => void;
  /** 页面看不见了，画面停掉：留住最后一帧，回来时先看见它，不是一块黑。 */
  onRest?: () => void;
  onStream: (stream: MediaStream | null, ready?: () => void) => void;
  onJpeg: (jpeg: Uint8Array, ack: () => void, displayed: () => void) => void;
  /** 电脑上鼠标真在哪（0–1）。 */
  onCursor?: (x: number, y: number) => void;
}

const KEY_PSK = "sp_remote_psk";
const KEY_TOKEN = "sp_remote_token";
const KEY_DEVICE = "sp_remote_device";
const RELAY_TIMEOUT_MS = 800;
/** ICE 说断了，其实已经两三秒没收到东西。再等这么一下，没好就先让中转顶着，直连那条留着等它自己好。 */
const SHAKY_MS = 300;
const FIRST_RETRY_MS = 450;
const PING_INTERVAL_MS = 3000;
/** 三次心跳都没回音就当断了。 */
const SILENT_MS = 3 * PING_INTERVAL_MS;
/** 电脑按实测网速算过，一张图最多走 0.9 秒、4 MB；网突然变慢时会超一些，这期间心跳排在它后面到不了，所以比平时多等一会儿。 */
const HEAVY_MS = 15_000;
const MAX_BACKOFF_MS = 10_000;
/** 电脑等人点「允许」最多 60 秒。这期间它什么都不回（没允许之前不理手机），不能拿平时的 2 秒当断线。 */
const WAIT_MS = 65_000;
/** 连上过以后又被直接踢断，几次算口令真的不认了。比头一回多给几次，免得换网络时误判。 */
const REJECTS_AFTER_LIVE = 4;
const STUCK_AFTER = 5;
/** 断线多久才说「正在接上」。多数一两秒就好，说早了反而晃眼。 */
const SLOW_MS = 3000;
/** 切走这么久以后，配对那条套接字多半已经死了，码不能再信。 */
const PAIR_AWAY_MS = 30_000;

interface StoredDevice {
  id: string;
  key: string;
}

function readStorage(key: string): string | null {
    if (far) return null;
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
    if (far) return;
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // 隐私模式可能禁用 sessionStorage
  }
}

/** 区分没有扫码口令和带了坏口令，坏口令不能静默回退到旧设备。 */
export function decodeScanHash(rawHash: string): { present: boolean; secret: Uint8Array | null } {
  const value = rawHash.trim();
  if (!value) return { present: false, secret: null };
  const decoded = unb64(value);
  return { present: true, secret: decoded && decoded.length === 16 ? decoded : null };
}

function readDevice(): StoredDevice | null {
    if (far) return far.device ?? null;
  try {
    const raw = localStorage.getItem(KEY_DEVICE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDevice> | null;
    if (!parsed || typeof parsed.id !== "string" || !parsed.id || typeof parsed.key !== "string") {
      return null;
    }
    const decoded = unb64(parsed.key);
    if (!decoded || decoded.length !== 32) return null;
    return { id: parsed.id, key: parsed.key };
  } catch {
    return null;
  }
}

function writeDevice(dev: StoredDevice | null, near?: string): void {
    if (far) { if(dev) far.keep({id:dev.id,key:dev.key}, near); else far.lost(); return; }
  try {
    if (dev === null) localStorage.removeItem(KEY_DEVICE);
    else localStorage.setItem(KEY_DEVICE, JSON.stringify(dev));
  } catch {
    // 隐私模式或存储受限时静默忽略
  }
}

function detectDeviceName(): string {
  const ua = navigator.userAgent || "";
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) {
    return "iPad";
  }
  if (/Android/i.test(ua)) {
    const m = ua.match(/Android[^;]*;\s*([^;)]+?)(?:\s+Build\/|[;)])/i);
    const model = m?.[1]?.trim();
    if (model && model.length <= 24 && !/^K$/i.test(model)) return model;
    return "Android";
  }
  if (/Safari/i.test(ua) && !/Chrome/i.test(ua)) return "Safari";
  if (/Chrome/i.test(ua)) return "Chrome";
  return "Phone";
}

export class RemoteClient {
  private readonly cb: ClientCallbacks;
  private psk: Uint8Array | null = null;
  private deviceId: string | null = null;
  private token: string | null = null;
  private invalidScan = false;
  private ws: WebSocket | null = null;
  private channel: Channel | null = null;
  private handshaked = false;
  private everHandshaked = false;
  private handshakeRejects = 0;
  private misses = 0;
  private stopped = false;
  /** 正显示着配对码，或者正在取。 */
  private pairing = false;
  /** 手里的钥匙是刚配出来的，电脑还没回 ok：这时断了只能重新配。 */
  private fresh = false;
  private pairTimer: number | null = null;
  private slowTimer: number | null = null;
  private leftAt = 0;

  private pc: RTCPeerConnection | null = null;
  private motion: RTCDataChannel | null = null;
  private point = false;
  private dc: RTCDataChannel | null = null;
  private iceServers: { urls: string }[] = [];
  private pendingIce: RTCIceCandidateInit[] = [];
  private relayRequested = false;
  /** 直连那条正断着：操作改走 WebSocket，不然攒在通道里，好了才一起冲过去。 */
  private shaky = false;
  /** 正在收的那张切成小块的图。 */
  private parcel?: { n: number; got: number; data: Uint8Array };
  private jpegSeq = 0;
  private lastMessage = 0;
  private frameReady = false;
  private signalled = false;
  private directStream: MediaStream | null = null;
  private confirmFrame() {
    if (this.signalled || !this.frameReady || this.dc?.readyState !== "open") return;
    try { this.dc.send("shoal:frame-ready"); this.signalled = true; } catch { /* 断线时保留中继 */ }
  }
  private watchStream(pc: RTCPeerConnection, stream: MediaStream) {
    this.directStream = stream;
    this.frameReady = this.signalled = false;
    this.cb.onStream(stream, () => {
      if (this.pc !== pc || this.directStream !== stream) return;
      this.frameReady = true;
      if (!this.switching && this.snap.link === "direct" && this.snap.changingDisplay) this.setSnap({ changingDisplay: false });
      this.confirmFrame();
    });
  }

  private relayTimer: number | null = null;
  private disconnectFallbackTimer: number | null = null;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private backoffMs = FIRST_RETRY_MS;
  private sleeping = false;
  private deadline:number | null = null;
  private lastPicture = 0;
  /** 要了画面，第一张还没到。 */
  private awaiting = false;
  private sentAnswers = new Map<string,AnswerState & {signature:string}>();
  private resumingAnswers = false;
  answerState(id:string): AnswerState | undefined { return this.sentAnswers.get(id); }
  private watchingTalkId: string | null = null;

  private snap: ClientSnapshot = {
    phase: "connecting",
    usingDevice: false,
    mac: "",
    displays: [],
    display: "",
    screenW: 0,
    screenH: 0,
    link: null,
    rttMs: null,
    perms: { screen: true, input: true },
    asks: [],
    talks: [],
    detail: null,
    quality: "sharp",
  };

  private saved?: StoredDevice;
  private reported?:import("../../product/far").FarStage;
  private number = 0;
  private calls = new Map<number, { resolve(value:unknown):void; reject(reason:Error):void }>();
  push?: (p:DeskPush)=>void;
  locale?: Lang;
  call<K extends RemoteCall>(op:K, arg:RemoteCalls[K][0]): Promise<RemoteCalls[K][1]> {
    const reason = this.locale === "en" ? ui["连接中断"] : "连接中断";
    if (!this.connected() || this.snap.phase !== "live") return Promise.reject(Error(reason));
    const n=++this.number;
    return new Promise((resolve,reject)=>{
      const timer=window.setTimeout(()=>{
        this.calls.delete(n);
        reject(Error(this.locale === "en" ? ui["请求超时"] : "请求超时"));
      },15000);
      this.calls.set(n,{
        resolve: data=>{clearTimeout(timer); resolve(data as RemoteCalls[K][1]);},
        reject: err=>{clearTimeout(timer); reject(err);}
      });
      try { this.sendJson({t:"call", n, do:op, arg} as CallMsg); }
      catch { this.calls.get(n)?.reject(Error(reason)); this.calls.delete(n); }
    });
  }
  private failCalls(){
    for(const call of this.calls.values()) call.reject(Error(this.locale === "en" ? ui["连接中断"] : "连接中断"));
    this.calls.clear();
    this.number=0;
  }

  constructor(cb: ClientCallbacks) {
    this.cb = cb;
    this.loadSecret();
    this.snap.usingDevice = this.invalidScan ? readDevice() !== null : this.deviceId !== null;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.onBackground();
      else this.onForeground();
    });
    window.addEventListener("pagehide", () => this.onBackground());
    window.addEventListener("pageshow", () => { if (this.sleeping) this.onForeground(); });
    window.addEventListener("online", () => { this.onForeground(); this.moved(); });
    (navigator as Navigator & { connection?: EventTarget }).connection?.addEventListener?.("change", () => this.moved());
  }

  /** 换了网络：走着中转的马上再试一次直连。 */
  private moved(): void {
    if (this.snap.phase === "live" && !this.sleeping && this.snap.link === "relay") this.sendJson({ t: "retry" });
  }

  start(): void {
    // 没有 WebSocket 时连不上安全通道，先说明原因，避免把浏览器兼容问题显示成网络断线。
    if (typeof WebSocket === "undefined") {
      this.setSnap({ phase: "unsupported" });
      return;
    }
    if (this.invalidScan) {
      this.setSnap({ phase: "invalid-qr" });
      return;
    }
    if (!this.psk) return this.pair();
    if (this.snap.held) this.doubt();
    this.connect();
  }

  /** 用上次存着的内容先画出来。只在 start 之前叫。 */
  restore(last: Partial<ClientSnapshot>): void {
    this.snap = { ...this.snap, ...last, held: true };
  }

  /** 手里有没有钥匙。 */
  get known(): boolean { return !!this.psk; }

  snapshot(): ClientSnapshot {
    return this.snap;
  }

  private watching?: boolean;
  eyes(on: boolean) {
    if (this.snap.phase !== "live" || this.watching === on || !this.snap.can?.includes("desk")) return;
    const first = this.watching === undefined;
    this.watching = on;
    this.sendJson({ t: "eyes", on });
    if (!on) {
      this.clearRelayTimer();
      this.relayRequested = false;
      this.endInputs();
      pointer.begin("", 0, false);
    } else if (!first) {
      this.switching = true;
      this.lastPicture = Date.now();
      this.armRelayFallback();
      this.asker.repeat();
    }
  }

  releaseKeys?: () => void;

  /** 这台设备上选过的清晰度，连哪台电脑都用它。 */
  prefer: Quality = "auto";
  private readonly asker = new Asker((px, again) => {
    if (this.snap.phase === "live" && !this.sleeping && this.crisp)
      this.sendJson({ t: "fit", ...(px ? { px } : {}), ...(again ? { quality: this.snap.quality } : {}) });
  });
  private get crisp(): boolean { return this.snap.can?.includes("crisp") === true; }
  /** 画面页排好版、放大、转屏以后，说现在占多少个物理像素。 */
  fit(w: number, h: number): void { this.asker.want(askPx(w, h)); }

  private pulse?: number;
  private echo = 0;
  private lastTick = 0;
  private nextInput = 0;
  private inputEpoch = 0;
  private switching = false;
  private relayed = 0;
  private sentDirect = 0;
  private resend?: number;
  private pending = new Map<number, Extract<PhoneMsg, { t: "input" }>>();

  private endInputs() {
    if (this.resend !== undefined) window.clearTimeout(this.resend);
    this.resend = undefined;
    this.pending.clear();
    this.parcel = undefined;
    this.inputEpoch = this.nextInput = this.relayed = this.sentDirect = 0;
  }

  private flushInputs() {
    for (const [id,msg] of this.pending) {
      if (id <= this.relayed) continue;
      this.sendJson(msg);
      this.relayed = id;
    }
    if (!this.inputEpoch) this.pending.clear();
  }

  private reliable(e: Extract<PhoneMsg, { t: "input" }>["e"]) {
    const id = ++this.nextInput;
    const msg = { t: "input" as const, e, id, ...(this.inputEpoch && {epoch:this.inputEpoch}) };
    this.pending.set(id, msg);
    if (this.snap.link === "direct" && !this.shaky && !this.relayRequested && this.dc?.readyState === "open") {
      try {
        // 恢复时先把中转上还没确认的前缀送到同一条有序通道，慢路不会挡住松手。
        if (this.inputEpoch && this.relayed > this.sentDirect) {
          for (const [n,old] of this.pending) if (n > this.sentDirect && n < id) this.dc.send(JSON.stringify(old));
        }
        this.dc.send(JSON.stringify(msg));
        this.sentDirect = id;
        // 通道看起来还通但最后一次松手没到，也要有补送机会。
        if (this.inputEpoch && this.resend === undefined) this.resend = window.setTimeout(() => {
          this.resend = undefined;
          this.flushInputs();
        }, 220);
        return;
      } catch { /* 通道刚关闭，沿用同一个编号 */ }
    }
    this.flushInputs();
  }

  private hear(dc: RTCDataChannel, data: string) {
    if (dc !== this.dc || typeof data !== "string") return;
    if (!this.inputEpoch && data.startsWith("shoal:ack:")) return void this.pending.delete(Number(data.slice(10)));
    if (data.startsWith("shoal:ping:")) {
      const sent = Number(data.slice(11));
      if (sent <= performance.now()) this.echo = Math.max(this.echo, sent);
      return;
    }
    if (data !== "shoal:pulse" || this.pulse !== undefined) return;
    this.lastTick = this.echo = performance.now();
    this.pulse = window.setInterval(() => {
      const now = performance.now(), late = now - this.lastTick > 450;
      this.lastTick = now;
      if (dc !== this.dc || dc.readyState !== "open" || this.sleeping || document.hidden ||
          this.watching === false || this.snap.link !== "direct" || this.relayRequested) {
        this.echo = now;
        return;
      }
      // 自己刚从卡顿中恢复，先让排队的回音有机会进来。
      if (late) this.echo = now;
      if (now - this.echo >= 1300) {
        this.shaky = true;
        this.requestRelay();
        return;
      }
      const lane = this.motion?.readyState === "open" ? this.motion : dc;
      try { lane.send("shoal:ping:" + Math.floor(now)); } catch { /* 通道关闭另有通知 */ }
    }, 150);
  }

  sendInput(e: LocalInput): void {
    if (e.k === "press" && this.snap.press !== true) return;
    if (e.k === "raw" && !this.snap.can?.includes("keys")) return;
    if (this.snap.phase !== "live" || this.sleeping || (document.hidden && !((e.k === "raw" || e.k === "press") && !e.down))) return;
    if (e.k !== "raw" && e.k !== "press" && e.k !== "media" && this.point && !pointer.epoch && e.k !== "text" && e.k !== "key") return;
    if (this.switching || this.snap.changingDisplay || this.watching === false) {
      if (e.k === "media") this.sendJson({ t: "input", e });
      return;
    }
    const input = e.k === "raw" || e.k === "media" ? e : pointer.encode(e);
    const moving = input.k === "point" || input.k === "drag";
    if (!moving && (this.inputEpoch || this.pulse !== undefined)) return this.reliable(input);
    const lane = moving ? this.motion : this.dc;
    if (this.snap.link === "direct" && !this.shaky && !this.relayRequested && lane?.readyState === "open") {
      try {
        if (moving && lane.bufferedAmount > 8192) return;
        lane.send(JSON.stringify(input));
        return;
      } catch { /* 通道关闭后退回 WebSocket */ }
    }
    this.sendJson({ t: "input", e:input });
  }

  private displayRound = 0;
  private changeDisplay(): void {
    this.switching = true;
    this.displayRound++;
    this.endInputs();
    pointer.begin("", 0, false);
    this.cb.onSwap?.();
    this.closePeer();
  }

  selectDisplay(displayId: string): void {
    if (this.snap.phase !== "live" || displayId === this.snap.display) return;
    this.releaseKeys?.();
    this.changeDisplay();
    this.setSnap({ display: displayId, link: null, changingDisplay: true });
    this.sendJson({ t: "look", display: displayId, quality: this.snap.quality });
    this.armRelayFallback();
    this.asker.repeat();
  }

  setQuality(quality: Quality): void {
    this.prefer = quality;
    if (this.snap.quality === quality) return;
    // 断着的时候先记下，接上时一起说
    if (this.snap.phase !== "live") return this.setSnap({ quality });
    if (this.crisp) {
      // 采集不重开，画面、放大的位置、按着的键都不动
      this.setSnap({ quality });
      const px = this.asker.now;
      this.sendJson({ t: "fit", ...(px ? { px } : {}), quality });
      return this.asker.told();
    }
    if (quality === "auto" && !this.point) return;
    this.releaseKeys?.();
    this.endInputs();
    this.switching = true;
    this.cb.onSwap?.();
    pointer.begin("",0,false);
    this.setSnap({ quality });
    this.armRelayFallback();
    this.sendJson({ t: "look", display: this.snap.display || undefined, quality });
  }

  answerAsk(id: string, ok: boolean, picks?: string[], keep?: "talk"|"always"): boolean {
    const ask=this.snap.asks.find(a=>a.id===id);
    if (!ask || ask.busy || (ok && (ask.options ? !picks?.length : ask.desktopOnly))) return false;
    if (keep!==undefined && (!ok || picks || !ask.area || ask.question || !["talk","always"].includes(keep))) return false;
    const now=Date.now(), prior=this.sentAnswers.get(id);
    if (prior && prior.ok===ok && now<prior.until) return false;
    // 先登记再发送，回环里同步收到的撤卡也能清掉记录。
    const state={ok,until:now+3000,signature:askSignature(ask)};
    this.sentAnswers.set(id,state);
    if(this.snap.phase==="live" && !this.sleeping && !document.hidden && this.connected() &&
      this.sendJson({ t:"answer", id, ok, ...(picks ? {picks} : {}), ...(keep ? {keep} : {}) })) return true;
    state.until=0;
    return false;
  }

  watchTalk(talkId: string | null): void {
    const next = talkId && talkId.length > 0 ? talkId : null;
    const changed = this.watchingTalkId !== next;
    this.watchingTalkId = next;
    if (next === null && this.snap.detail !== null) {
      this.setSnap({ detail: null });
    } else if (next !== null && this.snap.detail && this.snap.detail.id !== next) {
      this.setSnap({ detail: null });
    }
    if (changed && this.snap.phase === "live") {
      this.sendJson({ t: "watch", talk: next });
    }
  }

  reconnectNow(): void {
    if (this.pairing) return this.pair();
    if (this.stopped && this.snap.phase !== "moved" || !this.psk) return;
    this.stopped = false;
    this.backoffMs = FIRST_RETRY_MS;
    this.clearReconnectTimer();
    this.closeSocket();
    this.connect();
  }

  /** 断开后重新按优先级选钥匙并连接（给记住的手机用）。 */
  restart(): void {
    this.sentAnswers.clear();
    this.clearAllTimers();
    this.closePeer();
    this.closeSocket();
    this.stopped = false;
    this.handshaked = false;
    this.everHandshaked = false;
    this.handshakeRejects = this.misses = 0;
    this.backoffMs = FIRST_RETRY_MS;
    this.loadSecret();
    this.setSnap({ usingDevice: this.invalidScan ? readDevice() !== null : this.deviceId !== null, stuck: false, stale: false });
    if (this.invalidScan) {
      this.setSnap({ phase: "invalid-qr", link: null, rttMs: null });
      return;
    }
    if (!this.psk) return this.pair();
    this.connect();
  }

  disconnect(): void {
    this.sentAnswers.clear();
    this.releaseKeys?.();
    const wasDevice = this.deviceId !== null || this.snap.usingDevice;
    this.stopped = true;
    this.pairing = this.fresh = false;
    this.clearPairTimer();
    this.sendJson({ t: "bye" });
    this.settled();
    this.clearAllTimers();
    this.closePeer();
    this.closeSocket();
    // 只清本次扫码会话，不删 localStorage 里记住的设备
    writeStorage(KEY_PSK, null);
    writeStorage(KEY_TOKEN, null);
    this.psk = null;
    this.deviceId = null;
    this.token = null;
    this.watchingTalkId = null;
    this.cb.onStream(null);
    this.setSnap({
      phase: "disconnected",
      held: false,
      usingDevice: wasDevice,
      link: null,
      rttMs: null,
      asks: [],
      talks: [],
      detail: null,
    });
  }

  private loadSecret(): void {
    this.psk = null;
    this.deviceId = null;
    this.token = null;
    this.invalidScan = false;

    // 选钥匙优先级：地址栏 #口令 > localStorage 记住的设备 > sessionStorage 上次扫码口令
    if (far) {
      const device = this.saved ?? far.device;
      const key = device?.key ?? far.secret;
      const bytes = key && unb64(key);
      if (bytes && bytes.length === (device ? 32 : 16)) {
        this.psk = bytes;
        this.deviceId = device?.id ?? null;
      } else if (key) this.invalidScan = true;
      return;
    }
    const rawHash = location.hash.slice(1);
    const scan = decodeScanHash(rawHash);
    if (scan.present) {
      // 读出口令后立刻从地址栏抹掉，避免留在历史记录或被截屏
      try {
        history.replaceState(null, "", location.pathname + location.search);
      } catch {
        // 忽略个别受限上下文
      }
      if (!scan.secret) {
        this.invalidScan = true;
        return;
      }
      const normalized = rawHash.trim();
      const prev = readStorage(KEY_PSK);
      if (prev !== normalized) {
        writeStorage(KEY_TOKEN, null);
      }
      writeStorage(KEY_PSK, normalized);
      this.psk = scan.secret;
      this.token = readStorage(KEY_TOKEN);
      return;
    }

    const dev = readDevice();
    if (dev) {
      const decoded = unb64(dev.key);
      if (decoded && decoded.length === 32) {
        this.deviceId = dev.id;
        this.psk = decoded;
        return;
      }
    }

    const storedPsk = readStorage(KEY_PSK);
    if (storedPsk) {
      const decoded = unb64(storedPsk);
      // 扫码的口令 16 字节，配对码算出来的 32 字节
      if (decoded && (decoded.length === 16 || decoded.length === 32)) {
        this.psk = decoded;
        this.token = readStorage(KEY_TOKEN);
      }
    }
  }

  /** 握手完、连接还开着：这时电脑在等手机说要不要看画面。 */
  private connected(): boolean {
    return this.handshaked && !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  /** 页面看不见了：让电脑先别截屏，连接和口令留着，回来接着看。 */
  private onBackground(): void {
    if (this.sleeping) return;
    this.releaseKeys?.();
    this.endInputs();
    this.sleeping = true;
    this.leftAt = Date.now();
    pointer.begin("",0,false);
    this.settled();
    // 人多半是去电脑前输码了：这条连接留着
    if (this.pairing) return;
    this.clearAllTimers();
    if (this.connected() && this.snap.phase === "live") {
      this.resumingAnswers = true;
      this.setSnap({ asks: [] });
      this.sendJson({ t: "rest" });
      this.closePeer();
      if (this.cb.onRest) this.cb.onRest();
      else this.cb.onStream(null);
    } else if (!this.handshaked) this.closeSocket();
  }

  private onForeground(): void {
    if (document.hidden) return;
    const wake = this.sleeping;
    this.sleeping = false;
    if (this.pairing) {
      const ws = this.ws;
      if (ws?.readyState !== WebSocket.OPEN) return this.pair();
      // 电脑上可能刚输对，那句 ok 正在路上，等一下再换
      if (wake && Date.now() - this.leftAt > PAIR_AWAY_MS) window.setTimeout(() => { if (this.pairing && this.ws === ws) this.pair(); }, 800);
      return;
    }
    // 在别处打开过，现在人回到这一页了
    if (this.stopped && this.snap.phase === "moved" && wake) return this.reconnectNow();
    if (this.stopped || !this.psk) return;
    if (this.snap.held && wake) this.doubt();
    if (!this.connected()) {
      if (!this.ws || this.ws.readyState !== WebSocket.CONNECTING) this.reconnectNow();
      return;
    }
    const ws = this.ws!;
    if (this.snap.phase === "live" && wake) {
      this.cb.onSwap?.();
      this.startPing();
      this.armRelayFallback();
      this.sendJson({ t: "look", quality:this.snap.quality });
      if (this.watching === false) this.sendJson({ t: "eyes", on: false });
      this.asker.repeat();
    } else if (this.snap.phase === "wait") {
      return this.armDeadline(ws, WAIT_MS);
    } else this.sendJson({ t: "ping", at: Date.now() });
    // 移动网络切换后 OPEN 可能是旧状态。尽快探测，不等浏览器的 TCP 超时。
    this.armDeadline(ws, Math.min(4800, Math.max(1800, (this.snap.rttMs ?? 0)*4)));
  }

  /** 不确定还连着没有：三秒内没有回音才说。 */
  private doubt() {
    if (this.slowTimer !== null || this.snap.slow || this.sleeping) return;
    this.slowTimer = window.setTimeout(() => {
      this.slowTimer = null;
      this.setSnap({ slow: true });
    }, SLOW_MS);
  }
  private settled() {
    if (this.slowTimer !== null) window.clearTimeout(this.slowTimer);
    this.slowTimer = null;
    if (this.snap.slow || this.snap.stale) this.setSnap({ slow: false, stale: false });
  }

  private clearDeadline() {
    if (this.deadline !== null) window.clearTimeout(this.deadline);
    this.deadline = null;
  }
  private armDeadline(ws:WebSocket, ms:number) {
    this.clearDeadline();
    this.deadline = window.setTimeout(() => {
      if (this.ws === ws) this.retryConnection();
    },ms);
  }
  private retryConnection() {
    if (this.stopped || this.sleeping) return;
    if (this.fresh) return this.pair();
    this.doubt();
    this.clearAllTimers(); this.closePeer(); this.closeSocket();
    this.cb.onStream(null);
    this.setSnap({phase: this.deviceId && !this.handshaked ? "away" : "reconnecting",link:null,rttMs:null});
    this.scheduleReconnect();
  }

  private connect(): void {
    if (this.stopped || this.sleeping || !this.psk) return;
    this.clearAllTimers();
    this.closeSocket();
    this.closePeer();
    this.handshaked = false;
    this.channel = null;
    this.relayRequested = false;
    this.jpegSeq = 0;

    if (!["reconnecting", "away", "busy"].includes(this.snap.phase)) {
      this.setSnap({ phase: "connecting", link: null, rttMs: null });
    }

    const ws = this.dial();
    this.armDeadline(ws, 10000);
    this.shake(ws);
  }

  private dial(): WebSocket {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(far ? far.base.replace(/^http/, "ws") + "/p" : `${proto}//${location.host}/p`);
    ws.binaryType = "arraybuffer";
    return this.ws = ws;
  }

  /** 要一个新的配对码。旧钥匙这时已经没用，或者人说了不用它。 */
  pair(): void {
    this.sentAnswers.clear();
    this.clearAllTimers();
    this.clearPairTimer();
    this.closePeer();
    this.closeSocket();
    this.settled();
    this.pairing = true;
    this.stopped = this.fresh = this.handshaked = this.invalidScan = false;
    this.handshakeRejects = this.misses = 0;
    this.psk = this.deviceId = this.token = null;
    writeStorage(KEY_PSK, null);
    writeStorage(KEY_TOKEN, null);
    this.channel = null;
    // 重试时留着上一次的原因，免得每几秒闪一下
    this.setSnap({ phase: "pair", pair: { why: this.snap.pair?.why }, held: false, stuck: false, away: undefined, link: null, rttMs: null });
    if (this.sleeping) return;

    const ws = this.dial(), mine = half();
    let key: Uint8Array | undefined;
    const say = (m: PairUp) => ws.send(JSON.stringify(m));
    this.pairTimer = window.setTimeout(() => { if (this.ws === ws) this.pairAgain("net"); }, 10_000);
    ws.onopen = () => { if (this.ws === ws) say({ pair: 1, c: commit(mine.e.publicKey, mine.n) }); };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      let m: PairDown | undefined;
      try { m = JSON.parse(typeof ev.data === "string" ? ev.data : text(new Uint8Array(ev.data as ArrayBuffer))) as PairDown; } catch { /* 下面一起当成不认识 */ }
      if (m?.pair !== 1) return this.pairAgain("net");
      if ("no" in m) return this.pairAgain(m.no === "expired" ? undefined : m.no);
      if ("ok" in m) {
        if (!key) return this.pairAgain("net");
        this.clearPairTimer();
        this.pairing = false;
        this.fresh = true;
        this.psk = key;
        this.setSnap({ pair: { ...this.snap.pair, matched: true } });
        this.armDeadline(ws, 10_000);
        return this.shake(ws);
      }
      const theirs = other(m);
      if (key || !theirs) return this.pairAgain("net");
      const made = settle("phone", mine, theirs);
      key = made.key;
      say({ pair: 1, e: b64(mine.e.publicKey), n: b64(mine.n) });
      this.backoffMs = FIRST_RETRY_MS;
      this.setSnap({ pair: { code: made.code } });
      this.clearPairTimer();
      this.pairTimer = window.setTimeout(() => this.pair(), PAIR.ms);
    };
    ws.onclose = () => { if (this.ws === ws) this.pairAgain(key ? undefined : "net"); };
    ws.onerror = () => {};
  }
  /** 这个码作废了，或者没取到：过一会儿自己再来。电脑一分钟只收十次，不能连着要。 */
  private pairAgain(why?: PairView["why"]): void {
    this.closeSocket();
    this.clearPairTimer();
    this.setSnap({ pair: { why } });
    const wait = why === "off" || why === "busy" ? 6000 : Math.max(1000, this.backoffMs);
    this.backoffMs = Math.min(MAX_BACKOFF_MS, this.backoffMs * 2);
    this.pairTimer = window.setTimeout(() => { if (!this.sleeping) this.pair(); }, wait);
  }
  private clearPairTimer(): void {
    if (this.pairTimer !== null) window.clearTimeout(this.pairTimer);
    this.pairTimer = null;
  }

  /** 平常的握手。刚配好对的走同一条已经开着的连接，别的等它打开。 */
  private shake(ws: WebSocket): void {
    const mine = ephemeral();
    const psk = this.psk!;
    const deviceId = this.deviceId;
    const isDevice = deviceId !== null;
    let sentHello = false;

    const greet = () => {
      if (this.ws !== ws) return;
      const hello: Hello =
        !isDevice && this.token
          ? { name: detectDeviceName(), token: this.token }
          : { name: detectDeviceName() };
      // 扫码重新配对时带上以前的设备号：电脑记新的那条时把旧的换掉
      const old = isDevice ? null : readDevice();
      if (far) hello.kind = "mac";
      if (old) hello.was = old.id;
      const sealed = sealHello(psk, "phone", mine, hello);
      // 设备号是公开的，换掉旧记录要用旧钥匙证明它属于这个扫码会话。
      const wire = deviceId ? { ...sealed, d: deviceId } : old
        ? { ...sealed, previous: sealHello(unb64(old.key)!, "phone", mine, old.id) } : sealed;
      sentHello = true;
      ws.send(JSON.stringify(wire));
    };
    ws.onopen = greet;

    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      if (!this.handshaked) {
        this.handleHelloReply(psk, mine, ev.data, isDevice);
        return;
      }
      if (!(ev.data instanceof ArrayBuffer)) return;
      const opened = this.channel?.open(new Uint8Array(ev.data));
      if (!opened) {
        ws.close();
        return;
      }
      this.clearDeadline();
      this.lastMessage = Date.now();
      if (opened.kind === FRAME.json) {
        let msg: MacMsg;
        try {
          msg = JSON.parse(text(opened.body)) as MacMsg;
        } catch {
          return;
        }
        this.handleMacMsg(msg);
        if (this.snap.phase === "live") this.settled();
      } else if (opened.kind === PARCEL) this.piece(ws, opened.body);
      else if (opened.kind === FRAME.jpeg) this.picture(ws, ++this.jpegSeq, opened.body);
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.failCalls();
      this.clearDeadline();
      this.clearPingTimer();
      this.clearRelayTimer();
      this.closePeer();
      this.cb.onStream(null);
      if (this.stopped) return;
      // 电脑还没认下就断了，这把钥匙只有这条连接认
      if (this.fresh) return this.pair();
      if (this.snap.held) this.doubt();

      if (!this.handshaked) this.misses++;
      if (isDevice) {
        // 记住的手机连不上或握手前就断开时，不判口令失效，提示可能原因并持续自动重试
        const nextPhase = this.handshaked ? "reconnecting" : "away";
        this.setSnap({ phase: nextPhase, link: null, rttMs: null });
        this.scheduleReconnect();
        return;
      }

      // 刚发完 Hello 就被直接踢断：口令解不开。连上过的也要数，电脑重开、换了码以后旧口令永远接不回来
      if (sentHello && !this.handshaked) {
        this.handshakeRejects++;
        if (this.snap.held) {
          // 分不清是网络还是口令：页面不动，接着试，旁边给一条重新配对的路
          if (this.handshakeRejects >= REJECTS_AFTER_LIVE && !this.snap.stale) this.setSnap({ stale: true });
        } else if (this.handshakeRejects >= (this.everHandshaked ? REJECTS_AFTER_LIVE : 2)) {
          this.stopped = true;
          writeStorage(KEY_PSK, null);
          writeStorage(KEY_TOKEN, null);
          this.setSnap({ phase: "bad-secret", link: null, rttMs: null });
          return;
        }
      }

      this.setSnap({ phase: "reconnecting", link: null, rttMs: null });
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // 由 onclose 统一接管清理和重连
    };
    if (ws.readyState === WebSocket.OPEN) greet();
  }

  /** 收一小块，马上说收到哪儿了。来了新的编号，没收完的那张就不要了。 */
  private piece(ws: WebSocket, body: Uint8Array): void {
    if (this.snap.link !== "relay" || this.switching || body.length <= 12) return;
    const head = new DataView(body.buffer, body.byteOffset), n = head.getUint32(0), at = head.getUint32(4), size = head.getUint32(8), part = body.subarray(12);
    if (!at) this.parcel = size > 0 && size <= 8 * 1024 * 1024 ? { n, got: 0, data: new Uint8Array(size) } : undefined;
    const p = this.parcel;
    if (!p || p.n !== n || p.got !== at || p.data.length !== size || at + part.length > size) return;
    p.data.set(part, at);
    p.got += part.length;
    this.sendJson({ t: "got", n, at: p.got });
    // 图在一块块地来，就不算停了
    this.lastPicture = Date.now();
    if (p.got < size) return;
    this.parcel = undefined;
    this.picture(ws, this.jpegSeq = n, p.data);
  }
  private picture(ws: WebSocket, n: number, jpeg: Uint8Array): void {
    if (this.sleeping || this.switching || this.snap.link !== "relay") return;
    this.lastPicture = Date.now();
    this.awaiting = false;
    const round = this.displayRound;
    this.cb.onJpeg(jpeg, () => {
      if (ws === this.ws && this.snap.link === "relay" && n <= this.jpegSeq) this.sendJson({ t: "ack", n });
    }, () => {
      // 解码失败或清空队列也会确认收包，只有真正画上去的这轮画面才能放行。
      if (ws === this.ws && round === this.displayRound && this.snap.link === "relay" && this.snap.changingDisplay)
        this.setSnap({ changingDisplay: false });
    });
  }

  private handleHelloReply(
    psk: Uint8Array,
    mine: ReturnType<typeof ephemeral>,
    raw: unknown,
    isDevice: boolean,
  ): void {
    let parsed: unknown;
    try {
      const str = typeof raw === "string" ? raw : raw instanceof ArrayBuffer ? text(new Uint8Array(raw)) : "";
      parsed = JSON.parse(str);
    } catch {
      if (isDevice) this.failDeviceHandshake();
      else this.failBadSecret();
      return;
    }

    if (
      isDevice && parsed &&
      typeof parsed === "object" &&
      (parsed as { no?: unknown }).no === "forgotten"
    ) {
      this.handleForgotten();
      return;
    }

    const res = openHello<Record<string, unknown>>(psk, "mac", parsed);
    if (!res) {
      if (isDevice) this.failDeviceHandshake();
      else this.failBadSecret();
      return;
    }

    this.channel = new Channel("phone", psk, mine, res.key);
    this.handshaked = true;
    this.everHandshaked = true;
    this.handshakeRejects = this.misses = 0;
    this.backoffMs = FIRST_RETRY_MS;
    // 电脑收到第一帧密文后才确认客户端真有钥匙，防止别人重放 Hello 触发连接
    this.sendJson({ t: "ping", at: Date.now(), ...(Array.isArray(res.body?.can) && res.body.can.includes("point") ? {point:true} : {}) });
  }

  private failDeviceHandshake(): void {
    this.misses++;
    this.closeSocket();
    this.setSnap({ phase: "away", link: null, rttMs: null });
    this.scheduleReconnect();
  }

  private handleForgotten(): void {
    this.stopped = true;
    this.clearAllTimers();
    this.closePeer();
    this.closeSocket();
    // 另一标签页可能已经用同一设备号领到了新钥匙。
    const saved = this.saved ?? readDevice();
    this.saved = undefined;
    if (saved && saved.id === this.deviceId && this.psk && saved.key === b64(this.psk)) writeDevice(null);
    this.watchingTalkId = null;
    this.cb.onStream(null);
    this.setSnap({ forgotten: true, usingDevice: false, me: undefined, asks: [], talks: [], detail: null });
    this.pair();
  }

  private failBadSecret(): void {
    if (this.snap.held) {
      this.setSnap({ stale: true });
      return this.retryConnection();
    }
    this.stopped = true;
    writeStorage(KEY_PSK, null);
    writeStorage(KEY_TOKEN, null);
    this.closeSocket();
    this.setSnap({ phase: "bad-secret", link: null, rttMs: null });
  }

  private handleMacMsg(msg: MacMsg): void {
    switch (msg.t) {
      case "back": {
        const pending=this.calls.get(msg.n);
        this.calls.delete(msg.n);
        if(msg.ok) pending?.resolve(msg.data);
        else pending?.reject(Error(msg.error));
        return;
      }
      case "push":
        if(msg.p.t==="away") this.setSnap({away:msg.p.undo?undefined:msg.p.do});
        if(msg.p.t==="mac") this.setSnap({screen:{dark:msg.p.dark===true, locked:msg.p.locked===true, lost:msg.p.picture==="lost"}});
        this.push?.(msg.p);
        return;
      case "wait":
        this.setSnap({ phase: "wait", stuck: false });
        if (this.ws) this.armDeadline(this.ws, WAIT_MS);
        break;
      case "ok": {
        this.resumingAnswers = true;
        this.fresh = false;
        if (!this.deviceId) {
          this.token = msg.token;
          writeStorage(KEY_TOKEN, msg.token);
          if (this.psk) writeStorage(KEY_PSK, b64(this.psk));
        }
        if (msg.keep && typeof msg.keep.id === "string" && msg.keep.id && typeof msg.keep.key === "string") {
          const decoded = unb64(msg.keep.key);
          if (decoded && decoded.length === 32) {
            if (far) this.saved = msg.keep;
            writeDevice({ id: msg.keep.id, key: msg.keep.key }, msg.near);
            // 立刻换成记住的钥匙：记住的手机一断开，电脑就把那张二维码、那个配对码作废了，再拿它重连永远接不上。
            this.deviceId = msg.keep.id;
            this.psk = decoded;
            this.token = null;
            writeStorage(KEY_PSK, null);
            writeStorage(KEY_TOKEN, null);
            this.snap.usingDevice = true;
          }
        }
        if (far && !msg.keep && msg.near && this.deviceId && this.psk)
          far.keep({ id: this.deviceId, key: b64(this.psk) }, msg.near);
        this.endInputs();
        this.switching = false;
        this.watching = undefined;
        this.point = msg.can?.includes("point") === true;
        pointer.begin("",0,false);
        this.iceServers = msg.ice;
        this.relayRequested = false;
        this.jpegSeq = 0;
        const active = msg.displays.find((d) => d.id === msg.display) ?? msg.displays[0];
        // 老电脑一连上就是 usual 那一档；要别的，趁采集还没开先说
        const crisp = msg.can?.includes("crisp") === true, usual: Quality = this.point ? "auto" : "sharp";
        const quality = this.prefer === "auto" && !crisp ? usual : this.prefer;
        if (!crisp && quality !== usual && !this.sleeping && !document.hidden) this.sendJson({ t: "look", quality });
        this.setSnap({
          phase: "live", can:msg.can??[], away:undefined, pair:undefined, forgotten:false, held:true, me:this.deviceId??undefined,
          quality,
          stuck: false,
          // 断线前那几条不算数了，等电脑重新给；免得对着已经处理过的按下去
          asks: [],
          ...(isWater(msg.water) ? { water: msg.water } : {}),
          home: msg.home === true,
          press: msg.press,
          macVersion: msg.macVersion,
          mac: msg.mac,
          lang: msg.lang,
          changingDisplay: false, displays: msg.displays,
          display: msg.display,
          screenW: active?.w ?? this.snap.screenW,
          screenH: active?.h ?? this.snap.screenH,
          link: null, route: undefined,
        });
        this.parcel = undefined;
        this.sendJson({ t: "able", parts: true });
        if (this.sleeping || document.hidden) {
          this.sleeping = true;
          this.sendJson({ t:"rest" });
          return;
        }
        this.startPing();
        this.armRelayFallback();
        if (crisp) this.asker.repeat();
        if (this.watchingTalkId !== null) {
          this.sendJson({ t: "watch", talk: this.watchingTalkId });
        }
        break;
      }
      case "displays": {
        const d = msg.list.find((x) => x.id === msg.display) ?? msg.list[0];
        const previous = this.snap.displays.find(x=>x.id === this.snap.display);
        const changed = msg.display !== this.snap.display || d?.w !== previous?.w || d?.h !== previous?.h;
        if (changed) this.changeDisplay();
        this.setSnap({ ...(changed && { link: null, changingDisplay: true }), displays: msg.list, display: msg.display, screenW: d?.w ?? this.snap.screenW, screenH: d?.h ?? this.snap.screenH });
        break;
      }
      case "no": {
        if (this.fresh) return this.pair();
        if (msg.why === "busy") {
          this.clearAllTimers();
          this.closeSocket();
          this.setSnap({ phase: "busy", link: null, rttMs: null });
          if (this.snap.held) this.doubt();
          return this.scheduleReconnect();
        }
        this.stopped = true;
        this.clearAllTimers();
        this.closePeer();
        this.closeSocket();
        if (msg.why === "moved") {
          // 钥匙和内容都留着：人回到这一页就接回来
          this.cb.onStream(null);
          this.setSnap({ phase: "moved", link: null, rttMs: null, asks: [] });
          return;
        }
        this.settled();
        writeStorage(KEY_PSK, null);
        writeStorage(KEY_TOKEN, null);
        this.watchingTalkId = null;
        this.cb.onStream(null);
        this.setSnap({ phase: msg.why, held: false, link: null, rttMs: null, asks: [], talks: [], detail: null });
        break;
      }
      case "rtc":
        if (!far && !this.sleeping) void this.handleRtc(msg.sdp, msg.ice);
        break;
      case "applied":
        if (msg.epoch === this.inputEpoch && msg.id <= this.nextInput) {
          for (const id of this.pending.keys()) {
            if (id > msg.id) break;
            this.pending.delete(id);
          }
        }
        break;
      case "look": {
        if (this.sleeping || this.watching === false || (this.switching && msg.display !== this.snap.display)) return;
        if (this.point) {
          if (msg.display !== this.snap.display || !msg.epoch || msg.epoch < pointer.epoch) return;
          if (pointer.epoch !== msg.epoch) { this.awaiting = true; this.lastPicture = Date.now(); }
          if (pointer.epoch && pointer.epoch !== msg.epoch) this.cb.onSwap?.();
          pointer.begin(msg.display, msg.epoch, msg.local === true, this.snap.displays.find(d=>d.id === msg.display));
        }
        if (msg.order && msg.order !== this.inputEpoch) {
          if (msg.order < this.inputEpoch) return;
          this.endInputs();
          this.inputEpoch = msg.order;
        }
        this.switching = false;
        const wasRelay = this.snap.link === "relay";
        if (msg.link === "direct") {
          this.parcel = undefined;
          // 整张 JPEG 的编号跨屏连续，只有切回直连才从头算。
          this.jpegSeq = 0;
          this.shaky = false;
          this.echo = performance.now();
          this.clearRelayTimer();
          this.relayRequested = false;
        } else if (!wasRelay) {
          this.sentDirect = 0;
          this.flushInputs();
          if (this.pc && this.directStream) this.watchStream(this.pc, this.directStream);
        }
        this.setSnap({
          display: msg.display,
          changingDisplay: this.snap.changingDisplay && !(msg.link === "direct" && this.frameReady),
          screenW: msg.w,
          screenH: msg.h,
          link: msg.link,
        });
        break;
      }
      case "route":
        this.setSnap({ route: { ...msg.route, ...(msg.near && { near: true as const }) } });
        break;
      case "perms":
        this.setSnap({ perms: { screen: msg.screen, input: msg.input } });
        break;
      case "cursor":
        if (this.point) {
          if (msg.epoch && msg.seq !== undefined && msg.shape && msg.x >= 0 && msg.x <= 1 && msg.y >= 0 && msg.y <= 1)
            pointer.report({x:msg.x, y:msg.y, shape:msg.shape, seq:msg.seq, epoch:msg.epoch});
          break;
        }
        if (typeof msg.x === "number" && typeof msg.y === "number" && msg.x >= 0 && msg.x <= 1 && msg.y >= 0 && msg.y <= 1) this.cb.onCursor?.(msg.x, msg.y);
        break;
      case "asks":
        // 发出后可能还有旧列表在路上，等网关把这一版移走再取消屏蔽。
        if (this.sleeping) break;
        for (const id of this.sentAnswers.keys()) {
          if(!msg.list.some(a=>a.id===id)) this.sentAnswers.delete(id);
        }
        for (const ask of msg.list) {
          const state=this.sentAnswers.get(ask.id);
          if (!state && !ask.busy) continue;
          const signature=askSignature(ask);
          if (ask.busy) this.sentAnswers.set(ask.id,{signature,saving:"busy",until:0});
          else if (state?.signature!==signature) this.sentAnswers.delete(ask.id);
          else if (state.saving==="busy") this.sentAnswers.set(ask.id,{signature,saving:"failed",until:0});
          else if (this.resumingAnswers) state.until=0;
        }
        this.resumingAnswers=false;
        this.setSnap({ asks: msg.list });
        break;
      case "board":
        this.setSnap({ talks: msg.talks });
        break;
      case "detail":
        if (this.watchingTalkId === msg.talk.id) {
          this.setSnap({ detail: msg.talk });
        }
        break;
      case "pong": {
        const rtt = Math.max(0, Math.round(Date.now() - msg.at));
        this.setSnap({ rttMs: rtt });
        break;
      }
    }
  }

  private async handleRtc(
    sdp?: { type: "offer" | "answer"; sdp: string },
    ice?: unknown,
  ): Promise<void> {
    if (sdp && sdp.type === "offer") {
      // 中转正顶着：电脑在背后重试直连，眼前的画面和操作都不动，等新的一路真出了画面再切
      const behind = this.snap.link === "relay";
      if (!behind) this.cb.onSwap?.();
      this.closePeer();
      if (!behind) this.armRelayFallback();
      if (typeof RTCPeerConnection === "undefined") {
        this.requestRelay();
        return;
      }
      let pc: RTCPeerConnection;
      try { pc = new RTCPeerConnection({ iceServers: this.iceServers }); }
      catch { this.requestRelay(); return; }
      this.pc = pc;
      this.pendingIce = [];

      pc.ontrack = (ev) => {
        if (this.pc !== pc) return;
        // 遥控要的是快，不要为了顺滑攒着几帧再放
        const receiver = ev.receiver as RTCRtpReceiver & { jitterBufferTarget?: number | null; playoutDelayHint?: number };
        try {
          if ("jitterBufferTarget" in receiver) receiver.jitterBufferTarget = 0;
          else if ("playoutDelayHint" in receiver) (receiver as { playoutDelayHint?: number }).playoutDelayHint = 0;
        } catch { /* 部分浏览器仅提供只读提示，继续正常播放。 */ }
        const stream = ev.streams[0] ?? new MediaStream([ev.track]);
        this.watchStream(pc, stream);
        // ICE 在线不保证视频仍在出帧。恢复时重新等到真实画面再把控制权交还给直连。
        ev.track.onended = () => { if (this.pc === pc) this.requestRelay(); };
        ev.track.onmute = () => {
          if (this.pc !== pc) return;
          this.signalled = this.frameReady = false;
          if (this.watching === false) return;
          if (far) return this.requestRelay();
          this.armRelayFallback();
        };
        ev.track.onunmute = () => {
          if (this.pc === pc && !this.signalled && !this.frameReady) this.watchStream(pc,stream);
        };
      };

      pc.ondatachannel = (ev) => {
        if (this.pc !== pc) return;
        if (ev.channel.label === "motion") {
          this.motion = ev.channel;
          ev.channel.onmessage = e => { if (this.pc === pc && this.dc) this.hear(this.dc, e.data); };
        }
        if (ev.channel.label === "input") {
          this.dc = ev.channel;
          ev.channel.onmessage = e => this.hear(ev.channel, e.data);
          ev.channel.onopen = () => { if (this.pc === pc && this.dc === ev.channel) this.confirmFrame(); };
          ev.channel.onclose = () => {
            if (this.pc === pc && this.dc === ev.channel) { this.signalled = false; this.requestRelay(); }
          };
          this.confirmFrame();
        }
      };

      pc.onicecandidate = (ev) => {
        if (this.pc !== pc || !ev.candidate) return;
        this.sendJson({ t: "rtc", ice: ev.candidate.toJSON() });
      };

      const checkConn = () => {
        if (this.pc !== pc) return;
        const state = pc.connectionState;
        const iceState = pc.iceConnectionState;
        if (state === "failed" || iceState === "failed") {
          this.shaky = true;
          this.requestRelay();
        } else if (state === "disconnected" || iceState === "disconnected") {
          this.shaky = true;
          if (this.disconnectFallbackTimer !== null) return;
          this.disconnectFallbackTimer = window.setTimeout(() => {
            this.disconnectFallbackTimer = null;
            if (
              this.pc === pc &&
              (pc.connectionState === "disconnected" ||
                pc.connectionState === "failed" ||
                pc.iceConnectionState === "disconnected")
            ) {
              this.requestRelay();
            }
          }, SHAKY_MS);
        } else if (state === "connected" || iceState === "connected" || iceState === "completed") {
          this.shaky = false;
          this.clearDisconnectFallback();
          this.confirmFrame();
        }
      };

      pc.onconnectionstatechange = checkConn;
      pc.oniceconnectionstatechange = checkConn;

      try {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        if (this.pc !== pc) return;
        const queued = this.pendingIce.splice(0);
        for (const cand of queued) {
          await pc.addIceCandidate(cand);
        }
        const answer = await pc.createAnswer();
        if (this.pc !== pc) return;
        await pc.setLocalDescription(answer);
        if (this.pc !== pc || !answer.sdp) return;
        this.sendJson({ t: "rtc", sdp: { type: "answer", sdp: answer.sdp } });
      } catch {
        if (this.pc === pc) this.requestRelay();
      }
      return;
    }

    if (ice && this.pc) {
      const cand = ice as RTCIceCandidateInit;
      try {
        if (this.pc.remoteDescription) {
          await this.pc.addIceCandidate(cand);
        } else {
          this.pendingIce.push(cand);
        }
      } catch {
        // 忽略过期 candidate
      }
    }
  }

  private armRelayFallback(): void {
    this.clearRelayTimer();
    this.relayRequested = false;
    this.signalled = this.frameReady = false;
    if (this.watching === false) return;
    if(far) return this.requestRelay();
    this.relayTimer = window.setTimeout(() => {
      this.relayTimer = null;
      if (this.snap.phase === "live" && !this.signalled && !this.sleeping) {
        this.requestRelay();
      }
    }, RELAY_TIMEOUT_MS);
  }

  private requestRelay(): void {
    if (this.snap.phase !== "live" || this.sleeping || this.relayRequested || this.watching === false) return;
    this.flushInputs();
    this.relayRequested = true;
    this.lastPicture = Date.now();
    this.awaiting = true;
    this.clearRelayTimer();
    this.sendJson({ t: "relay" });
  }

  private startPing(): void {
    this.clearPingTimer();
    this.lastPicture = this.lastMessage = Date.now();
    const doPing = () => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN && this.handshaked) {
        if (document.hidden || this.sleeping) return;
        const silent = Date.now() - this.lastMessage;
        if (silent > (this.crisp && this.snap.link === "relay" && this.snap.quality !== "smooth" ? HEAVY_MS : SILENT_MS)) {
          this.retryConnection(); return;
        }
        // 也可能真断了：不急着重连，先说一声
        if (silent > SILENT_MS) this.doubt();
        // 熄着、断了的时候电脑自己在重试，不用催
        if (this.watching !== false && (this.awaiting || !this.crisp) && !this.snap.screen?.dark && !this.snap.screen?.lost && this.snap.perms.screen && (this.snap.link === "relay" || this.relayRequested) && Date.now() - this.lastPicture > 6600 && silent <= PING_INTERVAL_MS) {
          // 信令仍在但没有图像时，只重开采集；心跳也没回来，多半是一张大图正在路上，等它。
          // 老电脑静止时也定期补帧，久没有图就是断了；会 fit 的画面没变就不发，只有头一张等不来才算。
          this.lastPicture = Date.now();
          this.cb.onSwap?.();
          this.sendJson({ t:"look", quality:this.snap.quality });
          this.armRelayFallback();
          this.asker.repeat();
        }
        this.sendJson({ t: "ping", at: Date.now() });
      }
    };
    doPing();
    this.pingTimer = window.setInterval(doPing, PING_INTERVAL_MS);
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.sleeping || this.reconnectTimer !== null) return;
    if (this.misses >= STUCK_AFTER && !this.snap.stuck) this.setSnap({ stuck: true });
    const delay = this.backoffMs;
    this.backoffMs = Math.min(MAX_BACKOFF_MS, this.backoffMs * 2);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private sendJson(msg: PhoneMsg): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.channel) return false;
    try {
      this.ws.send(this.channel.seal(FRAME.json, utf8(JSON.stringify(msg))));
      return true;
    } catch { return false; }
  }

  private closePeer(): void {
    if (this.pulse !== undefined) window.clearInterval(this.pulse);
    this.pulse = undefined;
    if (!this.inputEpoch) this.pending.clear();
    this.sentDirect = 0;
    this.motion?.close();
    this.motion = null;
    this.directStream = null;
    this.frameReady = this.signalled = this.shaky = false;
    this.clearDisconnectFallback();
    if (this.dc) {
      try {
        this.dc.close();
      } catch {}
      this.dc = null;
    }
    if (this.pc) {
      try {
        this.pc.close();
      } catch {}
      this.pc = null;
    }
    this.pendingIce = [];
  }

  private closeSocket(): void {
    this.failCalls();
    this.clearDeadline();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close();
      } catch {}
    }
  }

  private clearRelayTimer(): void {
    if (this.relayTimer !== null) {
      window.clearTimeout(this.relayTimer);
      this.relayTimer = null;
    }
  }

  private clearDisconnectFallback(): void {
    if (this.disconnectFallbackTimer !== null) {
      window.clearTimeout(this.disconnectFallbackTimer);
      this.disconnectFallbackTimer = null;
    }
  }

  private clearPingTimer(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearAllTimers(): void {
    this.asker.stop();
    this.clearDeadline();
    this.clearRelayTimer();
    this.clearDisconnectFallback();
    this.clearPingTimer();
    this.clearReconnectTimer();
  }

  private setSnap(patch: Partial<ClientSnapshot>): void {
    if (this.snap.phase === "live" && patch.phase && patch.phase !== "live") this.releaseKeys?.();
    if (patch.phase && patch.phase !== "live") { this.endInputs(); pointer.begin("",0,false); }
    this.snap = { ...this.snap, ...patch };
    if(far && patch.phase) {
      const p=patch.phase;
      const stage=p==="live"?"live":p==="wait"||p==="pair"?"asking":p==="connecting"||p==="busy"||p==="reconnecting"&&!this.snap.away?"connecting":p==="away"||p==="reconnecting"&&this.snap.away?"away":"closed";
      if(stage!==this.reported){this.reported=stage;far.stage(stage)}
    }
    this.cb.onState(this.snap);
  }
}
