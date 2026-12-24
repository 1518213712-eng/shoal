import type { Lang } from "../../../product/contract";
import { language } from "../language";
import { createHash, randomBytes, type KeyObject } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { NotifyCalls, Reminder } from "../../../product/extras";
import { barkBody, webBody, type Bark, type Notice } from "./message";
import { InvalidTarget, post, resolveTarget, target, type Packet } from "./network";
import { writePrivate } from "./private";
import { due, kinds, shouldSend, type Situation } from "./rules";
import { encryptWeb, publicKey, signingKey, vapid, webKeys } from "./web";

export type { Notice, Situation, Bark };

type Channel = ({ way: "web" } & NotifyCalls["notify.web"][0]) | ({ way: "bark" } & Bark);
interface Device { lang?: Lang; on: Reminder[]; channel?: Channel }
interface Options {
  dir: string;
  /** VAPID 的公开联系方式，mailto: 或 https:。 */
  subject: string;
  /** 只给出已记住的设备号，不需要设备钥匙。 */
  devices: () => readonly string[];
  current: (event: Notice) => Situation;
  now?: () => number;
}
const defaults = (): Device => ({ on: ["ask", "done", "cut"] });
const validId = (s: string) => typeof s === "string" && /^[\w.:-]{1,160}$/.test(s);

function channel(method: "notify.web" | "notify.bark", input: unknown): Channel {
  if (method === "notify.web") {
    const { endpoint, p256dh, auth } = input as NotifyCalls["notify.web"][0];
    if (typeof p256dh !== "string" || typeof auth !== "string" || p256dh.length !== 87 || auth.length !== 22) throw new InvalidTarget();
    webKeys({ p256dh, auth });
    return { way: "web", endpoint, p256dh, auth };
  }
  const { server, key, encryptionKey } = input as Bark;
  if (typeof key !== "string" || !/^[\w-]{1,256}$/.test(key) ||
      (server !== undefined && typeof server !== "string") ||
      (encryptionKey !== undefined && (typeof encryptionKey !== "string" || !/^[\x20-\x7e]{16}$/.test(encryptionKey)))) throw new InvalidTarget();
  return { way: "bark", server, key, encryptionKey };
}

function endpoint(ch: Channel) {
  return ch.way === "web" ? target(ch.endpoint, "web") : target(ch.server ?? "https://api.day.app", "bark");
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
  private key?: KeyObject;
  private closed = false;

  constructor(private readonly options: Options) {
    this.now = options.now ?? Date.now;
    this.file = join(options.dir, "notify.json");
    if (!["mailto:", "https:"].includes(new URL(options.subject).protocol)) throw Error("invalid VAPID contact");
    if (!existsSync(this.file)) return;
    const raw: { devices: [string, Device][]; seen: [string, number][] } = JSON.parse(readFileSync(this.file, "utf8"));
    const ids = new Set(options.devices());
    for (const [id, device] of raw.devices) if (ids.has(id)) this.saved.set(id, device);
    for (const [hash, expires] of raw.seen) if (expires > this.now()) this.seen.set(hash, expires);
    if (this.saved.size !== raw.devices.length || this.seen.size !== raw.seen.length) this.save();
  }

  private save() {
    writePrivate(this.file, JSON.stringify({ devices: [...this.saved], seen: [...this.seen] }));
  }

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
      case "notify.web":
      case "notify.bark": {
        const rev = Symbol();
        this.revisions.set(id, rev);
        try {
          const ch = channel(method, input);
          await resolveTarget(endpoint(ch), AbortSignal.timeout(8000));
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
      case "notify.test":
        if (!device.channel || !await this.deliver(id, device.channel)) throw Error("notification failed");
        break;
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

  private packet(ch: Channel, url: URL, expires: number, topic: string, event?: Notice): Packet {
    if (ch.way === "bark") return { headers: { "Content-Type": "application/json" }, body: barkBody(ch, topic, event) };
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
      const url = endpoint(ch);
      // 超时时服务端可能已接收。每轮投递用同一个随机编号合并重试，不公开事件编号。
      const topic = randomBytes(16).toString("base64url");
      for (let attempt = 0; attempt <= 3 && eligible(); attempt++) {
        let after: string | undefined;
        try {
          const signal = AbortSignal.any([job.signal, AbortSignal.timeout(8000)]);
          const response = await post(url, ch.way, signal, () => {
            if (!eligible()) throw new InvalidTarget();
            return language.run(this.saved.get(id)?.lang, () => this.packet(ch, url, expires, topic, event));
          });
          const status = ch.way === "bark" && response.status >= 200 && response.status < 300
            ? response.code ?? 502 : response.status;
          if (status >= 200 && status < 300) return true;
          if ((status === 410 || (status === 404 && ch.way === "web")) && this.saved.get(id)?.channel === ch) {
            this.replace(id, { on: this.saved.get(id)!.on });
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
    for (const job of this.jobs.keys()) job.abort();
  }
}
