import type { Can, DeskPush, PushMsg } from "../../../product/desk";
import { STILL_MAX, type ToHelper, type Hello as PhoneHello, type UnlockWhy } from "../../../product/phone";
import type { DeskSession } from "./desk";
import { accessSync, constants, statSync } from "node:fs";
import type { FromPhone as PhoneMsg, ToCapture as HostIn, FromCapture, Control as InputMsg, PointInput, Quality, MobileReview, Route } from "../../../product/phone";
import type { RemoteInstall } from "../../../shared/contract";
import type { Water } from "../../../shared/waters";
import { spawn } from "node:child_process";
import { hire, plainEnv } from "../own";
import { noticeKey } from "../notify/message";
import { timingSafeEqual } from "node:crypto";
import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";
import { Interactive, RelayRecovery } from "./latency";
import { hostname, loadavg, networkInterfaces } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import WebSocket from "ws";
import type {
  Display,
  HelperIn,
  PhoneDetail,
  PhoneTalk,
  RemoteError,
} from "../../../shared/remote";
import { b64, newSecret } from "../../../shared/secure";
import { gateway, type How, type Peer } from "./gateway";
import { Pairing, type Slot } from "./pair";
import type { Remote as RemoteState } from "../../../product/contract";
import { Near, type NearDeps } from "./near";
import { Fixed } from "./fixed";
import { reach } from "./reach";
import { findTunnel, tunnel } from "./tunnel";
import { installCloudflared } from "./install";
import { accepts } from "./reviews";
import { host, lanAddress, object, parse, rawCodes } from "./validate";

export function executable(file: string) {
  try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; }
}

export interface RemoteDeps extends NearDeps {
  macVersion?: string;
  desk?(push: (msg: PushMsg) => void, can: Can[], device: string | undefined, owner: string): DeskSession;
  /** 这台不会再回来了：它传好没发的附件立刻删。owner 和 desk 收到的是同一个。 */
  left?(owner: string): void;
  reviews?(): MobileReview[];
  activity?(injected: boolean): void;
  devicesChanged?(): void;
  phoneDir: string;
  helper: string;
  cloudflared?: () => string | undefined;
  lang: () => "zh" | "en";
  /** 电脑上选的水色，连上时带给手机。 */
  water?: () => Water;
  log: (line: string) => void;
  now?: () => number;
  board?: () => PhoneTalk[];
  detail?: (id: string) => PhoneDetail | undefined | Promise<PhoneDetail | undefined>;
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

// 前两家在这边实测都是个位数到十几毫秒。最后一家的服务器在国内，前两家连不上的网络里靠它；stun.miwifi.com 五次只回一次，不用了。
const ice = ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302", "stun:stun.chat.bilibili.com:3478"].map((urls) => ({ urls }));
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

/** 连着的是谁。front 正看着，back 在后台，gone 走了。 */
export interface Who { device?: string; name: string; kind: "phone" | "web" | "mac"; state: "front" | "back" | "gone" }
/** 只连这一次的那台：没人主动断开就一直认它的口令，它断线以后门也留着。 */
interface Guest { token: string; name: string; kind?: PhoneHello["kind"]; timer?: NodeJS.Timeout }
type Heard = Record<string, unknown>;
interface PermissionProbe {
  cancel(): void;
  next?: HelperIn;
  ready?: () => void;
}

const HOLD = 12 * 3600_000;
/** 画面断了以后隔多久再试；用完了就一直隔 LONG。 */
const WAITS = [1000, 2000, 5000, 10000], LONG = 15000;
/** 隔多少毫秒量一次后台自己卡没卡住。量出来的数里含着它。 */
const LOOP = 20;
const MOVES = new Set(["move", "to", "point", "drag", "scroll"]);
/** 按下去画面多半要变的那几样。滚动只认开头，后面跟着的不算。 */
const acts = (e: InputMsg) => ["click", "down", "up", "key", "text"].includes(e.k) || ((e.k === "raw" || e.k === "press") && e.down) || (e.k === "scroll" && (!("phase" in e) || e.phase === "begin"));
const spread = (list: number[]): [number, number] | undefined => {
  if (!list.length) return;
  const l = [...list].sort((a, b) => a - b);
  return [Math.round(l[l.length >> 1]!), Math.round(l[Math.floor(l.length * .9)]!)];
};

export class Remote {
  private desk?: DeskSession;
  private leaving?: Peer;
  private cleanup = Promise.resolve();
  /** 等助手回的那一句，按回话的种类各一个。 */
  private orders = new Map<string, { child: unknown; end(v?: Heard): void }>();
  private lighting?: Promise<boolean>;
  private mac?: { dark: boolean; locked?: boolean };
  /** 画面断了，正在自己重试。 */
  private lost = false;
  private tries = 0;
  private queued = false;
  private retry?: NodeJS.Timeout;
  private told = "";
  private darkAt = 0;
  // 熄屏会清空已转发的按键，但手机还在续期，不能把续期当成一次新的唤醒。
  private pressUntil = new Map<string, number>();
  /** 人在手机上点了熄屏是什么时候。没人再动它之前，不自己点亮。 */
  private hush?: number;
  /** 有人刚要看画面：等助手说出屏幕黑没黑，黑着就点亮一次。 */
  private lamp = false;
  /** 输入助手最近几次自己退出的时间。 */
  private falls: number[] = [];
  private guest?: Guest;
  private tell = false;
  private pairing: Pairing;
  private seen?: Who;
  private onWho = new Set<(w: Who) => void>();
  private redial?: NodeJS.Timeout;
  private s: RemoteState;
  private now: () => number;
  private find: () => string | undefined;
  private change = new Set<(s: RemoteState) => void>();
  private answer?: (id: string, ok: boolean, picks?: string[], keep?: "talk" | "always") => unknown;
  private board: PhoneTalk[] = [];
  private watching: string | null = null;
  private detailTimer?: NodeJS.Timeout;
  private detailAt = 0;
  private asks: MobileReview[] = [];
  private reviews = new Map<string, { id: string; content: string; answered: boolean }>();
  private near?: Near;
  private gateVia?: RemoteState["via"];
  private waitingFixed = false;
  private pairingNetwork?: string;
  private localPeer = false;
  private eyes = true;
  private rawCapable = false;
  private keysEnabled = false;
  private pressed = new Set<string>();
  private stranded = new Set<string>();
  private stopping?: ReturnType<typeof spawn>;
  private initial?: NodeJS.Timeout;
  private gate?: ReturnType<typeof gateway>;
  private link?: ReturnType<Fixed["open"]>;
  private priority = new Interactive(s => this.deps.log(s));
  private recovery = new RelayRecovery(() => {
    if (this.watched && this.relay && this.s.phone?.link === "relay") this.toHost({ t: "retry" });
  });
  private timer?: NodeJS.Timeout;
  private deadline = 0;
  private conn?: Peer;
  private token?: string;
  private capture?: WebSocket;
  private displays: Display[] = [];
  private display = "";
  private quality: Quality = "sharp";
  /** 这次连接用过 fit 才有。每块屏记自己的 px，还没说过的先用最近说过的。 */
  private fit?: { px: Map<string, number>; last?: number };
  private epoch = 0;
  private seq = 0;
  private barrier = 0;
  private ahead?: PointInput;
  private cursorKey = "";
  private relay = false;
  /** 画面眼下走哪条路、为什么。 */
  private route?: Route;
  /** 上次看见的网络，变了就催采集窗口再试直连。 */
  private net?: string;
  /** 点下去到助手做完：等着回话的那一下，和这一分钟量到的。 */
  private asked?: { seq: number; at: number };
  private injects: number[] = [];
  private loop?: IntervalHistogram;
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
  private was?: string;
  private again?: NodeJS.Timeout;
  private making?: AbortController;
  private installing = false;
  private installStatus?: RemoteInstall;
  /** 点过权限按钮后短时复查，用户从系统设置回到窗口时不用再点一次。 */
  private permissionPoll?: { what: "screen" | "input"; timer: NodeJS.Timeout };
  private permissionProbe?: PermissionProbe;
  private permissionReturn?: "screen" | "input";
  /** 手机在后台多久了。不用 arm()：那个 deadline 是二维码和「等允许」的期限，两件事别混在一个计时器里。 */
  private idleTimer?: NodeJS.Timeout;
  private shut = false;
  private suspended = false;
  private asleep = false;

  constructor(private deps: RemoteDeps) {
    this.now = deps.now ?? Date.now;
    this.find = deps.cloudflared ?? findTunnel;
    if (deps.dir) this.fx = new Fixed(deps.dir, this.find, deps.log, deps.home);
    const addresses = (this.deps.addresses ?? lanList)();
    this.s = { stage: "off", via: this.fx?.host ? "fixed" : addresses.length ? "lan" : "tunnel", perms: { screen: false, input: false }, tunnel: !!this.find(), login: false, devices: [], always: true, lan: addresses };
    this.sync();
    this.pairing = new Pairing(this.now, () => {
      if (this.pairing.codes) this.s.codes = this.pairing.codes; else delete this.s.codes;
      this.emit();
    });
    if (deps.dir) this.near = new Near(deps.dir, deps, () => !!this.fx?.hasNative,
      (address, port) => this.gateway("lan", address, port), () => {
        const net = this.near?.address && this.near.address + this.near.hash;
        if (net && this.net && net !== this.net) this.toHost({ t: "retry" });
        this.net = net ?? this.net;
        this.tellRoute();
        if (this.localPeer && !this.near?.state?.open) return this.rest();
        if (this.gateVia === "lan" && this.s.phone?.device && !this.localPeer &&
            (!this.near?.here || this.pairingNetwork !== this.near.hash)) return this.rest();
        if (this.s.stage === "asking" && this.s.via === "lan" && this.pairingNetwork && this.pairingNetwork !== this.near?.hash)
          return this.rest();
        this.emit();
      }, () => this.watched);
  }
  /** 固定地址、记住的手机这几样，照存着的摆到状态里。正在建、没建成的那一格留着。 */
  private sync() {
    const fx = this.fx, host = fx?.host, was = this.s.fixed;
    this.s.login = !!fx?.loggedIn(); this.s.devices = fx?.list() ?? []; this.s.always = fx?.always ?? true;
    if (host) this.s.fixed = { host, state: "ok" }; else if (was?.state === "ok") delete this.s.fixed;
  }
  /** 应用开着就等记住的手机来。一台都没记住也开着：新手机直接打开固定地址，要在这时看得到配对码。 */
  private waits = () => !this.shut && !this.suspended && !!this.fx?.host && this.fx.always;
  /** 切换网络时不能把刚才点的允许套到新网络上。 */
  async setNear(on: boolean) {
    const hash = this.near?.hash;
    if (on) await this.near?.refresh();
    if (!on || hash && hash === this.near?.hash) this.near?.set(on);
  }
  network(sleep: boolean) {
    const changed = sleep !== this.asleep;
    this.asleep = sleep;
    if (sleep) {
      this.cancelPermissionCheck();
      if (changed && this.watched) this.stopPicture();
      this.near?.suspend();
    } else if (!this.shut && !this.suspended) {
      if (changed && this.needsCapture) this.resumePicture();
      return this.near?.boot();
    }
  }
  boot() {
    this.suspended = false;
    if (!this.shut && !this.asleep) void this.near?.boot();
    clearTimeout(this.again);
    if ((this.s.stage === "off" || this.s.stage === "error") && this.waits()) void this.start("fixed", true);
  }
  devices() { return this.fx?.list().map(d => d.id) ?? []; }
  get connected() { return this.s.stage === "live"; }
  foreground() {
    const phone = this.s.phone;
    return this.connected && phone?.device && !phone.idle ? [phone.device] : [];
  }
  local<T>(fn: () => T) { return this.desk ? this.desk.local(fn) : fn(); }
  refresh() {
    if (this.deps.reviews) this.setAsks(this.local(this.deps.reviews));
    if (this.deps.board) this.setBoard(this.local(this.deps.board));
    this.sendDetail();
  }
  /** 手机上的群游要跟着断了：先告诉它这是正常的，等它真收到再动手。 */
  async away(what: "sleep" | "off", undo?: true) {
    const peer = this.conn;
    if (!this.desk || !peer || (undo && this.leaving !== peer)) return;
    this.leaving = undo ? undefined : peer;
    await peer.flush({ t: "push", p: { t: "away", do: what, undo } });
    if (!undo && this.conn !== peer) throw new Error("offline");
  }
  /** 没锁上就抛。 */
  async lock() {
    if ((await this.order({ k: "lock" }, "locked", 5000))?.ok !== true) throw new Error("lock");
  }
  /** 点亮屏幕，真亮了才是 true。 */
  light(): Promise<boolean> {
    this.hush = undefined;
    this.deps.activity?.(true);
    return this.lighting ??= this.order({ k: "light" }, "lit", 6000).then(v => {
      if (v?.ok !== true) return false;
      this.screen({ dark: false, locked: this.mac?.locked });
      return true;
    }).finally(() => { this.lighting = undefined; });
  }
  /** 密码只写进助手的标准输入，不进日志，也不进报错。 */
  async unlock(pass: string): Promise<{ ok: boolean; why?: UnlockWhy }> {
    this.hush = undefined;
    this.deps.activity?.(true);
    const v = await this.order({ k: "unlock", pass }, "unlocked", 20000);
    if (v?.ok === true) {
      this.screen({ dark: false, locked: false });
      return { ok: true };
    }
    return { ok: false, why: (["wrong", "dark", "denied"] as const).find(w => w === v?.why) ?? "failed" };
  }
  /** 手机上显示的 6 位数字，在电脑上输进来。 */
  async pair(code: string): Promise<{ name: string } | { no: "none" | "off" }> {
    // 能不能记住要看眼下是哪个网络，别拿几秒前的说
    await this.near?.refresh();
    if (!this.takes(false) && !this.takes(true)) return { no: "off" };
    const name = await this.pairing.match(code.replace(/\s/g, ""))?.done;
    return name === undefined ? { no: "none" } : { name };
  }
  /** 给正连着、在前台的那台。没有就是 false。 */
  push(p: DeskPush) {
    if (!this.connected || !this.conn || this.s.phone?.idle) return false;
    this.conn.send({ t: "push", p });
    return true;
  }
  /** 给在后台连着、等提醒的那台。真写出去才是 true。 */
  async note(device: string, p: DeskPush) {
    const phone = this.s.phone;
    if (!this.connected || !this.conn || !phone?.idle || !this.tell || phone.device !== device) return false;
    return this.conn.flush({ t: "push", p }).then(() => true, () => false);
  }
  peer() { return this.seen && { ...this.seen }; }
  onPeer(fn: (w: Who) => void) { this.onWho.add(fn); }
  private who(state: Who["state"]) {
    const phone = this.s.phone;
    const w = state === "gone" ? this.seen && { ...this.seen, state } : phone && {
      name: phone.name, state, kind: phone.kind === "mac" ? "mac" as const : phone.kind ? "phone" as const : "web" as const,
      ...(phone.device && { device: phone.device }),
    };
    this.seen = state === "gone" ? undefined : w;
    if (w) for (const fn of this.onWho) fn({ ...w });
  }
  /** 有设备连着，或者门开着在等它们回来。固定地址的隧道断了正在重建也算：这时电脑睡了就没人建了。 */
  get standing() { return this.connected || !!this.guest || this.waits() || !!this.near?.state?.open; }

  state() {
    return structuredClone({ ...this.s, ...(this.near?.state && { near: this.near.state }),
      ...(this.route && this.s.phone?.link === this.route.link && { route: this.route }) });
  }
  onChange(fn: (s: RemoteState) => void) {
    this.change.add(fn);
  }
  private emit() {
    const active = this.connected && !this.s.phone?.idle;
    this.priority.set(active);
    this.link?.priority?.set(active && !this.localPeer);
    for (const fn of this.change) fn(this.state());
  }
  onAnswer(fn: (id: string, ok: boolean, picks?: string[], keep?: "talk" | "always") => unknown) {
    this.answer = fn;
  }
  setBoard(talks: PhoneTalk[]) {
    if (JSON.stringify(talks) === JSON.stringify(this.board)) return;
    this.board = structuredClone(talks);
    if (this.s.stage === "live" && !this.s.phone?.idle) this.conn?.send({ t: "board", talks: this.board });
  }

  private detailSeq = 0;
  private sendDetail() {
    const seq = ++this.detailSeq;
    this.detailTimer = undefined;
    if (!this.watching || this.s.stage !== "live" || this.s.phone?.idle) return;
    const talk = this.local(() => this.deps.detail?.(this.watching!));
    this.detailAt = this.now();
    void Promise.resolve(talk).then(value => {
      if (value && seq === this.detailSeq && this.connected && !this.s.phone?.idle)
        this.conn?.send({ t: "detail", talk: value });
    }).catch(() => this.deps.log("remote: detail unavailable"));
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

  setAsks(list: MobileReview[], silent = false) {
    // 手机上只传这版内容的编号。撤回再发、同号换内容，都不能沿用上一版的批准。
    const next: typeof this.reviews = new Map();
    this.asks = [];
    for (const ask of structuredClone(list)) {
      if (list.filter(a => a.id === ask.id).length !== 1) continue;
      const {busy, ...body} = ask;
      const old = this.reviews.get(ask.id), content = JSON.stringify(body);
      const entry = old?.content === content ? old : { id: b64(newSecret()), content, answered: false };
      next.set(ask.id, entry);
      if (!entry.answered) this.asks.push({ ...ask, ...(ask.talk ? {notice:noticeKey({kind:"ask",talk:ask.talk,id:ask.id})} : {}), id: entry.id });
    }
    this.reviews = next;
    if (!silent && this.s.stage === "live" && !this.s.phone?.idle) this.conn?.send({ t: "asks", list: this.asks });
  }
  private arm(ms: number) {
    clearTimeout(this.timer);
    this.deadline = ms ? this.now() + ms : 0;
    if (ms) this.timer = setTimeout(() => this.expire(), ms);
  }
  private expire() {
    if (this.s.stage === "asking") void this.decide(false);
    else this.rest();
  }

  private gateway(via: RemoteState["via"], address: string, nearPort?: number) {
    // 只开附近设备时不经过 start，也要向助手查一次版本能力。
    if (nearPort !== undefined && !this.gate && !this.helper) this.once({ k: "status" });
    return (this.deps.listen ?? gateway)(this.deps.phoneDir, address, {
      nearPort,
      now: this.now,
      point: () => executable(this.deps.helper),
      connect: (peer, info, dev, how) => this.connect(peer, info, dev, nearPort !== undefined, how),
      pairing: { list: this.pairing, open: () => this.takes(nearPort !== undefined), native: via === "lan" },
      device: id => via === "fixed" || nearPort !== undefined ? this.fx?.key(id, nearPort !== undefined) : undefined,
      previous: id => via !== "tunnel" ? this.fx?.key(id, via === "lan") : undefined,
      allowed: (peer) => peer === this.conn && this.s.stage === "live",
      receive: (msg) => this.receive(msg),
      disconnect: (peer) => this.disconnect(peer),
      // 口令猜错太多：只收掉这张码
      stop: () => { if (nearPort === undefined && (this.s.stage === "ready" || this.s.stage === "asking")) this.rest(); },
    });
  }

  /** 这扇门眼下收不收配对码。 */
  private takes(near: boolean) {
    if (near) return !!this.near?.state?.open && (this.s.stage !== "starting" || this.waitingFixed);
    return !!this.gate && ["standby", "ready", "asking", "live"].includes(this.s.stage);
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
    const addresses = via === "lan" ? (this.deps.addresses ?? lanList)() : [];
    this.s.lan = addresses;
    const address = via === "lan" ? (addressHint && lanAddress(addressHint) && addresses.includes(addressHint) ? addressHint : addresses[0]) : "127.0.0.1";
    if (!address) return this.close("no-lan");
    this.gateVia = via;
    const gate = this.gate = this.gateway(via, address);
    this.emit();
    // 已记住的设备可在隧道一就绪时立刻连入。先拿到权限快照，避免 ok 漏报窗口。
    if (executable(this.deps.helper)) {
      this.rawCapable = false;
      this.s.perms = { screen: false, input: false };
      // 即使排在系统授权弹窗之后，启动仍然最多等 1.5 秒。
      await new Promise<void>(resolve => {
        const timeout = setTimeout(resolve, 1500);
        timeout.unref();
        this.once({ k: "status" }, () => { clearTimeout(timeout); resolve(); });
      });
      if (gate !== this.gate) return;
    } else this.once({ k: "status" });
    if (via === "lan") {
      await this.near?.refresh();
      if (this.gate !== gate) return;
      this.pairingNetwork = this.near?.address === address ? this.near.hash : undefined;
    }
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
      this.waitingFixed = quiet;
      const url = await this.dial(gate, port);
      if (gate !== this.gate) return;
      this.waitingFixed = false;
      if (!url) return this.close("tunnel-failed");
      base = url;
    }
    gate.listen(base);
    if (quiet) return this.localPeer ? undefined : this.rest();
    this.offer();
  }
  private offer() {
    this.arm(300000);
    this.s = { ...this.s, stage: "ready", url: this.gate!.offer(), expires: this.deadline };
    delete this.s.phone; delete this.s.error;
    this.emit();
  }
  /** 接上固定地址的隧道。断了重来时门不用重开：只连这一次的那台认的是同一个网址和口令。 */
  private dial(gate: unknown, port: number) {
    const link = (this.link = this.fx!.open(port, () => {
      if (this.link !== link) return;
      if (this.guest) {
        this.link = undefined;
        if (!this.localPeer) this.rest();
        this.redial = setTimeout(() => { if (gate === this.gate) void this.dial(gate, port); }, 20000);
      } else if (this.localPeer) this.closeGate();
      else this.close("tunnel-failed");
    }));
    return link.url;
  }
  private blank() {
    const { via, perms, tunnel, login, devices, always, lan, fixed, codes } = this.s;
    return { via, perms, tunnel, login, devices, always, ...(lan ? { lan } : {}), ...(fixed ? { fixed } : {}), ...(codes ? { codes } : {}) };
  }
  /**
   * 送走眼下这一台。say：电脑前的人点了断开，只有这时才说 closed，手机听了就不再自己接回来。
   * 别的都直接断开套接字，手机会自己接回来。
   */
  private leave(say = false) {
    this.cancelPermissionCheck();
    const conn = this.conn, guest = this.guest;
    this.endInputs();
    this.conn = undefined;
    if (say) conn?.send({ t: "no", why: "closed" });
    conn?.end();
    if (guest && guest.token === this.token) {
      clearTimeout(guest.timer);
      guest.timer = setTimeout(() => {
        this.dismiss();
        if (this.s.stage === "ready" && !this.s.url) this.rest();
      }, HOLD);
    }
    this.token = undefined;
    // 只连这一次的已经不认了，也算走了
    this.pause(say || (!guest && !this.s.phone?.device));
    this.times = [];
    this.display = "";
    this.quality = "sharp";
  }
  /** 不再认只连这一次的那台。 */
  private dismiss() {
    clearTimeout(this.guest?.timer);
    if (this.guest) this.deps.left?.("p:" + this.guest.token);
    this.guest = undefined;
    this.gate?.release();
  }
  /** 换一台来接手。在后台等提醒的那台悄悄断开就好，它回到前台会自己接回来；说了 moved 它就不回来了。 */
  private yield(pairing = false) {
    if (this.conn && !(this.s.phone?.idle && this.tell) && (pairing || this.desk?.opened)) this.conn.send({ t: "no", why: "moved" });
    this.leave();
  }
  /** 这一次连接结束了。有设备会自己回来就留着门，不然全关。 */
  private rest(say = false) {
    this.localPeer = false;
    this.leave(say);
    if (!this.gate || !(this.guest || (this.gateVia === "fixed" && this.waits()))) {
      this.close();
      if (this.waits()) this.boot();
      return;
    }
    this.arm(0);
    this.gate.revoke();
    const { name, kind } = this.guest ?? {};
    this.s = { ...this.blank(), via: this.gateVia!, stage: name ? "ready" : "standby", ...(name && { phone: { name, since: this.now(), ...(kind && { kind }) } }) };
    this.emit();
  }
  /** 打隧道，确认从外面真打得开。打不开换一条再试一次。 */
  private async dig(bin: string, port: number, gate: unknown) {
    for (let i = 0; i < 2 && gate === this.gate; i++) {
      let good = false, dead = false;
      const link = (this.link = tunnel(bin, port, () => {
        dead = true;
        if (good && this.link === link) this.close("tunnel-failed");
      }, this.deps.log));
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
  /** 电脑前的人点了断开。只连这一次的那台也不再认。 */
  stop() {
    this.dismiss();
    this.rest(true);
  }
  suspend() {
    this.suspended = true;
    this.near?.suspend();
    this.close();
  }
  /** 后台要退了：全关，也不再自己起来。 */
  shutdown() {
    this.shut = true;
    this.near?.suspend();
    clearTimeout(this.again);
    this.making?.abort();
    this.close();
    return this.cleanup;
  }
  private closeGate() {
    this.waitingFixed = false;
    clearTimeout(this.redial);
    this.dismiss();
    this.gateVia = undefined;
    this.gate?.close();
    this.gate = undefined;
    this.link?.stop();
    this.link = undefined;
  }
  private close(error?: RemoteError) {
    this.localPeer = false;
    clearTimeout(this.again);
    this.arm(0);
    this.leave();
    this.closeGate();
    this.s = { ...this.blank(), stage: error ? "error" : "off", ...(error ? { error } : {}) };
    this.emit();
    // 等着的时候隧道断了：过一会儿自己再等上，人不在电脑前没法来点
    if (error && this.waits()) this.again = setTimeout(() => this.boot(), 20000);
  }
  private connect(peer: Peer, info: PhoneHello, dev: string | undefined, near: boolean, how?: How) {
    if (dev !== undefined) return this.returning(peer, dev, info.kind, near);
    if (how && typeof how === "object") return this.paired(peer, info, how, near);
    if (how === "held") return this.resume(peer, info);
    if (this.deadline && this.now() >= this.deadline) {
      peer.end();
      return this.expire();
    }
    if (this.s.stage !== "ready" || !this.s.url) {
      peer.send({ t: "no", why: "used" });
      return peer.end();
    }
    this.conn = peer;
    this.was = info.was;
    this.arm(60000);
    delete this.s.url;
    delete this.s.expires;
    this.s.phone = { name: info.name, since: this.now(), ...(info.kind && { kind: info.kind }), ...(this.keepable(info.kind, false) && { keepable: true }) };
    this.s.stage = "asking";
    peer.send({ t: "wait" });
    this.emit();
  }
  /** 能不能记住：固定地址都能，局域网里只有在认得出的网络上的 App 和 Mac。 */
  private keepable(kind: PhoneHello["kind"], near: boolean) {
    if (!this.fx) return false;
    if (near) return !!kind && !!this.near?.here;
    return this.gateVia === "fixed" || (this.gateVia === "lan" && !!kind && !!this.pairingNetwork && this.pairingNetwork === this.near?.hash);
  }
  /** 有别人正用着，或者电脑上正等着配新的一台。 */
  private taken() {
    return this.s.stage === "asking" || (this.s.stage === "ready" && !!this.s.url) || (this.s.stage === "live" && !this.s.phone?.idle);
  }
  /** 只连这一次的那台断线以后又回来：口令和 token 都得对。 */
  private resume(peer: Peer, info: PhoneHello) {
    const guest = this.guest, a = Buffer.from(info.token ?? ""), b = Buffer.from(guest?.token ?? "");
    if (!guest || a.length !== b.length || !timingSafeEqual(a, b)) {
      peer.send({ t: "no", why: "used" });
      return peer.end();
    }
    // 断网时旧 TCP 可能尚未关闭，先撤销旧连接再恢复。
    if (this.token !== guest.token && this.taken()) {
      peer.send({ t: "no", why: "busy" });
      return peer.end();
    }
    this.yield();
    clearTimeout(guest.timer);
    this.enter(peer, guest.token, { name: guest.name, kind: guest.kind }, false);
    this.allow();
  }
  /** 换成这一台，状态里别的都清掉。 */
  private enter(peer: Peer, token: string, phone: { name: string; kind?: PhoneHello["kind"]; device?: string; keepable?: true }, near: boolean) {
    this.conn = peer;
    this.token = token;
    this.localPeer = near;
    this.s.via = near ? "lan" : this.gateVia!;
    this.s.phone = { since: this.now(), ...phone };
    if (!phone.kind) delete this.s.phone.kind;
    delete this.s.error;
    delete this.s.url;
    delete this.s.expires;
    this.gate?.revoke();
  }
  /** 电脑上刚输对配对码：输的人就在电脑前，不用再点允许。 */
  private paired(peer: Peer, info: PhoneHello, slot: Slot, near: boolean) {
    if (!this.takes(near)) return peer.end();
    const keep = this.keepable(info.kind, near);
    if (this.s.stage === "asking") this.conn?.send({ t: "no", why: "used" });
    this.yield(this.s.stage === "live");
    this.enter(peer, b64(newSecret()), { name: info.name, kind: info.kind, ...(keep && { keepable: true }) }, near);
    const made = keep ? this.keep(info.was) : undefined;
    if (!made) this.welcome(slot.key);
    this.pairing.drop(slot, this.s.phone!.name);
    this.allow(made);
  }
  /** 记住眼下这一台。 */
  private keep(was?: string) {
    const lan = this.s.via === "lan", phone = this.s.phone!;
    if (lan) this.near?.set(true);
    // 同一台手机重新配了一次：旧的那条不留，免得列表里出现两台一样的
    if (was) this.fx!.forget(was);
    const { name, ...made } = this.fx!.remember(phone.name, this.now(), phone.kind, lan || undefined);
    phone.name = name;
    phone.device = made.id;
    this.s.devices = this.fx!.list();
    this.near?.reconcile();
    return made;
  }
  /** 记不住的只连这一次。key 是配对码算出来的，扫码进来的就是那张二维码的口令。 */
  private welcome(key?: Uint8Array) {
    clearTimeout(this.guest?.timer);
    this.guest = { token: this.token!, name: this.s.phone!.name, kind: this.s.phone!.kind };
    this.gate?.hold(key);
  }
  /** 记住的手机回来了：不用再问。 */
  private returning(peer: Peer, dev: string, kind: PhoneHello["kind"], near: boolean) {
    const mine = this.s.stage === "live" && this.s.phone?.device === dev;
    if (!mine && this.taken()) {
      peer.send({ t: "no", why: "busy" });
      return peer.end();
    }
    const available = near ? this.near?.state?.open && (this.s.stage !== "starting" || this.waitingFixed)
      : this.gateVia === "fixed" && ["standby", "ready", "live"].includes(this.s.stage);
    // 门正在开，没有别人占着：不说 busy，它等一下自己再来
    const device = available ? this.fx?.returning(dev, this.now()) : undefined;
    if (!device) return peer.end();
    this.yield();
    this.s.devices = this.fx!.list();
    this.enter(peer, b64(newSecret()), { name: device.name, device: dev, kind, keepable: true }, near);
    this.allow();
  }
  /** keep：记住这台手机，以后它直接连。局域网只记原生客户端。 */
  async decide(ok: boolean, keep = false) {
    if (ok && keep && this.s.stage === "asking" && this.s.via === "lan" && this.s.phone?.keepable) {
      const peer = this.conn;
      await this.near?.refresh();
      if (peer !== this.conn) return;
    }
    if (this.s.stage !== "asking" || !this.conn) return;
    if (!ok || this.now() >= this.deadline) {
      this.conn.send({ t: "no", why: "denied" });
      return this.rest();
    }
    this.token = b64(newSecret());
    if (keep && this.s.phone?.keepable && this.keepable(this.s.phone.kind, false)) return this.allow(this.keep(this.was));
    this.welcome();
    this.allow();
  }
  private allow(keep?: { id: string; key: string }) {
    this.arm(0);
    this.tell = false;
    this.s.stage = "live";
    this.display ||= this.displays[0]?.id ?? "";
    this.quality = this.conn?.point ? "auto" : "sharp";
    this.fit = undefined;
    const peer = this.conn!;
    const can: Can[] = peer.point && executable(this.deps.helper) ? ["point", "crisp"] : [];
    this.keysEnabled = this.rawCapable && executable(this.deps.helper);
    if (this.keysEnabled) can.push("keys");
    this.deps.devicesChanged?.();
    this.desk = this.deps.desk?.(m => { if (this.conn === peer && !this.s.phone?.idle) peer.send(m); }, can, this.s.phone?.device, this.s.phone?.device ? "d:" + this.s.phone.device : "p:" + this.token);
    if (this.deps.reviews) this.setAsks(this.deps.reviews(), true);
    this.conn!.send({
      t: "ok", can, macVersion: this.deps.macVersion, press: true,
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
      ...(this.s.phone?.device && this.s.phone.kind && this.near ? { near: this.near.id } : {}),
    });
    this.conn!.send({ t: "asks", list: this.asks });
    this.board = this.deps.board?.() ?? this.board;
    this.conn!.send({ t: "board", talks: this.board });
    // 留出 ok 后的第一趟往返，让直接进入对话的客户端先声明不看画面。
    this.eyes = true;
    this.initial = setTimeout(() => {
      this.initial = undefined;
      if (this.conn === peer) this.show();
    }, 120);
    this.begin();
    this.emit();
    this.who("front");
  }
  private disconnect(peer: Peer) {
    if (peer !== this.conn) return;
    this.endInputs();
    this.conn = undefined;
    this.rest();
  }
  private pause(gone = false) {
    const desk = this.desk;
    this.desk = undefined;
    this.leaving = undefined;
    this.cleanup = Promise.allSettled([this.cleanup, desk?.close(gone)]).then(() => {});
    this.watch(null);
    if (this.s.stage === "live") this.toHost({ t: "stop" });
    this.halt();
    this.who("gone");
  }
  /** 输入助手和画面都收掉。连接不在了，idle 的计时也跟着作废。 */
  private halt() {
    this.pressUntil.clear();
    this.cancelInitial();
    this.calmDown();
    this.lamp = false;
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    if (this.s.phone) delete this.s.phone.idle;
    this.pending = this.acked = this.offset = 0;
    this.recovery.watch(false);
    this.relay = false;
    this.route = undefined;
    this.asked = undefined;
    this.clearPicture();
    clearInterval(this.poll);
    if (this.helper) {
      this.release();
      this.helper.stdin?.end();
      this.settle(this.helper);
      this.helper = undefined;
    }
  }
  /**
   * 手机切到后台：画面和输入助手都停掉，连接、口令、看着的对话留着。
   * 说了 tell 的一直连着等提醒；没说的十分钟没回来就收掉，它回到前台再接。
   */
  private idle(tell = false) {
    if (this.s.stage !== "live" || !this.s.phone) return;
    if (this.s.phone.idle && tell === this.tell) return;
    this.tell = tell;
    this.conn?.calm(true);
    if (this.s.phone.idle) {
      // 第二次 rest 可以撤回等提醒的约定，不重置帧号。
      this.expireIdle();
      return;
    }
    this.toHost({ t: "stop" });
    // 手机还保持着原来的连接，累计帧号不会因休眠归零。连在途帧也计入下一次采集的偏移。
    const delivered = this.acked + this.pending;
    this.halt();
    this.acked = this.offset = delivered;
    delete this.s.phone.link;
    this.s.phone.idle = true;
    clearTimeout(this.detailTimer);
    this.detailTimer = undefined;
    this.expireIdle();
    this.emit();
    this.who("back");
  }
  private expireIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    if (!this.tell) this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      if (this.s.stage === "live" && this.s.phone?.idle) this.rest();
    }, 600000);
  }
  /** 手机回到前台：接着采画面，输入助手重新起一个。 */
  private wake() {
    if (!this.s.phone?.idle) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    this.conn?.calm(false);
    this.tell = false;
    delete this.s.phone.idle;
    this.conn?.send({ t: "asks", list: this.asks });
    this.conn?.send({ t: "board", talks: this.board });
    this.sendDetail();
    this.begin();
    this.emit();
    this.who("front");
  }
  private cancelInitial() {
    clearTimeout(this.initial);
    this.initial = undefined;
  }
  private receive(msg: PhoneMsg) {
    switch (msg.t) {
      case "call": {
        const desk = this.desk, peer = this.conn;
        if (!desk || !peer) return;
        const off = msg.do === "power.do" && msg.arg.do === "dark";
        if (off) this.hush = this.now();
        void desk.call(msg).then(back => {
          if (off && !back.ok) this.hush = undefined;
          if (this.desk !== desk || this.conn !== peer) return;
          if (back.ok) this.touch();
          peer.send(back);
        });
        return;
      }
      case "bye":
        // 手机自己要走，不用回它；只连这一次的也就到此为止
        if (this.guest?.token === this.token) this.dismiss();
        return this.rest();
      case "ping":
        return this.conn?.send({ t: "pong", at: msg.at });
      case "watch":
        return this.watch(msg.talk);
      case "answer": {
        if (this.s.phone?.idle) return;
        const entry = [...this.reviews].find(([, a]) => a.id === msg.id && !a.answered);
        if (!entry || !this.asks.some(a => a.id === msg.id && accepts(a, msg.ok, msg.picks, msg.keep)))
          return this.conn?.send({ t: "asks", list: this.asks });
        const [id, review] = entry;
        this.touch();
        if (!this.answer) return;
        // 先交给后台。保存失败时保留原卡，同步推送新名单时也不能再回答旧卡。
        const done = () => {
          if (this.reviews.get(id) !== review) return;
          review.answered = true;
          this.asks = this.asks.filter((a) => a.id !== msg.id);
          this.conn?.send({ t: "asks", list: this.asks });
        };
        const failed = () => this.conn?.send({t:"asks",list:this.asks});
        try {
          const result = msg.keep ? this.answer(id,msg.ok,undefined,msg.keep)
            : msg.picks ? this.answer(id,msg.ok,msg.picks) : this.answer(id,msg.ok);
          if (result && typeof (result as Promise<unknown>).then === "function") {
            void Promise.resolve(result).then(done, failed);
            return;
          }
          done();
        } catch { failed(); }
        return;
      }
      case "input":
        return this.action(msg.e, msg.id, msg.epoch);
      case "eyes": {
        const start = this.initial || !this.eyes || this.s.phone?.idle;
        this.cancelInitial();
        if (msg.on) {
          this.eyes = true;
          this.wake();
          if (start) this.show();
        } else if (this.eyes) {
          this.eyes = false;
          this.stopPicture();
        }
        return;
      }
      case "look":
        if (msg.display !== undefined && !this.displays.some((d) => d.id === msg.display)) return;
        this.touch();
        const first = this.initial || this.s.phone?.idle;
        this.cancelInitial();
        if (msg.display !== undefined && msg.display !== this.display) this.release();
        this.display = msg.display ?? this.display;
        this.quality = msg.quality ?? this.quality;
        this.wake();
        return first ? this.show() : this.startCapture();
      case "fit": {
        if (!this.conn?.point) return;
        const was = this.need, had = this.fit, q = this.quality;
        this.fit ??= { px: new Map() };
        if (msg.px !== undefined) this.fit.px.set(this.display, this.fit.last = msg.px);
        this.quality = msg.quality ?? this.quality;
        // 还没开始采、停着没看的时候只记下来，开始时一起带过去
        if (!this.needsCapture || (had && was === this.need && q === this.quality)) return;
        const say = { quality: this.quality, still: this.need };
        this.toHost({ t: "fit", ...say });
        return this.write({ k: "fit", epoch: this.epoch, ...say });
      }
      case "rest":
        return this.idle(msg.tell);
      case "relay":
        if (!this.needsCapture) return;
        if (this.relay && this.s.phone?.link === "relay") return this.toHost({ t: "again" });
        this.relay = true;
        return this.toHost(msg);
      case "ack":
        if (msg.n <= this.acked || msg.n > this.acked + this.pending) return;
        this.pending -= msg.n - this.acked;
        this.acked = msg.n;
        return this.toHost({ t: "ack", n: msg.n - this.offset, ...(this.conn?.parcels && { parts: true as const }), ...this.pipe(true) });
      case "able":
        this.conn?.split();
        return this.tellRoute();
      case "got":
        return this.conn?.parcels?.got(msg.n, msg.at);
      case "retry":
        if (this.needsCapture) this.toHost(msg);
        return;
      case "rtc":
        if (this.needsCapture) this.toHost(msg);
        return;
    }
  }

  /** 算清晰度要用的：一来一回最少多久。 */
  private pipe(done = false) {
    const p = this.conn?.parcels, lag = Math.min(p?.base ?? Infinity, this.conn?.lag ?? Infinity), held = done && p ? p.waited : 0;
    if (done && p) p.waited = 0;
    return { ...(this.fit && lag < Infinity && { lag: Math.round(lag + held) }) };
  }
  /** 第 n 张没送完就不要了：名额还回去，告诉采集窗口手机没见到它。 */
  private dropped(n: number | undefined) {
    if (n === undefined || n <= this.acked || n > this.acked + this.pending) return;
    this.pending -= n - this.acked;
    this.acked = n;
    this.toHost({ t: "ack", n: n - this.offset, cut: true, ...this.pipe() });
  }
  private tellRoute() {
    if (!this.route || !this.connected || this.s.phone?.idle || !this.conn?.parcels) return;
    const near = this.route.link === "relay" && this.route.same && this.s.phone?.kind === "app" && !this.localPeer && this.near?.state && !this.near.state.here;
    this.conn.send({ t: "route", route: this.route, ...(near && { near: true as const }) });
  }
  private toHost(msg: HostIn) {
    if (this.capture?.readyState === WebSocket.OPEN) this.capture.send(JSON.stringify(msg));
  }
  private touch(injected = false) {
    this.deps.activity?.(injected);
  }

  // ---------- 画面。断了只影响画面，自己重试，连接不动 ----------

  /** 有人在看画面。 */
  private get watched() { return this.connected && this.eyes && !this.s.phone?.idle; }
  /** 首次开窗后才有屏幕列表，不能用 display 或采集页连接来判断需求。 */
  get needsCapture() { return this.watched && !this.initial && !this.mac?.dark && !this.asleep; }

  private clearPicture() {
    this.kept = [];
    this.conn?.parcels?.clear();
    this.asked = undefined;
    this.spot = undefined;
    clearInterval(this.where);
    this.where = undefined;
    this.loop?.disable();
    this.loop = undefined;
  }
  private pollCursor() {
    if (!this.needsCapture || !this.helper || this.where) return;
    this.where = setInterval(() => this.write({ k: "where" }), this.conn?.point ? 33 : 125);
    (this.loop = monitorEventLoopDelay({ resolution: LOOP })).enable();
  }
  private stopPicture() {
    // 首次看屏时，助手可能直到这时才报告熄屏。保留这一次点亮意图。
    if (!this.watched || this.asleep) this.lamp = false;
    this.calmDown();
    this.toHost({ t: "stop" });
    this.write({ k: "stopFrames" });
    this.release();
    this.clearPicture();
    this.recovery.watch(false);
    this.relay = false;
    if (this.s.phone) delete this.s.phone.link;
    this.emit();
  }
  /** 有人要看画面了：黑着就点亮，然后开始采。 */
  private show() {
    if (!this.watched || this.asleep) return;
    this.lamp = true;
    this.glow();
    this.resumePicture();
  }
  private resumePicture() {
    if (!this.needsCapture) return;
    this.emit();
    this.pollCursor();
    this.startCapture();
    // 采集窗口是连上以后外壳才开的，给它一点时间；一直没来才算断了
    if ((this.capture?.readyState === WebSocket.OPEN && this.displays.length) || this.lost) return;
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.lose(), 5000);
  }
  private glow() {
    if (!this.lamp || !this.mac) return;
    this.lamp = false;
    if (this.mac.dark && this.hush === undefined) void this.light();
  }
  private tellMac() {
    if (!this.connected || this.s.phone?.idle || (!this.mac && !this.lost)) return;
    const p = { t: "mac" as const, dark: !!this.mac?.dark, locked: this.mac?.locked, ...(this.lost && { picture: "lost" as const }) };
    const said = JSON.stringify(p);
    if (said === this.told) return;
    this.told = said;
    this.push(p);
  }
  /** 屏幕黑没黑、锁没锁。 */
  private screen(next: { dark: boolean; locked?: boolean }) {
    const was = this.mac;
    this.mac = next;
    // 又亮过了，上次那下熄屏就算过去了。刚点下去、还没黑的那一会儿不算
    if (!next.dark && (was?.dark || this.now() - (this.hush ?? 0) > 5000)) this.hush = undefined;
    if (next.dark && !was?.dark) {
      this.darkAt = this.now();
      if (this.watched) this.stopPicture();
      else this.calmDown();
    }
    this.tellMac();
    this.glow();
    const lit = was?.dark && !next.dark, opened = was?.locked && next.locked === false;
    if (lit && this.needsCapture) this.resumePicture();
    else if (!this.initial && opened && this.lost) this.recover();
  }
  private unlink() {
    this.recovery.watch(false);
    this.relay = false;
    if (!this.s.phone?.link) return;
    delete this.s.phone.link;
    this.emit();
  }
  /** 画面这一摊重新来过：不再算断了，也不再重试。 */
  private calmDown() {
    clearTimeout(this.retry);
    this.queued = this.lost = false;
    this.tries = 0;
  }
  /** 采不到画面。排好了下一次的，再报也不提前、不多排。 */
  private lose() {
    if (!this.needsCapture) return;
    this.clearPicture();
    if (!this.lost) {
      this.lost = true;
      this.release();
      this.write({ k: "stopFrames" });
      this.unlink();
      this.tellMac();
    }
    if (this.queued) return;
    this.queued = true;
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.recover(), WAITS[this.tries++] ?? LONG);
  }
  /** 马上再试一次。 */
  private recover() {
    clearTimeout(this.retry);
    this.queued = false;
    if (!this.needsCapture) return;
    this.launch();
    if (this.capture?.readyState === WebSocket.OPEN && this.display && this.displays.length) this.startCapture();
    else this.lose();
  }

  /** 停着不动时长边最多发多少。留四分之一余量，手机上轻轻放大一点不用重发。 */
  private get need() {
    if (this.quality === "smooth") return 1280;
    if (!this.fit) return 1920;
    if (this.quality === "sharp") return STILL_MAX;
    const px = this.fit.px.get(this.display) ?? this.fit.last;
    return px === undefined ? 1920 : Math.min(STILL_MAX, Math.max(1280, Math.ceil(px * 1.25 / 64) * 64));
  }
  private startCapture() {
    if (!this.needsCapture || !this.display || !this.displays.length || this.capture?.readyState !== WebSocket.OPEN) return;
    this.pollCursor();
    clearTimeout(this.retry);
    this.queued = false;
    // 试了以后好也不说、坏也不说，过一阵再试
    if (this.lost) this.retry = setTimeout(() => this.recover(), LONG);
    // 中转时切屏，采集端从零计数，手机仍沿用原来的帧号。
    this.acked += this.pending;
    this.offset = this.acked;
    this.pending = 0;
    this.recovery.watch(false);
    this.relay = false;
    delete this.s.phone!.link;
    this.seq = this.barrier = 0;
    this.asked = undefined;
    this.route = undefined;
    this.conn?.parcels?.clear();
    this.ahead = undefined;
    this.cursorKey = "";
    if (this.conn && this.delivered.has(this.conn)) this.release();
    this.epoch++;
    const extra = this.conn?.point ? { epoch: this.epoch } : {};
    this.kept = [];
    this.write({ k: "display", id: this.display, quality:this.quality, still: this.need, ...extra });
    this.toHost({ t: "start", display: this.display, quality: this.quality, ice, ...extra, ...(this.fit && this.conn?.point && { still: this.need }) });
  }
  attachHost(ws: WebSocket) {
    this.capture?.terminate();
    this.capture = ws;
    this.kept = [];
    this.displays = [];
    ws.on("error", () => ws.terminate());
    ws.on("close", () => {
      if (ws !== this.capture) return;
      this.capture = undefined;
      this.kept = [];
      this.lose();
    });
    ws.on("message", (data: Buffer, binary) => {
      if (ws !== this.capture || ws.readyState !== WebSocket.OPEN) return;
      const active = this.s.stage === "live" && !this.s.phone?.idle ? this.conn : undefined;
      if (binary) {
        if (
          active &&
          this.needsCapture &&
          this.relay &&
          this.pending < 2 &&
          data.length <= 4 * 1024 * 1024 &&
          data[0] === 255 &&
          data[1] === 216 &&
          data.at(-2) === 255 &&
          data.at(-1) === 217
        ) {
          this.pending++;
          this.dropped(active.jpeg(data, this.acked + this.pending));
        }
        return;
      }
      if (data.length > 256 * 1024) return;
      const msg = parse(data.toString());
      if (!host(msg)) return;
      if (msg.t === "ready") {
        const was = this.displays, old = was.find((d) => d.id === this.display);
        // 熄屏时系统会说一块屏幕也没有：留着原来选的那块，亮了接着看它
        if (active && this.display && !msg.displays.length) return this.lose();
        this.displays = msg.displays;
        if (!this.displays.some((d) => d.id === this.display)) this.display = this.displays[0]?.id ?? "";
        if (active) {
          // 屏幕没变就什么都不做：重来一遍画面要黑一下
          if (JSON.stringify(was) === JSON.stringify(this.displays)) {
            if (this.lost) this.recover();
            return;
          }
          // 允许的时候采集窗口还没就绪：屏幕列表补给手机
          active.send({ t: "displays", list: this.displays, display: this.display });
          const now = this.displays.find((d) => d.id === this.display);
          if (old && old.id !== now?.id) this.release();
          if (!this.initial && (this.lost || !old || !now || old.id !== now.id || old.w !== now.w || old.h !== now.h)) this.startCapture();
        }
        return;
      }
      if (msg.t === "stats") return this.minute(msg);
      if (!active || !this.needsCapture) return;
      switch (msg.t) {
        case "cut":
          return this.dropped(active.parcels?.cut());
        case "route": {
          const r = this.route = msg.route, mine = msg.mine || "none", theirs = msg.theirs || "none";
          this.deps.log(`remote: route ${r.link === "direct" ? `direct ${r.pair ?? "?"}` : `relay ${r.why}${r.same ? " same-nat" : ""}`}, mac ${mine}, phone ${theirs}, retries ${msg.tries}`);
          this.emit();
          return this.tellRoute();
        }
        case "failed":
          if (msg.epoch !== undefined && msg.epoch !== this.epoch) return;
          return this.lose();
        case "input":
          if (this.s.phone?.link === "direct") this.action(msg.e, msg.id, msg.epoch);
          return;
        case "rtc":
          if (msg.sdp?.type === "offer") this.recovery.offer();
          return active.send(msg);
        case "pace":
          if (msg.epoch === this.epoch) this.write({ k: "pace", epoch: msg.epoch, edge: msg.edge, gap: msg.gap });
          return;
        case "look":
          if (this.mac?.dark || msg.display !== this.display || (this.conn?.point && msg.epoch !== this.epoch)) return;
          if (this.conn?.point) {
            this.cursorKey = "";
            if (!msg.local) this.write({k:"stopFrames"});
          }
          this.s.phone!.link = msg.link;
          this.relay = msg.link === "relay";
          this.recovery.watch(this.relay);
          if (!this.relay) {
            active.parcels?.clear();
            // 小块带帧号，跨直连沿用累计值，迟到的 got 和 ack 就碰不到新图。
            this.acked = this.offset = active.parcels ? this.acked + this.pending : 0;
            this.pending = 0;
          }
          active.send({ ...msg, order: this.epoch });
          this.calmDown();
          this.tellMac();
          this.emit();
      }
    });
  }

  /** 每分钟一行：慢在哪一段。只有时间和张数。 */
  private minute(msg: Extract<FromCapture, { t: "stats" }>) {
    const p = this.conn?.parcels, ms: Record<string, [number, number] | undefined> = { ...msg.ms, inject: spread(this.injects) };
    if (p?.queued.length) ms.queue = spread(p.queued);
    if (msg.link === "relay") { const lag = this.pipe().lag; if (lag !== undefined) ms.rtt = [Math.round(lag), Math.round(lag)]; }
    if (this.loop) ms.hub = [this.loop.percentile(50), this.loop.percentile(99)].map(n => Math.max(0, Math.round(n / 1e6) - LOOP)) as [number, number];
    this.deps.log(`remote: minute ${msg.link} frames ${msg.frames} load1 ${loadavg()[0]!.toFixed(1)}${Object.entries(ms).map(([k, v]) => v ? ` ${k} ${v[0]}/${v[1]}ms` : "").join("")}${p ? ` flight ${p.most >> 10}K cuts ${p.cuts}` : ""}`);
    this.injects = [];
    if (p) { p.queued = []; p.most = p.cuts = 0; }
    this.loop?.reset();
  }
  private release() {
    this.endInputs();
    this.lift();
  }
  private lift() {
    this.write({ k: "release" });
    this.pressed.clear();
    this.ahead = undefined;
  }

  private readonly delivered = new WeakMap<Peer, {
    epoch?: number; done: number; waiting: Map<number, InputMsg>; timer?: NodeJS.Timeout;
  }>();

  private endInputs() {
    if (!this.conn) return;
    const q = this.delivered.get(this.conn);
    if (!q) return;
    clearTimeout(q.timer);
    this.delivered.delete(this.conn);
  }

  private action(e: InputMsg, id?: number, epoch?: number) {
    if (id === undefined) return this.input(e);
    const peer = this.conn;
    if (!peer || (epoch !== undefined && (epoch !== this.epoch || !this.s.phone?.link))) return;
    let q = this.delivered.get(peer);
    if (!q || q.epoch !== epoch) {
      if (q?.epoch !== undefined) return;
      this.endInputs();
      q = { epoch, done: 0, waiting: new Map() };
      this.delivered.set(peer, q);
    }
    if (id > q.done && !q.waiting.has(id)) {
      q.waiting.set(id, e);
    }
    this.drain(peer);
  }

  private drain(peer: Peer, expired = false) {
    const q = this.delivered.get(peer);
    if (!q || peer !== this.conn) return;
    while (q.waiting.size) {
      if (!q.waiting.has(q.done + 1)) {
        if (!expired && q.waiting.size < 256) break;
        this.lift();
        q.done = Math.min(...q.waiting.keys()) - 1;
      }
      const e = q.waiting.get(++q.done)!;
      q.waiting.delete(q.done);
      this.input(e);
    }
    if (q.epoch !== undefined && q.done) peer.send({ t: "applied", epoch: q.epoch, id: q.done });
    if (!q.waiting.size) {
      clearTimeout(q.timer);
      q.timer = undefined;
    } else if (!q.timer) {
      // 后来的操作不能反复延长缺号的期限。缺的可能是松手，跳过前先全部松开。
      q.timer = setTimeout(() => {
        if (this.conn !== peer || this.delivered.get(peer) !== q || (q.epoch !== undefined && q.epoch !== this.epoch)) return;
        q.timer = undefined;
        this.drain(peer, true);
      }, 300);
    }
  }

  private input(e: InputMsg) {
    // 手机看不见屏幕的时候点的东西不算数：免得后台的误触动了电脑
    if (this.s.stage !== "live" || !this.conn || !this.s.perms.input) return;
    if (e.k === "press" && !Object.hasOwn(rawCodes, e.code)) return;
    if (this.s.phone?.idle || !this.helper || (!this.eyes && e.k !== "media")) return;
    // 先看管道再改按键记录，触发换助手的那条消息也可能正是抬键。
    if (this.blocked(this.helper)) return;
    // 和 raw 分开记，只有转发过按下的键才准免限额抬起一次。
    if (e.k === "press" && !e.down) {
      this.pressUntil.delete(e.code);
      if (this.pressed.delete("press:" + e.code)) this.write(e);
      return;
    }
    if (this.mac?.dark && e.k !== "media") return this.stir(e);
    const now = this.now();
    while (this.times.length && now - this.times[0] >= 1000) this.times.shift();
    // 抬键只允许对应一次已经转发的按下，不占限额，也不能被重复挤掉。
    if (e.k === "raw") {
      if (!this.keysEnabled) return;
      if (!e.down) {
        if (!this.pressed.delete(e.code)) return;
        this.touch(true);
        return this.write(e);
      }
      if (e.again && (!this.pressed.has(e.code) || this.times.length >= 360)) return;
    }
    // 留出抬键的余量，避免拖动把松手事件挤掉。
    const limit = e.k === "up" ? 400 : e.k === "move" || e.k === "to" || e.k === "drag" || e.k === "point" || e.k === "scroll" ? 390 : 398;
    if (this.times.length >= limit) {
      if (e.k === "up") this.lift();
      return;
    }
    if ("seq" in e) {
      if (!this.conn?.point || e.epoch !== this.epoch || e.seq <= this.seq || !this.s.phone?.link) return;
      if ("after" in e) {
        // 数据通道之间没有顺序保证。先到的拖动必须等到按下，点按后的移动也一样。
        if (e.after > this.barrier && (!this.ahead || this.ahead.seq < e.seq)) this.ahead = e;
        if (e.after !== this.barrier) return;
      } else this.barrier = e.seq;
      this.seq = e.seq;
    }
    if (e.k === "raw") this.pressed.add(e.code);
    if (e.k === "press") {
      this.pressUntil.set(e.code, now + 1500);
      this.pressed.add("press:" + e.code);
    }
    this.times.push(now);
    this.touch(true);
    this.write(e);
    if (acts(e)) {
      // 紧跟着问一句鼠标在哪：答话里带着做到第几下了，顺便量出从收到到做完花了多久
      if ("seq" in e) { this.asked ??= { seq: e.seq, at: performance.now() }; this.write({ k: "where" }); }
      if (this.relay) {
        this.conn?.parcels?.hold();
        this.toHost({ t: "hot", parts: !!this.conn?.parcels });
      }
    }
    if (this.ahead && "after" in this.ahead && this.ahead.after <= this.barrier) {
      const next = this.ahead;
      this.ahead = undefined;
      this.input(next);
    }
  }
  /** 屏幕黑着时动了一下：和真鼠标一样只点亮，这一下不算点击。 */
  private stir(e: InputMsg) {
    if (e.k === "press") {
      const now = this.now(), until = this.pressUntil.get(e.code) ?? 0;
      this.pressUntil.set(e.code, now + 1500);
      if (until > now) return;
    }
    if (e.k === "up" || e.k === "settle" || (e.k === "raw" && (!e.down || e.again)) || ("phase" in e && (e.phase === "end" || e.phase === "cancel"))) return;
    // 刚点完熄屏，手指离开时带出来的那点移动不算
    if (MOVES.has(e.k) && this.now() - this.darkAt < 1500) return;
    void this.light();
  }
  private rememberKeys() {
    for (const key of this.pressed) this.stranded.add(key.replace(/^press:/, ""));
  }
  private blocked(child: ReturnType<typeof spawn>) {
    if (child === this.stopping) return true;
    if ((child.stdin?.writableLength ?? 0) <= 1024 * 1024) return false;
    this.replaceHelper(child);
    return true;
  }
  // 主队列能动时给助手时间松键。卡住时只强杀这一代，不因后续写入重置期限。
  private replaceHelper(child: ReturnType<typeof spawn>) {
    if (child !== this.helper || child === this.stopping) return;
    this.stopping = child;
    this.rememberKeys();
    const timeout = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }, 500);
    timeout.unref();
    child.once("exit", () => clearTimeout(timeout));
    child.kill("SIGTERM");
  }
  private write(msg: ToHelper | { k: "release"; codes: string[] }) {
    const stream = this.helper?.stdin;
    if (!stream?.writable || this.blocked(this.helper!)) return;
    // 助手一时读不过来：移动和问位置的丢掉，后面还会有；攒到一兆就是卡死了，换一个
    if (stream.writableLength > 256 * 1024 && (MOVES.has(msg.k) || msg.k === "where" || msg.k === "status")) return;
    stream.write(JSON.stringify(msg) + "\n");
  }
  /** 让助手做一件事，等它回那一句。没有助手在跑就临时起一个，做完收掉。没做成是 undefined。 */
  private order(msg: ToHelper, reply: "locked" | "lit" | "unlocked", ms: number) {
    return new Promise<Heard | undefined>(resolve => {
      if (this.orders.has(reply) || !executable(this.deps.helper)) return resolve(undefined);
      const own = this.helper ? undefined : spawn(this.deps.helper, [], { env: plainEnv(), stdio: ["pipe", "pipe", "ignore"] });
      const end = (v?: Heard) => {
        // 上一次临时起的助手退出得晚，别把后面这次的等待也撤了
        if (this.orders.get(reply)?.end !== end) return;
        this.orders.delete(reply);
        clearTimeout(timer);
        if (own) {
          own.stdin.end();
          setTimeout(() => own.kill("SIGKILL"), 2000).unref();
        }
        resolve(v);
      };
      const timer = setTimeout(end, ms);
      this.orders.set(reply, { child: own ?? this.helper, end });
      if (!own) return this.write(msg);
      own.on("error", () => end()).on("exit", () => end());
      own.stdin.on("error", () => end());
      createInterface({ input: own.stdout }).on("line", line => this.heard(own, parse(line)));
      own.stdin.write(JSON.stringify(msg) + "\n");
    });
  }
  /** 这个助手没了，等它回话的都不用等了。 */
  private settle(child: unknown) {
    for (const o of [...this.orders.values()]) if (o.child === child) o.end();
  }
  /** 助手说的话里，和有没有人连着无关的那几句。 */
  private heard(child: unknown, v: unknown) {
    if (!object(v)) return true;
    if (v.k === "keyGuard") {
      const { state, taps } = v;
      if ((state === "on" || state === "off" || state === "failed") &&
          typeof taps === "number" && Number.isSafeInteger(taps) && taps >= 2) {
        this.deps.log(`remote: key guard ${state} taps ${taps}`);
      }
      return true;
    }
    if (v.k === "mac") {
      if (typeof v.dark === "boolean") this.screen({ dark: v.dark, locked: typeof v.locked === "boolean" ? v.locked : undefined });
      return true;
    }
    const wanted = this.orders.get(String(v.k));
    if (!wanted) return false;
    if (wanted.child === child) wanted.end(v);
    return true;
  }
  /** 助手自己退出了：重新起一个。一分钟里退了五次还不行，就当没有输入权限，连接照样留着。 */
  private fell(child: ReturnType<typeof spawn>) {
    if (child !== this.helper) return;
    this.deps.log("remote: input helper unavailable");
    this.settle(child);
    // 正常处理 SIGTERM 的助手在退出前已经松过。崩溃或被强杀时由下一代补齐。
    if (child === this.stopping && child.exitCode === 0 && this.s.perms.input) this.stranded.clear();
    else this.rememberKeys();
    this.stopping = undefined;
    this.helper = undefined;
    this.pressed.clear();
    clearInterval(this.poll);
    this.clearPicture();
    this.falls.push(this.now());
    this.launch();
    if (!this.helper) {
      this.mac = undefined;
      this.s.perms = { ...this.s.perms, input: false };
      this.conn?.send({ t: "perms", ...this.s.perms });
      this.emit();
    }
    // 没有光标的那种画面是助手采的，它没了画面就停在那儿，得从头来
    if (!this.initial) this.startCapture();
  }
  /** 新连上、从后台回来：上次听说的屏幕状态早过时了，等助手重新说。 */
  private begin() {
    this.told = "";
    this.mac = undefined;
    this.launch();
  }
  private launch() {
    if (this.helper || !executable(this.deps.helper)) return;
    this.falls = this.falls.filter(at => this.now() - at < 60000);
    if (this.falls.length > 5) return;
    // 常驻助手自己每三秒上报权限，临时助手的旧快照不能再覆盖它。
    this.cancelPermissionCheck();
    const child = (this.helper = spawn(this.deps.helper, [], { env: plainEnv(), stdio: ["pipe", "pipe", "ignore", "pipe"] }));
    // 只有本机采集窗能收这条管道。头部是采集轮次和 JPEG 字节数，切屏前的尾帧丢掉。
    // 原画一张几兆，管道一次只给几十 KB。攒够一张再拼，来一块拼一次会把同一张抄几十遍。
    let parts: Buffer[] = [], got = 0, want = 8;
    child.stdio[3]?.on("data", (chunk: Buffer) => {
      if (this.helper !== child) return;
      parts.push(chunk);
      got += chunk.length;
      while (got >= want) {
        let all = parts.length === 1 ? parts[0]! : Buffer.concat(parts, got);
        while (all.length >= 8) {
          // 长度的最高两位是给采集窗口看的记号（动着的、分块的），原样带过去
          const epoch = all.readUInt32BE(), n = all.readUInt32BE(4) & 0x3fffffff;
          // 对不上长度就再也找不回边界，只能换一个助手
          if (!n || n > 16 * 1024 * 1024) return this.replaceHelper(child);
          want = n + 8;
          if (all.length < want) break;
          this.feed(epoch, all.subarray(0, want));
          all = all.subarray(want);
          want = 8;
        }
        parts = all.length ? [all] : [];
        got = all.length;
      }
    });
    child.stdio[3]?.on("error", () => {});
    const fail = () => this.fell(child);
    child.on("error", fail).on("exit", fail);
    child.stdin!.on("error", () => this.replaceHelper(child));
    let reported = false;
    createInterface({ input: child.stdout! }).on("line", (line) => {
      const v = parse(line);
      // 手机断开时已清空 helper，仍要记下旧助手撤掉保护的回话。
      if (child !== this.helper && !(object(v) && v.k === "keyGuard")) return;
      if (this.heard(child, v) || !object(v)) return;
      if (v.k === "screenLost" && v.epoch === this.epoch) return this.lose();
      if (v.k === "at") {
        if (this.asked && v.epoch === this.epoch && Number(v.seq) >= this.asked.seq) {
          this.injects.push(performance.now() - this.asked.at);
          this.asked = undefined;
        }
        return this.cursor(v.x, v.y, v);
      }
      if (v.k !== "status" || typeof v.input !== "boolean" || typeof v.screen !== "boolean") return;
      if (v.input && this.stranded.size) {
        // 新助手首次上报时没权限，等恢复后在开放输入前补松。
        if (reported && !this.s.perms.input) this.write({ k: "release", codes: [...this.stranded] });
        this.stranded.clear();
      }
      this.rawCapable = v.keys === true;
      if (!this.rawCapable) this.keysEnabled = false;
      if (reported && v.input === this.s.perms.input && v.screen === this.s.perms.screen) return;
      reported = true;
      if (!v.input && this.s.perms.input) {
        // 此时系统已不接收抬键，等权限恢复或新助手接手再补一次。
        this.rememberKeys();
        this.release();
      }
      this.s.perms = { input: v.input, screen: v.screen };
      this.conn?.send({ t: "perms", ...this.s.perms });
      this.emit();
    });
    // 管道保序，补抬必须早于位置查询、采集和后续输入。收到状态回执前保留以防再次崩溃。
    if (this.stranded.size) this.write({ k: "release", codes: [...this.stranded] });
    this.pollCursor();
    this.write({ k: "status" });
    this.poll = setInterval(() => this.write({ k: "status" }), 3000);
  }
  private kept: Buffer[] = [];
  /** 助手的一张画面交给采集窗口。窗口一时读不过来就只留最新的：停下来以后只有这一张原画，丢了不会再有。 */
  private feed(epoch: number, data: Buffer) {
    if (!this.needsCapture || !this.displays.length || !this.conn?.point || this.epoch !== epoch || this.capture?.readyState !== WebSocket.OPEN) return;
    // 只补一小块的要跟着它那张整图走：整图不能丢，补的那块都是对整图说的，留最新一块就行
    const patch = (b: Buffer) => (b.readUInt32BE(4) & 0x40000000) !== 0 && b.readUInt16BE(14) === 0;
    if (!patch(data)) this.kept = [];
    else if (this.kept.length && patch(this.kept.at(-1)!)) this.kept.pop();
    this.kept.push(data);
    this.pour();
  }
  private pour() {
    const ws = this.capture;
    while (this.kept.length && ws?.readyState === WebSocket.OPEN && ws.bufferedAmount < 1024 * 1024) ws.send(this.kept.shift()!, () => this.pour());
  }
  /** 鼠标挪了才告诉手机；手机在后台时不发。 */
  private cursor(x: unknown, y: unknown, v: Record<string, unknown>) {
    if (typeof x !== "number" || typeof y !== "number" || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return;
    if (!this.needsCapture || !this.conn) return;
    if (this.conn.point) {
      const {epoch, seq, shape} = v;
      if (!this.s.phone?.link || epoch !== this.epoch || typeof seq !== "number" ||
          (shape !== "arrow" && shape !== "hand" && shape !== "text")) return;
      const key = [x,y,epoch,seq,shape].join(",");
      if (key === this.cursorKey) return;
      this.cursorKey = key;
      this.conn.send({t:"cursor", x,y,epoch,seq,shape});
      return;
    }
    if (this.spot && Math.abs(this.spot.x - x) < 5e-4 && Math.abs(this.spot.y - y) < 5e-4) return;
    this.spot = { x, y };
    this.conn.send({ t: "cursor", x: Math.round(x * 1e4) / 1e4, y: Math.round(y * 1e4) / 1e4 });
  }
  /** 没连着手机时也能查权限、弹系统的授权窗口：起一个助手，问完就关。 */
  private once(msg: HelperIn, ready?: () => void) {
    if (this.helper) { this.write(msg); return ready?.(); }
    if (!this.deps.helper) return ready?.();
    // 等旧进程退出再取最新快照。合并连续刷新，不能让刷新顶掉用户点的申请。
    if (this.permissionProbe) {
      const probe = this.permissionProbe;
      if (msg.k === "ask" || !probe.next) probe.next = msg;
      if (ready) probe.ready = ready;
      return;
    }
    const child = spawn(this.deps.helper, [], { env: plainEnv(), stdio: ["pipe", "pipe", "ignore"] });
    let cancelled = false;
    const probe: PermissionProbe = {
      ready,
      cancel: () => {
        if (cancelled) return;
        cancelled = true;
        clearTimeout(timeout);
        // 临时助手只处理权限，主线程等待系统对话框时可能无法响应 SIGTERM。
        child.kill("SIGKILL");
      },
    };
    this.permissionProbe = probe;
    // 系统授权对话框可能要等人操作，普通查询沿用原来的等待时限。
    const timeout = setTimeout(probe.cancel, msg.k === "ask" ? 60_000 : 1500);
    timeout.unref();
    child.on("error", () => this.deps.log("remote: input helper unavailable"));
    child.once("close", () => {
      clearTimeout(timeout);
      this.permissionProbe = undefined;
      if (probe.next) this.once(probe.next, probe.ready);
      else probe.ready?.();
    });
    child.stdin.on("error", () => undefined);
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (cancelled || probe.next || this.permissionProbe !== probe) return;
      const v = parse(line);
      if (this.heard(child, v) || !object(v) || v.k !== "status" || typeof v.input !== "boolean" || typeof v.screen !== "boolean") return;
      this.rawCapable = v.keys === true;
      probe.ready?.();
      probe.ready = undefined;
      if (this.permissionPoll && v[this.permissionPoll.what]) this.stopPermissionPoll();
      if (this.permissionReturn && v[this.permissionReturn]) this.permissionReturn = undefined;
      if (v.input === this.s.perms.input && v.screen === this.s.perms.screen) return;
      this.s.perms = { input: v.input, screen: v.screen };
      this.emit();
    });
    child.stdin.end(JSON.stringify(msg) + "\n" + JSON.stringify({ k: "status" }) + "\n");
  }
  askPermission(what: "screen" | "input") {
    if (this.shut || this.suspended || this.asleep) return;
    this.permissionReturn = undefined;
    this.startPermissionPoll(what);
    this.once({ k: "ask", what });
    try { this.deps.ask?.(what); } catch { /* 通知外壳失败不影响进程 */ }
    const run = this.deps.open ?? openUrl;
    try {
      void Promise.resolve(run("/usr/bin/open", [PREF[what]])).catch(() => undefined);
    } catch { /* 打不开系统设置不影响进程 */ }
  }
  private startPermissionPoll(what: "screen" | "input") {
    this.stopPermissionPoll();
    if (this.helper || !this.deps.helper) return;
    let remaining = 30;
    const timer = setInterval(() => {
      if (--remaining === 0) {
        this.stopPermissionPoll();
        this.permissionReturn = what;
      }
      if (!this.permissionProbe) this.once({ k: "status" });
    }, 2000);
    timer.unref();
    this.permissionPoll = { what, timer };
  }
  private stopPermissionPoll() {
    clearInterval(this.permissionPoll?.timer);
    this.permissionPoll = undefined;
  }
  private cancelPermissionCheck() {
    this.permissionReturn = undefined;
    this.stopPermissionPoll();
    const probe = this.permissionProbe;
    if (!probe) return;
    probe.next = undefined;
    probe.cancel();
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
  /** 只有点过申请且自动复查已结束，下一次回到本机窗口才补查一次。 */
  focusPermissions() {
    if (!this.permissionReturn || this.shut || this.suspended || this.asleep) return;
    this.permissionReturn = undefined;
    this.once({ k: "status" });
  }
  /** 看一眼权限给了没有。用户从系统设置里回来时叫它。 */
  look() {
    this.permissionReturn = undefined;
    if (!this.helper && !this.shut && !this.suspended && !this.asleep) this.once({ k: "status" });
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
    if (this.gateVia === "fixed" && this.localPeer) this.closeGate();
    else if (this.s.via === "fixed" && this.s.stage !== "off") this.close();
    this.s.fixed = { host: host.trim().toLowerCase().slice(0, 253), state: "making" };
    this.emit();
    void this.fx
      .make(host, ac.signal)
      .then(
        () => { if (!this.conn) this.s.via = "fixed"; },
        (e: Error) => { this.s.fixed = { host: this.s.fixed?.host ?? "", state: "error", why: e.message }; },
      )
      .finally(() => {
        this.making = undefined;
        if (this.shut) return;
        this.sync();
        this.near?.reconcile();
        this.emit();
        this.boot();
      });
  }
  async unfix() {
    if (!this.fx || this.making) return;
    if (this.gateVia === "fixed" && this.localPeer) this.closeGate();
    else if (this.s.via === "fixed" && this.s.stage !== "off") this.close();
    const ac = (this.making = new AbortController());
    await this.fx.drop(ac.signal).finally(() => { this.making = undefined; });
    this.near?.reconcile();
    if (this.s.via === "fixed") this.s.via = "tunnel";
    this.deps.devicesChanged?.();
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
    if (!on && this.localPeer && this.gateVia === "fixed") this.closeGate();
    if (!on && this.s.stage === "standby") return this.close();
    this.emit();
    this.boot();
  }
  forget(id: string) {
    if (!this.fx) return;
    const here = this.s.phone?.device === id;
    this.fx.forget(id);
    this.deps.devicesChanged?.();
    this.sync();
    this.near?.reconcile();
    // 走固定地址的只断开：它自己接回来时门会说不认了，它就换成配对码。先说了断开，它会停在那儿不再回来。
    // 局域网里不会告诉它钥匙作废了，不说一声它会一直重连
    if ((here && this.s.phone?.device === id) || (this.s.stage === "standby" && !this.waits())) this.rest(here && this.localPeer);
    else this.emit();
    this.deps.left?.("d:" + id);
  }
}
