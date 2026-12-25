// 一块剪贴板的两头：盯着它变没变，替人读和写。后台（对手机）和外壳（对另一台 Mac）各用一个。
// 这里认得出哪一次是自己写的，自己写的不往回说，两边才不会来回倒。
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Clip, ClipState } from "../../../product/tray";
import { access, invoke, watch, type Board, type Fault, type Reply, type Request } from "./clip";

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
  /** 人在这台电脑上复制了新的。自己写的不报。 */
  changed(): void;
  probe?: "ok" | "no";
  probed?(result: "ok" | "no"): void;
  now?(): number;
  /** 应用常常先清空、再放内容、再补保密标记，这几下编号不变，等它放完。 */ settle?: number;
  invoke?: typeof invoke; watch?: typeof watch;
}

export class Link {
  private queue: Promise<unknown> = Promise.resolve();
  private stop?: () => void;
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
  private ask(request: Request, fd?: number) { return (this.o.invoke ?? invoke)(this.o.board, request, this.abort.signal, fd); }
  /** 读写排队走。写到一半时来的「变了」要等写完才好认是不是自己写的。 */
  private turn<T>(run: () => Promise<T>) {
    const next = this.queue.then(() => { this.abort.signal.throwIfAborted(); return run(); });
    this.queue = next.catch(() => {});
    return next;
  }

  start() {
    if (this.stop || this.abort.signal.aborted) return;
    let first = true, seen!: () => void;
    this.ready = new Promise(resolve => { seen = resolve; setTimeout(resolve, 2000).unref(); });
    this.stop = (this.o.watch ?? watch)(this.o.board, (count, boot) => {
      // 头一行是接上时的编号。之前什么时候变的没看着，说不准。
      const at = boot === undefined && !first ? this.now : undefined;
      first = false;
      if (boot !== undefined) this.boot = boot;
      void this.turn(async () => this.saw(count, at)).then(seen, seen);
    });
  }
  pause() {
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
  private saw(count: number, at?: number) {
    if (count === this.count) return;
    const known = this.count !== undefined;
    this.count = count;
    this.forget();
    if (this.own === count) return;
    this.at = at;
    if (!known) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.o.changed(), this.o.settle ?? 150);
  }

  async policy(): Promise<ClipState["access"]> {
    const reply = await this.turn(() => this.ask({ op: "status" })).catch(() => undefined);
    return reply?.status ? access(reply.status, this.probe) : "unknown";
  }

  /** 眼下这一份。系统会为它弹窗时不读。 */
  read(): Promise<Held> { return this.turn(() => this.load(false)); }

  private async load(prompt: boolean): Promise<Held> {
    const held = this.held;
    // 盯着的那边最多晚半秒才看见，光凭它会把刚复制的当成没有，所以每次都让助手核对一下编号。
    const known = !prompt && held && !("empty" in held) ? held.count : undefined;
    fs.mkdirSync(this.o.dir, { recursive: true, mode: 0o700 });
    for (let tries = 0; ; tries++) {
      const output = path.join(this.o.dir, String(++this.serial));
      const get = (level: 0 | 1 | 2) => this.ask({ op: "get", output, prompt: level, text: TEXT_MAX, image: IMAGE_MAX, known });
      let reply: Reply;
      try {
        reply = await get(prompt ? 2 : this.probe === "ok" ? 1 : 0);
        // 从没问过：读这一次，让系统问掉。问过还拦着，就不在后台再碰它。
        const first = reply.error === "unasked" && !this.probe;
        if (first) reply = await get(1);
        if (first || prompt) this.learn(reply);
      } catch (e) {
        fs.rmSync(output, { force: true });
        // 弹窗一直没人理也算拦着。
        if (!this.abort.signal.aborted) this.learn({ error: "denied" });
        throw e;
      }
      if (reply.error === "same" && held) return held;
      if ((reply.error === "changed" || reply.error === "empty") && tries < 2) {
        await new Promise(r => setTimeout(r, this.o.settle ?? 150));
        continue;
      }
      const count = reply.count ?? this.count ?? 0;
      // 比盯着的那边先看见变化：什么时候变的，就算现在。
      if (count !== this.count) this.saw(count, this.count === undefined ? undefined : this.now);
      this.forget();
      const base = { count, at: this.at, ...(this.own === count ? { mine: true as const } : {}) };
      return this.held = { ...base, ...this.content(reply, output) } as Held;
    }
  }

  private learn(reply: Reply) {
    // 空的、是文件的，还没读到内容就回来了，系统没机会问，不算数。
    const result = reply.error === "denied" ? "no" : reply.kind || reply.error === "large" ? "ok" : undefined;
    if (!result || result === this.probe) return;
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
  probeNow() { return this.turn(async () => { await this.load(true); this.forget(); }); }

  /** 别的设备给的，写进来。和眼下这份一样就不写：编号不动，几台设备连成一圈也停得下来。 */
  write(fresh: Fresh, before?: (held: Held) => void | Promise<void>): Promise<number> {
    return this.turn(async () => {
      const held = await this.load(false).catch(() => undefined);
      const flag = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW;
      const sum = digest("text" in fresh ? fresh.text : fs.readFileSync(fresh.image, { flag: flag as unknown as string }));
      if (held && "sum" in held && held.sum === sum) return held.count;
      if (held) await before?.(held);
      const fd = "image" in fresh ? fs.openSync(fresh.image, flag) : undefined;
      try {
        const reply = await this.ask("text" in fresh ? { op: "text", text: fresh.text } : { op: "image" }, fd);
        if (reply.error || reply.count === undefined) throw new Error("clip");
        this.own = this.count = reply.count;
        this.at = this.now;
        this.forget();
        return reply.count;
      } finally { if (fd !== undefined) fs.closeSync(fd); }
    });
  }

  /** 人在界面里点了「拷贝」：和他自己按 ⌘C 一样，照常对给别的设备。 */
  place(request: Extract<Request, { op: "text" | "image" | "files" }>, fd?: number) {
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
