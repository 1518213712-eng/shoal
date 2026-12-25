import { Sha256 } from "../digest";
import type { Parcel } from "../../../product/extras";
import { call } from "./api";
import { t } from "./base";
/** 一件最多多大，和电脑那头一样。 */
export const MOST = 1024 ** 3;
/** 一块多大：转成 base64 再加上信封，还在电脑收的一帧以内。 */
const CHUNK = 180 * 1024;
/** 走到第几个字节了。返回 false 就是人不要了，停下。 */
export type Tick = (at: number) => boolean;
export class Dropped extends Error {}

const go = (tick: Tick, at: number) => { if (!tick(at)) throw new Dropped(); };

/** 传一个文件到电脑。断了再 run 一次就从电脑收到的地方接着传；文件一块块读，不整个放进内存。 */
export class Upload {
  readonly id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
  private sum = new Sha256();
  /** 接着传还是从头传。 */
  private started = false;
  /** 电脑那头留着东西没有。 */
  private sent = false;
  private path = "";
  constructor(readonly file: File) {}
  private async slice(from: number, to: number) { return new Uint8Array(await this.file.slice(from, to).arrayBuffer()); }
  /** 校验要按顺序算。电脑那头比这边多收了一块、或者少了，就从文件里补读。 */
  private async catchUp(at: number) {
    if (this.sum.size > at) this.sum = new Sha256();
    while (this.sum.size < at) this.sum.update(await this.slice(this.sum.size, Math.min(at, this.sum.size + 1048576)));
  }
  async run(tick: Tick): Promise<string> {
    if (this.path) return this.path;
    const { file, id } = this;
    let from = 0;
    if (this.started) {
      from = (await call("desk.put.at", { id })).at;
      if (!Number.isSafeInteger(from) || from < 0 || from > file.size) throw Error(t("无法读取文件"));
    }
    for (;;) {
      go(tick, from);
      const bytes = await this.slice(from, from + CHUNK), next = from + bytes.length, last = next === file.size;
      if (!last && !bytes.length) throw Error(t("无法读取文件"));
      await this.catchUp(from);
      this.sum.update(bytes);
      let raw = "";
      for (let i = 0; i < bytes.length; i += 16384) raw += String.fromCharCode(...bytes.subarray(i, i + 16384));
      go(tick, from);
      this.started = this.sent = true;
      const got = await call("desk.put", { id, name: file.name, size: file.size, from, data: btoa(raw), last: last || undefined });
      from = next;
      if (!last) continue;
      go(tick, from);
      if (!got.path) throw Error(t("无法读取文件"));
      if (got.sum?.toLowerCase() !== this.sum.hex()) {
        this.started = false;
        throw Error(t(got.sum ? "文件校验不一致" : "未取得上传校验值"));
      }
      return this.path = got.path;
    }
  }
  /** 不要了：电脑收到一半的也删掉。传完的已经交出去用了，不能删。 */
  drop() { if (this.sent && !this.path) void call("desk.put.drop", { id: this.id }).catch(() => {}); }
}

/** 从电脑取一个文件。取到的攒成 Blob，浏览器会放到磁盘上；给了 sink 就直接写进去，一点不留。 */
export class Download {
  private parts: Blob[] = [];
  private loose: Uint8Array<ArrayBuffer>[] = [];
  private held = 0;
  private sum = new Sha256();
  private seen?: { name: string; size: number };
  constructor(private pick: () => Promise<Parcel>, private sink?: FileSystemWritableFileStream) {}
  private fold() { if (this.held) this.parts = [new Blob([...this.parts, ...this.loose])]; this.loose = []; this.held = 0; }
  private again() { this.parts = []; this.loose = []; this.held = 0; this.sum = new Sha256(); }
  async run(tick: (at: number, size: number) => boolean, check: (p: Parcel) => void = () => {}): Promise<{ name: string; blob: Blob }> {
    const p = await this.pick();
    check(p);
    if (p.size > MOST) throw Error(t("单个文件不能超过 1 GB"));
    if (this.seen && (this.seen.name !== p.name || this.seen.size !== p.size)) throw Error(t("电脑上的文件已变化"));
    this.seen = p;
    for (;;) {
      const from = this.sum.size;
      go(at => tick(at, p.size), from);
      const part = await call("file.get", { ref: p.ref, from }), bytes = Uint8Array.from(atob(part.data), c => c.charCodeAt(0));
      if (from + bytes.length > p.size || !part.last && !bytes.length) throw Error(t("无法读取文件"));
      if (this.sink) await this.sink.write({ type: "write", position: from, data: bytes });
      else { this.loose.push(bytes); this.held += bytes.length; if (this.held > 4194304) this.fold(); }
      this.sum.update(bytes);
      if (!part.last) continue;
      if (this.sum.size !== p.size || !part.sum || this.sum.hex() !== part.sum.toLowerCase()) {
        this.again();
        throw Error(t("文件校验不一致"));
      }
      go(at => tick(at, p.size), p.size);
      await this.sink?.close();
      this.fold();
      return { name: p.name.split("/").pop()!, blob: this.parts[0] ?? new Blob([]) };
    }
  }
}
const apple = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** 不能直接写进磁盘的浏览器，存之前要先攒着：iPhone 攒多了页面会被系统清掉。 */
export function room(size: number, direct: boolean) {
  const most = direct ? MOST : apple() ? 300 * 1048576 : MOST;
  if (size > most) throw Error(t("这个浏览器一次最多存 {n} MB，更大的请在电脑上取", { n: most / 1048576 }));
}
export function save(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export const mb = (n: number) => (n / 1048576).toFixed(1);
export const sized = (n: number) => n < 1024 ? n + " B" : n < 1048576 ? Math.round(n / 1024) + " KB" : n < MOST ? mb(n) + " MB" : (n / MOST).toFixed(2) + " GB";
