// 固定地址和记住的手机。为什么要有：临时网址每次都变，手机一断线就得回电脑前重新扫码；
// 地址固定、手机记得住，人出门了才真的连得回来（docs/remote.md 的 C 节）。
//
// 固定地址是用户自己在 Cloudflare 上的域名开的一条命名隧道。建、删都要用户在界面上点了才做，
// 命令写死在这里。cloudflared 自己的登录凭据（~/.cloudflared/cert.pem）只看在不在，不读、不碰。
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { t } from "../../../product/i18n";
import type { RemoteDevice } from "../../../shared/remote";
import { b64, unb64 } from "../../../shared/secure";
import { hire, killTree, plainEnv } from "../own";

interface Device extends RemoteDevice { kind?: "app" | "mac"; local?: true; key: string }
interface Saved {
  fixed?: { host: string; tunnel: string; cred: string };
  always: boolean;
  devices: Device[];
  /** 待领不占记住的手机名额，避免要个码就挤掉一台。 */
  pending?: Device & { until: number };
  /** 我们自己建过解析的域名。只有这些才敢覆盖旧记录：别的名字上已经有东西，可能是用户的网站。 */
  made: string[];
}
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
/** 域名，或者只写前面那一段（cloudflared 会接上登录时选的那个域名）。 */
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const MOST = 8;

export class Fixed {
  private v: Saved = { always: true, devices: [], made: [] };
  private readonly file: string;
  constructor(private readonly dir: string, private readonly bin: () => string | undefined, private readonly log: (s: string) => void, private readonly home = os.homedir(), private readonly now = Date.now) {
    this.file = path.join(dir, "remote.json");
    try {
      const r = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<Saved>, f = r.fixed;
      this.v = {
        always: r.always !== false, made: Array.isArray(r.made) ? r.made.filter((x) => typeof x === "string") : [],
        devices: (Array.isArray(r.devices) ? r.devices : []).filter((d) => d && typeof d.id === "string" && unb64(String(d.key))?.length === 32 && typeof d.name === "string"),
        ...(f && HOST.test(String(f.host)) && UUID.test(String(f.tunnel)) && typeof f.cred === "string" ? { fixed: { host: f.host, tunnel: f.tunnel, cred: f.cred } } : {}),
      };
      const p = r.pending;
      if (p && typeof p.id === "string" && typeof p.name === "string" && unb64(String(p.key))?.length === 32 && Number.isFinite(p.until)) {
        this.v.pending = p;
        this.expire();
      }
    } catch { /* 第一次 */ }
  }
  private expire() {
    if (this.v.pending && this.v.pending.until <= this.now()) delete this.v.pending;
  }
  private save() {
    this.expire();
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(this.v), { mode: 0o600 }); fs.renameSync(tmp, this.file);
  }
  get host() { return this.v.fixed?.host; }
  get always() { return this.v.always; }
  setAlways(on: boolean) { this.v.always = on; this.save(); }
  /** 给界面看的：没有钥匙。 */
  list() {
    return this.v.devices.map(({ key: _, kind, local, ...d }) => ({ ...d, ...(kind && { kind }) }));
  }
  private find(id: string) {
    this.expire();
    return this.v.pending?.id === id ? this.v.pending : this.v.devices.find((x) => x.id === id);
  }
  get hasFixed() { return this.v.devices.some(d => !d.local); }
  get hasNative() { return this.v.devices.some(d => d.kind === "app" || d.kind === "mac"); }
  key(id: string, near = false): Uint8Array | undefined {
    const d = this.find(id);
    if (!d || (near ? !d.kind || d === this.v.pending : d.local)) return;
    return unb64(d.key);
  }
  pend(name: string, now: number) {
    const id = b64(randomBytes(8)), key = b64(randomBytes(32));
    this.v.pending = { id, key, name, added: now, until: now + 600000 };
    this.save();
    return { id, key };
  }
  remember(name: string, now: number, homeId?: string, kind?: Device["kind"], local?: true) {
    const d: Device = { kind, local, id: homeId ?? b64(randomBytes(8)), key: b64(randomBytes(32)), name, added: now, seen: now, ...(homeId ? { home: true } : {}) };
    // 太多了就丢最久没来的：一个人没有这么多手机
    this.v.devices = [d, ...this.v.devices].sort((a, b) => (b.seen ?? b.added) - (a.seen ?? a.added)).slice(0, MOST);
    this.save();
    return { id: d.id, key: d.key };
  }
  returning(id: string, now: number) {
    const d = this.find(id);
    if (!d) return;
    if (d === this.v.pending) {
      delete this.v.pending;
      return { name: d.name, keep: this.remember(d.name, now, id) };
    }
    d.seen = now;
    this.save();
    return { name: d.name };
  }
  /** 还没领走的主屏幕码一起作废：不然刚移除的手机十分钟内还能拿它回来。 */
  forget(id: string) { this.v.devices = this.v.devices.filter((x) => x.id !== id); delete this.v.pending; this.save(); }
  /** cloudflared 登录过没有。 */
  loggedIn() { return fs.existsSync(path.join(this.home, ".cloudflared", "cert.pem")); }

  /** 跑一条 cloudflared 命令，要它的输出。输出里可能有账号的东西，不进日志。 */
  private run(args: string[], ms: number, signal?: AbortSignal) {
    return new Promise<{ ok: boolean; out: string }>((done) => {
      const bin = this.bin(); if (!bin) return done({ ok: false, out: "" });
      const c = hire(bin, args, { env: plainEnv(), stdio: ["ignore", "pipe", "pipe"] });
      let out = "", over = false;
      const end = (ok: boolean) => { if (over) return; over = true; clearTimeout(timer); signal?.removeEventListener("abort", stop); killTree(c); done({ ok, out }); };
      const stop = () => end(false), timer = setTimeout(stop, ms);
      signal?.addEventListener("abort", stop, { once: true });
      for (const s of [c.stdout, c.stderr]) s.setEncoding("utf8").on("data", (d: string) => { if (out.length < 65536) out += d; });
      c.once("error", () => end(false)).once("close", (code) => end(code === 0));
    });
  }
  /** 让 cloudflared 自己开浏览器登录。人要在网页里选域名，给五分钟。 */
  async login(signal?: AbortSignal) { await this.run(["tunnel", "login"], 300000, signal); return this.loggedIn(); }

  /** 建固定地址。成了返回最后落定的域名；不成抛出给人看的原因。 */
  async make(raw: string, signal?: AbortSignal): Promise<string> {
    const host = raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!HOST.test(host)) throw new Error(t("域名格式无效，请按 shark.你的域名.com 格式填写"));
    if (!this.bin()) throw new Error(t("本机未安装 cloudflared"));
    if (!this.loggedIn()) throw new Error(t("请先登录 Cloudflare"));
    if (this.v.fixed) await this.drop(signal);
    const at = path.join(this.dir, "tunnel"); fs.mkdirSync(at, { recursive: true, mode: 0o700 });
    const cred = path.join(at, `${randomBytes(6).toString("hex")}.json`);
    const made = await this.run(["tunnel", "create", "--credentials-file", cred, `sharkpool-${randomBytes(4).toString("hex")}`], 60000, signal);
    const tunnel = UUID.exec(made.out)?.[0];
    if (!made.ok || !tunnel || !fs.existsSync(cred)) { fs.rmSync(cred, { force: true }); this.log("remote: tunnel create failed"); throw new Error(/unauthorized|expired|forbidden|cert/i.test(made.out) ? t("Cloudflare 登录已过期，请重新登录") : t("隧道创建失败，可能网络异常或 Cloudflare 登录已过期")); }
    fs.chmodSync(cred, 0o600);
    const mine = this.v.made.includes(host) || this.v.made.some((x) => x.startsWith(`${host}.`));
    const route = await this.run(["tunnel", "route", "dns", ...(mine ? ["--overwrite-dns"] : []), tunnel, host], 60000, signal);
    // 写的要是别的域名底下的名字，它会接到登录时选的那个域名后面：以它真建出来的为准
    const real = /(?:Added CNAME|INF)\s+([a-z0-9.-]+\.[a-z]{2,})\s+(?:which will route|is already configured)/i.exec(route.out)?.[1]?.toLowerCase();
    if (!route.ok || !real || !HOST.test(real)) {
      await this.run(["tunnel", "delete", "-f", tunnel], 30000); fs.rmSync(cred, { force: true }); this.log("remote: route dns failed");
      throw new Error(/already exists|record with that host/i.test(route.out) ? t("该域名已存在解析记录，请更换域名") : t("域名绑定失败。请填写登录 Cloudflare 时所选域名的子域名"));
    }
    this.v.fixed = { host: real, tunnel, cred }; this.v.made = [...new Set([...this.v.made, real])].slice(-20); this.save();
    return real;
  }
  /** 不用了：隧道删掉，凭据删掉，记住的手机也忘掉（它们只认这个网址）。域名上那条解析 cloudflared 删不了。 */
  async drop(signal?: AbortSignal) {
    const f = this.v.fixed; if (!f) return;
    delete this.v.fixed; delete this.v.pending; this.v.devices = this.v.devices.filter(d => d.local); this.save();
    await this.run(["tunnel", "delete", "-f", f.tunnel], 30000, signal);
    fs.rmSync(f.cred, { force: true });
  }
  /** 把固定地址接到本机的网关上。连上 Cloudflare 才算通；进程没了叫 failed。 */
  open(port: number, failed: () => void): { url: Promise<string | undefined>; stop(): void } {
    const f = this.v.fixed, bin = this.bin();
    if (!f || !bin) return { url: Promise.resolve(undefined), stop() {} };
    // --config /dev/null：用户自己可能有别的隧道的配置，不能带进来
    const child = hire(bin, ["tunnel", "--config", "/dev/null", "--no-autoupdate", "run", "--credentials-file", f.cred, "--url", `http://127.0.0.1:${port}`, f.tunnel], { env: plainEnv(), stdio: ["ignore", "pipe", "pipe"] });
    let done = false, finish!: (url?: string) => void;
    const url = new Promise<string | undefined>((r) => (finish = r)), timer = setTimeout(() => fail(), 40000);
    const stop = () => { if (done) return; done = true; clearTimeout(timer); killTree(child); finish(); };
    const fail = () => { if (done) return; stop(); failed(); };
    child.once("error", fail).once("exit", fail);
    for (const input of [child.stdout, child.stderr]) createInterface({ input }).on("line", (l) => { if (/Registered tunnel connection/.test(l)) { clearTimeout(timer); finish(`https://${f.host}`); } });
    return { url, stop };
  }
}
