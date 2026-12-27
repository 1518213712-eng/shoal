// 中转站存在哪儿：<数据目录>/tray/<编号>/<文件名>，旁边一份 .item.json 记着谁放的、什么时候；
// tray/index.json 是全部的索引，免得每次启动读几百个小文件。索引坏了、少了，就从各个目录里找回来。
// 索引末尾可能多一项 { gone: [编号] }：已经移走、目录还没删掉的，不许再找回来。老版本不认这一项，会跳过。
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { TrayFrom, TrayItem } from "../../../product/tray";
import { writePrivate } from "../notify/private";

/** file 是目录里真正的文件名。一段字的 name 是第一行，和文件名不一样。 */
export type Row = TrayItem & { file: string };
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const NOTE = ".item.json", FRESH = ".new-", GONE = ".gone-";

/** 名字只留一段，去掉控制字符和会把扩展名倒过来显示的字符，开头不留点。 */
export function cleanName(raw: string, otherwise = "file") {
  const base = raw.normalize("NFC").split(/[/\\]/).pop()!
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}:]/gu, "").replace(/^[\s.]+/, "").trim();
  if (!base) return otherwise;
  if (Buffer.byteLength(base) <= 200) return base;
  // 文件名最多 255 字节。砍中间，扩展名留着。
  const ext = path.extname(base), tail = Buffer.byteLength(ext) <= 20 ? ext : "";
  let head = "";
  for (const c of base.slice(0, base.length - tail.length)) {
    if (Buffer.byteLength(head + c + tail) > 200) break;
    head += c;
  }
  return head + tail;
}

const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
function fromOf(v: unknown): TrayFrom | undefined {
  const f = v as TrayFrom;
  if (!f || typeof f.name !== "string" || f.name.length > 256 || !["mac", "phone", "web"].includes(f.kind)) return;
  return { ...(text(f.id, 128) ? { id: f.id } : {}), name: f.name, kind: f.kind };
}
/** 磁盘上的一行谁都可能改过：编号、文件名不合规矩的整行不要，不拿它拼路径。 */
function rowOf(v: unknown): Row | undefined {
  const r = v as Row, from = fromOf(r?.from);
  if (!from || typeof r.id !== "string" || !uuid.test(r.id) || !["file", "image", "text"].includes(r.kind) || !text(r.name, 300) ||
      !text(r.file, 300) || cleanName(r.file) !== r.file || !Number.isSafeInteger(r.size) || r.size < 0 || !Number.isSafeInteger(r.at)) return;
  if (r.text !== undefined && (typeof r.text !== "string" || r.text.length > 4200)) return;
  return { id: r.id, kind: r.kind, name: r.name, file: r.file, size: r.size, at: r.at, from,
    ...(r.text === undefined ? {} : { text: r.text }), ...(r.cut === true ? { cut: true as const } : {}) };
}

// 元数据损坏时不能跟着链接读其他文件，也不能在管道上等待。
function metadata(file: string, max: number): unknown {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = fs.fstatSync(fd);
    if (st.isFile() && st.nlink === 1 && st.size <= max) return JSON.parse(fs.readFileSync(fd, "utf8"));
  } finally { fs.closeSync(fd); }
}

export class Store {
  readonly root: string;
  private readonly index: string;
  /** 旧的在前。 */
  rows = new Map<string, Row>();
  /** 已经移走、目录还没清掉的。 */
  private leftover = new Set<string>();

  constructor(home: string, private readonly recovered: (row: { id: string; file: string; size: number; at: number }) => Omit<Row, "id" | "file" | "size" | "at">) {
    const dir = path.join(home, "tray");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(dir).isDirectory()) throw new Error("tray is not a directory");
    fs.chmodSync(dir, 0o700);
    this.root = fs.realpathSync.native(dir);
    this.index = path.join(this.root, "index.json");
    this.load();
  }

  private load() {
    let listed: unknown;
    try { listed = metadata(this.index, 8 << 20); } catch (e) {
      // 读不到时不能丢掉待删名单，更不能用目录扫描结果覆盖索引。
      if (!(e instanceof SyntaxError) && (e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    const known = new Map<string, Row>();
    for (const value of Array.isArray(listed) ? listed : []) {
      const row = rowOf(value), gone = (value as { gone?: unknown } | null)?.gone;
      if (row) known.set(row.id, row);
      else if (Array.isArray(gone)) for (const id of gone) if (typeof id === "string" && uuid.test(id)) this.leftover.add(id);
    }
    const pending = this.leftover.size;
    for (const id of this.leftover) known.delete(id);
    this.clean();
    const rows: Row[] = [];
    for (const name of fs.readdirSync(this.root)) {
      const dir = path.join(this.root, name);
      // 放到一半就断了的，和移走了没清掉的。
      if (name.startsWith(FRESH) || name.startsWith(GONE)) { this.erase(name); continue; }
      if (this.leftover.has(name) || !uuid.test(name) || !fs.lstatSync(dir).isDirectory()) continue;
      const row = this.check(known.get(name)) ?? this.recover(name);
      if (row) rows.push(row);
    }
    for (const row of rows.sort((a, b) => a.at - b.at)) this.rows.set(row.id, row);
    if (rows.length !== known.size || !Array.isArray(listed) || rows.some(r => known.get(r.id) !== r) || this.leftover.size !== pending) this.save();
  }

  private note(id: string) {
    try { return rowOf(metadata(path.join(this.root, id, NOTE), 64 << 10)); } catch { return; }
  }
  private recover(id: string): Row | undefined {
    const note = this.note(id);
    if (note?.id === id && this.check(note)) return note;
    // 连旁边那份也没了：至少把文件认回来，谁放的就说不出了。
    for (const file of fs.readdirSync(path.join(this.root, id))) {
      const st = fs.lstatSync(path.join(this.root, id, file));
      if (cleanName(file) !== file || !st.isFile() || st.nlink !== 1) continue;
      const base = { id, file, size: st.size, at: Math.round(st.birthtimeMs) || Date.now() };
      const row = { ...base, ...this.recovered(base) };
      this.write(row);
      return row;
    }
  }
  private check(row?: Row) { return row && this.path(row) ? row : undefined; }

  /** 它的文件。被换成链接、目录，或者已经不在了，都是没有。 */
  path(row: Row) {
    const dir = path.join(this.root, row.id), file = path.join(dir, row.file);
    try {
      const st = fs.lstatSync(file);
      return fs.lstatSync(dir).isDirectory() && st.isFile() && st.nlink === 1 ? file : undefined;
    } catch { return; }
  }

  private write(row: Row, dir = path.join(this.root, row.id)) {
    writePrivate(path.join(dir, NOTE), JSON.stringify(row));
  }
  private save(rows = this.rows, gone = this.leftover) {
    writePrivate(this.index, JSON.stringify([...rows.values(), ...(gone.size ? [{ gone: [...gone] }] : [])]));
  }
  private erase(name: string) {
    try { fs.rmSync(path.join(this.root, name), { recursive: true, force: true }); return true; } catch { return false; }
  }
  /** 清不掉的留着编号，下次再试。清掉的不用马上改索引：编号不会重复，多记着也不碍事。 */
  clean() {
    for (const id of this.leftover) {
      // 先换个名字：之后索引就算坏了，照目录重建时也认得出这是不要的。
      try { fs.renameSync(path.join(this.root, id), path.join(this.root, GONE + id)); } catch { /* 已经改过名，或者还占着 */ }
      if (this.erase(GONE + id) && this.erase(id)) this.leftover.delete(id);
    }
  }

  /** 先在旁边的目录里放好再改名，断在半路也不会留下半件。 */
  async add(row: Omit<Row, "id">, place: (file: string) => Promise<void> | void, evict: (size: number) => string[]) {
    const id = randomUUID(), fresh = path.join(this.root, FRESH + id), file = path.join(fresh, row.file);
    let staged = fresh;
    fs.mkdirSync(fresh, { mode: 0o700 });
    try {
      await place(file);
      const st = fs.lstatSync(file);
      if (!st.isFile() || st.nlink !== 1 || st.size !== row.size) throw new Error("invalid file");
      fs.chmodSync(file, 0o600);
      // 同一毫秒放的也要分出先后，索引坏了重建时才排得回原样。
      let at = row.at;
      while ([...this.rows.values()].some(r => r.at === at)) at++;
      const full: Row = { ...row, at, id, size: st.size };
      this.write(full, fresh);
      const removed = evict(full.size), next = new Map(this.rows), gone = new Set([...this.leftover, ...removed]);
      for (const old of removed) next.delete(old);
      next.set(id, full);
      const dest = path.join(this.root, id);
      fs.renameSync(fresh, dest);
      staged = dest;
      // 索引写入之前保留全部旧目录，失败时只撤回新件。
      this.save(next, gone);
      this.rows = next;
      this.leftover = gone;
      this.clean();
      return { added: full, removed };
    } catch (e) {
      // 没放成的也不能在重启后冒出来。
      if (!this.erase(path.basename(staged)) && staged !== fresh) this.leftover.add(id);
      throw e;
    }
  }

  /** 先记下要删哪些再动文件：中途断了、有的删不掉，重启后也不会回到清单里。 */
  drop(ids: string[]) {
    const gone = [...new Set(ids)].filter(id => this.rows.has(id));
    if (!gone.length) return gone;
    const next = new Map(this.rows), leftover = new Set([...this.leftover, ...gone]);
    for (const id of gone) next.delete(id);
    try { this.save(next, leftover); } catch (e) {
      // 盘满了索引写不进去，正要靠删东西腾地方。真删掉的才算，剩下的还在清单里。
      const done = gone.filter(id => this.erase(id));
      if (!done.length) throw e;
      for (const id of done) this.rows.delete(id);
      try { this.save(); } catch { /* 目录已经没了，下次启动照目录重建。 */ }
      return done;
    }
    this.rows = next;
    this.leftover = leftover;
    this.clean();
    return gone;
  }
}
