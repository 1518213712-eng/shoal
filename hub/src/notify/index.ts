import type { Lang } from "../../../product/contract";
import { language } from "../language";
import { createHash, randomBytes, type KeyObject } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { DeskPush } from "../../../product/desk";
import type { NotifyCalls, Reminder } from "../../../product/extras";
import { message, webBody, type Notice } from "./message";
import { InvalidTarget, post, resolveTarget, target, type Packet } from "./network";
import { t } from "../../../product/i18n";
import { Refusal } from "../carry/files";
import { writePrivate } from "./private";
import { due, kinds, shouldSend, type Situation } from "./rules";
import { encryptWeb, publicKey, signingKey, vapid, webKeys } from "./web";

export type { Notice, Situation };

type Note = Extract<DeskPush, { t: "note" }>;
type Web = { way: "web" } & NotifyCalls["notify.web"][0];
/** app：App 在后台也连着，由它在手机上弹，不经过别家的服务器。 */
type Channel = Web | { way: "app" };
interface Device { lang?: Lang; on: Reminder[]; channel?: Channel }
interface Options {
  dir: string;
  /** VAPID 的公开联系方式，mailto: 或 https:。 */
  subject: string;
  /** 只给出已记住的设备号，不需要设备钥匙。 */
  devices: () => readonly string[];
  current: (event: Notice) => Situation;
  /** 给在后台连着的那台 App。真写出去才是 true。 */
  note: (device: string, note: Note) => Promise<boolean>;
  now?: () => number;
  /** 试一条隔多久发。 */
  delay?: number;
}
const defaults = (): Device => ({ on: ["ask", "done", "cut"] });
/** 旧版登记过别家推送应用的，连同它的密钥一起丢掉，人选过的种类留着。 */
function deviceOf(v: unknown): Device {
  const d = v as Partial<Device> | null, on = Array.isArray(d?.on) ? kinds.filter(k => d.on!.includes(k)) : defaults().on;
  const ch = d?.channel;
  let kept: Channel | undefined;
  if (ch?.way === "app") kept = { way: "app" };
  if (ch?.way === "web") try { kept = channel(ch); } catch { /* 坏了的订阅，等网页自己再登记 */ }
  return { on, ...(d?.lang === "zh" || d?.lang === "en" ? { lang: d.lang } : {}), ...(kept ? { channel: kept } : {}) };
}
/** 坏了就当没登记过：手机下次连上会自己再登记，后台不能因为它起不来。 */
function read(text: string): { devices: [string, unknown][]; seen: [string, number][] } {
  try {
    const { devices, seen } = JSON.parse(text);
    const pairs = (v: unknown) => Array.isArray(v) ? v.filter(x => Array.isArray(x) && typeof x[0] === "string") : [];
    return { devices: pairs(devices), seen: pairs(seen).filter(x => Number.isSafeInteger(x[1])) };
  } catch { return { devices: [], seen: [] }; }
}
const TEST = 10_000;
const validId = (s: string) => typeof s === "string" && /^[\w.:-]{1,160}$/.test(s);

function channel({ endpoint, p256dh, auth }: NotifyCalls["notify.web"][0]): Web {
  if (typeof p256dh !== "string" || typeof auth !== "string" || p256dh.length !== 87 || auth.length !== 22) throw new InvalidTarget();
  webKeys({ p256dh, auth });
  return { way: "web", endpoint, p256dh, auth };
}

function retryDelay(after: string | undefined, now: number, attempt: number) {
  const min = 1000 * 2 ** attempt;
  if (!after) return min;
  const wait = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - now;
  return Math.max(min, wait || 0);
}

/** 每个数据目录一个实例。设备号由已认证会话提供，不能信任请求体里的设备号。 */
export class Notify {
  private readonly file: string;
  private readonly now: () => number;
  private readonly saved = new Map<string, Device>();
  private readonly seen = new Map<string, number>();
  private readonly waiting = new Map<string, NodeJS.Timeout>();
  private readonly jobs = new Map<AbortController, string>();
  private readonly revisions = new Map<string, symbol>();
  private readonly tokens = new Map<string, { value: string; at: number }>();
  /** App 没连着时攒下的，等它在后台连上再给。只在内存里：重启以后，还等着点头的会重新报一次。 */
  private readonly held = new Map<string, { note: Note; expires: number; event?: Notice; sending?: true }[]>();
  private readonly tests = new Map<string, NodeJS.Timeout>();
  private key?: KeyObject;
  private closed = false;

  constructor(private readonly options: Options) {
    this.now = options.now ?? Date.now;
    this.file = join(options.dir, "notify.json");
    if (!["mailto:", "https:"].includes(new URL(options.subject).protocol)) throw Error("invalid VAPID contact");
    if (!existsSync(this.file)) return;
    const old = readFileSync(this.file, "utf8"), raw = read(old);
    const ids = new Set(options.devices());
    for (const [id, device] of raw.devices) if (ids.has(id)) this.saved.set(id, deviceOf(device));
    for (const [hash, expires] of raw.seen) if (expires > this.now()) this.seen.set(hash, expires);
    if (this.text() !== old) this.save();
  }

  private text() { return JSON.stringify({ devices: [...this.saved], seen: [...this.seen] }); }
  private save() { writePrivate(this.file, this.text()); }

  private signing() {
    return this.key ??= signingKey(join(this.options.dir, "notify.pem"));
  }

  private allowed(id: string) {
    return !this.closed && this.options.devices().includes(id);
  }

  private replace(id: string, value?: Device, preferencesOnly = false) {
    if (!preferencesOnly) {
      this.revisions.delete(id);
      for (const [job, owner] of this.jobs) if (owner === id) job.abort();
      this.held.delete(id);
      clearTimeout(this.tests.get(id));
      this.tests.delete(id);
    }
    const old = this.saved.get(id);
    if (value) this.saved.set(id, value);
    else this.saved.delete(id);
    try { this.save(); }
    catch (error) {
      if (old) this.saved.set(id, old);
      else this.saved.delete(id);
      throw error;
    }
  }

  language(id: string, lang?: Lang) {
    const device = this.saved.get(id) ?? defaults();
    if (this.allowed(id) && device.lang !== lang) this.replace(id, { ...device, lang }, true);
  }

  forget(id: string) {
    this.replace(id);
  }

  /** 重新配对、设备满额淘汰、取消固定地址后，按最新记住名单清理。 */
  syncDevices() {
    const ids = new Set(this.options.devices());
    for (const id of new Set([...this.saved.keys(), ...this.revisions.keys()])) {
      if (!ids.has(id)) this.forget(id);
    }
  }

  async call<K extends keyof NotifyCalls>(id: string, method: K, input: NotifyCalls[K][0]): Promise<NotifyCalls[K][1]> {
    if (!this.allowed(id)) throw Error("unknown device");
    const device = this.saved.get(id) ?? defaults();
    switch (method) {
      case "notify.state":
        return { key: publicKey(this.signing()), on: [...device.on], way: device.channel?.way };
      case "notify.set": {
        const { on } = input as NotifyCalls["notify.set"][0];
        if (!Array.isArray(on) || on.length > kinds.length || on.some(k => !kinds.includes(k))) throw Error("invalid reminders");
        this.replace(id, { ...device, on: [...new Set(on)] }, true);
        break;
      }
      case "notify.off":
        this.replace(id, { on: device.on, lang: device.lang });
        break;
      case "notify.app":
        // App 每次连上都会登记一遍，登记过的不动它攒着的提醒。
        if (device.channel?.way !== "app") this.replace(id, { ...device, channel: { way: "app" } });
        break;
      case "notify.web": {
        const rev = Symbol();
        this.revisions.set(id, rev);
        try {
          const ch = channel(input as NotifyCalls["notify.web"][0]);
          await resolveTarget(target(ch.endpoint), AbortSignal.timeout(8000));
          if (!this.allowed(id) || this.revisions.get(id) !== rev) throw new InvalidTarget();
          const current = this.saved.get(id);
          // 手机重连会同步订阅。相同的订阅不应打断正在重试的提醒。
          if (JSON.stringify(current?.channel) !== JSON.stringify(ch)) {
            this.replace(id, { ...current, on: current?.on ?? device.on, channel: ch });
          }
        } catch { throw new InvalidTarget(); }
        finally { if (this.revisions.get(id) === rev) this.revisions.delete(id); }
        break;
      }
      case "notify.test": {
        if (!device.channel) throw new Refusal(t("请先打开提醒"));
        clearTimeout(this.tests.get(id));
        this.tests.set(id, setTimeout(() => {
          this.tests.delete(id);
          const ch = this.saved.get(id)?.channel;
          if (ch) void this.deliver(id, ch);
        }, this.options.delay ?? TEST).unref());
        break;
      }
      default: throw Error("unknown notification method");
    }
    return {};
  }

  /** 传入源事件，重启后可重放仍有效的事件。仅保存摘要，不持久化标题或待发内容。 */
  emit(event: Notice) {
    const now = this.now();
    if (this.closed || ![...this.saved.values()].some(d => d.channel) ||
        !kinds.includes(event.kind) || !validId(event.id) || (event.talk !== undefined && !validId(event.talk)) ||
        !Number.isSafeInteger(event.at) || !Number.isSafeInteger(event.expires) || event.at > now ||
        event.expires <= Math.max(now, due(event))) return;
    const hash = createHash("sha256").update(JSON.stringify([event.kind, event.talk, event.id])).digest("base64url");
    if (this.seen.has(hash) || this.waiting.has(hash)) return;
    if (now < due(event)) {
      if (this.waiting.size >= 128) return;
      const copy = { ...event };
      this.waiting.set(hash, setTimeout(() => {
        this.waiting.delete(hash);
        this.emit(copy);
      }, due(event) - now).unref());
      return;
    }
    for (const [key, expiry] of this.seen) if (expiry <= now) this.seen.delete(key);
    // 写入后才发，进程崩溃时也不会把同一事件重放给手机。满载时不挤掉仍有效的记录。
    if (this.seen.size >= 4096) return;
    this.seen.set(hash, event.expires);
    try { this.save(); } catch { this.seen.delete(hash); return; }
    for (const [id, device] of this.saved) {
      if (device.channel) void this.deliver(id, device.channel, { ...event });
    }
  }

  /** 设备来了、切到后台、回到前台、走了，都来说一声。 */
  peer(who: { device?: string; state: "front" | "back" | "gone" }) {
    const id = who.device;
    if (this.closed || !id || !this.held.has(id)) return;
    if (who.state === "back") void this.flush(id);
    // 人正看着，攒着的那几件他已经看见了。试的那条不算，等他锁上手机。
    if (who.state === "front") this.keep(id, this.held.get(id)!.filter(x => !x.event));
  }
  private keep(id: string, list: NonNullable<ReturnType<typeof this.held.get>>) {
    if (list.length) this.held.set(id, list); else this.held.delete(id);
  }

  private async flush(id: string) {
    for (const x of [...this.held.get(id) ?? []]) {
      const still = () => this.held.get(id)?.includes(x) ?? false;
      if (!still() || x.sending) continue;
      const on = this.saved.get(id)?.on ?? [];
      const live = this.allowed(id) && this.now() < x.expires && (!x.event || shouldSend(x.event, id, on, this.now(), this.options.current(x.event)));
      let sent = false;
      if (live) {
        x.sending = true;
        sent = await this.options.note(id, x.note).catch(() => false);
        delete x.sending;
      }
      // 又断了：剩下的和这一条都等下回。
      if (live && !sent) return;
      if (still()) this.keep(id, this.held.get(id)!.filter(y => y !== x));
    }
  }

  /** App 那条路：先攒着再试着给，给不出去的就留在那儿。 */
  private post(id: string, event?: Notice) {
    if (event && !shouldSend(event, id, this.saved.get(id)?.on ?? [], this.now(), this.options.current(event))) return;
    const { title, body } = language.run(this.saved.get(id)?.lang, () => message(event));
    // 编号只用来让手机认出同一件，不带出内部的编号。
    const key = event ? createHash("sha256").update(JSON.stringify([event.kind, event.talk, event.id])).digest("base64url").slice(0, 22) : randomBytes(12).toString("base64url");
    const note: Note = { t: "note", id: key, kind: event?.kind ?? "test", title, body, ...(event?.talk ? { talk: event.talk } : {}) };
    const list = this.held.get(id) ?? [];
    this.keep(id, [...list, { note, event, expires: event?.expires ?? this.now() + 60_000 }].filter(x => this.now() < x.expires).slice(-50));
    void this.flush(id);
  }

  private packet(ch: Web, url: URL, expires: number, topic: string, event?: Notice): Packet {
    const now = this.now();
    let token = this.tokens.get(url.origin);
    if (!token || now < token.at || now - token.at >= 3600000) {
      token = { value: vapid(this.signing(), url, now, this.options.subject), at: now };
      this.tokens.set(url.origin, token);
    }
    return {
      headers: {
        "Content-Type": "application/octet-stream", "Content-Encoding": "aes128gcm",
        TTL: String(Math.floor((expires - now) / 1000)), Authorization: token.value, Topic: topic,
      },
      body: encryptWeb(ch, webBody(event)),
    };
  }

  private async deliver(id: string, ch: Channel, event?: Notice) {
    if (ch.way === "app") { this.post(id, event); return true; }
    if (this.jobs.size >= 32) return false;
    const job = new AbortController();
    this.jobs.set(job, id);
    const expires = event?.expires ?? this.now() + 60_000;
    const eligible = () => {
      const device = this.saved.get(id);
      return !job.signal.aborted && this.allowed(id) && device?.channel === ch && this.now() < expires &&
        (!event || shouldSend(event, id, device.on, this.now(), this.options.current(event)));
    };
    try {
      const url = target(ch.endpoint);
      // 超时时服务端可能已接收。每轮投递用同一个随机编号合并重试，不公开事件编号。
      const topic = randomBytes(16).toString("base64url");
      for (let attempt = 0; attempt <= 3 && eligible(); attempt++) {
        let after: string | undefined;
        try {
          const signal = AbortSignal.any([job.signal, AbortSignal.timeout(8000)]);
          const response = await post(url, signal, () => {
            if (!eligible()) throw new InvalidTarget();
            return language.run(this.saved.get(id)?.lang, () => this.packet(ch, url, expires, topic, event));
          });
          const { status } = response;
          if (status >= 200 && status < 300) return true;
          if ((status === 410 || status === 404) && this.saved.get(id)?.channel === ch) {
            const { on, lang } = this.saved.get(id)!;
            this.replace(id, { on, lang });
            return false;
          }
          if (status !== 408 && status !== 429 && status < 500) return false;
          after = response.after;
        } catch (error) {
          if (error instanceof InvalidTarget || job.signal.aborted) return false;
        }
        const delay = retryDelay(after, this.now(), attempt);
        if (attempt === 3 || delay > 2147483647 || this.now() + delay >= expires) return false;
        await sleep(delay, undefined, { signal: job.signal, ref: false });
      }
    } catch { return false; }
    finally { this.jobs.delete(job); }
    return false;
  }

  close() {
    this.closed = true;
    for (const timer of this.waiting.values()) clearTimeout(timer);
    this.waiting.clear();
    for (const timer of this.tests.values()) clearTimeout(timer);
    this.tests.clear();
    this.held.clear();
    for (const job of this.jobs.keys()) job.abort();
  }
}
