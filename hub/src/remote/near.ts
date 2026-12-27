import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { NEAR } from "../../../product/phone";
import { hire, killTree, plainEnv } from "../own";
import type { gateway } from "./gateway";
import { lanAddress } from "./validate";

type Network = { address: string; mac: string };
type Gate = ReturnType<typeof gateway>;
type Saved = { salt: string; id: string; networks: string[]; port: number };
export interface NearDeps {
  network?: () => Promise<Network | undefined>;
  register?: (id: string, port: number, failed: () => void) => () => void;
  listen?: typeof gateway;
  addresses?: () => string[];
}

function query(bin: string, args: string[]) {
  return new Promise<string>(resolve => {
    const child = hire(bin, args, { env: plainEnv(), stdio: ["ignore", "pipe", "ignore"], timeout: 1200 });
    let out = "";
    child.stdout.on("data", data => { if (out.length < 8192) out += data; });
    child.once("error", () => resolve(""));
    child.once("close", code => resolve(code === 0 ? out : ""));
  });
}

// 只读默认物理接口上的邻居缓存。VPN、未解析的网关和断网都按未知网络处理。
async function network(): Promise<Network | undefined> {
  const route = await query("/sbin/route", ["-n", "get", "default"]);
  const name = /interface:\s*(en\d+)\s/.exec(route)?.[1], ip = /gateway:\s*([\d.]+)\s/.exec(route)?.[1];
  if (!name || !ip) return;
  const address = networkInterfaces()[name]?.find(i => !i.internal && i.family === "IPv4" && lanAddress(i.address))?.address;
  if (!address) return;
  const arp = await query("/usr/sbin/arp", ["-n", ip]);
  const m = / at ((?:[\da-f]{1,2}:){5}[\da-f]{1,2}) on (en\d+)\b/i.exec(arp);
  if (m && m[2] === name) return { address, mac: m[1].toLowerCase().split(":").map(x => x.padStart(2, "0")).join(":") };
}

export function register(id: string, port: number, failed: () => void, bin = "/usr/bin/dns-sd") {
  const c = hire(bin, ["-R", id, NEAR.type, "local.", String(port), "id=" + id, "v=" + NEAR.v],
    { env: plainEnv(), stdio: "ignore" });
  c.once("error", failed).once("exit", failed);
  return () => killTree(c);
}

export class Near {
  private data: Saved = { id: randomBytes(16).toString("hex"), salt: randomBytes(32).toString("hex"), port: 0, networks: [] };
  private readonly file: string;
  private current?: { hash: string; address: string };
  private gate?: Gate;
  private unregister?: () => void;
  private timer?: NodeJS.Timeout;
  private generation = 0;
  private suspended = false;
  private seen = { cards: "", at: 0 };
  /** busy：有人正看着画面。查一次要起两个进程，电脑忙的时候起一个就能让后台停几十到几百毫秒，这时点的那一下也跟着等。 */
  constructor(dir: string, private deps: NearDeps, private needed: () => boolean,
      private create: (address: string, port: number) => Gate, private changed: () => void, private busy: () => boolean = () => false) {
    this.file = join(dir, "near.json");
    try {
      const v: Saved = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (/^[a-f0-9]{32}$/.test(v.id) && /^[a-f0-9]{64}$/.test(v.salt) && Array.isArray(v.networks)
          && Number.isInteger(v.port) && (v.port === 0 || v.port >= 1024 && v.port <= 65535 && ![4790,4791].includes(v.port))) this.data = v;
    } catch { /* 还没允许过网络 */ }
  }
  private save() {
    fs.mkdirSync(join(this.file, ".."), { recursive: true, mode: 0o700 });
    const tmp = this.file + "." + process.pid + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  get id() {
    // 固定地址先记住的 App 也会保存编号，不能等第一次开局域网端口才写盘。
    if (!fs.existsSync(this.file)) this.save();
    return this.data.id;
  }
  get here() { return !!this.current && this.data.networks.includes(this.current.hash); }
  get state() { return this.current && { here: this.here, open: !!this.unregister }; }
  get address() { return this.current?.address; }
  get hash() { return this.current?.hash; }
  set(on: boolean) {
    if (!this.current) return;
    const hash = this.current.hash;
    if (this.here !== on) {
      const old = this.data.networks;
      this.data.networks = on ? [...old, hash] : old.filter(x => x !== hash);
      try { this.save(); } catch (e) { this.data.networks = old; throw e; }
    }
    this.reconcile();
    this.changed();
  }
  boot() {
    this.suspended = false;
    if (!this.timer) this.timer = setInterval(() => this.check(), 4000).unref();
    return this.refresh();
  }
  /** 网卡和地址一有变化马上查；一样的，有人看画面时隔 20 秒才查一次。 */
  private check() {
    const cards = JSON.stringify(networkInterfaces()), now = performance.now();
    if (this.busy() && cards === this.seen.cards && now - this.seen.at < 20_000) return;
    this.seen = { cards, at: now };
    void this.refresh();
  }
  suspend() {
    this.suspended = true;
    ++this.generation;
    clearInterval(this.timer);
    this.timer = undefined;
    this.current = undefined;
    this.close();
    this.changed();
  }
  async refresh() {
    if (this.suspended) return;
    const n = ++this.generation;
    let net: Network | undefined;
    try { net = await (this.deps.network ?? network)(); } catch { /* 未知网络不开门 */ }
    if (n !== this.generation) return;
    const next = net && lanAddress(net.address) && net.mac ? {
      address: net.address, hash: createHash("sha256").update(this.data.salt).update(net.mac).digest("hex"),
    } : undefined;
    if (next?.hash !== this.hash || next?.address !== this.address) {
      this.close();
      this.current = next;
      this.changed();
    }
    this.reconcile();
  }
  private close() {
    const gate = this.gate;
    this.gate = undefined;
    gate?.close();
    this.unregister?.();
    this.unregister = undefined;
  }
  reconcile() {
    if (!this.current || !this.here || !this.needed()) {
      if (this.gate) { this.close(); this.changed(); }
      return;
    }
    if (this.gate) return;
    const address = this.current.address;
    const gate = this.gate = this.create(address, this.data.port);
    const failed = () => {
      if (gate !== this.gate) return;
      this.close();
      this.changed();
    };
    void gate.port.then(port => {
      if (gate !== this.gate) return;
      if (!port) return failed();
      if (port !== this.data.port) {
        this.data.port = port;
        try { this.save(); } catch { this.data.port = 0; return failed(); }
      }
      gate.listen("http://" + address + ":" + port);
      this.unregister = (this.deps.register ?? register)(this.id, port, failed);
      this.changed();
    }).catch(failed);
  }
}
