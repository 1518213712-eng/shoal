// 中转站：这台电脑和连着它的设备共用的一格。谁放的都一样，新的在前，七天后清掉。
import fs from "node:fs";
import path from "node:path";
import { FRAME_MAX } from "../../../product/desk";
import type { Parcel } from "../../../product/extras";
import { t } from "../../../product/i18n";
import type { TrayFrom, TrayItem, TrayLocal, TrayRow } from "../../../product/tray";
import { cloned, thumbnail } from "../carry/clip";
import { Gone, large, MAX, Refusal, room } from "../carry/files";
import type { Link } from "../carry/link";
import { runs } from "../../../shared/files";
import { cleanName, Store, type Row } from "./store";

export const COUNT = 200, TOTAL = 10 * 1024 ** 3, DAYS = 7 * 86400_000;
const HEAD = 4096;
/** 一段字最长这么多，全文要能装进一帧。再长就存成文件。 */
const TEXT = 128 * 1024;
const picture = /\.(png|jpe?g|gif|heic|heif|avif|webp|bmp|tiff?)$/i;
export type TrayEvent = { t: "tray"; item: TrayRow } | { t: "tray-gone"; id: string };

export interface TrayOptions {
  /** 数据目录。 */
  home: string;
  /** 这台电脑的名字。 */
  name(): string;
  changed(event: TrayEvent): void;
  /** 出小图、克隆文件的助手。没有就没有小图，文件真的抄一份。 */
  bin?: string;
  link?: Pick<Link, "place">;
  /** 打开、在访达里显示。 */
  open(args: string[]): Promise<unknown>;
  log(line: string): void;
  now?(): number;
}
/** 连着的一台设备。 */
export interface TrayGuest {
  from: TrayFrom;
  /** 这次连接刚传完的：回它原来的名字，之后就归中转站。不是就没有。 */
  uploaded(file: string): { name: string } | undefined;
  give(file: string, options: { name: string; cleanup(): void }): Parcel;
}

const head = (s: string, max: number) => Array.from(s.slice(0, 2 * max)).slice(0, max).join("");
const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v));

export class Tray {
  private loaded?: Store;
  private busy = new Map<string, number>();
  private thumbs = new Map<string, Promise<string | undefined>>();
  private lanes: Promise<unknown>[] = [Promise.resolve(), Promise.resolve()];
  private readonly timer: NodeJS.Timeout;
  private closed = false;

  // 启动清理失败不挡住后台，下次访问或定时清理时再试。
  private get store() {
    try {
      return this.loaded ??= new Store(this.o.home, ({ file }) => ({
        kind: picture.test(file) ? "image" : "file", name: file, from: { name: "", kind: "mac" },
      }));
    } catch { throw new Refusal(t("读不到中转站里的东西")); }
  }

  constructor(private readonly o: TrayOptions) {
    this.sweep();
    this.timer = setInterval(() => this.sweep(), 3600_000).unref();
  }

  private get now() { return (this.o.now ?? Date.now)(); }
  get mac(): TrayFrom { return { id: "mac", name: this.o.name(), kind: "mac" }; }

  private item({ file: _, ...row }: Row): TrayItem { return row; }
  private row(row: Row): TrayRow { return { ...this.item(row), path: this.store.path(row) }; }
  /** 编号是外面传来的，只拿来在表里查，不拼路径。 */
  private find(id: string) {
    const row = this.store.rows.get(id), file = row && this.store.path(row);
    if (row && file) return { row, file };
    if (row) this.gone([id]);
    throw new Gone(t("这件东西已经不在中转站了"));
  }
  private gone(ids: string[]) {
    this.notifyGone(this.store.drop(ids));
  }
  private notifyGone(ids: string[]) {
    for (const id of ids) {
      this.thumbs.delete(id);
      this.o.changed({ t: "tray-gone", id });
    }
  }

  /** 过了七天的、超了件数和总量的，从最旧的清起。正在传的不动。 */
  private sweep() {
    if (this.closed) return;
    try {
      this.store.clean();
      this.gone(this.evictions());
    } catch { this.o.log("tray sweep failed"); }
  }
  private evictions(coming?: number) {
    const rows = [...this.store.rows.values()], idle = rows.filter(r => !this.busy.has(r.id));
    const out = idle.filter(r => this.now - r.at >= DAYS).map(r => r.id), leaving = new Set(out);
    let count = rows.length - out.length, total = rows.reduce((n, r) => leaving.has(r.id) ? n : n + r.size, 0);
    const limit = COUNT - (coming === undefined ? 0 : 1);
    total += coming ?? 0;
    for (const r of idle) {
      if (count <= limit && total <= TOTAL) break;
      if (leaving.has(r.id)) continue;
      out.push(r.id);
      count--;
      total -= r.size;
    }
    if (coming !== undefined && (count > limit || total > TOTAL)) throw new Refusal(t("中转站满了，等正在传的传完再放"));
    return out;
  }

  private async add(row: Omit<Row, "id" | "size" | "at">, size: number, place: (file: string) => Promise<void> | void) {
    // 复制时可能有别的设备放入或开始传输，落盘前按最新清单一次算完。
    const { added, removed } = await this.store.add({ ...row, at: this.now, size }, place, n => this.evictions(n));
    this.notifyGone(removed);
    this.o.changed({ t: "tray", item: this.row(added) });
    return added.id;
  }

  /** 放一段字。 */
  async text(value: string, from: TrayFrom) {
    const clean = value.replaceAll("\0", ""), line = clean.split(/\r?\n/).find(x => x.trim())?.trim();
    if (!line) throw new Refusal(t("这段字是空的"));
    // 刚放过一模一样的，多半是两头都想着别丢。
    const last = [...this.store.rows.values()].at(-1);
    if (last?.kind === "text" && this.now - last.at < 60_000 && !last.cut && last.text === clean) return last.id;
    const size = Buffer.byteLength(clean);
    if (size > MAX) throw large();
    room(this.store.root, size);
    const name = head(line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").trim() || t("一段字"), 80), file = cleanName(head(name, 40), "text") + ".txt";
    const cut = clean.length > HEAD;
    const kind = size > TEXT || bytes(clean) > FRAME_MAX - 1024 ? { kind: "file" as const, name: file }
      : { kind: "text" as const, name, text: cut ? clean.slice(0, HEAD).replace(/[\ud800-\udbff]$/, "") : clean, ...(cut ? { cut: true as const } : {}) };
    return this.add({ ...kind, file, from }, size, dest => fs.promises.writeFile(dest, clean, { mode: 0o600, flag: "wx" }));
  }

  /** 复制一份。同一块盘上走 APFS 克隆，不真的抄内容。 */
  async copy(source: string, from: TrayFrom, name = path.basename(source)) {
    const before = await fs.promises.lstat(source, { bigint: true });
    if (!before.isFile()) throw new Refusal(t("文件夹和替身先不收，请选文件"));
    if (before.size > BigInt(MAX)) throw large();
    const file = cleanName(name), size = Number(before.size), bin = this.o.bin;
    // 还在 iCloud 里、没下载下来的，克隆出来也是空壳，得真的读一遍。
    const clone = bin && (before.blocks > 0n || !size) && before.dev === fs.statSync(this.store.root, { bigint: true }).dev;
    // 克隆不占地方，真抄才要腾出来。
    room(this.store.root, clone ? 0 : size);
    return this.add({ kind: picture.test(file) ? "image" : "file", name: file, file, from }, size, async dest => {
      let done = false;
      if (clone) {
        const fd = fs.openSync(source, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
        try { done = await cloned(bin, fd, dest); } finally { fs.closeSync(fd); }
      }
      if (!done) {
        room(this.store.root, size);
        await fs.promises.copyFile(source, dest, fs.constants.COPYFILE_EXCL);
      }
      // 抄的当中被换掉、改过的不收。
      const after = await fs.promises.lstat(source, { bigint: true }), got = fs.lstatSync(dest);
      if (after.ino !== before.ino || after.dev !== before.dev || after.size !== before.size || after.mtimeNs !== before.mtimeNs ||
          !got.isFile() || got.size !== size) throw new Refusal(t("文件已变动或无法读取，请重新选择"));
    });
  }

  /** 手机传上来的，直接挪进来。 */
  private take(source: string, name: string, from: TrayFrom) {
    const file = cleanName(name);
    return this.add({ kind: picture.test(file) ? "image" : "file", name: file, file, from }, fs.lstatSync(source).size, dest => fs.renameSync(source, dest));
  }

  full(id: string) {
    const { row, file } = this.find(id);
    if (row.kind !== "text") throw new Refusal(t("这件不是文字"));
    if (!row.cut) return { text: row.text ?? "" };
    if (fs.lstatSync(file).size > 2 * TEXT) throw new Refusal(t("文件已变动或无法读取，请重新选择"));
    return { text: fs.readFileSync(file, "utf8") };
  }

  async thumb(id: string): Promise<{ image?: string }> {
    const { row, file } = this.find(id), bin = this.o.bin;
    if (row.kind !== "image" || !bin) return {};
    let made = this.thumbs.get(id);
    if (!made) {
      // 一屏几十张一起要时，同时只解两张。
      const lane = this.thumbs.size % this.lanes.length;
      made = this.lanes[lane]!.then(async () => {
        if (this.closed) return;
        const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
        try { return await thumbnail(bin, fd); } finally { fs.closeSync(fd); }
      }).catch(() => undefined);
      this.lanes[lane] = made;
      this.thumbs.set(id, made);
    }
    const image = await made;
    return image ? { image } : {};
  }

  drop(id: string) {
    if (!this.store.rows.has(id)) throw new Gone(t("这件东西已经不在中转站了"));
    this.gone([id]);
    return {};
  }

  /** 设备那边用的几样。id、path 都是设备说的。 */
  readonly remote = {
    list: (): { items: TrayItem[] } => {
      const rows = [...this.store.rows.values()].reverse().map(r => this.item(r));
      // 两百段长字一帧装不下，越长的先截短，全文再单独取。
      for (const max of [HEAD, 1000, 200, 0]) {
        const items = rows.map(r => r.text !== undefined && r.text.length > max ? { ...r, text: r.text.slice(0, max).replace(/[\ud800-\udbff]$/, ""), cut: true as const } : r);
        if (bytes(items) <= FRAME_MAX - 1024) return { items };
      }
      let left = FRAME_MAX - 1024;
      return { items: rows.map(({ text: _, ...r }) => r.kind === "text" ? { ...r, cut: true as const } : r).filter(r => (left -= bytes(r) + 1) >= 0) };
    },
    add: async (a: { text: string } | { path: string }, guest: TrayGuest) => {
      if ("text" in a) return { id: await this.text(a.text, guest.from) };
      const found = guest.uploaded(a.path);
      if (!found) throw new Refusal(t("请先用这台设备重新上传文件"));
      return { id: await this.take(a.path, found.name, guest.from) };
    },
    take: (id: string, guest: TrayGuest) => {
      const { row, file } = this.find(id);
      // 传完、断开、作废都会走到 cleanup，之前不清它。
      const parcel = guest.give(file, { name: row.file, cleanup: () => {
        const n = this.busy.get(id)! - 1;
        if (n) this.busy.set(id, n); else this.busy.delete(id);
      } });
      this.busy.set(id, (this.busy.get(id) ?? 0) + 1);
      return parcel;
    },
  };

  /** 这台电脑自己的界面用的。 */
  readonly local: { [K in Exclude<keyof TrayLocal, `clip.${string}`>]: (a: TrayLocal[K][0]) => TrayLocal[K][1] | Promise<TrayLocal[K][1]> } = {
    "tray.list": a => { only(a); return { items: [...this.store.rows.values()].reverse().map(r => this.row(r)) }; },
    "tray.put": async a => {
      if ("text" in a) {
        only(a, "text");
        if (typeof a.text !== "string") throw bad();
        await this.text(a.text, this.mac);
        return {};
      }
      only(a, "paths");
      if (!Array.isArray(a.paths) || !a.paths.length || a.paths.length > COUNT ||
          !a.paths.every(p => typeof p === "string" && path.isAbsolute(p) && p.length <= 4096 && !p.includes("\0"))) throw bad();
      const failed: unknown[] = [];
      for (const p of a.paths) {
        // 从中转站里拖出来又放回来，不用再存一份。
        if (path.dirname(path.dirname(p)) === this.store.root) continue;
        try { await this.copy(p, this.mac); } catch (e) { failed.push(e); }
      }
      if (!failed.length) return {};
      const why = failed.find(e => e instanceof Refusal) as Refusal | undefined;
      const said = why?.message ?? t("文件已变动或无法读取，请重新选择");
      throw new Refusal(a.paths.length === 1 ? said : t("{n} 件没放进来：{why}", { n: failed.length, why: said }));
    },
    "tray.text": a => { only(a, "id"); return this.full(a.id); },
    "tray.thumb": a => { only(a, "id"); return this.thumb(a.id); },
    "tray.drop": a => { only(a, "id"); return this.drop(a.id); },
    "tray.open": async a => {
      only(a, "id");
      const { file } = this.find(a.id);
      // 双击就会跑起来的不替人开，和对话里的文件一个规矩：跑不跑由人在访达里决定。
      await this.o.open(runs(file) ? ["-R", file] : [file]);
      return {};
    },
    "tray.show": async a => { only(a, "id"); await this.o.open(["-R", this.find(a.id).file]); return {}; },
    "tray.copy": async a => {
      only(a, "id");
      const { row, file } = this.find(a.id), link = this.o.link;
      if (!link) throw new Refusal(t("这台电脑还不支持"));
      const fd = row.kind === "image" ? fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW) : undefined;
      try {
        await link.place(row.kind === "text" ? { op: "text", text: this.full(a.id).text } :
          row.kind === "image" ? { op: "image", path: file } : { op: "files", files: [file] }, fd)
          // 扩展名是图片、内容却解不开的，当普通文件拷。
          .catch(e => { if (row.kind !== "image") throw e; return link.place({ op: "files", files: [file] }); });
      } catch { throw new Refusal(t("没能拷贝，请再试一次")); }
      finally { if (fd !== undefined) fs.closeSync(fd); }
      return {};
    },
    "tray.clear": a => {
      only(a, "ids");
      if (!Array.isArray(a.ids) || !a.ids.every(id => typeof id === "string")) throw bad();
      this.gone(a.ids);
      return {};
    },
  };

  close() { this.closed = true; clearInterval(this.timer); }
}

const bad = () => new Refusal(t("这次传输请求无效，请重新选择"));
function only(a: object, ...keys: string[]) {
  if (!a || typeof a !== "object" || Array.isArray(a) || Object.keys(a).length !== keys.length || !keys.every(k => Object.hasOwn(a, k))) throw bad();
}
