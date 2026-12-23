import type { MobileReview } from "../../../product/phone";
import type { RemoteInstall } from "../../../shared/contract";
import type { Water } from "../../../shared/waters";
import { spawn } from "node:child_process";
import { hire, plainEnv } from "../own";
import { timingSafeEqual } from "node:crypto";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import WebSocket from "ws";
import type {
  Display,
  HelperIn,
  HostIn,
  InputMsg,
  PhoneDetail,
  PhoneTalk,
  PhoneHello,
  PhoneMsg,
  RemoteError,
  RemoteState,
} from "../../../shared/remote";
import { b64, newSecret } from "../../../shared/secure";
import { gateway, type Peer } from "./gateway";
import { Fixed } from "./fixed";
import { reach } from "./reach";
import { findTunnel, tunnel } from "./tunnel";
import { installCloudflared } from "./install";
import { accepts } from "./reviews";
import { host, lanAddress, object, parse } from "./validate";

export interface RemoteDeps {
  phoneDir: string;
  helper: string;
  cloudflared?: () => string | undefined;
  lang: () => "zh" | "en";
  /** 电脑上选的水色，连上时带给手机。 */
  water?: () => Water;
  log: (line: string) => void;
  now?: () => number;
  board?: () => PhoneTalk[];
  detail?: (id: string) => PhoneDetail | undefined;
  /** 网址从外面打得开吗。测试时换成假的，不联网。 */
  reach?: (url: string, still: () => boolean) => Promise<boolean>;
  /** 数据目录：固定地址和记住的手机记在里面。不给就没有这两样。 */
  dir?: string;
  /** cloudflared 的登录在哪个主目录底下。测试时换成临时目录。 */
  home?: string;
  /** 打开系统设置页面。测试时换成假的，不真的打开系统设置。 */
  open?: (file: string, args: string[]) => void | Promise<unknown>;
  /** 让外壳主进程自己向系统申请一次权限，系统才会把应用登记进权限列表。 */
  ask?: (what: "screen" | "input") => void;
  /** 用户明确点击下载时才调用。 */
  installCloudflared?: (signal: AbortSignal, onProgress: (text: string, percent?: number) => void) => Promise<string>;
  onInstall?: (state: RemoteInstall | null) => void;
}

const PREF = {
  input: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  screen: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
} as const;
const openUrl = (file: string, args: string[]) => new Promise<void>((resolve) => {
  const child = hire(file, args, { env: plainEnv(), stdio: "ignore", timeout: 5000 });
  child.once("error", () => resolve());
  child.once("close", () => resolve());
});

const ice = ["stun:stun.cloudflare.com:3478", "stun:stun.miwifi.com:3478"].map((urls) => ({ urls }));
/** 选择真正连到局域网的接口。macOS 的 utun、bridge、vmnet 和容器网卡不适合给手机扫码。 */
export function selectLanAddresses(all: ReturnType<typeof networkInterfaces>): string[] {
  const entries = Object.entries(all ?? {}).flatMap(([name, list]) => (list ?? []).map((item) => ({ name, item })));
  const usable = entries.filter(({ item }) => item && !item.internal && item.family === "IPv4" && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(item.address));
  const physical = usable.filter(({ name }) => /^en\d*$/.test(name));
  const virtual = /^(utun|bridge|vmnet|docker|vboxnet|awdl|llw|lo\d*)/;
  const ordinary = usable.filter((x) => !physical.includes(x) && !virtual.test(x.name));
  // 虚拟接口即使拿到私网地址也不能用于手机直连，宁可返回空列表让用户改用远程连接。
  const ordered = [...physical, ...ordinary];
  return [...new Set(ordered.map(({ item }) => item.address))];
}
export function selectLanAddress(all: ReturnType<typeof networkInterfaces>): string | undefined {
  return selectLanAddresses(all)[0];
}
export function lan() {
  return selectLanAddress(networkInterfaces());
}
function lanList() {
  return selectLanAddresses(networkInterfaces());
}

export class Remote {
  private s: RemoteState;
  private now: () => number;
  private find: () => string | undefined;
  private change = new Set<(s: RemoteState) => void>();
  private answer?: (id: string, ok: boolean, picks?: string[]) => void;
  private board: PhoneTalk[] = [];
  private watching: string | null = null;
  private detailTimer?: NodeJS.Timeout;
  private detailAt = 0;
  private asks: MobileReview[] = [];
  private reviews = new Map<string, { id: string; content: string; answered: boolean }>();
  private gate?: ReturnType<typeof gateway>;
  private link?: ReturnType<typeof tunnel>;
  private timer?: NodeJS.Timeout;
  private deadline = 0;
  private peer?: Peer;
  private token?: string;
  private capture?: WebSocket;
  private displays: Display[] = [];
  private display = "";
  private quality: "sharp" | "smooth" = "sharp";
  private relay = false;
  private pending = 0;
  private acked = 0;
  private offset = 0;
  private times: number[] = [];
  private helper?: ReturnType<typeof spawn>;
  private poll?: NodeJS.Timeout;
  /** 隔一会儿问输入助手鼠标在哪；上一次告诉手机的位置。 */
  private where?: NodeJS.Timeout;
  private spot?: { x: number; y: number };
  private fx?: Fixed;
  /** 只允许本次会话自己申请的主屏幕版接替它。 */
  private homeId?: string;
  private was?: string;
  private again?: NodeJS.Timeout;
  private making?: AbortController;
  private installing = false;
  private installStatus?: RemoteInstall;
  /** 点过权限按钮后短时复查，用户从系统设置回到窗口时不用再点一次。 */
  private permissionPoll?: NodeJS.Timeout;
  /** 手机在后台多久了。不用 arm()：那个 deadline 是二维码和「等允许」的期限，两件事别混在一个计时器里。 */
  private idleTimer?: NodeJS.Timeout;
  private shut = false;

  constructor(private deps: RemoteDeps) {
    this.now = deps.now ?? Date.now;
    this.find = deps.cloudflared ?? findTunnel;
    if (deps.dir) this.fx = new Fixed(deps.dir, this.find, deps.log, deps.home, this.now);
    const addresses = lanList();
    this.s = { stage: "off", via: this.fx?.host ? "fixed" : addresses.length ? "lan" : "tunnel", perms: { screen: false, input: false }, tunnel: !!this.find(), login: false, devices: [], always: true, lan: addresses };
    this.sync();
  }
  /** 固定地址、记住的手机这几样，照存着的摆到状态里。正在建、没建成的那一格留着。 */
  private sync() {
    const fx = this.fx, host = fx?.host, was = this.s.fixed;
    this.s.login = !!fx?.loggedIn(); this.s.devices = fx?.list() ?? []; this.s.always = fx?.always ?? true;
    if (host) this.s.fixed = { host, state: "ok" }; else if (was?.state === "ok") delete this.s.fixed;
  }
  /** 应用开着就等记住的手机来。 */
  private waits = () => !this.shut && !!this.fx?.host && this.fx.always && this.fx.list().length > 0;
  /** 起来的时候、设置变了以后叫：该等着就等着。 */
  boot() {
    clearTimeout(this.again);
    if ((this.s.stage === "off" || this.s.stage === "error") && this.waits()) void this.start("fixed", true);
  }
  state() {
    return structuredClone(this.s);
  }
  onChange(fn: (s: RemoteState) => void) {
    this.change.add(fn);
  }
  private emit() {
    for (const fn of this.change) fn(this.state());
  }
  onAnswer(fn: (id: string, ok: boolean, picks?: string[]) => void) {
    this.answer = fn;
  }
  setBoard(talks: PhoneTalk[]) {
    if (JSON.stringify(talks) === JSON.stringify(this.board)) return;
    this.board = structuredClone(talks);
    if (this.s.stage === "live" && !this.s.phone?.idle) this.peer?.send({ t: "board", talks: this.board });
  }

  private sendDetail() {
    this.detailTimer = undefined;
    if (!this.watching || this.s.stage !== "live" || this.s.phone?.idle) return;
    const talk = this.deps.detail?.(this.watching);
    this.detailAt = this.now();
    if (talk) this.peer?.send({ t: "detail", talk });
  }

  private watch(id: string | null) {
    clearTimeout(this.detailTimer);
    this.watching = id;
    this.sendDetail();
  }

  changed(talkId?: string) {
    if (!this.watching || this.s.phone?.idle || (talkId !== undefined && talkId !== this.watching) || this.detailTimer) return;
    const delay = this.detailAt + 500 - this.now();
    if (delay <= 0) this.sendDetail();
    else this.detailTimer = setTimeout(() => this.sendDetail(), delay);
  }

  setAsks(list: MobileReview[]) {
    // 手机上只传这版内容的编号。撤回再发、同号换内容，都不能沿用上一版的批准。
    const next: typeof this.reviews = new Map();
    this.asks = [];
    for (const ask of structuredClone(list)) {
      if (list.filter(a => a.id === ask.id).length !== 1) continue;
      const old = this.reviews.get(ask.id), content = JSON.stringify(ask);
      const entry = old?.content === content ? old : { id: b64(newSecret()), content, answered: false };
      next.set(ask.id, entry);
      if (!entry.answered) this.asks.push({ ...ask, id: entry.id });
    }
    this.reviews = next;
    if (this.s.stage === "live" && !this.s.phone?.idle) this.peer?.send({ t: "asks", list: this.asks });
  }
  private arm(ms: number) {
    clearTimeout(this.timer);
    this.deadline = ms ? this.now() + ms : 0;
    if (ms) this.timer = setTimeout(() => this.expire(), ms);
  }
  private expire() {
    if (this.s.stage === "asking") this.decide(false);
    else this.stop();
  }

  /** quiet：不出二维码，只开着等记住的手机。 */
  async start(via: RemoteState["via"], quiet = false, addressHint?: string) {
    clearTimeout(this.again);
    // 固定地址已经开着：配新手机只要再出一张码，不用把隧道拆了重打
    if (via === "fixed" && !quiet && this.gate && this.s.via === "fixed" && (this.s.stage === "standby" || this.s.stage === "ready")) return this.offer();
    if (this.s.stage !== "off") this.close();
    const bin = this.find();
    this.s = { ...this.s, via, stage: "starting", tunnel: !!bin };
    if (via !== "lan" && !bin) return this.close("no-tunnel");
    if (via === "fixed" && !this.fx?.host) return this.close("no-fixed");
    const addresses = via === "lan" ? lanList() : [];
    this.s.lan = addresses;
    const address = via === "lan" ? (addressHint && lanAddress(addressHint) && addresses.includes(addressHint) ? addressHint : addresses[0]) : "127.0.0.1";
    if (!address) return this.close("no-lan");
    const gate = (this.gate = gateway(this.deps.phoneDir, address, {
      now: this.now,
      connect: (peer, info, dev) => this.connect(peer, info, dev),
      device: (id) => (this.s.via === "fixed" ? this.fx?.key(id) : undefined),
      home: (id) => this.s.devices.some((d) => d.id === id && d.home),
      allowed: (peer) => peer === this.peer && this.s.stage === "live",
      receive: (msg) => this.receive(msg),
      disconnect: (peer) => this.disconnect(peer),
      // 口令猜错太多：只收掉这张码
      stop: () => { if (this.s.stage === "ready" || this.s.stage === "asking") this.rest(); },
    }));
    this.emit();
    this.once({ k: "status" });
    const port = await gate.port;
    if (gate !== this.gate) return;
    if (!port) return this.close("port");
    let base = "http://" + address + ":" + port;
    if (via === "tunnel") {
      const url = await this.dig(bin!, port, gate);
      if (gate !== this.gate) return;
      if (!url) return this.close("tunnel-failed");
      base = url;
    }
    if (via === "fixed") {
      const link = (this.link = this.fx!.open(port, () => { if (this.link === link) this.close("tunnel-failed"); }));
      const url = await link.url;
      if (gate !== this.gate) return;
      if (!url) return this.close("tunnel-failed");
      base = url;
    }
    gate.listen(base);
    if (quiet) return this.rest();
    this.offer();
  }
  private offer() {
    this.arm(300000);
    this.s = { ...this.s, stage: "ready", url: this.gate!.offer(), expires: this.deadline };
    delete this.s.phone; delete this.s.error;
    this.emit();
  }
  /** 这一次连接结束了。有记住的手机等着就留着门，不然全关。 */
  private rest() {
    if (!this.gate || this.s.via !== "fixed" || !this.waits()) return this.close();
    this.arm(0);
    this.peer?.send({ t: "no", why: "closed" });
    this.peer?.end();
    this.peer = undefined;
    this.token = undefined;
    this.gate.revoke();
    this.pause();
    this.times = [];
    this.display = "";
    this.quality = "sharp";
    this.s = { stage: "standby", via: "fixed", perms: this.s.perms, tunnel: this.s.tunnel, login: this.s.login, devices: this.s.devices, always: this.s.always, ...(this.s.lan ? { lan: this.s.lan } : {}), ...(this.s.fixed ? { fixed: this.s.fixed } : {}) };
    this.emit();
  }
  /** 打隧道，确认从外面真打得开。打不开换一条再试一次。 */
  private async dig(bin: string, port: number, gate: unknown) {
    for (let i = 0; i < 2 && gate === this.gate; i++) {
      let good = false, dead = false;
      const link = (this.link = tunnel(bin, port, () => {
        dead = true;
        if (good && this.link === link) this.close("tunnel-failed");
      }));
      const url = await link.url;
      if (url && !dead && (await (this.deps.reach ?? reach)(url, () => gate === this.gate && !dead))) {
        good = true;
        return url;
      }
      link.stop();
      this.deps.log(`remote: tunnel ${i + 1} ${url ? "not reachable" : "got no address"}`);
      // 连网址都没要到，已经等了半分钟，再来一次多半一样
      if (!url) return;
    }
  }
  /** 断开这一次。 */
  stop() {
    this.rest();
  }
  /** 后台要退了：全关，也不再自己起来。 */
  shutdown() {
    this.shut = true;
    clearTimeout(this.again);
    this.stopPermissionPoll();
    this.making?.abort();
    this.close();
  }
  private close(error?: RemoteError) {
    clearTimeout(this.again);
    this.arm(0);
    this.peer?.send({ t: "no", why: "closed" });
    this.peer?.end();
    this.peer = undefined;
    this.token = undefined;
    this.gate?.close();
    this.gate = undefined;
    this.link?.stop();
    this.link = undefined;
    this.pause();
    this.times = [];
    this.display = "";
    this.quality = "sharp";
    this.s = { stage: error ? "error" : "off", via: this.s.via, tunnel: this.s.tunnel, perms: this.s.perms, login: this.s.login, devices: this.s.devices, always: this.s.always, ...(this.s.lan ? { lan: this.s.lan } : {}), ...(this.s.fixed ? { fixed: this.s.fixed } : {}), ...(error ? { error } : {}) };
    this.emit();
    // 等着的时候隧道断了、画面没采到：过一会儿自己再等上，人不在电脑前没法来点
    if (error && this.waits()) this.again = setTimeout(() => this.boot(), 20000);
  }
  private connect(peer: Peer, info: PhoneHello, dev?: string) {
    if (dev !== undefined) return this.returning(peer, dev);
    if (this.deadline && this.now() >= this.deadline) return this.expire();
    if (this.peer || this.token) {
      const a = Buffer.from(info.token ?? ""),
        b = Buffer.from(this.token ?? "");
      if (!this.token || a.length !== b.length || !timingSafeEqual(a, b)) {
        peer.send({ t: "no", why: "used" });
        return peer.end();
      }
      // 断网时旧 TCP 可能尚未关闭，先撤销旧连接再恢复。
      if (this.peer) {
        this.peer.send({ t: "no", why: "closed" });
        this.peer.end();
        this.pause();
        delete this.s.phone!.link;
      }
      this.peer = peer;
      return this.allow();
    }
    this.peer = peer;
    this.was = info.was;
    this.arm(60000);
    delete this.s.url;
    delete this.s.expires;
    this.s.phone = { name: info.name, since: this.now() };
    this.s.stage = "asking";
    peer.send({ t: "wait" });
    this.emit();
  }
  /** 记住的手机回来了：不用再问。 */
  private returning(peer: Peer, dev: string) {
    const transfer = this.homeId === dev, mine = this.s.phone?.device === dev;
    // 正在给别的手机配对、或者别的手机正连着：等它完
    const taken = this.s.stage === "asking" || (this.s.stage === "ready" && !!this.s.url) || (this.s.stage === "live" && !mine && !transfer);
    if (!this.fx || this.s.via !== "fixed" || taken || !["standby", "ready", "live"].includes(this.s.stage)) {
      peer.send({ t: "no", why: "busy" });
      return peer.end();
    }
    const device = this.fx.returning(dev, this.now());
    if (!device) return peer.end();
    // 码用掉了才清：要码的那台 Safari 中途断线重连（会再走一次 allow）不能把它弄丢
    if (transfer) this.homeId = undefined;
    // Safari 可能还在后台，明确结束这一次，避免它自动重连。
    if (this.peer) {
      this.peer.send({ t: "no", why: "closed" });
      this.peer.end();
      this.pause();
    }
    this.peer = peer;
    this.token = b64(newSecret());
    this.s.devices = this.fx.list();
    this.s.phone = { name: device.name, since: this.now(), device: dev };
    delete this.s.url;
    delete this.s.expires;
    this.gate?.revoke();
    this.allow(device.keep);
  }
  /** keep：记住这台手机，以后它直接连。只有固定地址记得住。 */
  decide(ok: boolean, keep = false) {
    if (this.s.stage !== "asking" || !this.peer) return;
    if (!ok || this.now() >= this.deadline) {
      this.peer.send({ t: "no", why: "denied" });
      this.peer.end();
      this.peer = undefined;
      return this.rest();
    }
    this.token = b64(newSecret());
    // 二维码的口令留到这一次结束：没记住的手机断线重连还要用它
    if (keep && this.s.via === "fixed" && this.fx && this.s.phone) {
      // 同一台手机重新扫了一次：旧的那条不留，免得列表里出现两台一样的
      if (this.was) this.fx.forget(this.was);
      const made = this.fx.remember(this.s.phone.name, this.now());
      this.s.phone.device = made.id;
      this.s.devices = this.fx.list();
      return this.allow(made);
    }
    this.allow();
  }
  private allow(keep?: { id: string; key: string }) {
    this.arm(0);
    this.s.stage = "live";
    this.display ||= this.displays[0]?.id ?? "";
    this.peer!.send({
      t: "ok",
      token: this.token!,
      mac: hostname().replace(/\.local$/, ""),
      lang: this.deps.lang(),
      ...(this.deps.water ? { water: this.deps.water() } : {}),
      displays: this.displays,
      display: this.display,
      ice,
      // 只允许这一次的手机不给：主屏幕那一份是长期钥匙，领到就等于被记住
      ...(this.s.via === "fixed" && this.fx && this.s.phone?.device ? { home: true } : {}),
      ...(keep ? { keep } : {}),
    });
    this.peer!.send({ t: "asks", list: this.asks });
    this.board = this.deps.board?.() ?? this.board;
    this.peer!.send({ t: "board", talks: this.board });
    this.launch();
    this.write({ k: "wake" });
    this.startCapture();
    this.emit();
  }
  private disconnect(peer: Peer) {
    if (peer !== this.peer) return;
    this.peer = undefined;
    // 记住的手机随时能再来，用不着留着这一次
    if (!this.token || this.s.phone?.device) return this.rest();
    this.pause();
    this.arm(600000);
    this.s.stage = "ready";
    delete this.s.phone!.link;
    this.emit();
  }
  private pause() {
    this.watch(null);
    if (this.s.stage === "live") this.toHost({ t: "stop" });
    this.halt();
  }
  /** 输入助手和画面都收掉。连接不在了，idle 的计时也跟着作废。 */
  private halt() {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    if (this.s.phone) delete this.s.phone.idle;
    this.pending = this.acked = this.offset = 0;
    this.relay = false;
    clearInterval(this.poll);
    clearInterval(this.where);
    this.spot = undefined;
    if (this.helper) {
      this.write({ k: "release" });
      this.helper.stdin?.end();
      this.helper = undefined;
    }
  }
  /** 手机切到后台：画面和输入助手都停掉，连接、口令、看着的对话留着。十分钟没回来就当这次结束了。 */
  private idle() {
    if (this.s.stage !== "live" || !this.s.phone || this.s.phone.idle) return;
    this.toHost({ t: "stop" });
    // 手机还保持着原来的连接，累计帧号不会因休眠归零。连在途帧也计入下一次采集的偏移。
    const delivered = this.acked + this.pending;
    this.halt();
    this.acked = this.offset = delivered;
    delete this.s.phone.link;
    this.s.phone.idle = true;
    clearTimeout(this.detailTimer);
    this.detailTimer = undefined;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      if (this.s.stage === "live" && this.s.phone?.idle) this.rest();
    }, 600000);
    this.emit();
  }
  /** 手机回到前台：接着采画面，输入助手重新起一个。 */
  private wake() {
    if (!this.s.phone?.idle) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    delete this.s.phone.idle;
    this.peer?.send({ t: "asks", list: this.asks });
    this.peer?.send({ t: "board", talks: this.board });
    this.sendDetail();
    this.launch();
    this.write({ k: "wake" });
    this.emit();
  }
  private receive(msg: PhoneMsg) {
    switch (msg.t) {
      case "home": {
        if (this.s.stage !== "live" || this.s.via !== "fixed" || !this.fx || !this.s.phone?.device || this.s.phone.idle || !this.peer) return;
        const { id, key } = this.fx.pend(this.s.phone.name, this.now());
        this.homeId = id;
        return this.peer.send({ t: "home", code: id + "." + key });
      }
      case "bye":
        return this.stop();
      case "ping":
        return this.peer?.send({ t: "pong", at: msg.at });
      case "watch":
        return this.watch(msg.talk);
      case "answer": {
        if (this.s.phone?.idle) return;
        const entry = [...this.reviews].find(([, a]) => a.id === msg.id && !a.answered);
        if (!entry || !this.asks.some(a => a.id === msg.id && accepts(a, msg.ok, msg.picks)))
          return this.peer?.send({ t: "asks", list: this.asks });
        const [id, review] = entry;
        review.answered = true;
        this.asks = this.asks.filter((a) => a.id !== msg.id);
        this.peer?.send({ t: "asks", list: this.asks });
        return msg.picks ? this.answer?.(id, msg.ok, msg.picks) : this.answer?.(id, msg.ok);
      }
      case "input":
        return this.input(msg.e);
      case "look":
        if (msg.display !== undefined && !this.displays.some((d) => d.id === msg.display)) return;
        this.display = msg.display ?? this.display;
        this.quality = msg.quality ?? this.quality;
        this.wake();
        return this.startCapture();
      case "rest":
        return this.idle();
      case "relay":
        if (this.relay && this.s.phone?.link === "relay") return;
        this.relay = true;
        return this.toHost(msg);
      case "ack":
        if (msg.n <= this.acked || msg.n > this.acked + this.pending) return;
        this.pending -= msg.n - this.acked;
        this.acked = msg.n;
        return this.toHost({ t: "ack", n: msg.n - this.offset });
      case "rtc":
        return this.toHost(msg);
    }
  }

  private toHost(msg: HostIn) {
    if (this.capture?.readyState === WebSocket.OPEN) this.capture.send(JSON.stringify(msg));
  }
  private startCapture() {
    if (!this.display) return;
    // 中转时切屏，采集端从零计数，手机仍沿用原来的帧号。
    this.acked += this.pending;
    this.offset = this.acked;
    this.pending = 0;
    this.relay = false;
    delete this.s.phone!.link;
    this.write({ k: "display", id: this.display });
    this.toHost({ t: "start", display: this.display, quality: this.quality, ice });
  }
  attachHost(ws: WebSocket) {
    this.capture?.terminate();
    this.capture = ws;
    this.displays = [];
    ws.on("error", () => ws.terminate());
    ws.on("close", () => {
      if (ws !== this.capture) return;
      this.capture = undefined;
      this.displays = [];
      if (this.s.stage === "live") this.close("capture");
    });
    ws.on("message", (data: Buffer, binary) => {
      if (ws !== this.capture || ws.readyState !== WebSocket.OPEN) return;
      const active = this.s.stage === "live" && !this.s.phone?.idle ? this.peer : undefined;
      if (binary) {
        if (
          active &&
          this.relay &&
          this.pending < 2 &&
          data.length <= 4 * 1024 * 1024 &&
          data[0] === 255 &&
          data[1] === 216 &&
          data.at(-2) === 255 &&
          data.at(-1) === 217
        ) {
          this.pending++;
          active.jpeg(data);
        }
        return;
      }
      if (data.length > 256 * 1024) return;
      const msg = parse(data.toString());
      if (!host(msg)) return;
      if (msg.t === "ready") {
        const was = this.displays, old = was.find((d) => d.id === this.display);
        this.displays = msg.displays;
        if (!this.displays.some((d) => d.id === this.display)) this.display = this.displays[0]?.id ?? "";
        if (active) {
          // 屏幕没变就什么都不做：重来一遍画面要黑一下
          if (JSON.stringify(was) === JSON.stringify(this.displays)) return;
          // 允许的时候采集窗口还没就绪：屏幕列表补给手机
          active.send({ t: "displays", list: this.displays, display: this.display });
          const now = this.displays.find((d) => d.id === this.display);
          if (!old || !now || old.w !== now.w || old.h !== now.h) this.startCapture();
        }
        return;
      }
      if (!active) return;
      switch (msg.t) {
        case "failed":
          return this.close("capture");
        case "input":
          if (this.s.phone?.link === "direct") this.input(msg.e);
          return;
        case "rtc":
          return active.send(msg);
        case "look":
          if (msg.display !== this.display) return;
          this.s.phone!.link = msg.link;
          this.relay = msg.link === "relay";
          if (!this.relay) this.pending = this.acked = this.offset = 0;
          active.send(msg);
          this.emit();
      }
    });
  }

  private input(e: InputMsg) {
    // 手机看不见屏幕的时候点的东西不算数：免得后台的误触动了电脑
    if (this.s.phone?.idle) return;
    const now = this.now();
    while (this.times.length && now - this.times[0] >= 1000) this.times.shift();
    // 留出抬键的余量，避免拖动把松手事件挤掉。
    const limit = e.k === "up" ? 400 : e.k === "move" || e.k === "to" || e.k === "scroll" ? 390 : 398;
    if (this.times.length >= limit) return;
    this.times.push(now);
    this.write(e);
  }
  private write(msg: HelperIn) {
    const stream = this.helper?.stdin;
    if (stream && stream.writableLength > 256 * 1024 && msg.k !== "release") return this.close("capture");
    if (stream?.writable) stream.write(JSON.stringify(msg) + "\n");
  }
  private launch() {
    const child = (this.helper = spawn(this.deps.helper, [], { env: plainEnv(), stdio: ["pipe", "pipe", "ignore"] }));
    const fail = () => {
      if (child !== this.helper) return;
      this.deps.log("remote: input helper unavailable");
      this.close("capture");
    };
    child.on("error", fail).on("exit", fail);
    child.stdin.on("error", fail);
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (child !== this.helper) return;
      const v = parse(line);
      if (object(v) && v.k === "at") return this.cursor(v.x, v.y);
      if (!object(v) || v.k !== "status" || typeof v.input !== "boolean" || typeof v.screen !== "boolean") return;
      this.s.perms = { input: v.input, screen: v.screen };
      this.peer?.send({ t: "perms", ...this.s.perms });
      this.emit();
    });
    this.write({ k: "status" });
    this.poll = setInterval(() => this.write({ k: "status" }), 3000);
    this.where = setInterval(() => this.write({ k: "where" }), 125);
  }
  /** 鼠标挪了才告诉手机；手机在后台时不发。 */
  private cursor(x: unknown, y: unknown) {
    if (typeof x !== "number" || typeof y !== "number" || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return;
    if (!this.peer || this.s.stage !== "live" || this.s.phone?.idle) return;
    if (this.spot && Math.abs(this.spot.x - x) < 5e-4 && Math.abs(this.spot.y - y) < 5e-4) return;
    this.spot = { x, y };
    this.peer.send({ t: "cursor", x: Math.round(x * 1e4) / 1e4, y: Math.round(y * 1e4) / 1e4 });
  }
  /** 没连着手机时也能查权限、弹系统的授权窗口：起一个助手，问完就关。 */
  private once(msg: HelperIn) {
    if (this.helper) return this.write(msg);
    if (!this.deps.helper) return;
    const child = spawn(this.deps.helper, [], { env: plainEnv(), stdio: ["pipe", "pipe", "ignore"] });
    child.on("error", () => this.deps.log("remote: input helper unavailable"));
    child.stdin.on("error", () => undefined);
    createInterface({ input: child.stdout }).on("line", (line) => {
      const v = parse(line);
      if (!object(v) || v.k !== "status" || typeof v.input !== "boolean" || typeof v.screen !== "boolean") return;
      if (v.input === this.s.perms.input && v.screen === this.s.perms.screen) return;
      this.s.perms = { input: v.input, screen: v.screen };
      if (v.input && v.screen) this.stopPermissionPoll();
      this.emit();
    });
    child.stdin.write(JSON.stringify(msg) + "\n" + JSON.stringify({ k: "status" }) + "\n");
    setTimeout(() => child.stdin.end(), 1500);
  }
  askPermission(what: "screen" | "input") {
    this.startPermissionPoll();
    this.once({ k: "ask", what });
    try { this.deps.ask?.(what); } catch { /* 通知外壳失败不影响进程 */ }
    const run = this.deps.open ?? openUrl;
    try {
      void Promise.resolve(run("/usr/bin/open", [PREF[what]])).catch(() => undefined);
    } catch { /* 打不开系统设置不影响进程 */ }
  }
  private startPermissionPoll() {
    this.stopPermissionPoll();
    this.permissionPoll = setInterval(() => {
      if (this.s.perms.screen && this.s.perms.input) return this.stopPermissionPoll();
      this.look();
    }, 2000);
    this.permissionPoll.unref?.();
  }
  private stopPermissionPoll() {
    clearInterval(this.permissionPoll);
    this.permissionPoll = undefined;
  }
  /** 下载组件只由用户点击触发，取消时不保留半截文件。 */
  async install() {
    if (this.making || this.find()) return;
    const ac = (this.making = new AbortController());
    this.installing = true;
    const progress = (text: string, percent?: number) => {
      const state: RemoteInstall = { state: /签名|核对/.test(text) ? "verifying" : "downloading", text, ...(percent === undefined ? {} : { progress: percent }) };
      this.installStatus = state;
      this.deps.onInstall?.(structuredClone(state));
    };
    progress("正在下载 cloudflared", 0);
    try {
      const file = await (this.deps.installCloudflared
        ? this.deps.installCloudflared(ac.signal, progress)
        : installCloudflared({ dir: join(this.deps.dir ?? process.env.SHARK_HOME ?? "/tmp/shark-pool", "bin"), signal: ac.signal, onProgress: progress }));
      this.find = () => file;
      this.s.tunnel = true;
      this.installStatus = { state: "ready", text: "已准备好 cloudflared", progress: 1 };
      this.deps.onInstall?.(structuredClone(this.installStatus));
      this.emit();
    } catch (e) {
      if (ac.signal.aborted) this.deps.onInstall?.(null);
      else {
        const state: RemoteInstall = { state: "error", text: e instanceof Error ? e.message : "下载失败，请重试" };
        this.installStatus = state;
        this.deps.onInstall?.(structuredClone(state));
        this.deps.log(`remote: cloudflared install failed: ${state.text}`);
      }
    } finally { this.installing = false; this.making = undefined; }
  }
  cancelInstall() {
    if (this.installing) this.making?.abort();
  }
  installState() { return this.installStatus ? structuredClone(this.installStatus) : undefined; }
  /** 看一眼权限给了没有。用户从系统设置里回来时叫它。 */
  look() {
    if (!this.helper) this.once({ k: "status" });
    // 也可能刚在终端里登录了 Cloudflare
    const was = this.s.login;
    const addresses = lanList(), changed = JSON.stringify(addresses) !== JSON.stringify(this.s.lan ?? []);
    if (changed) this.s.lan = addresses;
    this.sync();
    if (changed || was !== this.s.login) this.emit();
  }

  // ---------- 固定地址和记住的手机：都是用户在界面上点了才做 ----------

  /** 建固定地址。马上返回，进度在状态的 fixed 里。 */
  fix(host: string) {
    if (!this.fx || this.making) return;
    const ac = (this.making = new AbortController());
    // 旧的那条正开着的话先关：它的隧道马上要删
    if (this.s.via === "fixed" && this.s.stage !== "off") this.close();
    this.s.fixed = { host: host.trim().toLowerCase().slice(0, 253), state: "making" };
    this.emit();
    void this.fx
      .make(host, ac.signal)
      .then(
        () => { this.s.via = "fixed"; },
        (e: Error) => { this.s.fixed = { host: this.s.fixed?.host ?? "", state: "error", why: e.message }; },
      )
      .finally(() => {
        this.making = undefined;
        if (this.shut) return;
        this.sync();
        this.emit();
        this.boot();
      });
  }
  async unfix() {
    if (!this.fx || this.making) return;
    if (this.s.via === "fixed" && this.s.stage !== "off") this.close();
    const ac = (this.making = new AbortController());
    await this.fx.drop(ac.signal).finally(() => { this.making = undefined; });
    if (this.s.via === "fixed") this.s.via = "tunnel";
    delete this.s.fixed;
    this.sync();
    this.emit();
  }
  private signing = false;
  /** 让 cloudflared 自己开浏览器登录 Cloudflare。 */
  cloudflare() {
    if (!this.fx || this.signing || !this.find()) return;
    this.signing = true;
    void this.fx.login().finally(() => {
      this.signing = false;
      if (this.shut) return;
      this.sync();
      this.emit();
    });
  }
  setAlways(on: boolean) {
    if (!this.fx) return;
    this.fx.setAlways(on);
    this.sync();
    if (!on && this.s.stage === "standby") return this.close();
    this.emit();
    this.boot();
  }
  forget(id: string) {
    if (!this.fx) return;
    const here = this.s.phone?.device === id;
    this.fx.forget(id);
    this.sync();
    if (here || (this.s.stage === "standby" && !this.waits())) return this.rest();
    this.emit();
  }
}
