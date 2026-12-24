import type { ToCapture as HostIn, FromCapture as HostOut, Control as InputMsg, Quality } from "../../product/phone";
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

declare global {
  interface Window {
    sharkCapture?: SharkCaptureBridge;
  }
}

const MAX_IN_FLIGHT = 2;
const RELAY_INTERVAL_MS = 84; // 最多每秒 12 帧
const DIFF_W = 64;
const DIFF_H = 36;
const DIFF_THRESHOLD = 2;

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

class CaptureHost {
  private readonly bridge: SharkCaptureBridge;
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private reconnectDelay = 1000;

  private displays: Display[] = [];
  private activeStream: MediaStream | null = null;
  private activeDisplay = "";
  private epoch?: number;
  private native?: HTMLCanvasElement;
  private frameReady?: (stream?: MediaStream) => void;
  private cropped = false;
  private cropFrame?: Uint8Array;
  private relayedFrame?: Uint8Array;
  private decoding = false;
  private latest?: ArrayBuffer;
  private auto = false;
  private refresh = false;
  private stillTimer?: number;
  private resample?: number;
  private monitor?: number;
  private activeQuality: "smooth" | "sharp" = "sharp";
  private activeW = 0;
  private activeH = 0;

  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private currentLink: "direct" | "relay" | null = null;
  private sessionSeq = 0;

  // 中转模式状态
  private relayActive = false;
  private waitingRelay = false;
  private relayTimer: number | null = null;
  private relaySent = 0;
  private relayAcked = 0;
  private relayEncoding = false;
  private relayEpoch = 0;
  private relayCost = 0;
  private readonly sentAt = new Map<number, number>();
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
        await this.startCapture(msg.display, msg.quality, msg.ice, msg.epoch, msg.crop !== undefined);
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
          const at = this.sentAt.get(msg.n);
          if (at !== undefined) {
            const cost = Math.min(1500, performance.now() - at);
            this.relayCost = this.relayCost ? .8 * this.relayCost + .2 * cost : cost;
          }
          for (const n of this.sentAt.keys()) if (n <= msg.n) this.sentAt.delete(n);
          this.relayAcked = msg.n;
          if (this.relayActive) this.scheduleRelayTick(0);
        }
        break;
      case "stop":
        this.stopAll();
        break;
    }
  }

  private source(id: string, seq: number): Promise<MediaStream> {
    if (!this.epoch) {
      if (this.cropped) throw new Error("crop");
      return this.bridge.stream(id);
    }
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
      if (seq !== this.sessionSeq) throw new Error("stale");
      if (this.cropped && !stream) throw new Error("crop");
      return stream ?? this.bridge.stream(id);
    });
  }

  private frame(data: ArrayBuffer) {
    const canvas = this.native;
    if (!canvas || data.byteLength < 9 || new DataView(data).getUint32(0) !== this.epoch) return;
    if (this.decoding) { this.latest = data; return; }
    this.decoding = true;
    void createImageBitmap(new Blob([data.slice(8)], {type:"image/jpeg"})).then(bitmap => {
      try {
        if (canvas !== this.native) return;
        const resized = this.cropped && (canvas.width !== bitmap.width || canvas.height !== bitmap.height);
        if (this.frameReady || resized) {
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
        }
        const sharp = Math.max(bitmap.width,bitmap.height) > 1280;
        if (this.auto && !this.cropped) this.tune(sharp ? "sharp" : "smooth");
        canvas.getContext("2d")!.drawImage(bitmap,0,0,canvas.width,canvas.height);
        if (this.cropped) {
          this.cropFrame = new Uint8Array(data, 8);
          // 只挪窗口也可能改变屏内可见宽高。
          if (resized && this.currentLink) {
            this.activeW = canvas.width;
            this.activeH = canvas.height;
            this.sendLook(this.currentLink);
          }
        }
        if (this.frameReady) {
          const stream = canvas.captureStream(60);
          this.frameReady(stream);
        }
      } finally { bitmap.close(); }
    }).catch(() => {}).finally(() => {
      if (canvas !== this.native) return;
      this.decoding = false;
      const next = this.latest;
      this.latest = undefined;
      if (next) this.frame(next);
    });
  }

  private tune(quality: "smooth" | "sharp") {
    if (this.activeQuality === quality) return;
    this.activeQuality = quality;
    this.refresh = quality === "sharp";
    const track = this.activeStream?.getVideoTracks()[0];
    if (track) this.applyTrackHint(track,quality);
    const sender = this.pc?.getSenders().find(s => s.track === track);
    if (sender) void this.applySenderBitrate(sender, quality);
    if (this.refresh && this.relayActive) this.scheduleRelayTick(25);
    if (this.refresh && this.native) {
      // setParameters 异步生效，再送一次原图，避免最后一帧仍按运动分辨率编码。
      clearTimeout(this.resample);
      this.resample = window.setTimeout(() => {
        const canvas = this.native;
        if (canvas && this.activeQuality === "sharp") canvas.getContext("2d")?.drawImage(canvas,0,0);
      },65);
    }
  }

  private captureFailed(why: string): void {
    // 失败消息在路上时可能已经切了窗口，后台要能认出旧轮次。
    this.send({ t: "failed", why: this.cropped ? "crop" : why, epoch: this.epoch });
    this.stopAll();
  }

  private async startCapture(
    displayId: string,
    quality: Quality,
    ice: { urls: string }[],
    epoch: number | undefined,
    cropped: boolean,
  ): Promise<void> {
    const seq = ++this.sessionSeq;
    this.stopRelay();
    this.closePeer();
    this.currentLink = null;
    this.frameReady?.();
    this.cropped = cropped;
    this.auto = quality === "auto";
    this.activeQuality = quality === "smooth" ? "smooth" : "sharp";
    this.refresh = false;
    const legacy = !cropped && !epoch && !this.epoch;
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
        previewVideo.srcObject = stream;
        void previewVideo.play().catch(() => {});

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

    this.applyTrackHint(videoTrack, this.activeQuality);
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
    if (this.native) {
      this.activeW = this.native.width;
      this.activeH = this.native.height;
      return;
    }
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
    this.pendingIce = [];

    const sender = pc.addTrack(videoTrack, stream);
    this.preferH264(pc, sender);
    await this.applySenderBitrate(sender, quality);
    if (seq !== this.sessionSeq || this.pc !== pc) return;

    const dc = pc.createDataChannel("input", { ordered: true });
    this.dc = dc;
    if (this.epoch) {
      const motion = pc.createDataChannel("motion", { ordered: false, maxRetransmits: 0 });
      motion.onmessage = ev => {
        if (this.pc !== pc || typeof ev.data !== "string" || ev.data.length > 512) return;
        try {
          const e = JSON.parse(ev.data) as InputMsg;
          if (e.k === "point" || e.k === "drag") this.send({t:"input", e});
        } catch { /* 丢弃损坏的移动 */ }
      };
    }
    dc.onmessage = (ev) => {
      if (typeof ev.data !== "string" || this.pc !== pc || this.dc !== dc) return;
      if (ev.data === "shoal:frame-ready") { handleConnected(); return; }
      try {
        const e = JSON.parse(ev.data) as InputMsg;
        this.send({ t: "input", e });
      } catch {
        // 忽略非法输入帧
      }
    };

    pc.onicecandidate = (ev) => {
      if (this.pc !== pc || !ev.candidate) return;
      this.send({ t: "rtc", ice: ev.candidate.toJSON() });
    };

    const handleConnected = () => {
      if (this.pc !== pc) return;
      // 数据通道收到的首帧回执先于状态事件时，也只能消费一次。
      // 已经切到中转后如果直连又通了，停掉截图并切回直连
      if (this.relayActive) {
        this.stopRelay();
      }
      if (this.currentLink !== "direct") {
        this.currentLink = "direct";
        this.updateDimensions(videoTrack, this.activeDisplay);
        // 刚开始时可能还不知道真实尺寸，连上了再按真的算一次
        void this.applySenderBitrate(sender, this.activeQuality);
        this.sendLook("direct");
      }
    };

    // 对端收到视频首帧才报告可切换，期间 JPEG 仍可操作。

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

  private async applySenderBitrate(sender: RTCRtpSender, quality: "smooth" | "sharp"): Promise<void> {
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      const enc = params.encodings[0]!;
      enc.maxBitrate = quality === "sharp" ? 8_000_000 : 4_000_000;
      enc.maxFramerate = quality === "sharp" ? 30 : 60;
      // 手机用不上整块视网膜屏的像素，照发只会让编码、传输、解码都变慢
      const edge = Math.max(this.activeW, this.activeH);
      enc.scaleResolutionDownBy = this.cropped ? 1 : Math.max(1, edge / (quality === "sharp" ? 1920 : 1280));
      params.degradationPreference =
        this.cropped || quality === "sharp" ? "maintain-resolution" : "maintain-framerate";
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
    try {
      if (sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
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
      this.sentAt.clear(); this.relayCost = 0;
      this.relaySent = 0;
      this.relayAcked = 0;
      this.lastDiffData = null;
      this.lastRelayAt = 0;
    }

    if (this.currentLink !== "relay") {
      this.currentLink = "relay";
      this.sendLook("relay");
    }
    this.scheduleRelayTick(0);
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

    // 助手的 JPEG 已经裁好。直接转发可避免二次压缩，也不会读到预览视频上一轮的尾帧。
    const frame = this.cropFrame;
    if (this.cropped && (!frame || frame === this.relayedFrame)) {
      this.scheduleRelayTick(RELAY_INTERVAL_MS);
      return;
    }
    if (frame && frame.byteLength <= 4 * 1024 * 1024) {
      if (this.ws.bufferedAmount <= 512 * 1024) {
        this.ws.send(frame);
        this.relayedFrame = frame;
        this.sentAt.set(++this.relaySent, now);
        this.lastRelayAt = now;
      }
      this.scheduleRelayTick(RELAY_INTERVAL_MS);
      return;
    }
    const source = this.native ?? previewVideo;
    const vw = this.native?.width ?? previewVideo.videoWidth;
    const vh = this.native?.height ?? previewVideo.videoHeight;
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
    if (!frame && !this.refresh && now - this.lastRelayAt < 1800 && !changed) {
      this.scheduleRelayTick(RELAY_INTERVAL_MS);
      return;
    }

    // 用采集到确认的往返耗时降档，静止桌面也定期补一帧，避免漏掉小幅变化。
    const slow = this.relayCost > 350, sharp = this.activeQuality === "sharp";
    const maxEdge = slow ? (sharp ? 1200 : 820) : (sharp ? 1600 : 1100);
    const scale = frame ? 1 : Math.min(1, maxEdge / Math.max(vw, vh));
    const tw = Math.max(2, Math.round(vw * scale));
    const th = Math.max(2, Math.round(vh * scale));
    if (this.jpegCanvas.width !== tw || this.jpegCanvas.height !== th) {
      this.jpegCanvas.width = tw;
      this.jpegCanvas.height = th;
    }
    this.jpegCtx.drawImage(source, 0, 0, tw, th);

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
          if (frame && blob.size > 4 * 1024 * 1024) {
            this.captureFailed("crop");
            return;
          }
          const buf = await blob.arrayBuffer();
          if (!this.relayActive || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
          if (epoch !== this.relayEpoch || this.ws.bufferedAmount > 512 * 1024) return;
          this.ws.send(buf);
          this.relayedFrame = frame;
          this.lastDiffData = diffCopy;
          this.sentAt.set(++this.relaySent, now);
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
      frame ? 0.55 : this.auto && sharp ? 0.9 : slow ? 0.48 : 0.6,
    );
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
    this.relayEpoch++; this.sentAt.clear();
    this.relayActive = false;
    this.relayedFrame = undefined;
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
  }

  private stopStream(): void {
    this.frameReady?.();
    this.native = undefined;
    this.decoding = false;
    this.cropFrame = undefined;
    clearTimeout(this.resample);
    if (this.monitor !== undefined) previewVideo.cancelVideoFrameCallback(this.monitor);
    this.monitor = undefined;
    this.latest = undefined;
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
