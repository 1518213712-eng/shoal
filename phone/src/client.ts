import type { Can, DeskPush, RemoteCall, RemoteCalls, CallMsg } from "../../product/desk";
import type {} from "../../product/far";
import { ui } from "./gen";
const far = typeof window === "undefined" ? undefined : window.shoalFar;
import { pointer, type LocalInput } from "./pointer";
import type { Hello, FromPhone as PhoneMsg, ToPhone as MacMsg, Quality, MobileReview } from "../../product/phone";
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

export type ClientPhase =
  | "no-secret"
  | "invalid-qr"
  | "bad-secret"
  | "connecting"
  | "unsupported"
  | "wait"
  | "live"
  | "reconnecting"
  | "away"
  | "forgotten"
  | "denied"
  | "used"
  | "expired"
  | "busy"
  | "closed"
  | "moved" | "disconnected";

export interface ClientSnapshot {
  phase: ClientPhase;
  can?: Can[];
  away?: "sleep"|"restart"|"off";
  usingDevice: boolean;
  home?: boolean;
  codeExpired?: boolean;
  /** 连着好几次都没连上了：光说「正在重连」不够，要告诉人还能怎么办。 */
  stuck?: boolean;
  /** 电脑上选的水色。 */
  water?: Water;
  mac: string;
  lang?: Lang;
  displays: Display[];
  display: string;
  screenW: number;
  screenH: number;
  link: "direct" | "relay" | null;
  rttMs: number | null;
  perms: { screen: boolean; input: boolean };
  asks: MobileReview[];
  talks: PhoneTalk[];
  detail: PhoneDetail | null;
  quality: Quality;
}

export interface ClientCallbacks {
  onHomeCode?: (code: string) => void;
  onState: (snap: ClientSnapshot) => void;
  /** 画面要换一路了，旧的还没断：先把眼前这一帧留住。 */
  onSwap?: () => void;
  /** 页面看不见了，画面停掉：留住最后一帧，回来时先看见它，不是一块黑。 */
  onRest?: () => void;
  onStream: (stream: MediaStream | null, ready?: () => void) => void;
  onJpeg: (jpeg: Uint8Array, ack: () => void) => void;
  /** 电脑上鼠标真在哪（0–1）。 */
  onCursor?: (x: number, y: number) => void;
}

const KEY_PSK = "sp_remote_psk";
const KEY_TOKEN = "sp_remote_token";
const KEY_DEVICE = "sp_remote_device";
const RELAY_TIMEOUT_MS = 800;
const FIRST_RETRY_MS = 450;
const PING_INTERVAL_MS = 3000;
const MAX_BACKOFF_MS = 10_000;
/** 电脑等人点「允许」最多 60 秒。这期间它什么都不回（没允许之前不理手机），不能拿平时的 2 秒当断线。 */
const WAIT_MS = 65_000;
/** 连上过以后又被直接踢断，几次算口令真的不认了。比头一回多给几次，免得换网络时误判。 */
const REJECTS_AFTER_LIVE = 4;
const STUCK_AFTER = 5;

interface StoredDevice {
  id: string;
  key: string;
  pending?: boolean;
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
    return { id: parsed.id, key: parsed.key, pending: parsed.pending === true };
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

  private pc: RTCPeerConnection | null = null;
  private motion: RTCDataChannel | null = null;
  private point = false;
  private dc: RTCDataChannel | null = null;
  private iceServers: { urls: string }[] = [];
  private pendingIce: RTCIceCandidateInit[] = [];
  private relayRequested = false;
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
  private sentAnswers = new Set<string>();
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
    window.addEventListener("online", () => this.onForeground());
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
    if (!this.psk) {
      this.setSnap({ phase: "no-secret" });
      return;
    }
    this.connect();
  }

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
      pointer.begin("", 0, false);
    } else if (!first) {
      this.lastPicture = Date.now();
      this.armRelayFallback();
    }
  }

  releaseKeys?: () => void;

  sendInput(e: LocalInput): void {
    if (e.k === "raw" && !this.snap.can?.includes("keys")) return;
    if (this.snap.phase !== "live" || this.sleeping || (document.hidden && !(e.k === "raw" && !e.down))) return;
    if (e.k !== "raw" && e.k !== "media" && this.point && !pointer.epoch && e.k !== "text" && e.k !== "key") return;
    const input = e.k === "raw" || e.k === "media" ? e : pointer.encode(e);
    const moving = input.k === "point" || input.k === "drag";
    const lane = moving ? this.motion : this.dc;
    if (this.snap.link === "direct" && lane?.readyState === "open") {
      try {
        if (moving && lane.bufferedAmount > 8192) return;
        lane.send(JSON.stringify(input));
        return;
      } catch {
        // 数据通道刚断时退回 WebSocket
      }
    }
    this.sendJson({ t: "input", e:input });
  }

  selectDisplay(displayId: string): void {
    if (this.snap.phase !== "live") return;
    if (displayId === this.snap.display) return;
    this.cb.onSwap?.();
    pointer.begin("",0,false);
    this.setSnap({ display: displayId });
    this.sendJson({ t: "look", display: displayId, quality: this.snap.quality });
    this.armRelayFallback();
  }

  setQuality(quality: Quality): void {
    if (quality === "auto" && !this.point) return;
    if (this.snap.phase !== "live" || this.snap.quality === quality) return;
    this.cb.onSwap?.();
    pointer.begin("",0,false);
    this.setSnap({ quality });
    this.armRelayFallback();
    this.sendJson({ t: "look", display: this.snap.display || undefined, quality });
  }

  answerAsk(id: string, ok: boolean, picks?: string[]): void {
    if (this.snap.phase !== "live" || this.sleeping || document.hidden || !this.connected() || !this.snap.asks.some(a=>a.id===id && !(ok && a.desktopOnly && !(a.options && picks?.length)))) return;
    this.sentAnswers.add(id);
    this.sendJson({ t: "answer", id, ok, ...(picks ? { picks } : {}) });
    this.setSnap({ asks: this.snap.asks.filter((a) => a.id !== id) });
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

  requestHome(): void {
    if (this.snap.phase === "live" && this.snap.home) this.sendJson({ t: "home" });
  }

  pairHome(code: string): boolean {
    if (far) return false;
    const parts = code.trim().split(".");
    const [id, key] = parts;
    if (parts.length !== 2 || !/^[A-Za-z0-9_-]{8,24}$/.test(id) || key.length !== 43 || unb64(key)?.length !== 32) return false;
    writeDevice({ id, key, pending: true });
    this.restart();
    return true;
  }

  reconnectNow(): void {
    if (this.stopped || !this.psk) return;
    this.backoffMs = FIRST_RETRY_MS;
    this.clearReconnectTimer();
    this.closeSocket();
    this.connect();
  }

  /** 断开后重新按优先级选钥匙并连接（给记住的手机用）。 */
  restart(): void {
    this.clearAllTimers();
    this.closePeer();
    this.closeSocket();
    this.stopped = false;
    this.handshaked = false;
    this.everHandshaked = false;
    this.handshakeRejects = this.misses = 0;
    this.backoffMs = FIRST_RETRY_MS;
    this.loadSecret();
    this.setSnap({ usingDevice: this.invalidScan ? readDevice() !== null : this.deviceId !== null, stuck: false });
    if (this.invalidScan) {
      this.setSnap({ phase: "invalid-qr", link: null, rttMs: null });
      return;
    }
    if (!this.psk) {
      this.setSnap({ phase: "no-secret", link: null, rttMs: null });
      return;
    }
    this.connect();
  }

  disconnect(): void {
    this.releaseKeys?.();
    const wasDevice = this.deviceId !== null || this.snap.usingDevice;
    this.stopped = true;
    this.sendJson({ t: "bye" });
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
      } else this.invalidScan = true;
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
      if (decoded && decoded.length === 16) {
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
    this.sleeping = true;
    pointer.begin("",0,false);
    this.clearAllTimers();
    if (this.connected() && this.snap.phase === "live") {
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
    if (this.stopped || !this.psk) return;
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
    } else if (this.snap.phase === "wait") {
      return this.armDeadline(ws, WAIT_MS);
    } else this.sendJson({ t: "ping", at: Date.now() });
    // 移动网络切换后 OPEN 可能是旧状态。尽快探测，不等浏览器的 TCP 超时。
    this.armDeadline(ws, Math.min(4800, Math.max(1800, (this.snap.rttMs ?? 0)*4)));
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

    if (this.snap.phase !== "reconnecting" && this.snap.phase !== "away") {
      this.setSnap({ phase: "connecting", link: null, rttMs: null });
    }

    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(far ? far.base.replace(/^http/, "ws") + "/p" : `${proto}//${location.host}/p`);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    this.armDeadline(ws, 10000);

    const mine = ephemeral();
    const psk = this.psk;
    const deviceId = this.deviceId;
    const isDevice = deviceId !== null;
    let sentHello = false;

    ws.onopen = () => {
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
      const wire = deviceId ? { ...sealed, d: deviceId } : old && !old.pending
        ? { ...sealed, previous: sealHello(unb64(old.key)!, "phone", mine, old.id) } : sealed;
      sentHello = true;
      ws.send(JSON.stringify(wire));
    };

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
      } else if (opened.kind === FRAME.jpeg) {
        this.lastPicture = Date.now();
        const n = ++this.jpegSeq;
        if (this.sleeping) return;
        if (this.snap.link !== "relay") {
          this.setSnap({ link: "relay" });
        }
        this.cb.onJpeg(opened.body, () => {
          if (ws === this.ws && this.snap.link === "relay" && n <= this.jpegSeq) this.sendJson({ t: "ack", n });
        });
      }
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
        if (this.handshakeRejects >= (this.everHandshaked ? REJECTS_AFTER_LIVE : 2)) {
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
    const codeExpired = saved?.pending === true;
    if (saved && saved.id === this.deviceId && this.psk && saved.key === b64(this.psk)) writeDevice(null);
    this.deviceId = null;
    this.psk = null;
    this.token = null;
    this.watchingTalkId = null;
    this.cb.onStream(null);
    this.setSnap({
      phase: "forgotten",
      codeExpired,
      usingDevice: false,
      link: null,
      rttMs: null,
      asks: [],
      talks: [],
      detail: null,
    });
  }

  private failBadSecret(): void {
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
        this.push?.(msg.p);
        return;
      case "home":
        this.cb.onHomeCode?.(msg.code);
        break;
      case "wait":
        this.setSnap({ phase: "wait", stuck: false });
        if (this.ws) this.armDeadline(this.ws, WAIT_MS);
        break;
      case "ok": {
        this.sentAnswers.clear();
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
            // 立刻换成记住的钥匙。主屏幕那把剪贴板里的码只能用一次；扫码来的也一样：
            // 记住的手机一断开，电脑就把那张二维码作废了，再拿它重连永远接不上。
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
        this.watching = undefined;
        this.point = msg.can?.includes("point") === true;
        pointer.begin("",0,false);
        this.iceServers = msg.ice;
        this.relayRequested = false;
        this.jpegSeq = 0;
        const active = msg.displays.find((d) => d.id === msg.display) ?? msg.displays[0];
        this.setSnap({
          phase: "live", can:msg.can??[], away:undefined,
          quality: this.point ? "auto" : "sharp",
          stuck: false,
          // 断线前那几条不算数了，等电脑重新给；免得对着已经处理过的按下去
          asks: [],
          ...(isWater(msg.water) ? { water: msg.water } : {}),
          home: msg.home === true,
          mac: msg.mac,
          lang: msg.lang,
          displays: msg.displays,
          display: msg.display,
          screenW: active?.w ?? this.snap.screenW,
          screenH: active?.h ?? this.snap.screenH,
          link: null,
        });
        if (this.sleeping || document.hidden) {
          this.sleeping = true;
          this.sendJson({ t:"rest" });
          return;
        }
        this.startPing();
        this.armRelayFallback();
        if (this.watchingTalkId !== null) {
          this.sendJson({ t: "watch", talk: this.watchingTalkId });
        }
        break;
      }
      case "displays": {
        const d = msg.list.find((x) => x.id === msg.display) ?? msg.list[0];
        const previous = this.snap.displays.find(x=>x.id === this.snap.display);
        if (this.point && (d?.id !== previous?.id || d?.w !== previous?.w || d?.h !== previous?.h)) pointer.begin("",0,false);
        this.setSnap({ displays: msg.list, display: msg.display, screenW: d?.w ?? this.snap.screenW, screenH: d?.h ?? this.snap.screenH });
        break;
      }
      case "no": {
        if (msg.why === "busy") {
          this.closeSocket();
          this.setSnap({ phase: "busy", link: null, rttMs: null });
          return;
        }
        this.stopped = true;
        this.clearAllTimers();
        this.closePeer();
        this.closeSocket();
        writeStorage(KEY_PSK, null);
        writeStorage(KEY_TOKEN, null);
        this.watchingTalkId = null;
        this.cb.onStream(null);
        this.setSnap({ phase: msg.why, link: null, rttMs: null, asks: [], talks: [], detail: null });
        break;
      }
      case "rtc":
        if (!far && !this.sleeping) void this.handleRtc(msg.sdp, msg.ice);
        break;
      case "look": {
        if (this.point) {
          if (msg.display !== this.snap.display || !msg.epoch || msg.epoch < pointer.epoch) return;
          if (pointer.epoch && pointer.epoch !== msg.epoch) this.cb.onSwap?.();
          pointer.begin(msg.display, msg.epoch, msg.local === true, this.snap.displays.find(d=>d.id === msg.display));
        }
        const wasRelay = this.snap.link === "relay";
        if (msg.link === "direct") {
          this.clearRelayTimer();
          this.relayRequested = false;
        } else if (!wasRelay) {
          this.jpegSeq = 0;
          if (this.pc && this.directStream) this.watchStream(this.pc, this.directStream);
        }
        this.setSnap({
          display: msg.display,
          screenW: msg.w,
          screenH: msg.h,
          link: msg.link,
        });
        break;
      }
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
        for (const id of this.sentAnswers) if (!msg.list.some(a => a.id === id)) this.sentAnswers.delete(id);
        if (!this.sleeping) this.setSnap({ asks: msg.list.filter(a => !this.sentAnswers.has(a.id)) });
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
      this.cb.onSwap?.();
      this.closePeer();
      this.armRelayFallback();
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
        if (ev.channel.label === "motion") this.motion = ev.channel;
        if (ev.channel.label === "input") {
          this.dc = ev.channel;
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
          this.requestRelay();
        } else if (state === "disconnected" || iceState === "disconnected") {
          if (this.disconnectFallbackTimer !== null) return;
          this.disconnectFallbackTimer = window.setTimeout(() => {
            if (
              this.pc === pc &&
              (pc.connectionState === "disconnected" ||
                pc.connectionState === "failed" ||
                pc.iceConnectionState === "disconnected")
            ) {
              this.requestRelay();
            }
          }, 600);
        } else if (state === "connected" || iceState === "connected" || iceState === "completed") {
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
    this.relayRequested = true;
    this.lastPicture = Date.now();
    this.clearRelayTimer();
    this.sendJson({ t: "relay" });
  }

  private startPing(): void {
    this.clearPingTimer();
    this.lastPicture = this.lastMessage = Date.now();
    const doPing = () => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN && this.handshaked) {
        if (document.hidden || this.sleeping) return;
        if (Date.now() - this.lastMessage > 3 * PING_INTERVAL_MS) {
          this.retryConnection(); return;
        }
        if (this.watching !== false && this.snap.perms.screen && (this.snap.link === "relay" || this.relayRequested) && Date.now() - this.lastPicture > 6600) {
          // 静止桌面也定期补帧。信令仍在但没有图像时，只重开采集。
          this.lastPicture = Date.now();
          this.cb.onSwap?.();
          this.sendJson({ t:"look", quality:this.snap.quality });
          this.armRelayFallback();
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

  private sendJson(msg: PhoneMsg): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.channel) return;
    this.ws.send(this.channel.seal(FRAME.json, utf8(JSON.stringify(msg))));
  }

  private closePeer(): void {
    this.motion?.close();
    this.motion = null;
    this.directStream = null;
    this.frameReady = this.signalled = false;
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
    this.clearDeadline();
    this.clearRelayTimer();
    this.clearDisconnectFallback();
    this.clearPingTimer();
    this.clearReconnectTimer();
  }

  private setSnap(patch: Partial<ClientSnapshot>): void {
    if (this.snap.phase === "live" && patch.phase && patch.phase !== "live") this.releaseKeys?.();
    if (patch.phase && patch.phase !== "live") pointer.begin("",0,false);
    this.snap = { ...this.snap, ...patch };
    if(far && patch.phase) {
      const p=patch.phase;
      const stage=p==="live"?"live":p==="wait"?"asking":p==="connecting"||p==="reconnecting"&&!this.snap.away?"connecting":p==="forgotten"?"lost":p==="away"||p==="reconnecting"&&this.snap.away?"away":"closed";
      if(stage!==this.reported){this.reported=stage;far.stage(stage)}
    }
    this.cb.onState(this.snap);
  }
}
