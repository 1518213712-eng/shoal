import type { Can, PowerDo, PushMsg } from "../../../product/desk";
import type { Crop, ToHelper, Hello as PhoneHello } from "../../../product/phone";
import type { DeskWindow } from "../../../product/extras";
import type { View, Windows } from "../windows";
import type { DeskSession } from "./desk";
import { accessSync, constants, statSync } from "node:fs";
import type { FromPhone as PhoneMsg, ToCapture as HostIn, Control as InputMsg, PointInput, Quality, MobileReview } from "../../../product/phone";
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
  PhoneDetail,
  PhoneTalk,
  RemoteError,
} from "../../../shared/remote";
import { b64, newSecret } from "../../../shared/secure";
import { gateway, type Peer } from "./gateway";
import type { Remote as RemoteState } from "../../../product/contract";
import { Near, type NearDeps } from "./near";
import { Fixed } from "./fixed";
import { reach } from "./reach";
import { findTunnel, tunnel } from "./tunnel";
import { installCloudflared } from "./install";
import { accepts } from "./reviews";
import { host, lanAddress, object, parse } from "./validate";

export function executable(file: string) {
  try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; }
}

export interface RemoteDeps extends NearDeps {
  desk?(push: (msg: PushMsg) => void, can: Can[], device: string | undefined, owner: string): DeskSession;
  windows?: Windows;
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
  private desk?: DeskSession;
  private leaving?: Peer;
  private cleanup = Promise.resolve();
  private crop?: Crop;
  private lockReply?: (ok: boolean) => void;
  private selected?: DeskWindow;
  private switching = false;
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
  private near?: Near;
  private gateVia?: RemoteState["via"];
  private waitingFixed = false;
  private pairingNetwork?: string;
  private localPeer = false;
  private eyes = true;
  private rawCapable = false;
  private keysEnabled = false;
  private pressed = new Set<string>();
  private initial?: NodeJS.Timeout;
  private gate?: ReturnType<typeof gateway>;
  private link?: ReturnType<typeof tunnel>;
  private timer?: NodeJS.Timeout;
  private deadline = 0;
  private peer?: Peer;
  private token?: string;
  private capture?: WebSocket;
  private displays: Display[] = [];
  private display = "";
  private quality: Quality = "sharp";
  private epoch = 0;
  private seq = 0;
  private barrier = 0;
  private ahead?: PointInput;
  private cursorKey = "";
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
  private suspended = false;
  private asleep = false;

  constructor(private deps: RemoteDeps) {
    this.now = deps.now ?? Date.now;
    this.find = deps.cloudflared ?? findTunnel;
    if (deps.dir) this.fx = new Fixed(deps.dir, this.find, deps.log, deps.home, this.now);
    const addresses = (this.deps.addresses ?? lanList)();
    this.s = { stage: "off", via: this.fx?.host ? "fixed" : addresses.length ? "lan" : "tunnel", perms: { screen: false, input: false }, tunnel: !!this.find(), login: false, devices: [], always: true, lan: addresses };
    this.sync();
    if (deps.dir) this.near = new Near(deps.dir, deps, () => !!this.fx?.hasNative,
      (address, port) => this.gateway("lan", address, port), () => {
        if (this.localPeer && !this.near?.state?.open) return this.rest();
        if (this.gateVia === "lan" && this.s.phone?.device && !this.localPeer &&
            (!this.near?.here || this.pairingNetwork !== this.near.hash)) return this.rest();
        if (this.s.stage === "asking" && this.s.via === "lan" && this.pairingNetwork && this.pairingNetwork !== this.near?.hash)
          return this.rest();
        this.emit();
      });
  }
  /** 固定地址、记住的手机这几样，照存着的摆到状态里。正在建、没建成的那一格留着。 */
  private sync() {
    const fx = this.fx, host = fx?.host, was = this.s.fixed;
    this.s.login = !!fx?.loggedIn(); this.s.devices = fx?.list() ?? []; this.s.always = fx?.always ?? true;
    if (host) this.s.fixed = { host, state: "ok" }; else if (was?.state === "ok") delete this.s.fixed;
  }
  /** 应用开着就等记住的手机来。 */
  private waits = () => !this.shut && !this.suspended && !!this.fx?.host && this.fx.always && this.fx.hasFixed;
  /** 切换网络时不能把刚才点的允许套到新网络上。 */
  async setNear(on: boolean) {
    const hash = this.near?.hash;
    if (on) await this.near?.refresh();
    if (!on || hash && hash === this.near?.hash) this.near?.set(on);
  }
  network(sleep: boolean) {
    this.asleep = sleep;
    if (sleep) this.near?.suspend();
    else if (!this.shut && !this.suspended) return this.near?.boot();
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
  async away(what: PowerDo, undo?: true) {
    if (!this.desk || !this.peer || what === "lock" || what === "dark") return;
    const peer = this.peer;
    if (undo && this.leaving !== peer) return;
    this.leaving = undo ? undefined : peer;
    await peer.flush({ t: "push", p: { t: "away", do: what, undo } });
    if (!undo && this.peer !== peer) throw new Error("offline");
  }
  lock() {
    return new Promise<void>((resolve, reject) => {
      if (!this.helper || this.lockReply) return reject(new Error("offline"));
      const timer = setTimeout(() => this.lockReply?.(false), 5000);
      this.lockReply = ok => {
        clearTimeout(timer);
        this.lockReply = undefined;
        if (ok) resolve(); else reject(new Error("lock"));
      };
      this.write({ k: "lock" });
    });
  }

  state() {
    return structuredClone(this.near?.state ? { ...this.s, near: this.near.state } : this.s);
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
    const talk = this.local(() => this.deps.detail?.(this.watching!));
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

  setAsks(list: MobileReview[], silent = false) {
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
    if (!silent && this.s.stage === "live" && !this.s.phone?.idle) this.peer?.send({ t: "asks", list: this.asks });
  }
  private arm(ms: number) {
    clearTimeout(this.timer);
    this.deadline = ms ? this.now() + ms : 0;
    if (ms) this.timer = setTimeout(() => this.expire(), ms);
  }
  private expire() {
    if (this.s.stage === "asking") void this.decide(false);
    else this.stop();
  }

  private gateway(via: RemoteState["via"], address: string, nearPort?: number) {
    // 只开附近设备时不经过 start，也要向助手查一次版本能力。
    if (nearPort !== undefined && !this.gate && !this.helper) this.once({ k: "status" });
    return (this.deps.listen ?? gateway)(this.deps.phoneDir, address, {
      nearPort,
      now: this.now,
      point: () => executable(this.deps.helper),
      connect: (peer, info, dev) => this.connect(peer, info, dev, nearPort !== undefined),
      device: id => via === "fixed" || nearPort !== undefined ? this.fx?.key(id, nearPort !== undefined) : undefined,
      previous: id => via !== "tunnel" ? this.fx?.key(id, via === "lan") : undefined,
      home: (id) => this.s.devices.some((d) => d.id === id && d.home),
      allowed: (peer) => peer === this.peer && this.s.stage === "live",
      receive: (msg) => this.receive(msg),
      disconnect: (peer) => this.disconnect(peer),
      // 口令猜错太多：只收掉这张码
      stop: () => { if (nearPort === undefined && (this.s.stage === "ready" || this.s.stage === "asking")) this.rest(); },
    });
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
      await new Promise<void>(resolve => this.once({ k: "status" }, resolve));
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
      const link = (this.link = this.fx!.open(port, () => {
        if (this.link !== link) return;
        if (this.localPeer) this.closeGate();
        else this.close("tunnel-failed");
      }));
      this.waitingFixed = quiet;
      const url = await link.url;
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
  /** 这一次连接结束了。有记住的手机等着就留着门，不然全关。 */
  private rest() {
    this.localPeer = false;
    if (!this.gate || this.gateVia !== "fixed" || !this.waits()) {
      this.close();
      if (this.waits()) this.boot();
      return;
    }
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
  suspend() {
    this.suspended = true;
    this.near?.suspend();
    this.stopPermissionPoll();
    this.close();
  }
  /** 后台要退了：全关，也不再自己起来。 */
  shutdown() {
    this.shut = true;
    this.near?.suspend();
    clearTimeout(this.again);
    this.stopPermissionPoll();
    this.making?.abort();
    this.close();
    return this.cleanup;
  }
  private closeGate() {
    this.waitingFixed = false;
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
    this.peer?.send({ t: "no", why: "closed" });
    this.peer?.end();
    this.peer = undefined;
    this.token = undefined;
    this.closeGate();
    this.pause();
    this.times = [];
    this.display = "";
    this.quality = "sharp";
    this.s = { stage: error ? "error" : "off", via: this.s.via, tunnel: this.s.tunnel, perms: this.s.perms, login: this.s.login, devices: this.s.devices, always: this.s.always, ...(this.s.lan ? { lan: this.s.lan } : {}), ...(this.s.fixed ? { fixed: this.s.fixed } : {}), ...(error ? { error } : {}) };
    this.emit();
    // 等着的时候隧道断了、画面没采到：过一会儿自己再等上，人不在电脑前没法来点
    if (error && this.waits()) this.again = setTimeout(() => this.boot(), 20000);
  }
  private connect(peer: Peer, info: PhoneHello, dev: string | undefined, near: boolean) {
    if (dev !== undefined) return this.returning(peer, dev, info.kind, near);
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
    const keepable = this.s.via === "fixed" || (this.s.via === "lan" && info.kind && this.pairingNetwork && this.pairingNetwork === this.near?.hash);
    this.s.phone = { name: info.name, since: this.now(), ...(info.kind && { kind: info.kind }), ...(keepable && { keepable: true }) };
    this.s.stage = "asking";
    peer.send({ t: "wait" });
    this.emit();
  }
  /** 记住的手机回来了：不用再问。 */
  private returning(peer: Peer, dev: string, kind: PhoneHello["kind"], near: boolean) {
    const transfer = this.homeId === dev, mine = this.s.phone?.device === dev;
    // 正在给别的手机配对、或者别的手机正连着：等它完
    const taken = this.s.stage === "asking" || (this.s.stage === "ready" && !!this.s.url) || (this.s.stage === "live" && !mine && !transfer && !this.s.phone?.idle);
    const available = near ? this.near?.state?.open && (this.s.stage !== "starting" || this.waitingFixed)
      : this.gateVia === "fixed" && ["standby", "ready", "live"].includes(this.s.stage);
    if (!this.fx || taken || !available) {
      peer.send({ t: "no", why: "busy" });
      return peer.end();
    }
    const device = this.fx.returning(dev, this.now());
    if (!device) return peer.end();
    // 码用掉了才清：要码的那台 Safari 中途断线重连（会再走一次 allow）不能把它弄丢
    if (transfer) this.homeId = undefined;
    // Safari 可能还在后台，明确结束这一次，避免它自动重连。
    if (this.peer) {
      this.peer.send({ t: "no", why: this.desk?.opened ? "moved" : "closed" });
      this.peer.end();
      this.pause();
    }
    this.peer = peer;
    this.token = b64(newSecret());
    this.s.devices = this.fx.list();
    this.localPeer = near;
    this.s.via = near ? "lan" : "fixed";
    delete this.s.error;
    this.s.phone = { name: device.name, since: this.now(), device: dev, kind, keepable: true };
    delete this.s.url;
    delete this.s.expires;
    this.gate?.revoke();
    this.allow(device.keep);
  }
  /** keep：记住这台手机，以后它直接连。局域网只记原生客户端。 */
  async decide(ok: boolean, keep = false) {
    if (ok && keep && this.s.stage === "asking" && this.s.via === "lan" && this.s.phone?.keepable) {
      const peer = this.peer;
      await this.near?.refresh();
      if (peer !== this.peer) return;
    }
    if (this.s.stage !== "asking" || !this.peer) return;
    if (!ok || this.now() >= this.deadline) {
      this.peer.send({ t: "no", why: "denied" });
      this.peer.end();
      this.peer = undefined;
      return this.rest();
    }
    this.token = b64(newSecret());
    // 二维码的口令留到这一次结束：没记住的手机断线重连还要用它
    const lan = this.s.via === "lan";
    if (keep && this.s.phone?.keepable && this.fx && (!lan || this.pairingNetwork === this.near?.hash)) {
      if (lan) this.near?.set(true);
      // 同一台手机重新扫了一次：旧的那条不留，免得列表里出现两台一样的
      if (this.was) this.fx.forget(this.was);
      const made = this.fx.remember(this.s.phone.name, this.now(), undefined, this.s.phone.kind, lan || undefined);
      this.near?.reconcile();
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
    this.quality = this.peer?.point ? "auto" : "sharp";
    const peer = this.peer!;
    const can: Can[] = peer.point && executable(this.deps.helper) ? ["point"] : [];
    this.keysEnabled = this.rawCapable && executable(this.deps.helper);
    if (this.keysEnabled) can.push("keys");
    this.deps.devicesChanged?.();
    this.desk = this.deps.desk?.(m => { if (this.peer === peer) peer.send(m); }, can, this.s.phone?.device, this.s.phone?.device ? "d:" + this.s.phone.device : "p:" + this.token);
    if (this.deps.reviews) this.setAsks(this.deps.reviews(), true);
    this.peer!.send({
      t: "ok", can,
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
    this.peer!.send({ t: "asks", list: this.asks });
    this.board = this.deps.board?.() ?? this.board;
    this.peer!.send({ t: "board", talks: this.board });
    this.launch();
    this.write({ k: "wake" });
    // 留出 ok 后的第一趟往返，让直接进入对话的客户端先声明不看画面。
    this.eyes = true;
    this.initial = setTimeout(() => {
      this.initial = undefined;
      if (this.peer === peer) this.startCapture();
    }, 120);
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
    const desk = this.desk;
    this.desk = undefined;
    this.leaving = undefined;
    this.crop = this.selected = undefined;
    this.cleanup = Promise.allSettled([this.cleanup, desk?.close(), this.deps.windows?.disconnect()]).then(() => {});
    this.watch(null);
    if (this.s.stage === "live") this.toHost({ t: "stop" });
    this.halt();
  }
  /** 输入助手和画面都收掉。连接不在了，idle 的计时也跟着作废。 */
  private halt() {
    this.cancelInitial();
    this.lockReply?.(false);
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    if (this.s.phone) delete this.s.phone.idle;
    this.pending = this.acked = this.offset = 0;
    this.relay = false;
    clearInterval(this.poll);
    clearInterval(this.where);
    this.spot = undefined;
    if (this.helper) {
      this.release();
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
  private cancelInitial() {
    clearTimeout(this.initial);
    this.initial = undefined;
  }
  private receive(msg: PhoneMsg) {
    switch (msg.t) {
      case "call": {
        const desk = this.desk, peer = this.peer;
        if (!desk || !peer) return;
        void desk.call(msg).then(back => {
          if (this.desk !== desk || this.peer !== peer) return;
          if (back.ok) this.touch();
          peer.send(back);
        });
        return;
      }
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
        this.touch();
        review.answered = true;
        this.asks = this.asks.filter((a) => a.id !== msg.id);
        this.peer?.send({ t: "asks", list: this.asks });
        return msg.picks ? this.answer?.(id, msg.ok, msg.picks) : this.answer?.(id, msg.ok);
      }
      case "input":
        return this.input(msg.e);
      case "eyes": {
        const start = this.initial || !this.eyes || this.s.phone?.idle;
        this.cancelInitial();
        if (msg.on) {
          this.eyes = true;
          this.wake();
          if (start) this.startCapture();
        } else if (this.eyes) {
          this.eyes = false;
          this.toHost({ t: "stop" });
          this.write({ k: "stopFrames" });
          this.release();
          this.relay = false;
          if (this.s.phone) delete this.s.phone.link;
          this.emit();
        }
        return;
      }
      case "look":
        if (msg.display !== undefined && !this.displays.some((d) => d.id === msg.display)) return;
        this.touch();
        this.cancelInitial();
        if (msg.display !== undefined && this.crop) {
          this.display = msg.display;
          this.quality = msg.quality ?? this.quality;
          this.wake();
          this.full();
          void this.deps.windows?.disconnect().catch(() => this.deps.log("window restore failed"));
          return;
        }
        if (msg.display !== undefined && msg.display !== this.display) this.release();
        this.display = msg.display ?? this.display;
        this.quality = msg.quality ?? this.quality;
        this.wake();
        return this.startCapture();
      case "rest":
        return this.idle();
      case "relay":
        if (!this.eyes || this.relay && this.s.phone?.link === "relay") return;
        this.relay = true;
        return this.toHost(msg);
      case "ack":
        if (msg.n <= this.acked || msg.n > this.acked + this.pending) return;
        this.pending -= msg.n - this.acked;
        this.acked = msg.n;
        return this.toHost({ t: "ack", n: msg.n - this.offset });
      case "rtc":
        if (this.eyes) this.toHost(msg);
        return;
    }
  }

  private toHost(msg: HostIn) {
    if (this.capture?.readyState === WebSocket.OPEN) this.capture.send(JSON.stringify(msg));
  }
  private touch(injected = false) {
    this.deps.windows?.touch();
    this.deps.activity?.(injected);
  }

  windowCalls(w: Windows) {
    const peer = this.peer;
    const choose = async <T>(a: { id: number }, run: () => Promise<T>) => {
      const row = (await w.calls["windows.list"]({})).list.find(r => r.id === a.id);
      if (!row || this.peer !== peer || this.switching) throw new Error("window");
      this.switching = true;
      this.selected = row;
      try { return await run(); }
      catch (e) { if (this.peer === peer) this.full(); throw e; }
      finally { this.switching = false; }
    };
    return {
      ...w.calls,
      "windows.focus": (a: { id: number }) => choose(a, () => w.calls["windows.focus"](a)),
      "windows.fit": (a: { id: number; w: number; h: number }) => choose(a, () => w.calls["windows.fit"](a)),
    };
  }

  view(v?: View) {
    if (!v && this.switching) return;
    if (!v) return this.full(this.deps.windows?.gone || undefined);
    if (!this.selected || this.selected.id !== v.id) return;
    const display = this.deps.windows?.display();
    if (!display || !this.displays.some(d => d.id === display)) return this.fallback();
    const { id, app, title } = this.selected;
    const old = this.crop, crop = this.crop = { id, ...v.rect };
    this.peer?.send({ t: "push", p: { t: "view", window: { id, app, title, fitted: v.fitted || undefined } } });
    if (!this.eyes || this.s.phone?.idle) { this.display = display; return; }
    if (display === this.display && old?.id === id && old.w === crop.w && old.h === crop.h) {
      this.write({ k: "crop", epoch: this.epoch, crop });
      return;
    }
    if (display !== this.display || old && old.id !== id) this.release();
    this.display = display;
    this.startCapture();
  }
  private full(gone?: true) {
    if (!this.selected && !this.crop) return;
    this.release();
    this.crop = this.selected = undefined;
    this.peer?.send({ t: "push", p: { t: "view", gone } });
    if (this.connected && !this.s.phone?.idle) this.startCapture();
  }
  private fallback() {
    this.full(true);
    void this.deps.windows?.disconnect().catch(() => this.deps.log("window restore failed"));
  }

  private startCapture() {
    if (!this.eyes || !this.display || this.s.phone?.idle || !this.connected) return;
    this.cancelInitial();
    // 中转时切屏，采集端从零计数，手机仍沿用原来的帧号。
    this.acked += this.pending;
    this.offset = this.acked;
    this.pending = 0;
    this.relay = false;
    delete this.s.phone!.link;
    this.seq = this.barrier = 0;
    this.ahead = undefined;
    this.cursorKey = "";
    this.epoch++;
    const extra = this.peer?.point ? { epoch: this.epoch, crop: this.crop } : {};
    this.write({ k: "display", id: this.display, quality:this.quality, ...extra });
    this.toHost({ t: "start", display: this.display, quality: this.quality, ice, ...extra });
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
          if (this.crop && old?.id !== now?.id) return this.fallback();
          if (old && old.id !== now?.id) this.release();
          if (!this.initial && (!old || !now || old.id !== now.id || old.w !== now.w || old.h !== now.h)) this.startCapture();
        }
        return;
      }
      if (!active || !this.eyes) return;
      switch (msg.t) {
        case "failed":
          if (msg.epoch !== undefined && msg.epoch !== this.epoch) return;
          if (msg.why === "crop") return this.crop ? this.fallback() : undefined;
          return this.close("capture");
        case "input":
          if (this.s.phone?.link === "direct") this.input(msg.e);
          return;
        case "rtc":
          return active.send(msg);
        case "look":
          if (msg.display !== this.display || (this.peer?.point && msg.epoch !== this.epoch)) return;
          if (this.peer?.point) {
            this.cursorKey = "";
            if (!msg.local) this.write({k:"stopFrames"});
          }
          this.s.phone!.link = msg.link;
          this.relay = msg.link === "relay";
          if (!this.relay) this.pending = this.acked = this.offset = 0;
          active.send(msg);
          this.emit();
      }
    });
  }

  private release() {
    this.pressed.clear();
    this.write({ k: "release" });
  }

  private input(e: InputMsg) {
    // 手机看不见屏幕的时候点的东西不算数：免得后台的误触动了电脑
    if (this.s.phone?.idle || !this.helper || (!this.eyes && e.k !== "media")) return;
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
    if (this.times.length >= limit) return;
    if ("seq" in e) {
      if (!this.peer?.point || e.epoch !== this.epoch || e.seq <= this.seq || !this.s.phone?.link) return;
      if ("after" in e) {
        // 数据通道之间没有顺序保证。先到的拖动必须等到按下，点按后的移动也一样。
        if (e.after > this.barrier && (!this.ahead || this.ahead.seq < e.seq)) this.ahead = e;
        if (e.after !== this.barrier) return;
      } else this.barrier = e.seq;
      this.seq = e.seq;
    }
    if (e.k === "raw") this.pressed.add(e.code);
    this.times.push(now);
    this.touch(true);
    this.write(e);
    if (this.ahead && "after" in this.ahead && this.ahead.after <= this.barrier) {
      const next = this.ahead;
      this.ahead = undefined;
      this.input(next);
    }
  }
  private write(msg: ToHelper) {
    const stream = this.helper?.stdin;
    if (stream && stream.writableLength > 256 * 1024 && msg.k !== "release") return this.close("capture");
    if (stream?.writable) {
      if (msg.k === "wake") this.deps.activity?.(true);
      stream.write(JSON.stringify(msg) + "\n");
    }
  }
  private launch() {
    if (!executable(this.deps.helper)) return;
    const child = (this.helper = spawn(this.deps.helper, [], { env: plainEnv(), stdio: ["pipe", "pipe", "ignore", "pipe"] }));
    // 只有本机采集窗能收这条管道。头部是采集轮次和 JPEG 字节数，切屏前的尾帧丢掉。
    let pending = Buffer.alloc(0);
    child.stdio[3]?.on("data", (chunk: Buffer) => {
      if (this.helper !== child) return;
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 8) {
        const epoch = pending.readUInt32BE(), n = pending.readUInt32BE(4);
        if (!n || n > 16 * 1024 * 1024) return this.close("capture");
        if (pending.length < n + 8) break;
        if (this.eyes && this.peer?.point && this.epoch === epoch && this.capture?.readyState === WebSocket.OPEN &&
            this.capture.bufferedAmount < 1024 * 1024) this.capture.send(pending.subarray(0, n+8));
        pending = pending.subarray(n+8);
      }
    });
    child.stdio[3]?.on("error", () => {});
    const fail = () => {
      if (child !== this.helper) return;
      this.deps.log("remote: input helper unavailable");
      this.close("capture");
    };
    child.on("error", fail).on("exit", fail);
    child.stdin!.on("error", fail);
    createInterface({ input: child.stdout! }).on("line", (line) => {
      if (child !== this.helper) return;
      const v = parse(line);
      if (object(v) && v.k === "locked") return this.lockReply?.(v.ok === true);
      if (this.eyes && object(v) && v.k === "screenLost" && v.epoch === this.epoch) return this.crop ? this.fallback() : this.close("capture");
      if (object(v) && v.k === "at") return this.cursor(v.x, v.y, v);
      if (!object(v) || v.k !== "status" || typeof v.input !== "boolean" || typeof v.screen !== "boolean") return;
      this.rawCapable = v.keys === true;
      if (!this.rawCapable) this.keysEnabled = false;
      this.s.perms = { input: v.input, screen: v.screen };
      this.peer?.send({ t: "perms", ...this.s.perms });
      this.emit();
    });
    this.write({ k: "status" });
    this.poll = setInterval(() => this.write({ k: "status" }), 3000);
    this.where = setInterval(() => { if (this.eyes) this.write({ k: "where" }); }, this.peer?.point ? 33 : 125);
  }
  /** 鼠标挪了才告诉手机；手机在后台时不发。 */
  private cursor(x: unknown, y: unknown, v: Record<string, unknown>) {
    if (typeof x !== "number" || typeof y !== "number" || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return;
    if (!this.eyes || !this.peer || this.s.stage !== "live" || this.s.phone?.idle) return;
    if (this.peer.point) {
      const {epoch, seq, shape} = v;
      if (!this.s.phone?.link || epoch !== this.epoch || typeof seq !== "number" ||
          (shape !== "arrow" && shape !== "hand" && shape !== "text")) return;
      const key = [x,y,epoch,seq,shape].join(",");
      if (key === this.cursorKey) return;
      this.cursorKey = key;
      this.peer.send({t:"cursor", x,y,epoch,seq,shape});
      return;
    }
    if (this.spot && Math.abs(this.spot.x - x) < 5e-4 && Math.abs(this.spot.y - y) < 5e-4) return;
    this.spot = { x, y };
    this.peer.send({ t: "cursor", x: Math.round(x * 1e4) / 1e4, y: Math.round(y * 1e4) / 1e4 });
  }
  /** 没连着手机时也能查权限、弹系统的授权窗口：起一个助手，问完就关。 */
  private once(msg: HelperIn, ready?: () => void) {
    if (this.helper) { this.write(msg); return ready?.(); }
    if (!this.deps.helper) return ready?.();
    const child = spawn(this.deps.helper, [], { env: plainEnv(), stdio: ["pipe", "pipe", "ignore"] });
    child.on("error", () => this.deps.log("remote: input helper unavailable"));
    if (ready) child.once("close", ready);
    child.stdin.on("error", () => undefined);
    createInterface({ input: child.stdout }).on("line", (line) => {
      const v = parse(line);
      if (!object(v) || v.k !== "status" || typeof v.input !== "boolean" || typeof v.screen !== "boolean") return;
      this.rawCapable = v.keys === true;
      ready?.();
      if (v.input === this.s.perms.input && v.screen === this.s.perms.screen) return;
      this.s.perms = { input: v.input, screen: v.screen };
      if (v.input && v.screen) this.stopPermissionPoll();
      this.emit();
    });
    child.stdin.write(JSON.stringify(msg) + "\n" + JSON.stringify({ k: "status" }) + "\n");
    setTimeout(() => { child.stdin.end(); ready?.(); }, 1500).unref();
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
    if (this.gateVia === "fixed" && this.localPeer) this.closeGate();
    else if (this.s.via === "fixed" && this.s.stage !== "off") this.close();
    this.s.fixed = { host: host.trim().toLowerCase().slice(0, 253), state: "making" };
    this.emit();
    void this.fx
      .make(host, ac.signal)
      .then(
        () => { if (!this.peer) this.s.via = "fixed"; },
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
    if ((here && this.s.phone?.device === id) || (this.s.stage === "standby" && !this.waits())) return this.rest();
    this.emit();
  }
}
