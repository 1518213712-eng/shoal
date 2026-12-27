import { STILL_MAX, type ToCapture as HostIn, type FromCapture as HostOut, type Control as InputMsg, type Quality, type Route, type RouteWhy } from "../../product/phone";
import type { Display } from "../../shared/remote";

interface SharkCaptureBridge {
  url: string;
  /** 口令放在子协议里。 */
  protocols?: string[];
  sources(): Promise<Display[]>;
  stream(displayId: string): Promise<MediaStream>;
  /** 插了拔了屏幕、换了分辨率。 */
  onScreens?(fn: () => void): void;
}

/** Chromium 有、类型库里没有：一帧一帧自己往视频轨里放。 */
interface Feeder extends MediaStreamTrack { writable: WritableStream<VideoFrame> }

declare global {
  interface Window {
    sharkCapture?: SharkCaptureBridge;
    MediaStreamTrackGenerator?: new (o: { kind: "video" }) => Feeder;
  }
}

const MAX_IN_FLIGHT = 2;
const RELAY_INTERVAL_MS = 84; // 最多每秒 12 帧
const STREAM_WAIT_MS = 8000;
/** 中转一张最多多大。后台只收 4 MB，App 收 8 MB，超了整张白发。 */
const RELAY_MOST = 4 * 1024 * 1024 - 1024;
/** 停下来以后同一帧重复送几次、隔多久。硬件编码的第一张被码率压着，后面几张才补到看不出差别。 */
const REFINE = { times: 6, gap: 50, enough: 18 };
/** 停着时隔多久把同一张再送一次，约 5 KB。手机三秒没收到新的一帧就来要整张，下一次点击得等那张一兆多的走完。 */
const KEEP_MS = 2000;
/** 刚动起来先放宽一会儿：上限从九十兆一下掉到八兆，编码器会把头一秒多的帧丢掉近一半。 */
const RUSH = { bits: 25_000_000, ms: 1500 };
/** 流畅档是给省流量的人选的。 */
const THRIFTY = 5_000_000;
/** 动的时候一级一级往上走的长边。 */
const STEPS = [1280, 1600, 1920], RELAY_STEPS = [820, 1100, ...STEPS];
/** 走着中转时隔多久再试一次直连，用完了一直隔最后那个数。电脑这头发起，旧的手机也跟着受益。 */
const SEEK = [1000, 3000, 8000, 20_000, 60_000];
/** 直连断了一下、通道还开着：多半自己会好，先等这么久再换新的一对。 */
const HEAL_MS = 3000;
/** 还在打洞的，这么久以内不去打断。 */
const PUNCH_MS = 12_000;
/** 人动过手以后，这么久以内每张图都往小里挑，大图等着。停得下来的大图可以早点发。 */
const HOT_MS = 1000, CALM = { parts: 250, whole: 600 };
/** 刚动过手，第一张最多占路多少毫秒。 */
const HOT_COST = 30;
const DIFF_W = 64;
const DIFF_H = 36;
const DIFF_THRESHOLD = 2;

/**
 * 硬件 H.264 一张最多 36864 个 16×16 的宏块（4096×2304 正好），再大一帧都不出；宽高有一个是奇数，就悄悄换成软件编，一秒两三帧。
 * 给出放得进去的偶数尺寸。
 */
function encodable(w: number, h: number, edge = STILL_MAX): { w: number; h: number } {
  for (let long = Math.min(edge, 4096, Math.max(w, h)); ; long -= 16) {
    const k = long / Math.max(w, h), tw = Math.max(2, Math.round(w * k) & ~1), th = Math.max(2, Math.round(h * k) & ~1);
    if (Math.ceil(tw / 16) * Math.ceil(th / 16) <= 36864) return { w: tw, h: th };
  }
}
/** 只能给一个缩放倍数时，找一个让宽高都落在偶数上的。 */
function evenScale(w: number, h: number, edge: number): number {
  for (let tw = encodable(w, h, edge).w; tw > 64; tw -= 2) if (Math.round(h * tw / w) % 2 === 0) return Math.max(1, w / tw);
  return Math.max(1, Math.max(w, h) / edge);
}
/** 码率上限跟着像素走：静止的原画要在两三百毫秒里送完，动着的一直在发，够看就行，别替手机烧流量。真发多少由网络估计管着，慢网到不了这个数。 */
const bitsFor = (px: number, moving: boolean) => moving ? Math.max(8_000_000, px * 5) : Math.min(90_000_000, Math.max(12_000_000, px * 15));

const spread = (list: number[]): [number, number] | undefined => {
  if (!list.length) return;
  const l = [...list].sort((a, b) => a - b);
  return [Math.round(l[l.length >> 1]!), Math.round(l[Math.floor(l.length * .9)]!)];
};
/** 一个地址候选是哪一种、从外面看是什么。地址只在这里比一比，不外传、不记。 */
const candidate = (line: string) => {
  const p = line.split(" "), i = p.indexOf("typ");
  return i > 4 ? { type: p[i + 1]!, address: p[4]! } : undefined;
};
class Finds {
  types = new Set<string>();
  outside = new Set<string>();
  add(line: string) {
    const c = candidate(line);
    if (!c || !["host", "srflx", "prflx", "relay"].includes(c.type)) return;
    this.types.add(c.type);
    if (c.type === "srflx") this.outside.add(c.address);
  }
  get text() { return ["host", "srflx", "prflx", "relay"].filter(t => this.types.has(t)).join("+"); }
}

const previewVideo = document.getElementById("preview") as HTMLVideoElement;

/** 测试用假桌面采集源，避免依赖真实屏幕录制权限。 */
function createFakeBridge(wsUrl: string): SharkCaptureBridge {
  const fakeDisplays: Display[] = [
    { id: "fake-1", name: "MacBook Pro", w: 1280, h: 800 },
    { id: "fake-2", name: "Studio Display", w: 1440, h: 900 },
  ];

  return {
    url: wsUrl,
    async sources() {
      return fakeDisplays;
    },
    async stream(displayId: string) {
      const display = fakeDisplays.find((d) => d.id === displayId) ?? fakeDisplays[0]!;
      const canvas = document.createElement("canvas");
      canvas.width = display.w;
      canvas.height = display.h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("2d context unavailable");

      let tick = 0;
      const draw = () => {
        tick++;
        const w = canvas.width;
        const h = canvas.height;
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, "0");
        const mm = String(now.getMinutes()).padStart(2, "0");
        const ss = String(now.getSeconds()).padStart(2, "0");

        // 深色桌面背景
        ctx.fillStyle = "#0e1116";
        ctx.fillRect(0, 0, w, h);

        // 细网格纹理，便于肉眼核对清晰度与缩放
        ctx.strokeStyle = "rgba(238, 240, 244, 0.035)";
        ctx.lineWidth = 1;
        for (let x = 0; x < w; x += 64) {
          ctx.beginPath();
          ctx.moveTo(x + 0.5, 28);
          ctx.lineTo(x + 0.5, h);
          ctx.stroke();
        }
        for (let y = 28; y < h; y += 64) {
          ctx.beginPath();
          ctx.moveTo(0, y + 0.5);
          ctx.lineTo(w, y + 0.5);
          ctx.stroke();
        }

        // 顶部状态栏
        ctx.fillStyle = "#161a22";
        ctx.fillRect(0, 0, w, 28);
        ctx.fillStyle = "rgba(238, 240, 244, 0.08)";
        ctx.fillRect(0, 27, w, 1);

        ctx.fillStyle = "#eef0f4";
        ctx.font = "600 13px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.fillText("Shark Pool", 16, 18);
        ctx.fillStyle = "#9aa0ab";
        ctx.font = "400 12px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.fillText(`${display.name}  ${display.w}×${display.h}`, 112, 18);
        ctx.fillStyle = "#eef0f4";
        ctx.fillText(`${hh}:${mm}:${ss}`, w - 76, 18);

        // 主窗口（模拟终端与任务列表）
        const winX = Math.round(w * 0.08);
        const winY = Math.round(h * 0.11);
        const winW = Math.round(w * 0.84);
        const winH = Math.round(h * 0.76);

        ctx.fillStyle = "#12151c";
        ctx.fillRect(winX, winY, winW, winH);
        ctx.strokeStyle = "rgba(238, 240, 244, 0.12)";
        ctx.lineWidth = 1;
        ctx.strokeRect(winX + 0.5, winY + 0.5, winW - 1, winH - 1);

        // 窗口标题栏
        ctx.fillStyle = "#171b24";
        ctx.fillRect(winX + 1, winY + 1, winW - 2, 34);
        ctx.fillStyle = "rgba(238, 240, 244, 0.08)";
        ctx.fillRect(winX + 1, winY + 35, winW - 2, 1);

        const dots = ["#c95d5d", "#cfa246", "#589c6a"];
        dots.forEach((c, idx) => {
          ctx.fillStyle = c;
          ctx.beginPath();
          ctx.arc(winX + 18 + idx * 18, winY + 18, 5, 0, Math.PI * 2);
          ctx.fill();
        });

        ctx.fillStyle = "#9aa0ab";
        ctx.font = "500 13px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.fillText(`shark-pool — ${display.name} (${display.id})`, winX + 76, winY + 22);

        // 窗口内容行
        const lines = [
          "$ shark-pool status",
          "hub       127.0.0.1:4790  running",
          "claude    idle            ~/shark-pool",
          "codex     working         hub/src/remote/remote.ts",
          "gemini    working         phone/src/main.ts",
          `display   ${display.name} (${display.w}×${display.h})`,
          `frame     #${String(tick).padStart(5, "0")}  ${hh}:${mm}:${ss}`,
        ];
        ctx.font = "400 15px ui-monospace, SFMono-Regular, Menlo, monospace";
        lines.forEach((line, i) => {
          ctx.fillStyle = i === 0 ? "#eef0f4" : i >= 5 ? "#c5ccd8" : "#8f97a6";
          ctx.fillText(line, winX + 28, winY + 76 + i * 32);
        });

        // 缓慢移动的游标条，保证相邻帧有确定性变化
        const barW = winW - 56;
        const barX = winX + 28;
        const barY = winY + winH - 52;
        ctx.fillStyle = "#1b202b";
        ctx.fillRect(barX, barY, barW, 10);
        const pos = ((tick * 7) % (barW - 80));
        ctx.fillStyle = "#eef0f4";
        ctx.fillRect(barX + pos, barY, 80, 10);
      };

      draw();
      // 用 setInterval 而不是 rAF，确保后台标签页也能持续出帧
      const timer = window.setInterval(draw, 66);
      const mediaStream = canvas.captureStream(30);
      const track = mediaStream.getVideoTracks()[0];
      if (track) {
        const origStop = track.stop.bind(track);
        track.stop = () => {
          window.clearInterval(timer);
          origStop();
        };
      }
      return mediaStream;
    },
  };
}

function resolveBridge(): SharkCaptureBridge | undefined {
  const params = new URLSearchParams(location.search);
  if (params.has("fake")) {
    const wsUrl = params.get("ws") || window.sharkCapture?.url || "ws://127.0.0.1:4790/remote/host";
    return createFakeBridge(wsUrl);
  }
  return window.sharkCapture;
}

export class CaptureHost {
  private readonly bridge: SharkCaptureBridge;
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private reconnectDelay = 1000;

  private displays: Display[] = [];
  private activeStream: MediaStream | null = null;
  private activeDisplay = "";
  private epoch?: number;
  private native?: HTMLCanvasElement;
  /** 助手给的最近一张。平时就是 native，只有编码器放不下时才另有一块，中转从这里截，不受那个限制。 */
  private picture?: HTMLCanvasElement;
  /** picture 上是哪张原画；只补一小块的要对得上才能贴。 */
  private pictureId = 0;
  private writer?: WritableStreamDefaultWriter<VideoFrame>;
  private pictureNo = 0;
  private pictureAt = 0;
  private moving = false;
  /** 用过 fit 的新客户端。没用过的照老尺寸、老码率。 */
  private crisp = false;
  private still = 1920;
  private quality: Quality = "sharp";
  /** 动的时候让助手抓多大；up 是连着几次有余量，calm 之前不再往上试。 */
  private pace = { edge: 1280, gap: 0, up: 0, calm: 0, wait: 10_000, at: 0, busy: false, frames: 0, encoded: 0, encodeMs: 0, decodeMs: 0 };
  /** 对方的应答，补码率上限时要再用一次。 */
  private answer?: { sdp: string; tuned: boolean };
  private frameReady?: (stream?: MediaStream) => void;
  /** 正在解的有几张。两张错开着解，画还是按先后画：只解一张的话，偶尔慢一下就漏一帧。 */
  private decoding = 0;
  private drawing: Promise<void> = Promise.resolve();
  private waiting: ArrayBuffer[] = [];
  private auto = false;
  private refresh = false;
  private stillTimer?: number;
  private resample?: number;
  private rushing = false;
  private calmer?: number;
  private monitor?: number;
  private activeQuality: "smooth" | "sharp" = "sharp";
  private activeW = 0;
  private activeH = 0;

  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private currentLink: "direct" | "relay" | null = null;
  private sessionSeq = 0;
  private ice: { urls: string }[] = [];
  private pcAt = 0;
  private mine = new Finds();
  private theirs = new Finds();
  private seekTimer?: number;
  private tries = 0;
  /** 这一轮采集里直连通过没有：没通过和通过又断了，是两回事。 */
  private wasDirect = false;
  private seconds = { at: 0, frames: 0, ms: {} as Record<string, number[]>, encoded: 0, encodeMs: 0, sent: 0, sendMs: 0 };
  private minuteTimer?: number;

  // 中转模式状态
  private relayActive = false;
  private waitingRelay = false;
  private relayTimer: number | null = null;
  private relaySent = 0;
  private relayAcked = 0;
  private relayEncoding = false;
  private relayEpoch = 0;
  private relayCost = 0;
  /** 中转的实际吞吐（字节每毫秒），由确认回来的快慢算出。0 是还不知道。 */
  private relayRate = 0;
  private relayAckAt = 0;
  private relayStep = { edge: 1280, at: 0, calm: 0 };
  /** 每像素多少字节，跟着画面内容学。 */
  private bytesPer = { still: 0.3, moving: 0.2 };
  private stillSeen = false;
  // 局部补丁也要给直连逐张计数，但不能让中转反复撤掉正在送的原画。
  private relayNo = 0;
  private relayAt = 0;
  private patchPending = false;
  private patchAfter = 0;
  /** 眼下这张已经送过多清楚的了。 */
  private relayed = { no: 0, edge: 0, full: false };
  /** 正在路上的那张大图，和它发之前手机上有多清楚：半路停下时退回去。 */
  private heavy?: { n: number; no: number; edge: number };
  private hotAt = -Infinity;
  private previewDue = false;
  /** 手机收得下小块：大图随时停得下来，不用为了操作少发。 */
  private parts = false;
  private readonly sentAt = new Map<number, { at: number; bytes: number }>();
  private lastRelayAt = 0;
  private lastDiffData: Uint8ClampedArray | null = null;

  private readonly diffCanvas = document.createElement("canvas");
  private readonly diffCtx: CanvasRenderingContext2D;
  private readonly jpegCanvas = document.createElement("canvas");
  private readonly jpegCtx: CanvasRenderingContext2D;

  constructor(bridge: SharkCaptureBridge) {
    this.bridge = bridge;
    this.diffCanvas.width = DIFF_W;
    this.diffCanvas.height = DIFF_H;
    this.diffCtx = this.diffCanvas.getContext("2d", { willReadFrequently: true })!;
    this.jpegCtx = this.jpegCanvas.getContext("2d")!;
    window.addEventListener("beforeunload", () => this.stopAll());
    bridge.onScreens?.(() => this.ws && void this.tellScreens(this.ws));
    window.addEventListener("online", () => this.retry());
    this.connect();
  }

  private send(msg: HostOut): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  /** 有哪几块屏幕。读不到多半是没给屏幕录制权限。 */
  private async tellScreens(ws: WebSocket): Promise<void> {
    try {
      this.displays = await this.bridge.sources();
    } catch (err) {
      this.displays = [];
      this.send({ t: "failed", why: err instanceof Error ? err.message : "sources-failed" });
    }
    if (this.ws === ws && ws.readyState === WebSocket.OPEN) this.send({ t: "ready", displays: this.displays });
  }

  private connect(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const ws = new WebSocket(this.bridge.url, this.bridge.protocols);
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    ws.onopen = async () => {
      this.reconnectDelay = 1000;
      await this.tellScreens(ws);
    };

    ws.onmessage = (ev) => {
      if (ws !== this.ws) return;
      if (ev.data instanceof ArrayBuffer) return this.frame(ev.data);
      if (typeof ev.data !== "string") return;
      let msg: HostIn;
      try {
        msg = JSON.parse(ev.data) as HostIn;
      } catch {
        return;
      }
      void this.handleMessage(msg);
    };

    ws.onclose = () => {
      if (this.ws === ws) {
        this.ws = null;
        this.stopAll();
        this.scheduleReconnect();
      }
    };

    ws.onerror = () => {
      // onclose 会紧接着清理并重连
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(5000, this.reconnectDelay * 2);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private async handleMessage(msg: HostIn): Promise<void> {
    switch (msg.t) {
      case "start":
        await this.startCapture(msg.display, msg.quality, msg.ice, msg.epoch, msg.still);
        break;
      case "fit":
        this.refit(msg.quality, msg.still);
        break;
      case "rtc":
        await this.handleRtc(msg.sdp, msg.ice);
        break;
      case "relay":
        if (!this.activeStream) this.waitingRelay = true;
        else this.startRelay();
        break;
      case "ack":
        if (typeof msg.n === "number" && msg.n > this.relayAcked && msg.n <= this.relaySent) {
          const sent = this.sentAt.get(msg.n);
          if (sent && !msg.cut) {
            const now = performance.now(), cost = Math.min(1500, now - sent.at);
            this.relayCost = this.relayCost ? .8 * this.relayCost + .2 * cost : cost;
            this.note("ship", now - sent.at);
            this.clock(sent, now, msg.lag ?? 0);
            if (this.heavy?.n === msg.n && this.heavy.no === this.relayNo)
              this.patchAfter = now + Math.max(1000, 2 * (now - sent.at));
          }
          if (msg.parts) this.parts = true;
          if (this.heavy && msg.n >= this.heavy.n) {
            if (msg.cut && this.relayed.no === this.heavy.no) this.relayed = { no: this.heavy.no, edge: this.heavy.edge, full: false };
            this.heavy = undefined;
          }
          for (const n of this.sentAt.keys()) if (n <= msg.n) this.sentAt.delete(n);
          this.relayAcked = msg.n;
          if (this.relayActive) this.scheduleRelayTick(0);
        }
        break;
      case "hot":
        this.hotAt = performance.now();
        this.previewDue = true;
        this.parts = msg.parts;
        break;
      case "again":
        if (!this.relayActive) break;
        this.relayed = { no: 0, edge: 0, full: false };
        this.lastDiffData = null;
        this.scheduleRelayTick(0);
        break;
      case "retry":
        this.retry();
        break;
      case "stop":
        this.stopAll();
        break;
    }
  }

  /** 系统的选屏要是一直不回话，不能跟着干等。晚到的那条流没人要了，得停掉，不然录屏的小点一直亮着。 */
  private pick(id: string): Promise<MediaStream> {
    return new Promise((resolve, reject) => {
      let late = false;
      const timer = window.setTimeout(() => { late = true; reject(new Error("stream-timeout")); }, STREAM_WAIT_MS);
      this.bridge.stream(id).then(stream => {
        if (late) stream.getTracks().forEach(t => t.stop());
        resolve(stream);
      }, reject).finally(() => clearTimeout(timer));
    });
  }

  private source(id: string, seq: number): Promise<MediaStream> {
    if (!this.epoch) return this.pick(id);
    this.native = document.createElement("canvas");
    // 权限不足或系统过旧时只用带光标的视频，绝不叠画第二个。
    return new Promise<MediaStream | undefined>(resolve => {
      const timer = window.setTimeout(() => this.frameReady?.(), 1600);
      this.frameReady = stream => {
        clearTimeout(timer);
        this.frameReady = undefined;
        if (!stream) this.native = undefined;
        resolve(stream);
      };
    }).then(stream => {
      if (seq !== this.sessionSeq) {
        stream?.getTracks().forEach(t => t.stop());
        throw new Error("stale");
      }
      return stream ?? this.pick(id);
    });
  }

  private frame(data: ArrayBuffer) {
    const canvas = this.native, head = new DataView(data);
    if (!canvas || data.byteLength < 9 || head.getUint32(0) !== this.epoch) return;
    const flags = head.getUint32(4), moving = flags >>> 31 === 1, tiled = (flags & 0x40000000) !== 0;
    if (tiled && data.byteLength < 20) return;
    const patch = tiled && head.getUint16(14) === 0;
    if (this.decoding >= 2) {
      // 忙不过来只留最新的。补一小块的离不开它那张整图，整图不能被它挤掉
      const last = this.waiting.at(-1);
      if (!patch) this.waiting = [];
      else if (last && new DataView(last).getUint32(4) & 0x40000000 && new DataView(last).getUint16(14) === 0) this.waiting.pop();
      this.waiting.push(data);
      return;
    }
    this.decoding++;
    const began = performance.now(), id = tiled ? head.getUint32(16) : 0;
    const ready = this.tiles(data, head, tiled).then(t => ({ ...t, took: performance.now() - began }));
    ready.catch(() => {});
    this.drawing = this.drawing.then(async () => {
      const { w, h, tiles, took } = await ready;
      this.note("paint", performance.now() - began);
      const drop = () => tiles.forEach(t => t.image.close());
      if (canvas !== this.native || (patch && (id !== this.pictureId || this.picture?.width !== w))) return drop();
      this.pace.decodeMs = .7 * this.pace.decodeMs + .3 * took;
      if (this.crisp && moving && !this.moving) this.rush();
      this.moving = moving;
      const size = encodable(w, h), first = this.frameReady;
      const resized = canvas.width !== size.w || canvas.height !== size.h;
      if (this.crisp) {
        // 先抬码率再换尺寸，新尺寸的第一张才不会照着旧码率编糊
        if (resized && !first) await this.applySender(size.w * size.h);
        if (canvas !== this.native) return drop();
      } else if (this.auto) this.tune(moving ? "smooth" : "sharp");
      if (resized) { canvas.width = size.w; canvas.height = size.h; }
      const sheet = this.picture = size.w === w && size.h === h ? canvas
        : this.picture && this.picture !== canvas ? this.picture : document.createElement("canvas");
      if (sheet.width !== w || sheet.height !== h) { sheet.width = w; sheet.height = h; }
      const ctx = sheet.getContext("2d")!;
      // 助手会把自上次整图以来变过的地方合成一个矩形，面积按解码后的实际像素算。
      const tiny = patch && !moving && tiles.length <= 4 &&
        tiles.reduce((area, t) => area + t.image.width * t.image.height, 0) <= w * h * .03;
      for (const t of tiles) ctx.drawImage(t.image, t.x, t.y);
      drop();
      if (sheet !== canvas) canvas.getContext("2d")!.drawImage(sheet, 0, 0, size.w, size.h);
      this.pictureId = id;
      this.pictureNo++;
      this.pictureAt = performance.now();
      this.patchPending = tiny && this.relayActive && this.pictureAt - this.hotAt >= HOT_MS;
      if (!this.patchPending) {
        this.relayNo = this.pictureNo;
        this.relayAt = this.pictureAt;
        this.patchAfter = 0;
      }
      this.seconds.frames++;
      if (first) {
        this.activeW = w;
        this.activeH = h;
        first(this.outlet(canvas));
      }
      this.emit();
      if (this.crisp) {
        if (moving) this.climb();
        else { this.settle(); this.refine(); }
        if (this.relayActive && !this.relayEncoding) this.scheduleRelayTick(0);
      }
    }).catch(() => {}).finally(() => {
      if (canvas !== this.native) return;
      this.decoding--;
      const next = this.waiting.shift();
      if (next) this.frame(next);
    });
  }

  /** 解开一张。分成几块的一起解，浏览器会摊到几个线程上。格式见 Frames.swift 的 pack。 */
  private async tiles(data: ArrayBuffer, head: DataView, tiled: boolean) {
    const decode = (from: number, n: number) => createImageBitmap(new Blob([new Uint8Array(data, from, n)], { type: "image/jpeg" }));
    if (!tiled) {
      const image = await decode(8, data.byteLength - 8);
      return { w: image.width, h: image.height, tiles: [{ x: 0, y: 0, image }] };
    }
    const count = head.getUint16(12);
    let at = 20 + count * 12;
    const tiles = await Promise.all(Array.from({ length: count }, async (_, i) => {
      const o = 20 + i * 12, n = head.getUint32(o + 8), from = at;
      at += n;
      return { x: head.getUint16(o), y: head.getUint16(o + 2), image: await decode(from, n) };
    }));
    return { w: head.getUint16(8), h: head.getUint16(10), tiles };
  }

  /**
   * captureStream 按屏幕刷新的节拍去取画布，两张图落在同一拍里就少一帧，赶上那种相位一秒只剩四十几帧。
   * 能自己放就画好一张放一张，也不用等下一拍。
   */
  private outlet(canvas: HTMLCanvasElement): MediaStream {
    if (!window.MediaStreamTrackGenerator) return canvas.captureStream(60);
    const track = new window.MediaStreamTrackGenerator({ kind: "video" });
    this.writer = track.writable.getWriter();
    return new MediaStream([track]);
  }
  /** 把画布上现在的样子送一帧。同一张再送一次，编码器就把它补得更清楚。 */
  private emit() {
    const canvas = this.native;
    if (!canvas?.width || !this.picture) return;
    if (this.writer) return void this.writer.write(new VideoFrame(canvas, { timestamp: performance.now() * 1000, alpha: "discard" })).catch(() => {});
    canvas.getContext("2d")!.drawImage(canvas, 0, 0, 2, 2, 0, 0, 2, 2);
  }

  private tune(quality: "smooth" | "sharp") {
    if (this.activeQuality === quality) return;
    this.activeQuality = quality;
    this.refresh = quality === "sharp";
    const track = this.activeStream?.getVideoTracks()[0];
    if (track) this.applyTrackHint(track,quality);
    const sender = this.sender;
    if (sender) void this.applySenderBitrate(sender, quality);
    if (this.refresh && this.relayActive) this.scheduleRelayTick(25);
    if (this.refresh && this.native) {
      // setParameters 异步生效，再送一次原图，避免最后一帧仍按运动时的码率编码。
      clearTimeout(this.resample);
      this.resample = window.setTimeout(() => { if (this.activeQuality === "sharp") this.emit(); },65);
    }
  }

  private get sender() {
    const track = this.activeStream?.getVideoTracks()[0];
    return this.pc?.getSenders().find(s => s.track === track);
  }

  // ---------- 用过 fit 的客户端 ----------

  /** 手机要的清晰度变了。采集、连接、画布都不动，助手会按新尺寸再送一张。 */
  private refit(quality: Quality, still: number): void {
    const first = !this.crisp;
    this.crisp = true;
    this.still = still;
    this.quality = quality;
    this.auto = quality === "auto";
    this.activeQuality = quality === "smooth" ? "smooth" : "sharp";
    const track = this.activeStream?.getVideoTracks()[0];
    if (first && track) this.applyTrackHint(track, "sharp");
    void this.applySender();
    if (first) void this.tuneAnswer();
    if (this.relayActive) this.scheduleRelayTick(0);
  }

  private async applySender(px?: number): Promise<void> {
    const sender = this.sender;
    if (sender) await this.applySenderBitrate(sender, this.moving || this.quality === "smooth" ? "smooth" : "sharp", px);
  }

  /** 停下来的那张多送几次。画质够了就不送，动起来也不送。 */
  private refine(n = 0, was = { frames: 0, qp: 0 }): void {
    clearTimeout(this.resample);
    if (this.relayActive) return;
    if (this.quality === "smooth" || n >= REFINE.times) return this.keep();
    const no = this.pictureNo;
    this.resample = window.setTimeout(async () => {
      const sender = this.sender;
      if (!sender || no !== this.pictureNo) return;
      let frames = 0, qp = 0;
      for (const r of (await sender.getStats()).values()) if (r.type === "outbound-rtp") { frames = r.framesEncoded ?? 0; qp = r.qpSum ?? 0; }
      if (no !== this.pictureNo || this.moving) return;
      if (n > 1 && frames > was.frames && (qp - was.qp) / (frames - was.frames) <= REFINE.enough) return this.keep();
      this.emit();
      // 网慢时编码器跳过了这一帧，不算送过
      this.refine(frames > was.frames ? n + 1 : n, { frames, qp });
      // 编码器常攥着一帧，等下一帧来了才吐出来。头一次重复紧跟着送，点一下就能少等几十毫秒
    }, n ? REFINE.gap : 16);
  }

  private keep(): void {
    clearTimeout(this.resample);
    const no = this.pictureNo;
    this.resample = window.setTimeout(() => {
      if (no !== this.pictureNo || this.moving || this.relayActive || !this.sender) return;
      this.emit();
      this.keep();
    }, KEEP_MS);
  }

  private rush(): void {
    this.rushing = true;
    clearTimeout(this.calmer);
    this.calmer = window.setTimeout(() => { this.rushing = false; if (this.moving) void this.applySender(); }, RUSH.ms);
  }

  /** 停下来了，下次动起来重新从 1280 走。 */
  private settle(): void {
    Object.assign(this.pace, { up: 0, frames: 0, at: 0 });
    this.setPace(1280);
  }
  private setPace(edge: number): void {
    // 中转一秒只发十来张，助手跟着少编，采集页也少解
    const gap = this.relayActive ? RELAY_INTERVAL_MS : 0;
    if ((this.pace.edge === edge && this.pace.gap === gap) || !this.epoch) return;
    Object.assign(this.pace, { edge, gap });
    this.send({ t: "pace", epoch: this.epoch, edge, gap });
  }

  /** 直连动着的时候：四分之一秒看一次，连着两次有余量才升一级，一吃紧就退，退了以后越等越久才再试。 */
  private climb(): void {
    const p = this.pace, now = performance.now();
    p.frames++;
    if (this.quality !== "auto" || this.relayActive || p.busy || now - p.at < 250) return;
    const sender = this.sender;
    if (!sender) return;
    p.busy = true;
    void sender.getStats().then(stats => {
      let encoded = 0, encodeMs = 0, room = 0;
      for (const r of stats.values()) {
        if (r.type === "outbound-rtp") { encoded = r.framesEncoded ?? 0; encodeMs = 1000 * (r.totalEncodeTime ?? 0); }
        if (r.type === "candidate-pair" && r.nominated) room = r.availableOutgoingBitrate ?? 0;
      }
      const sent = encoded - p.encoded, each = sent > 0 ? (encodeMs - p.encodeMs) / sent : 99, came = p.frames, fresh = p.at === 0;
      Object.assign(p, { encoded, encodeMs, frames: 0, at: now });
      if (fresh || !this.moving || came < 6) return;
      const i = STEPS.indexOf(p.edge), px = (e: number) => e * e * this.activeH / this.activeW;
      if (i > 0 && (room < bitsFor(px(p.edge), true) * .5 || each > 15 || p.decodeMs > 15 || sent < came * .75)) {
        p.up = 0;
        p.calm = now + p.wait;
        p.wait = Math.min(60_000, p.wait * 2);
        p.at = 0;
        return this.setPace(room < bitsFor(px(STEPS[i - 1]!), true) * .5 ? STEPS[0]! : STEPS[i - 1]!);
      }
      const next = STEPS[i + 1];
      if (!next || next > this.still || now < p.calm) return;
      const more = px(next) / px(p.edge);
      p.up = room > bitsFor(px(next), true) && each * more < 11 && p.decodeMs * more < 11 && sent >= came * .9 ? p.up + 1 : 0;
      if (p.up < 2) return;
      p.up = 0;
      // 换尺寸要重开编码器，头一段的数不作准
      p.at = 0;
      this.setPace(next);
    }).catch(() => {}).finally(() => { p.busy = false; });
  }

  /**
   * 浏览器自己的带宽估计从 0.3 Mbps 慢慢爬，停下来的头几秒都是糊的。应答里写上起点和上限，它连上就往高处探。
   * 起点压在 4 Mbps：真是慢网，也只多排几十毫秒。
   */
  private tuned(sdp: string): string {
    return sdp.replace(/(a=fmtp:\d+ [^\r\n]*packetization-mode=[^\r\n]*)/g, "$1;x-google-start-bitrate=4000;x-google-max-bitrate=90000");
  }
  /** 手机应答完才说自己用 fit：拿同一份应答在本机重走一遍，不用惊动对方。 */
  private async tuneAnswer(): Promise<void> {
    const pc = this.pc, answer = this.answer;
    if (!pc || !answer || answer.tuned || pc.signalingState !== "stable") return;
    answer.tuned = true;
    try {
      await pc.setLocalDescription(await pc.createOffer());
      await pc.setRemoteDescription({ type: "answer", sdp: this.tuned(answer.sdp) });
    } catch { /* 不成就慢慢爬，画面照样有 */ }
  }

  private captureFailed(why: string): void {
    // 失败消息在路上时可能已经重新开始了，后台要能认出旧轮次。
    this.send({ t: "failed", why, epoch: this.epoch });
    this.stopAll();
  }

  private async startCapture(
    displayId: string,
    quality: Quality,
    ice: { urls: string }[],
    epoch: number | undefined,
    still: number | undefined,
  ): Promise<void> {
    const seq = ++this.sessionSeq;
    this.stopRelay();
    this.closePeer();
    this.currentLink = null;
    this.ice = ice;
    this.tries = 0;
    this.wasDirect = this.answered = this.parts = false;
    this.count();
    this.frameReady?.();
    this.auto = quality === "auto";
    this.activeQuality = quality === "smooth" ? "smooth" : "sharp";
    this.quality = quality;
    this.crisp = still !== undefined;
    this.still = still ?? 1920;
    this.moving = false;
    // 新一轮的助手也从 1280 起步
    Object.assign(this.pace, { edge: 1280, gap: 0, up: 0, calm: 0, wait: 10_000, at: 0, frames: 0 });
    this.refresh = false;
    const legacy = !epoch && !this.epoch;
    this.epoch = epoch;
    const reuseStream = legacy &&
      this.activeStream !== null &&
      this.activeDisplay === displayId &&
      this.activeStream.getVideoTracks().some((t) => t.readyState === "live");

    if (!reuseStream) {
      this.stopStream();
      try {
        const stream = await this.source(displayId, seq);
        if (seq !== this.sessionSeq) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        this.activeStream = stream;
        this.activeDisplay = displayId;
        // 助手的画面从画布上取，不用再放一遍
        if (!this.native) {
          previewVideo.srcObject = stream;
          void previewVideo.play().catch(() => {});
        }

        const videoTrack = stream.getVideoTracks()[0];
        if (!videoTrack) {
          this.captureFailed("no-video-track");
          return;
        }
        videoTrack.onended = () => {
          if (this.activeStream === stream) {
            this.captureFailed("stream-ended");
          }
        };
      } catch (err) {
        if (seq === this.sessionSeq) {
          this.captureFailed(err instanceof Error ? err.message : "stream-failed");
        }
        return;
      }
    }

    const stream = this.activeStream;
    const videoTrack = stream?.getVideoTracks()[0];
    if (!stream || !videoTrack) return;

    this.applyTrackHint(videoTrack, this.crisp ? "sharp" : this.activeQuality);
    this.updateDimensions(videoTrack, displayId);

    if (this.auto && !this.native && previewVideo.requestVideoFrameCallback) {
      let last: Uint8ClampedArray | undefined;
      let sample = 0;
      const watch = (now: number) => {
        if (seq !== this.sessionSeq) return;
        this.monitor = previewVideo.requestVideoFrameCallback(watch);
        if (this.relayActive || now-sample < 60) return;
        sample = now;
        this.diffCtx.drawImage(previewVideo,0,0,DIFF_W,DIFF_H);
        const data = this.diffCtx.getImageData(0,0,DIFF_W,DIFF_H).data;
        if (last && this.hasFrameChanged(last,data)) {
          this.tune("smooth");
          clearTimeout(this.stillTimer);
          this.stillTimer = window.setTimeout(()=>this.tune("sharp"),125);
        }
        last = data;
      };
      this.monitor = previewVideo.requestVideoFrameCallback(watch);
    }
    if (this.waitingRelay) this.startRelay();
    try { await this.setupPeer(stream, videoTrack, this.activeQuality, ice, seq); }
    catch { if (seq === this.sessionSeq) this.startRelay(); }
  }

  private applyTrackHint(track: MediaStreamTrack, quality: "smooth" | "sharp"): void {
    try {
      // detail 偏清晰保文字，motion 偏流畅保帧率
      if ("contentHint" in track) {
        track.contentHint = quality === "sharp" ? "detail" : "motion";
      }
    } catch {
      // 部分环境不支持 contentHint
    }
  }

  private updateDimensions(track: MediaStreamTrack, displayId: string): void {
    // 助手的画面一会儿大一会儿小，报给手机的一直是第一张的尺寸
    if (this.native) return;
    const settings = track.getSettings();
    const meta = this.displays.find((d) => d.id === displayId);
    this.activeW = previewVideo.videoWidth || settings.width || meta?.w || 1280;
    this.activeH = previewVideo.videoHeight || settings.height || meta?.h || 800;
  }

  private async setupPeer(
    stream: MediaStream,
    videoTrack: MediaStreamTrack,
    quality: "smooth" | "sharp",
    ice: { urls: string }[],
    seq: number,
  ): Promise<void> {
    const pc = new RTCPeerConnection({ iceServers: ice });
    this.pc = pc;
    this.pcAt = performance.now();
    this.mine = new Finds();
    this.theirs = new Finds();
    this.pendingIce = [];

    const sender = pc.addTrack(videoTrack, stream);
    this.preferH264(pc, sender);
    await this.applySenderBitrate(sender, quality);
    if (seq !== this.sessionSeq || this.pc !== pc) return;

    const dc = pc.createDataChannel("input", { ordered: true });
    this.dc = dc;
    // 只给新手机启用编号和回音。探测走不重传的通道，免得短暂丢包后的重传堵住探测本身。
    const pulse = () => { if (this.dc === dc && dc.readyState === "open") dc.send("shoal:pulse"); };
    dc.onopen = pulse;
    if (this.epoch) {
      const motion = pc.createDataChannel("motion", { ordered: false, maxRetransmits: 0 });
      motion.onmessage = ev => {
        if (this.pc !== pc || typeof ev.data !== "string" || ev.data.length > 512) return;
        try {
          if (/^shoal:ping:\d{1,16}$/.test(ev.data)) return motion.send(ev.data);
          const e = JSON.parse(ev.data) as InputMsg;
          if (e.k === "point" || e.k === "drag") this.send({t:"input", e});
        } catch { /* 丢弃损坏的移动 */ }
      };
    }
    dc.onmessage = (ev) => {
      if (typeof ev.data !== "string" || this.pc !== pc || this.dc !== dc) return;
      if (ev.data === "shoal:frame-ready") {
        // iOS 在主线程安装接收回调，可能错过开通时的通知。首帧回执说明此时已经能收。
        pulse();
        handleConnected();
        return;
      }
      try {
        if (/^shoal:ping:\d{1,16}$/.test(ev.data)) return dc.send(ev.data);
        const msg = JSON.parse(ev.data);
        if (msg.t === "input" && Number.isSafeInteger(msg.id)) {
          if (this.currentLink !== "direct" || this.ws?.readyState !== WebSocket.OPEN) return;
          this.send({ t: "input", e: msg.e, id: msg.id, epoch: msg.epoch });
          if (msg.epoch === undefined) dc.send("shoal:ack:" + msg.id);
        } else this.send({ t: "input", e: msg });
      } catch {
        // 忽略非法输入帧
      }
    };

    pc.onicecandidate = (ev) => {
      if (this.pc !== pc || !ev.candidate) return;
      this.mine.add(ev.candidate.candidate ?? "");
      this.send({ t: "rtc", ice: ev.candidate.toJSON() });
    };

    const handleConnected = () => {
      if (this.pc !== pc) return;
      // 数据通道收到的首帧回执先于状态事件时，也只能消费一次。
      // 已经切到中转后如果直连又通了，停掉截图并切回直连
      if (this.relayActive) {
        this.stopRelay();
        // 助手还按中转的节奏一秒给十来张
        this.setPace(1280);
      }
      if (this.currentLink !== "direct") {
        this.currentLink = "direct";
        this.wasDirect = true;
        void this.arrived(pc);
        this.updateDimensions(videoTrack, this.activeDisplay);
        // 刚开始时可能还不知道真实尺寸，连上了再按真的算一次
        void (this.crisp ? this.applySender() : this.applySenderBitrate(sender, this.activeQuality));
        this.sendLook("direct");
        if (this.crisp && this.native && !this.moving) this.refine();
      }
    };

    // 对端收到视频首帧才报告可切换，期间 JPEG 仍可操作。
    // 助手只在画面变了时给图：连上时屏幕要是没动，就得自己重画，不然对方一直等不到首帧。
    let nudges = 0;
    let nudging: number | undefined;
    const nudge = () => {
      clearTimeout(nudging);
      if (this.pc !== pc || !this.native || this.currentLink === "direct" || nudges++ >= 40) return;
      if (!this.moving) this.emit();
      nudging = window.setTimeout(nudge, 100);
    };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      // 断了又好了的也要推一把：画面没变就没有新的一帧，手机等不到就不肯切回来
      if (pc.connectionState === "connected") { nudges = 0; nudge(); }
      else if (pc.connectionState === "failed" && this.relayActive) this.seek();
    };
    dc.onclose = () => { if (this.pc === pc && this.relayActive) this.seek(); };

    try {
      const offer = await pc.createOffer();
      if (seq !== this.sessionSeq || this.pc !== pc) return;
      await pc.setLocalDescription(offer);
      if (seq !== this.sessionSeq || this.pc !== pc) return;
      if (offer.sdp) {
        this.send({ t: "rtc", sdp: { type: "offer", sdp: offer.sdp } });
      }
    } catch {
      if (seq === this.sessionSeq) this.startRelay();
    }
  }

  private preferH264(pc: RTCPeerConnection, sender: RTCRtpSender): void {
    try {
      const caps = RTCRtpSender.getCapabilities?.("video");
      if (!caps || !caps.codecs.length) return;
      const h264 = caps.codecs.filter((c) => c.mimeType.toLowerCase() === "video/h264");
      if (!h264.length) return;
      const rest = caps.codecs.filter((c) => c.mimeType.toLowerCase() !== "video/h264");
      const transceiver = pc.getTransceivers().find((t) => t.sender === sender);
      transceiver?.setCodecPreferences?.([...h264, ...rest]);
    } catch {
      // 浏览器不支持编解码器偏好设置时保持默认
    }
  }

  private async applySenderBitrate(sender: RTCRtpSender, quality: "smooth" | "sharp", px?: number): Promise<void> {
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      const enc = params.encodings[0]!, w = this.native?.width ?? this.activeW, h = this.native?.height ?? this.activeH;
      // 手机用不上整块视网膜屏的像素，照发只会让编码、传输、解码都变慢。助手的画面来时已经缩好了
      const edge = quality === "smooth" ? 1280 : this.crisp ? this.still : 1920;
      enc.scaleResolutionDownBy = this.native ? 1 : evenScale(w, h, edge);
      if (this.crisp) {
        const size = px ?? w * h / enc.scaleResolutionDownBy ** 2;
        const bits = bitsFor(size, quality === "smooth");
        enc.maxBitrate = this.quality === "smooth" ? THRIFTY : quality === "smooth" && this.rushing ? Math.max(RUSH.bits, bits) : bits;
        // 硬件编码一秒最多约两百万个宏块
        enc.maxFramerate = Math.min(60, Math.floor(2_000_000 * 256 / size));
      } else {
        enc.maxBitrate = quality === "sharp" ? 8_000_000 : 4_000_000;
        enc.maxFramerate = quality === "sharp" ? 30 : 60;
      }
      params.degradationPreference =
        quality === "sharp" ? "maintain-resolution" : "maintain-framerate";
      await sender.setParameters(params);
    } catch {
      // 忽略个别平台不支持的参数
    }
  }

  private async handleRtc(
    sdp?: { type: "offer" | "answer"; sdp: string },
    ice?: unknown,
  ): Promise<void> {
    const pc = this.pc;
    if (!pc) return;
    const found = (ice as RTCIceCandidateInit | null | undefined)?.candidate;
    if (found) this.theirs.add(found);
    for (const line of sdp?.sdp.match(/^a=candidate:.*$/gm) ?? []) this.theirs.add(line);
    try {
      if (sdp) {
        if (!this.answered && this.relayActive && this.seekTimer === undefined) this.seek();
        this.answered = true;
        this.answer = { sdp: sdp.sdp, tuned: this.crisp };
        await pc.setRemoteDescription({ type: sdp.type, sdp: this.crisp ? this.tuned(sdp.sdp) : sdp.sdp });
        if (this.pc !== pc) return;
        const queued = this.pendingIce.splice(0);
        for (const cand of queued) {
          await pc.addIceCandidate(cand);
        }
      }
      if (ice) {
        const cand = ice as RTCIceCandidateInit;
        if (pc.remoteDescription) {
          await pc.addIceCandidate(cand);
        } else {
          this.pendingIce.push(cand);
        }
      }
    } catch {
      // 信令竞态或过期 candidate 忽略即可
    }
  }

  private sendLook(link: "direct" | "relay") {
    this.send({
      t: "look", display: this.activeDisplay, w: this.activeW, h: this.activeH, link,
      ...(this.epoch ? { epoch: this.epoch, local: !!this.native } : {}),
    });
  }

  private startRelay(): void {
    if (!this.activeStream) return;
    this.waitingRelay = false;
    const videoTrack = this.activeStream.getVideoTracks()[0];
    if (videoTrack) this.updateDimensions(videoTrack, this.activeDisplay);

    if (!this.relayActive) {
      this.relayActive = true;
      this.relayEpoch++;
      this.relayNo = this.pictureNo;
      this.relayAt = this.pictureAt;
      this.patchPending = false;
      this.patchAfter = 0;
      this.sentAt.clear(); this.relayCost = this.relayRate = 0;
      this.relayed = { no: 0, edge: 0, full: false };
      this.relayStep = { edge: 1280, at: 0, calm: 0 };
      this.relaySent = 0;
      this.relayAcked = 0;
      this.lastDiffData = null;
      this.lastRelayAt = 0;
    }

    if (this.currentLink !== "relay") {
      this.currentLink = "relay";
      this.sendLook("relay");
      this.tellRelay();
    }
    this.scheduleRelayTick(0);
    if (this.seekTimer === undefined) this.seek();
  }

  // ---------- 走着中转，自己找回直连 ----------

  /** 排下一次。旧的手机一断就把它那头拆了，只有电脑重新发起才回得去；每次都用新的一对，两头新旧都认。 */
  private seek(): void {
    clearTimeout(this.seekTimer);
    this.seekTimer = undefined;
    if (!this.relayActive || !this.activeStream) return;
    // 上一轮的应答可能一直没到，不能靠收到应答才能排下一次。
    const pc = this.pc, open = this.dc?.readyState === "open", age = performance.now() - this.pcAt;
    let wait = SEEK[Math.min(this.tries, SEEK.length - 1)]!;
    if (pc && (pc.connectionState === "new" || pc.connectionState === "connecting")) wait = Math.max(wait, PUNCH_MS - age);
    else if (open && pc?.connectionState !== "failed") wait = Math.max(wait, HEAL_MS);
    this.seekTimer = window.setTimeout(() => { this.seekTimer = undefined; void this.redial(); }, wait);
  }
  private async redial(): Promise<void> {
    const stream = this.activeStream, track = stream?.getVideoTracks()[0];
    if (!this.relayActive || !stream) return;
    if (!track) return this.seek();
    // 先说上一次成什么样了，两边各找到哪几种地址这时才齐
    if (this.tries) this.tellRelay();
    this.tries++;
    this.closePeer();
    const seq = this.sessionSeq;
    // 创建 offer 本身也可能等不到结果。新的一对已经建好就先计时，切回直连会取消。
    const ready = this.setupPeer(stream, track, this.activeQuality, this.ice, seq);
    this.seek();
    try { await ready; } catch { /* 这次没起来，等下一轮 */ }
  }
  /** 换了网络：前面等得再久也不算，马上试。 */
  private retry(): void {
    if (!this.relayActive || performance.now() - this.pcAt < 1500) return;
    this.tries = 0;
    clearTimeout(this.seekTimer);
    this.seekTimer = undefined;
    void this.redial();
  }
  private tellRelay(): void {
    const state = this.pc?.connectionState;
    const why: RouteWhy = this.wasDirect && this.tries < 3 ? "lost" : this.tries || state === "failed" ? "failed" : "slow";
    // 两边从外面看是同一个地址：多半在同一个 Wi‑Fi 里
    const same = [...this.mine.outside].some(a => this.theirs.outside.has(a));
    this.same ||= same;
    this.tellRoute({ link: "relay", why, ...(this.same && { same: true as const }) });
  }
  private same = false;
  private answered = false;
  private tellRoute(route: Route): void {
    this.send({ t: "route", route, mine: this.mine.text, theirs: this.theirs.text, tries: this.tries });
  }
  /** 直连接上了：看看是哪一对地址通的。 */
  private async arrived(pc: RTCPeerConnection): Promise<void> {
    let pair = "";
    try {
      const stats = await pc.getStats();
      for (const r of stats.values()) if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded")
        pair = `${stats.get(r.localCandidateId)?.candidateType}/${stats.get(r.remoteCandidateId)?.candidateType}`;
    } catch { /* 只是少写几个字 */ }
    if (this.pc !== pc || this.currentLink !== "direct") return;
    this.tellRoute({ link: "direct", ...(/^[a-z]+\/[a-z]+$/.test(pair) && !pair.includes("undefined") && { pair }) });
    this.tries = 0;
  }

  // ---------- 每分钟说一声各段花了多久 ----------

  private note(what: string, ms: number): void {
    const list = this.seconds.ms[what] ??= [];
    if (list.length < 4000) list.push(ms);
  }
  private count(): void {
    if (this.minuteTimer !== undefined) return;
    this.seconds.at = performance.now();
    this.minuteTimer = window.setInterval(() => {
      if (this.currentLink === "direct") void this.sample();
      if (performance.now() - this.seconds.at >= 60_000) this.report();
    }, 5000);
  }
  /** 直连的几段浏览器自己记着，五秒看一次。 */
  private async sample(): Promise<void> {
    const pc = this.pc, s = this.seconds;
    try {
      for (const r of (await pc!.getStats()).values()) {
        if (r.type === "candidate-pair" && r.nominated && r.currentRoundTripTime) this.note("rtt", r.currentRoundTripTime * 1000);
        if (r.type !== "outbound-rtp") continue;
        const encoded = r.framesEncoded ?? 0, encodeMs = 1000 * (r.totalEncodeTime ?? 0), sent = r.packetsSent ?? 0, sendMs = 1000 * (r.totalPacketSendDelay ?? 0);
        if (encoded > s.encoded && s.encoded) this.note("encode", (encodeMs - s.encodeMs) / (encoded - s.encoded));
        if (sent > s.sent && s.sent) this.note("queue", (sendMs - s.sendMs) / (sent - s.sent));
        Object.assign(s, { encoded, encodeMs, sent, sendMs });
      }
    } catch { /* 正好断了 */ }
  }
  private report(): void {
    const s = this.seconds, ms: Record<string, [number, number]> = {};
    for (const [k, list] of Object.entries(s.ms)) { const p = spread(list); if (p) ms[k] = p; }
    if (this.currentLink) this.send({ t: "stats", link: this.currentLink, frames: s.frames, ms });
    this.seconds = { at: performance.now(), frames: 0, ms: {}, encoded: 0, encodeMs: 0, sent: 0, sendMs: 0 };
  }

  private scheduleRelayTick(delayMs: number): void {
    if (!this.relayActive) return;
    if (this.relayTimer !== null) {
      window.clearTimeout(this.relayTimer);
    }
    this.relayTimer = window.setTimeout(() => {
      this.relayTimer = null;
      this.captureRelayFrame();
    }, delayMs);
  }

  private captureRelayFrame(): void {
    if (!this.relayActive || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.crisp && this.native) return this.relayNative();

    const now = performance.now();
    const wait = RELAY_INTERVAL_MS - (now - this.lastRelayAt);
    if (wait > 2) {
      this.scheduleRelayTick(wait);
      return;
    }

    // 在途帧不超过 2 张，收到 ack 才继续
    if (this.relayEncoding || this.relaySent - this.relayAcked >= MAX_IN_FLIGHT) {
      this.scheduleRelayTick(RELAY_INTERVAL_MS);
      return;
    }

    const source = this.picture ?? previewVideo;
    const vw = this.picture?.width ?? previewVideo.videoWidth;
    const vh = this.picture?.height ?? previewVideo.videoHeight;
    if (vw <= 0 || vh <= 0 || (!this.native && previewVideo.readyState < 2)) {
      this.scheduleRelayTick(50);
      return;
    }

    // 缩到 64×36 做帧差，画面没变就不发
    this.diffCtx.drawImage(source, 0, 0, DIFF_W, DIFF_H);
    const curDiff = this.diffCtx.getImageData(0, 0, DIFF_W, DIFF_H).data;
    const changed = !this.lastDiffData || this.hasFrameChanged(this.lastDiffData,curDiff);
    if (this.auto && !this.native && changed) {
      this.tune("smooth");
      clearTimeout(this.stillTimer);
      this.stillTimer = window.setTimeout(() => this.tune("sharp"), 125);
    }
    if (!this.refresh && now - this.lastRelayAt < 1800 && !changed) {
      this.scheduleRelayTick(RELAY_INTERVAL_MS);
      return;
    }

    // 用采集到确认的往返耗时降档，静止桌面也定期补一帧，避免漏掉小幅变化。
    const slow = this.relayCost > 350, sharp = this.activeQuality === "sharp";
    const maxEdge = slow ? (sharp ? 1200 : 820) : (sharp ? 1600 : 1100);
    const scale = Math.min(1, maxEdge / Math.max(vw, vh));
    const tw = Math.max(2, Math.round(vw * scale));
    const th = Math.max(2, Math.round(vh * scale));
    this.shrink(source, tw, th);

    this.refresh = false;
    this.relayEncoding = true;
    const epoch = this.relayEpoch;
    this.lastRelayAt = now;
    const diffCopy = new Uint8ClampedArray(curDiff);

    this.jpegCanvas.toBlob(
      async (blob) => {
        if (epoch !== this.relayEpoch) return;
        try {
          if (!this.relayActive || !blob || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
          const buf = await blob.arrayBuffer();
          if (!this.relayActive || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
          if (epoch !== this.relayEpoch || this.ws.bufferedAmount > 512 * 1024) return;
          this.ws.send(buf);
          this.lastDiffData = diffCopy;
          this.sentAt.set(++this.relaySent, { at: now, bytes: buf.byteLength });
        } catch {
          // 编码或发送失败时等待下一次 tick
        } finally {
          if (epoch === this.relayEpoch && this.relayActive) {
            this.relayEncoding = false;
            const elapsed = performance.now() - this.lastRelayAt;
            this.scheduleRelayTick(Math.max(0, RELAY_INTERVAL_MS - elapsed));
          }
        }
      },
      "image/jpeg",
      this.auto && sharp ? 0.9 : slow ? 0.48 : 0.6,
    );
  }

  private shrink(source: CanvasImageSource, w: number, h: number): void {
    if (this.jpegCanvas.width !== w || this.jpegCanvas.height !== h) {
      this.jpegCanvas.width = w;
      this.jpegCanvas.height = h;
    }
    this.jpegCtx.imageSmoothingQuality = "high";
    this.jpegCtx.drawImage(source, 0, 0, w, h);
  }

  /** 收到确认：算这一张实际走了多快。前一张还占着路的，从前一张到手时算起。 */
  private clock(sent: { at: number; bytes: number }, now: number, lag: number): void {
    const queued = this.relayAckAt > sent.at, took = now - (queued ? this.relayAckAt : Math.min(now - 4, sent.at + lag));
    this.relayAckAt = now;
    // 两张的确认挨着到，说明不了快慢
    if (took < 4) return;
    const rate = sent.bytes / took, was = this.relayRate;
    // 走了十分之一秒以上的才算得准。短的里头多半是解码和等待，只会把网算慢：信它快，慢了只慢慢跟
    if (!was) this.relayRate = rate;
    else if (took > 100) this.relayRate = .4 * was + .6 * rate;
    else this.relayRate = rate > was ? .7 * was + .3 * rate : .97 * was + .03 * rate;
  }

  /** 动的时候中转发多大：一张要在下一张来之前走完，不然越排越长，点一下要等半天。 */
  private relayEdge(w: number, h: number, now: number): number {
    if (this.quality === "smooth") return this.relayRate && this.relayCost > 350 ? 820 : 1100;
    const top = Math.min(this.still, 1920), s = this.relayStep, i = RELAY_STEPS.indexOf(s.edge);
    const cost = (e: number) => e * e * Math.min(w, h) / Math.max(w, h) * this.bytesPer.moving / (this.relayRate || 4000);
    if (cost(s.edge) > 95 && i > 0) {
      s.edge = RELAY_STEPS.findLast(e => e < s.edge && cost(e) <= 80) ?? RELAY_STEPS[0]!;
      s.calm = now + 3000;
      s.at = now;
    } else {
      const next = RELAY_STEPS[i + 1];
      if (!next || next > top || now < s.calm || cost(next) > 78) s.at = now;
      else if (now - s.at > 800) { s.edge = next; s.at = now; }
    }
    this.setPace(Math.max(1280, s.edge));
    return s.edge;
  }

  /**
   * 新客户端的中转。助手只在画面变了时才给图，所以不比对也不定时重发。
   * 动的时候按吞吐挑尺寸；停下来先有一张能看的，再补原画。原画占着路，手机这时点一下就得等它走完，
   * 所以近处的网才马上补，慢网等画面停稳了再补，而且只补很快走得完的那么大。
   */
  private relayNative(): void {
    const pic = this.picture, now = performance.now();
    if (!pic || this.relayEncoding) return;
    const busy = this.relaySent - this.relayAcked, rate = this.relayRate, no = this.relayNo;
    const w = pic.width, h = pic.height, long = Math.max(w, h), area = (e: number) => e * e * Math.min(w, h) / long;
    const done = this.relayed.no === no ? this.relayed : { no, edge: 0, full: false };
    // 路上那张大图说的已经是旧画面：没送完的不送了，名额让出来
    if (this.heavy && this.heavy.no !== no && this.parts) { this.heavy = undefined; this.send({ t: "cut" }); }
    const since = now - this.hotAt, hot = since < HOT_MS;
    // 即使带宽充足，全幅 JPEG 编解码也会多用几十毫秒。先让人看到反馈，停稳再补原画。
    if (hot && this.previewDue && !done.edge && this.pictureAt >= this.hotAt && this.quality !== "sharp" && busy < MAX_IN_FLIGHT) {
      this.previewDue = false;
      const narrow = !rate || area(960) * this.bytesPer.moving > rate * HOT_COST;
      return this.relayShot(Math.min(long, narrow ? 680 : 960), narrow ? .42 : .55, false);
    }
    // 助手已经按间隔给图，这里只挡住挨得太近的
    const wait = RELAY_INTERVAL_MS * .7 - (now - this.lastRelayAt);
    const small = this.moving || this.quality === "smooth";
    const brisk = (edge: number) => !hot || !rate ? edge
      : RELAY_STEPS.findLast(e => e <= edge && area(e) * this.bytesPer.moving / rate <= HOT_COST) ?? RELAY_STEPS[0]!;
    // 最小的一档也要走很久：先糊一点，紧跟着就补
    const fast = hot && rate && area(RELAY_STEPS[0]!) * this.bytesPer.moving / rate > 2 * HOT_COST ? .4 : .6;
    if (small && this.quality !== "sharp") {
      if (done.edge || busy >= MAX_IN_FLIGHT) return;
      if (wait > 2) return this.scheduleRelayTick(wait);
      const edge = Math.min(long, brisk(this.relayEdge(w, h, now)));
      return this.relayShot(edge, edge <= 820 ? .48 : fast, false);
    }
    const top = Math.min(this.still, long), cost = (e: number, per = this.bytesPer.still) => area(e) * per / rate;
    if (small) {
      // 清晰档动的时候也是原来的像素，网慢就少发几张
      if (done.edge || busy >= (rate && cost(top, this.bytesPer.moving) < 200 ? MAX_IN_FLIGHT : 1)) return;
      if (wait > 2) return this.scheduleRelayTick(wait);
      return this.relayShot(top, .6, false);
    }
    if (done.full) {
      if (!this.patchPending || busy) return;
      if (now < this.patchAfter) return this.scheduleRelayTick(this.patchAfter - now);
      // 保持已经送到的尺寸。慢网靠两次补图之间的空闲让路。
      return this.relayShot(done.edge, .85, true, Infinity);
    }
    // 整张原画最多占路多久。停不下来的只能少占：人这时点一下，得等它走完
    const room = this.parts ? 900 : 500;
    // 刚滚完的，手机上那张小图还新着，不用再补一张小的，路全留给原画。刚动过手的先要快，再要清楚
    const quick = rate > 0 && !hot && (cost(top) < 350 || (cost(top) <= room && now - this.lastRelayAt < 300));
    if (!done.edge && !quick) {
      if (busy >= MAX_IN_FLIGHT) return;
      return this.relayShot(Math.min(top, brisk(this.relayEdge(w, h, now))), fast, false);
    }
    if (!rate) return;
    const calm = this.parts ? CALM.parts : CALM.whole;
    if (since < calm && !quick) return this.scheduleRelayTick(calm - since + 5);
    // 走得快的不用等前一张的确认，省一个来回
    if (busy >= (cost(top) <= room ? MAX_IN_FLIGHT : 1)) return;
    if (cost(top) <= room) return this.relayShot(top, .85, true, room);
    // 整张走不完：停稳了先补一张小点的，再停两秒多，补一张大点的
    const idle = now - this.relayAt, late = idle >= 2500, most = this.parts ? (late ? 1000 : 500) : late ? 500 : 350;
    if (idle < 400) return this.scheduleRelayTick(405 - idle);
    const edge = Math.min(top, Math.floor(Math.sqrt(most * rate / this.bytesPer.still * long / Math.min(w, h)) / 2) * 2);
    // 头几张太小，网速和压缩后多大都算不准。补过这张再照新的数看一次，补不动了才算完。
    if (edge > done.edge * 1.15) return this.relayShot(edge, .85, edge >= top, most);
    if (late) {
      this.relayed = { ...done, full: true };
      if (this.patchPending) this.scheduleRelayTick(0);
    }
    else this.scheduleRelayTick(2505 - idle);
  }

  /** 截一张发出去。most 是最多许它占路多少毫秒，超了就缩一次再编。 */
  private relayShot(edge: number, quality: number, full: boolean, most?: number, again = false): void {
    const pic = this.picture!, no = this.relayNo, frame = this.pictureNo, epoch = this.relayEpoch;
    const k = Math.min(1, edge / Math.max(pic.width, pic.height));
    const w = Math.max(2, Math.round(pic.width * k)), h = Math.max(2, Math.round(pic.height * k));
    this.shrink(pic, w, h);
    this.relayEncoding = true;
    const now = performance.now(), before = this.relayed.no === no ? this.relayed.edge : 0;
    if (!again) this.lastRelayAt = now;
    this.jpegCanvas.toBlob(async blob => {
      if (epoch !== this.relayEpoch) return;
      const buf = blob && await blob.arrayBuffer().catch(() => undefined);
      if (epoch !== this.relayEpoch) return;
      this.relayEncoding = false;
      if (!buf || !this.ws || this.ws.readyState !== WebSocket.OPEN) return this.scheduleRelayTick(RELAY_INTERVAL_MS);
      const per = buf.byteLength / (w * h);
      if (quality > .8) { this.bytesPer.still = per; this.stillSeen = true; }
      else {
        this.bytesPer.moving = .5 * this.bytesPer.moving + .5 * per;
        // 还没补过原画，先照同一画面的小图估，省得空白多的画面被当成走不动。
        if (!this.stillSeen) this.bytesPer.still = Math.min(.3, 2.5 * per);
      }
      // 编的这会儿画面又变了：大图不发了，路让给新的
      if (most !== undefined && no !== this.relayNo) return this.scheduleRelayTick(0);
      const big = buf.byteLength / RELAY_MOST, slow = most && this.relayRate ? buf.byteLength / this.relayRate / most / 1.15 : 0, over = Math.max(big, slow);
      // 因为太慢缩小的不算补完，等这张走完再看。大到装不下的，缩多少次都一样。
      const last = full && big >= slow;
      if (over > 1 && before && edge <= before && quality > .4)
        return this.relayShot(before, quality - .1, last, most, true);
      if (over > 1) return this.relayShot(Math.floor(edge * Math.sqrt(.95 / over)), quality, last, most, true);
      this.ws.send(buf);
      this.sentAt.set(++this.relaySent, { at: performance.now(), bytes: buf.byteLength });
      this.note("encode", performance.now() - now);
      if (most !== undefined) this.heavy = { n: this.relaySent, no, edge: before };
      if (no === this.relayNo) {
        this.relayed = { no, edge, full };
        this.patchPending = frame !== this.pictureNo;
      }
      this.scheduleRelayTick(0);
    }, "image/jpeg", quality);
  }

  private hasFrameChanged(prev: Uint8ClampedArray, next: Uint8ClampedArray): boolean {
    for (let i = 0; i < prev.length; i += 4) {
      if (
        Math.abs(prev[i]! - next[i]!) > DIFF_THRESHOLD ||
        Math.abs(prev[i + 1]! - next[i + 1]!) > DIFF_THRESHOLD ||
        Math.abs(prev[i + 2]! - next[i + 2]!) > DIFF_THRESHOLD
      ) {
        return true;
      }
    }
    return false;
  }

  private stopRelay(): void {
    this.waitingRelay = false;
    clearTimeout(this.seekTimer);
    this.seekTimer = undefined;
    this.heavy = undefined;
    this.relayEpoch++; this.sentAt.clear();
    this.relayActive = false;
    if (this.relayTimer !== null) {
      window.clearTimeout(this.relayTimer);
      this.relayTimer = null;
    }
    this.relaySent = 0;
    this.relayAcked = 0;
    this.relayEncoding = false;
    this.lastDiffData = null;
  }

  private closePeer(): void {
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
    this.answer = undefined;
  }

  private stopStream(): void {
    this.frameReady?.();
    this.native = undefined;
    this.picture = undefined;
    this.writer = undefined;
    this.pictureId = 0;
    this.decoding = 0;
    this.drawing = Promise.resolve();
    clearTimeout(this.resample);
    clearTimeout(this.calmer);
    this.rushing = this.moving = false;
    if (this.monitor !== undefined) previewVideo.cancelVideoFrameCallback(this.monitor);
    this.monitor = undefined;
    this.waiting = [];
    clearTimeout(this.stillTimer);
    if (this.activeStream) {
      for (const track of this.activeStream.getTracks()) {
        try {
          track.stop();
        } catch {}
      }
      this.activeStream = null;
    }
    this.activeDisplay = "";
    previewVideo.srcObject = null;
  }

  private stopAll(): void {
    this.sessionSeq++;
    clearInterval(this.minuteTimer);
    this.minuteTimer = undefined;
    if (performance.now() - this.seconds.at > 10_000) this.report();
    this.same = false;
    this.stopRelay();
    this.closePeer();
    this.stopStream();
    this.currentLink = null;
  }
}

const bridge = resolveBridge();
if (bridge) {
  new CaptureHost(bridge);
}
