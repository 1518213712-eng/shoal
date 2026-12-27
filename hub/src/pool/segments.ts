// 正文落盘的格式：底稿 <id>.json 加续写 <id>.log。每种行是什么意思、断在哪儿怎么恢复，见 docs/hub.md「正文怎么存」。
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import type { Item, Step } from "../../../product/contract";
import { atId, forgetRows, putRow, removeRow } from "../../../product/positions";

/** 底稿到这么大就不再整份重写。 */
export const WHOLE = 64 * 1024;
const CHUNK = 128 * 1024;

export interface Mark {
  size: number;
  mark: string;
  mtime?: number;
}
type Action =
  | { o: "p" | "u"; row: Item }
  | { o: "a"; id: string; from: number; text: string }
  | { o: "s"; id: string; step: Step }
  | { o: "g"; id: string }
  | ({ o: "n"; gen?: string } & Mark);
type Op = Action & { prev?: string | null };
const version = (row: Item) => createHash("sha256").update(JSON.stringify(row)).digest("hex").slice(0, 32);
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";
function exact(fd: number, buf: Buffer, pos: number) {
  for (let off = 0; off < buf.length;) {
    const n = fs.readSync(fd, buf, off, buf.length - off, pos + off);
    if (!n) throw Error("short read");
    off += n;
  }
}

const HEAD = 4096,
  TAIL = 65536;
const same = (a: Mark | undefined, b: Mark | undefined) => !!a && !!b && a.size === b.size && a.mark === b.mark && (a.mtime === undefined || a.mtime === b.mtime);
const digest = (size: number, head: Buffer, tail: Buffer): Mark => ({
  size,
  mark: createHash("sha256").update(head).update(tail).digest("hex").slice(0, 24),
});
const markOf = (b: Buffer) => digest(b.length, b.subarray(0, HEAD), b.subarray(Math.max(0, b.length - TAIL)));
function markFile(file: string): Mark {
  const fd = fs.openSync(file, "r");
  try {
    const { size, mtimeMs } = fs.fstatSync(fd),
      head = Buffer.alloc(Math.min(size, HEAD)),
      tail = Buffer.alloc(Math.min(size, TAIL));
    exact(fd, head, 0);
    exact(fd, tail, size - tail.length);
    return { ...digest(size, head, tail), mtime: mtimeMs };
  } finally {
    fs.closeSync(fd);
  }
}

// ---------- 改了什么 ----------

type Edit = { k: "p" | "u"; again: boolean } | { k: "g" } | { k: "a"; from: number } | { k: "s"; steps: Map<string, boolean> };
/** 上次落盘以后动过哪些条。同一条动了很多次只写一次；挪到队尾的按最后一次挪的先后排。 */
export class Edits {
  /** 说不清差在哪儿，整份重写。 */
  full = false;
  private readonly rows = new Map<string, Edit>();
  private readonly before = new Map<string, string | null>();
  // 同一批里可能反复改，三方合并需要第一次动手之前的版本。
  remember(id: string, row?: Item) {
    if (!this.full && !this.before.has(id)) this.before.set(id, row ? version(row) : null);
  }
  /** old：换掉了旧的一条。moved：新的，或者挪到了队尾。 */
  row(id: string, moved: boolean, old: boolean) {
    const was = this.rows.get(id);
    // 老文件里可能有重复的 id：删掉一条后又露出一条，这几行动作说不清
    if (was?.k === "g" && old) this.full = true;
    if (moved) {
      this.rows.delete(id);
      this.rows.set(id, { k: "p", again: old });
    } else if (was?.k !== "p") this.rows.set(id, { k: "u", again: true });
  }
  gone(id: string) {
    if (this.rows.get(id)?.k === "g") this.full = true;
    this.rows.delete(id);
    this.rows.set(id, { k: "g" });
  }
  text(id: string, from: number) {
    if (!this.rows.has(id)) this.rows.set(id, { k: "a", from });
  }
  step(id: string, step: string, old: boolean) {
    const was = this.rows.get(id);
    if (!was) this.rows.set(id, { k: "s", steps: new Map([[step, old]]) });
    else if (was.k === "s" && !was.steps.has(step)) was.steps.set(step, old);
  }
  /** 写成续写里的行。waste 是让前面作废了多少。 */
  lines(items: Item[]) {
    let text = "",
      waste = 0;
    const put = (op: Op, again = false) => {
      const id = "row" in op ? op.row.id : "id" in op ? op.id : "";
      const line = JSON.stringify({ ...op, prev: this.before.get(id) }) + "\n";
      text += line;
      if (again) waste += Buffer.byteLength(line);
    };
    for (const [id, e] of this.rows) {
      if (e.k === "g") {
        put({ o: "g", id }, true);
        continue;
      }
      const row = atId(items, id);
      if (!row) continue;
      if (e.k === "p" || e.k === "u") put({ o: e.k, row }, e.again);
      else if (e.k === "a" && row.t === "say") put({ o: "a", id, from: e.from, text: row.text.slice(e.from) });
      else if (e.k === "s" && row.t === "steps")
        for (const [step, old] of e.steps) {
          const s = atId(row.list, step);
          if (s) put({ o: "s", id, step: s }, old);
        }
    }
    return { text, waste };
  }
}

function extend(row: Item, op: Op) {
  if (op.o === "a") {
    if (row.t === "say" && op.from <= row.text.length) row.text = row.text.slice(0, op.from) + op.text;
  } else if (op.o === "s" && row.t === "steps") return !!putRow(row.list, op.step);
  return false;
}
/** 重放一行，返回它有没有换掉旧的内容。 */
function replay(items: Item[], op: Op): boolean {
  if ("row" in op) {
    const old = atId(items, op.row.id);
    if (op.o === "p") putRow(items, op.row, () => true);
    else if (old) putRow(items, op.row);
    return op.o === "u" || !!old;
  }
  if (op.o === "n") return false;
  if (op.o === "g") return !!removeRow(items, op.id);
  const row = atId(items, op.id);
  return !!row && extend(row, op);
}
/** 底稿不是续写认得的那份：按时间插进去，不能一律接到最后。lone 是底稿已经没了，续写里有什么就留什么。 */
function graft(items: Item[], op: Op, lone: boolean) {
  if (op.o === "p" || (op.o === "u" && lone && !atId(items, op.row.id))) {
    removeRow(items, op.row.id);
    let i = items.length;
    while (i > 0 && items[i - 1]!.at > op.row.at) i--;
    items.splice(i, 0, op.row);
    forgetRows(items);
  } else replay(items, op);
}

// ---------- 整份读 ----------

export interface Loaded {
  items: Item[];
  /** 盘上一共多大。 */
  size: number;
  waste: number;
  /** 下次要整份写。 */
  full: boolean;
  /** 清理失败不能让一个只读的旧实例在半秒后覆盖新写入。 */
  retired: boolean;
}
function readOptional(file: string) {
  try {
    const raw = fs.readFileSync(file);
    const stat = fs.statSync(file);
    if (raw.length !== stat.size) throw Error("short read");
    return { raw, mtime: stat.mtimeMs };
  } catch (e) {
    if (!missing(e)) throw e;
  }
}
const parse = <T>(line: string): T | undefined => {
  try {
    return JSON.parse(line) as T;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
  }
};
const broken = (file: string) => file + ".broken-" + Date.now() + "-" + randomBytes(5).toString("hex");

// 旧版只认 JSON 数组。用合法的尾部空白携带独立代号，连内容相同的两次换名也能区分。
function trailer(gen: string) {
  return "\n" + [...Buffer.from(gen, "hex")].map(x =>
    x.toString(2).padStart(8, "0").replaceAll("0", " ").replaceAll("1", "\t")).join("");
}
function merged(op: Op, raw: Buffer, now: Mark) {
  if (op.o !== "n") return false;
  if (!op.gen) return same(op, now);
  if (typeof op.gen !== "string" || !/^[0-9a-f]{32}$/.test(op.gen)) return false;
  const end = trailer(op.gen);
  return raw.toString("ascii", Math.max(0, raw.length - end.length)) === end;
}

function valid(op: Op) {
  switch (op.o) {
    case "n": return typeof op.mark === "string" && typeof op.size === "number";
    case "p":
    case "u": return typeof op.row?.id === "string";
    case "g": return typeof op.id === "string";
    case "a": return typeof op.id === "string" && typeof op.text === "string" && Number.isInteger(op.from) && op.from >= 0;
    case "s": return typeof op.id === "string" && typeof op.step?.id === "string";
    default: return false;
  }
}

/** 先读齐再处置坏文件。读不全时两份原件都不能动。 */
export function load(base: string, log: string, look = false): Loaded {
  const baseFile = readOptional(base), raw = baseFile?.raw, journal = readOptional(log)?.raw;
  const parsed = raw && parse<Item[]>(raw.toString("utf8"));
  const items = Array.isArray(parsed) ? parsed : [];
  const now = raw && Array.isArray(parsed) ? { ...markOf(raw), mtime: baseFile.mtime } : undefined;
  const good = journal ? journal.lastIndexOf(10) + 1 : 0;
  const lines = good ? journal!.toString("utf8", 0, good - 1).split("\n") : [];
  const head = lines.length ? parse<Mark>(lines.shift()!) : undefined;
  let fits = same(head, now), start = 0;
  if (now && raw) {
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]!;
      if (!line.startsWith('{"o":"n"')) continue;
      const op = parse<Op>(line);
      if (op && merged(op, raw, now)) {
        start = i + 1;
        fits = true;
        break;
      }
    }
  }
  // 只比较同一 id 的第一条动作。后续增量依赖这条，冲突时整组都留在备份里。
  const conflicts = new Map<string, boolean>();
  let waste = 0, archive = !!good && !head;
  for (const line of lines.slice(start)) {
    const op = parse<Op>(line);
    if (!op || !valid(op)) {
      archive = true;
      continue;
    }
    if (op.o === "n") continue;
    if (fits) {
      if (replay(items, op)) waste += Buffer.byteLength(line);
      continue;
    }
    const id = "row" in op ? op.row.id : op.id;
    if (now && !conflicts.has(id)) {
      const old = atId(items, id);
      const conflict = op.prev === undefined ? !!old || op.o !== "p" : op.prev !== (old ? version(old) : null);
      conflicts.set(id, conflict);
    }
    if (conflicts.get(id)) archive = true;
    else graft(items, op, !now);
  }
  if (!fits && now && conflicts.size) {
    items.sort((a, b) => a.at - b.at);
    forgetRows(items);
  }
  if (!look) {
    if (archive && journal) {
      const copy = broken(log);
      fs.writeFileSync(copy, journal, { mode: 0o600 });
      verify(copy, journal.length, true);
    }
    if (raw && !now) fs.renameSync(base, broken(base));
  }
  return { items, size: (now?.size ?? 0) + good, waste, full: archive || (!!good && !fits), retired: !!start };
}

// ---------- 写 ----------

export function verify(file: string, length: number, durable: boolean) {
  if (fs.statSync(file).size !== length) throw Error("short write");
  if (durable) syncFile(file);
}
export function syncFile(file: string) {
  const fd = fs.openSync(file, "r+");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
/** 接着写。上次没写完的半行先截掉。 */
function append(log: string, text: string, durable: boolean, head?: () => string) {
  const fd = fs.openSync(log, fs.constants.O_RDWR | fs.constants.O_CREAT, 0o600);
  try {
    let end = fs.fstatSync(fd).size;
    const b = Buffer.alloc(Math.min(end, 4096));
    while (end > 0) {
      const n = Math.min(end, b.length);
      exact(fd, b.subarray(0, n), end - n);
      const i = b.subarray(0, n).lastIndexOf(10);
      end -= n - (i + 1);
      if (i >= 0) break;
    }
    fs.ftruncateSync(fd, end);
    const data = Buffer.from(end || !head ? text : head() + text);
    try {
      for (let at = 0; at < data.length;) {
        const n = fs.writeSync(fd, data, at, data.length - at, end + at);
        if (!n) throw Error("short write");
        at += n;
      }
      if (fs.fstatSync(fd).size !== end + data.length) throw Error("short write");
      if (durable) fs.fsyncSync(fd);
    } catch (e) {
      fs.ftruncateSync(fd, end);
      throw e;
    }
    return data.length;
  } finally {
    fs.closeSync(fd);
  }
}
/** 往续写里加几行，没有就先建一个。返回写了多少字节。 */
export function extendLog(base: string, log: string, text: string, durable: boolean): number {
  return append(log, text, durable, () => JSON.stringify({ v: 1, ...markFile(base) }) + "\n");
}
/** 换一份新底稿，续写并进去。 */
export function rewrite(base: string, log: string, items: Item[], durable: boolean) {
  const tmp = `${base}.${process.pid}.tmp`;
  let gen: string | undefined;
  try {
    if (fs.statSync(log).size) gen = randomBytes(16).toString("hex");
  } catch (e) {
    if (!missing(e)) throw e;
  }
  const raw = Buffer.from(JSON.stringify(items) + (gen ? trailer(gen) : ""));
  fs.writeFileSync(tmp, raw, { mode: 0o600 });
  verify(tmp, raw.length, durable || !!gen);
  if (gen) append(log, JSON.stringify({ o: "n", gen, ...markOf(raw) }) + "\n", true);
  fs.renameSync(tmp, base);
  if (gen) {
    try {
      fs.rmSync(log, { force: true });
    } catch {
      // 已经提交。让下一次写继续换底稿，绝不往残留的旧日志追加正文。
      return { size: raw.length, retired: false };
    }
  }
  return { size: raw.length, retired: true };
}

// ---------- 从末尾往前读 ----------

async function read(file: string, from: number, to: number): Promise<Buffer> {
  const f = await fs.promises.open(file, "r");
  try {
    const b = Buffer.allocUnsafe(to - from);
    let n = 0;
    while (n < b.length) {
      const r = await f.read(b, n, b.length - n, from + n);
      if (!r.bytesRead) throw Object.assign(Error("short read"), { code: "EIO" });
      n += r.bytesRead;
    }
    return b;
  } finally {
    await f.close();
  }
}
/** 续写里的行，从最后一行到第一行（不含认底稿的那行）。 */
async function* linesBack(file: string, size: number, head: number): AsyncGenerator<Buffer> {
  let lo = size,
    rest: Buffer = Buffer.alloc(0),
    torn = true;
  while (lo > head) {
    const from = Math.max(head, lo - CHUNK);
    rest = Buffer.concat([await read(file, from, lo), rest]);
    lo = from;
    for (let i; (i = rest.lastIndexOf(10)) >= 0; rest = rest.subarray(0, i)) {
      if (torn) torn = false;
      else yield rest.subarray(i + 1);
    }
  }
  if (!torn && rest.length) yield rest;
}
/**
 * 底稿里的条目，从最后一条到第一条。引号是不是真的只看它前面连着几个反斜杠，
 * 所以可以从尾巴倒着数括号，不用从头解析。
 */
async function* rowsBack(file: string, size: number): AsyncGenerator<Buffer> {
  let lo = size,
    buf: Buffer = Buffer.alloc(0),
    i = -1,
    end = -1,
    depth = 0,
    text = false;
  const more = async () => {
    const from = Math.max(0, lo - CHUNK),
      b = await read(file, from, lo),
      keep = buf.subarray(0, (end >= 0 ? end : i) + 1);
    buf = Buffer.concat([b, keep]);
    i += b.length;
    if (end >= 0) end += b.length;
    lo = from;
  };
  for (;;) {
    if (i < 0) {
      if (!lo) throw new Error("broken");
      await more();
    }
    if (text) {
      while (i >= 0 && buf[i] !== 34) i--;
      if (i < 0) continue;
      let k = i - 1;
      while (k >= 0 && buf[k] === 92) k--;
      if (k < 0 && lo) {
        await more();
        continue;
      }
      if ((i - k) % 2) text = false;
      i--;
      continue;
    }
    const c = buf[i]!;
    if (c === 34) text = true;
    else if (c === 125 || c === 93) {
      if (depth === 1) end = i;
      depth++;
    } else if (c === 123 || c === 91) {
      depth--;
      if (depth === 1) {
        yield buf.subarray(i, end + 1);
        end = -1;
      } else if (!depth) return;
    } else if (!depth && c > 32) throw new Error("broken");
    i--;
  }
}
export interface Row {
  row: Item;
  size: number;
}
/** 一条线从最新到最早。续写先读，它对前面的改动先记着，读到那一条时补上。对不上的抛错，由整份读来处理。 */
export async function* backward(base: string, log: string): AsyncGenerator<Row> {
  const size = (f: string) =>
    fs.promises.stat(f).then(
      (s) => s,
      (e: NodeJS.ErrnoException) => {
        if (e.code !== "ENOENT") throw e;
        return undefined;
      },
    );
  const stat = await size(base), b = stat?.size ?? 0, l = (await size(log))?.size ?? 0;
  if (!b && !l) return;
  /** 后面已经有了、或者删掉了的。 */
  const skip = new Set<string>(),
    pend = new Map<string, { row?: Item; ops: Op[]; size: number }>();
  const settle = (row: Item, n: number): Row => {
    const p = pend.get(row.id);
    if (!p) return { row, size: n };
    pend.delete(row.id);
    const out = p.row ?? row;
    for (let i = p.ops.length - 1; i >= 0; i--) extend(out, p.ops[i]!);
    return { row: out, size: p.size + (p.row ? 0 : n) };
  };
  if (l) {
    const top = await read(log, 0, Math.min(l, 512)),
      head = top.indexOf(10) + 1;
    if (head) {
      const at = [await read(base, 0, Math.min(b, HEAD)), await read(base, Math.max(0, b - TAIL), b)] as const;
      if (!same(parse<Mark>(top.toString("utf8", 0, head - 1)), { ...digest(b, ...at), mtime: stat?.mtimeMs })) throw new Error("mismatch");
      for await (const line of linesBack(log, l, head)) {
        const op = JSON.parse(line.toString("utf8")) as Op;
        if (!valid(op)) throw Error("broken");
        if (op.o === "n") {
          if (merged(op, at[1], digest(b, ...at))) break;
          continue;
        }
        const id = "row" in op ? op.row.id : op.id;
        if (skip.has(id)) continue;
        if (op.o === "p") {
          skip.add(id);
          yield settle(op.row, line.length);
        } else if (op.o === "g") skip.add(id);
        else {
          let p = pend.get(id);
          if (p?.row) continue;
          if (!p) pend.set(id, (p = { ops: [], size: 0 }));
          p.size += line.length;
          if (op.o !== "u") p.ops.push(op);
          else {
            const done = settle(op.row, 0);
            pend.set(id, { ...done, ops: [] });
          }
        }
      }
    }
  }
  if (!b) throw new Error("broken");
  for await (const raw of rowsBack(base, b)) {
    const row = JSON.parse(raw.toString("utf8")) as Item;
    if (!skip.delete(row.id)) yield settle(row, raw.length);
  }
}
