// 外壳里「连着另一台 Mac 的窗口」用的那份剪贴板。和后台各看各的，看的是同一块剪贴板，靠内容一样就不写来停住。
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Copied } from "../../../product/far";
import { clipOn } from "./auto";
import type { Board } from "./clip";
import { IMAGE_MAX, Link, TEXT_MAX, type LinkOptions } from "./link";

export interface FarClipsOptions extends Pick<LinkOptions, "invoke" | "watch" | "settle"> { home: string; board: Board }
const digest = (c: Copied) => createHash("sha256").update("text" in c ? c.text : c.image).digest("hex");

/** 窗口里的网页给的，逐项认一遍。 */
export function copied(v: unknown): Copied | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return;
  const { text, image } = v as { text?: unknown; image?: unknown };
  if (Object.keys(v).length !== 1) return;
  if (typeof text === "string" && text && Buffer.byteLength(text) <= TEXT_MAX) return { text };
  if (image instanceof Uint8Array && image.length && image.length <= IMAGE_MAX) return { image };
}

export class FarClips {
  private link?: Link;
  private live = new Map<string, { send(c: Copied): void }>();
  private passed?: string;
  private writing = 0;
  private readonly coming: string;
  constructor(private readonly o: FarClipsOptions) {
    this.coming = path.join(o.home, "clip-far-in");
    this.wipe();
  }
  /** 上次没来得及删的图片也算。 */
  private wipe() { fs.rmSync(this.coming, { recursive: true, force: true }); }

  get on() { return clipOn(this.o.home); }

  /** 窗口连上了。连上以后新复制的才给它。 */
  join(id: string, send: (c: Copied) => void) {
    this.live.set(id, { send });
    this.link ??= new Link({
      board: this.o.board, dir: path.join(this.o.home, "clip-far"), settle: this.o.settle, invoke: this.o.invoke, watch: this.o.watch,
      capture: () => {
        const connected = new Map(this.live);
        return count => this.changed(count, connected);
      },
    });
    this.link.start();
  }
  leave(id: string) {
    if (this.live.delete(id) && !this.live.size) this.link?.pause();
  }

  private async changed(count: number, connected: typeof this.live) {
    if (!this.on || !this.live.size) return;
    const held = await this.link!.read();
    if (held.count !== count || held.mine || !("sum" in held)) return;
    this.passed = held.sum;
    this.tell("text" in held ? { text: held.text } : { image: new Uint8Array(fs.readFileSync(held.image)) }, connected);
  }
  private tell(c: Copied, connected: typeof this.live, except?: string) {
    if (!this.on) return;
    // 同一窗口断线重连也算新连接，即使用的还是同一个回调。
    for (const [id, peer] of connected) if (id !== except && this.live.get(id) === peer) peer.send(c);
  }

  /** 窗口那头给的，写进这台电脑；同时连着的别的窗口也给一份。 */
  async write(id: string, value: unknown): Promise<boolean> {
    const c = copied(value);
    // 一次最多压着几份，网页一直塞也撑不大内存。
    if (!c || !this.live.has(id) || !this.on || this.writing >= 3) return false;
    const connected = new Map(this.live);
    this.writing++;
    const file = "image" in c ? path.join(this.coming, randomUUID()) : undefined;
    try {
      if (file) {
        fs.mkdirSync(this.coming, { recursive: true, mode: 0o700 });
        fs.writeFileSync(file, (c as { image: Uint8Array }).image, { mode: 0o600, flag: "wx" });
      }
      let fresh = false;
      await this.link!.write(file ? { image: file } : c as { text: string }, () => { fresh = true; });
      const sum = digest(c);
      // 几台连成一圈时，转过一次的就停。
      if (fresh && sum !== this.passed) this.tell(c, connected, id);
      this.passed = sum;
      return true;
    } catch { return false; }
    finally {
      this.writing--;
      if (file) fs.rmSync(file, { force: true });
    }
  }

  async close() {
    this.live.clear();
    await this.link?.close();
    this.link = undefined;
    this.wipe();
  }
}
