// 一块剪贴板的两头：盯着它变没变，替人读和写。后台（对手机）和外壳（对另一台 Mac）各用一个。
// 这里认得出哪一次是自己写的，自己写的不往回说，两边才不会来回倒。
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Clip, ClipState } from "../../../product/tray";
import { access, invoke, watch, type Board, type Fault, type Reply, type Request, type Watcher } from "./clip";

export const TEXT_MAX = 128 * 1024;
export const IMAGE_MAX = 20 * 1024 * 1024;
const digest = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

/** 眼下这一份。image 是临时文件，下一份来了就删。 */
export type Held = { count: number; /** 看着它变的才知道。 */ at?: number; /** 是这边写进去的，不是人在这台电脑上复制的。 */ mine?: true }
  & ({ text: string; sum: string } | { image: string; size: number; sum: string } | { none: NonNullable<Clip["none"]> } | { empty: true });
export type Fresh = { text: string } | { /** 图片文件，读得到就行。 */ image: string };

export interface LinkOptions {
  board: Board;
  /** 放临时图片的目录，归它独用，开始和结束时清空。 */
  dir: string;
  /** 看到编号时就记住接收方，排队、等内容放完和重试期间都不能换。 */
  capture(): (count: number) => void | Promise<void>;
  probe?: "ok" | "no";
  probed?(result: "ok" | "no"): void;
  now?(): number;
  /** 应用常常先清空、再放内容、再补保密标记，这几下编号不变，等它放完。 */ settle?: number;
  invoke?: typeof invoke; watch?: typeof watch;
}

export class Link {
  private queue: Promise<unknown> = Promise.resolve();
  private stop?: Watcher;
  private started?: () => void;
  private reading?: Promise<Held>;
  private policyRead?: Promise<ClipState["access"]>;
  private policyAt = -Infinity;
  private generation = 0;
  private count?: number;
  private at?: number;
  private held?: Held;
  private own?: number;
  private probe?: "ok" | "no";
  private abort = new AbortController();
  private timer?: NodeJS.Timeout;
  private serial = 0;
  /** 这次开机的编号。 */
  boot = "";
  /** 头一次看到编号；助手起不来也不干等。 */
  ready = Promise.resolve();

  constructor(private readonly o: LinkOptions) {
    this.probe = o.probe;
    this.wipe();
  }

  private wipe() {
    fs.rmSync(this.o.dir, { recursive: true, force: true });
  }
  private get now() { return (this.o.now ?? Date.now)(); }
  private ask(request: Request, fd?: number) {
    if (this.stop?.ask && (request.op === "get" || request.op === "status")) return this.stop.ask(request);
    return (this.o.invoke ?? invoke)(this.o.board, request, this.abort.signal, fd);
  }
  /** 读写排队走。写到一半时来的「变了」要等写完才好认是不是自己写的。 */
  private turn<T>(run: () => Promise<T>) {
    const next = this.queue.then(() => { this.abort.signal.throwIfAborted(); return run(); });
    this.queue = next.catch(() => {});
    return next;
  }

  start() {
    if (this.stop || this.abort.signal.aborted) return;
    let first = true, seen!: () => void;
    const generation = ++this.generation;
    this.ready = new Promise(resolve => {
      const timer = setTimeout(resolve, 1200).unref();
      this.started = seen = () => { clearTimeout(timer); resolve(); };
    });
    this.stop = (this.o.watch ?? watch)(this.o.board, (count, boot) => {
      if (generation !== this.generation) return;
      this.reading = undefined;
      const notify = this.o.capture();
      // 头一行是接上时的编号。之前什么时候变的没看着，说不准。
      const at = boot === undefined && !first ? this.now : undefined;
      first = false;
      if (boot !== undefined) this.boot = boot;
      void this.turn(async () => { if (generation === this.generation) this.saw(count, notify, at); }).then(seen, seen);
    });
  }
  pause() {
    this.generation++;
    this.started?.();
    this.reading = this.policyRead = undefined;
    this.stop?.();
    this.stop = undefined;
    clearTimeout(this.timer);
    // 没看着的这段时间里变没变，不知道。
    this.count = this.at = undefined;
    this.forget();
  }

  private forget() {
    if (this.held && "image" in this.held) fs.rmSync(this.held.image, { force: true });
    this.held = undefined;
  }
  private saw(count: number, notify: ReturnType<LinkOptions["capture"]>, at?: number) {
    if (count === this.count) return;
    const known = this.count !== undefined;
    this.count = count;
    this.forget();
    if (this.own === count) return;
    this.at = at;
    if (!known) return;
    this.tell(() => notify(count), this.o.settle ?? 150);
  }

  private tell(notify: () => void | Promise<void>, wait: number, tries = 0) {
    const { generation, count } = this;
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      try { await notify(); }
      catch {
        // 电脑很忙时助手会答不上来。不再试，这一份就要等下次复制才对得上。
        if (tries < 3 && generation === this.generation && count === this.count) this.tell(notify, 1000 * 2 ** tries, tries + 1);
      }
    }, wait);
  }

  async policy(): Promise<ClipState["access"]> {
    if (this.policyRead && this.now - this.policyAt < 1000) return this.policyRead;
    this.policyAt = Infinity;
    const work = this.policyRead = this.turn(() => this.ask({ op: "status" })).then(
      reply => reply.status ? access(reply.status, this.probe) : "unknown", () => "unknown" as const);
    const result = await work;
    if (this.policyRead === work) this.policyAt = this.now;
    return result;
  }

  /** 眼下这一份。系统会为它弹窗时不读。 */
  read(): Promise<Held> {
    if (this.reading) return this.reading;
    const generation = this.generation;
    const work = this.turn(() => {
      if (generation !== this.generation) throw new Error("clip");
      return this.load(false);
    }).finally(() => { if (this.reading === work) this.reading = undefined; });
    return this.reading = work;
  }

  private async load(prompt: boolean): Promise<Held> {
    const generation = this.generation, held = this.held;
    // 盯着的那边最多晚半秒才看见，光凭它会把刚复制的当成没有，所以每次都让助手核对一下编号。
    const known = !prompt && held && "sum" in held ? held.count : undefined;
    fs.mkdirSync(this.o.dir, { recursive: true, mode: 0o700 });
    for (let tries = 0; ; tries++) {
      if (generation !== this.generation) throw new Error("clip");
      const output = path.join(this.o.dir, String(++this.serial));
      const get = (level: 0 | 1 | 2) => this.ask({ op: "get", output, prompt: level, text: TEXT_MAX, image: IMAGE_MAX, known });
      const notify = this.o.capture();
      let reply: Reply;
      try {
        reply = await get(prompt ? 2 : this.probe === "ok" ? 1 : 0);
        if (generation !== this.generation) throw new Error("clip");
        // 从没问过：读这一次，让系统问掉。问过还拦着，就不在后台再碰它。
        const first = reply.error === "unasked" && !this.probe;
        if (first) reply = await get(1);
        if (generation !== this.generation) throw new Error("clip");
        if (first || prompt) this.learn(reply);
      } catch (e) {
        fs.rmSync(output, { force: true });
        // 进程超时不能当作用户拒绝了权限。
        throw e;
      }
      if (reply.error === "same" && held) return held;
      if ((reply.error === "changed" || reply.error === "empty") && tries < 2) {
        await new Promise(r => setTimeout(r, this.o.settle ?? 150));
        continue;
      }
      const count = reply.count ?? this.count ?? 0;
      // 比盯着的那边先看见变化：什么时候变的，就算现在。
      if (count !== this.count) this.saw(count, notify, this.count === undefined ? undefined : this.now);
      this.forget();
      const base = { count, at: this.at, ...(this.own === count ? { mine: true as const } : {}) };
      return this.held = { ...base, ...this.content(reply, output) } as Held;
    }
  }

  private learn(reply: Reply) {
    // 空的、是文件的，还没读到内容就回来了，系统没机会问，不算数。
    const result = reply.error === "denied" ? "no" : reply.kind || reply.error === "large" ? "ok" : undefined;
    if (!result || result === this.probe) return;
    this.policyRead = undefined;
    this.probe = result;
    this.o.probed?.(result);
  }

  private content(reply: Reply, output: string) {
    const kinds: Partial<Record<Fault, Clip["none"]>> = { large: "large", protected: "secret", denied: "denied", ask: "denied", unasked: "denied" };
    if (reply.error === "empty") return { empty: true };
    if (reply.error || !reply.sum) return { none: kinds[reply.error!] ?? "other" };
    if (reply.kind === "image") return { image: output, size: fs.statSync(output).size, sum: reply.sum };
    const text = fs.readFileSync(output, "utf8");
    fs.rmSync(output, { force: true });
    return { text, sum: reply.sum };
  }

  /** 只为了让系统趁现在问人。读到的不留，也不给谁。 */
  probeNow() { this.policyRead = this.reading = undefined; return this.turn(async () => { await this.load(true); this.forget(); }); }

  /** 别的设备给的，写进来。和眼下这份一样就不写：编号不动，几台设备连成一圈也停得下来。 */
  write(fresh: Fresh, before?: (held: Held) => void | Promise<void>): Promise<number> {
    this.reading = undefined;
    const generation = this.generation;
    return this.turn(async () => {
      if (generation !== this.generation) throw new Error("clip");
      const held = await this.load(false).catch(() => undefined);
      const flag = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
      const file = "image" in fresh ? await fs.promises.open(fresh.image, flag) : undefined;
      try {
        // 比较和写入用同一个描述符，按位置读，留给助手的偏移仍是零。
        let sum: string;
        if ("text" in fresh) sum = digest(fresh.text);
        else {
          const stat = await file!.stat();
          if (!stat.isFile() || stat.size > IMAGE_MAX) throw new Error("clip");
          const bytes = Buffer.allocUnsafe(stat.size);
          let offset = 0;
          while (offset < bytes.length) {
            const { bytesRead } = await file!.read(bytes, offset, bytes.length - offset, offset);
            if (!bytesRead) throw new Error("clip");
            offset += bytesRead;
          }
          sum = digest(bytes);
        }
        if (generation !== this.generation) throw new Error("clip");
        if (held && "sum" in held && held.sum === sum) return held.count;
        if (held) await before?.(held);
        if (generation !== this.generation) throw new Error("clip");
        const reply = await this.ask("text" in fresh ? { op: "text", text: fresh.text } : { op: "image" }, file?.fd);
        if (reply.error || reply.count === undefined) throw new Error("clip");
        this.own = this.count = reply.count;
        this.at = this.now;
        this.forget();
        return reply.count;
      } finally { await file?.close(); }
    });
  }

  /** 人在界面里点了「拷贝」：和他自己按 ⌘C 一样，照常对给别的设备。 */
  place(request: Extract<Request, { op: "text" | "image" | "files" }>, fd?: number) {
    this.reading = undefined;
    return this.turn(async () => {
      const reply = await this.ask(request, fd);
      if (reply.error) throw new Error("clip");
    });
  }

  async close() {
    this.pause();
    this.abort.abort();
    await this.queue;
    this.wipe();
  }
}
