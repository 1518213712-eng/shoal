import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash, randomUUID, type Hash } from "node:crypto";
import type { Item, Talk } from "../../../product/contract";
import type { DeskCalls } from "../../../product/desk";
import { hire, plainEnv } from "../own";
import { t } from "../../../product/i18n";
import { checkedPath, permitted } from "../carry/project";
import { FRAME_MAX } from "../../../product/desk";
import { large, MAX as uploadMax, Refusal, room } from "../carry/files";

const MAX = 25 * 1024 * 1024;
const secret = /(?:^|[-_. ])(?:credentials?|secrets?|passwords?|tokens?|id_(?:rsa|ed25519|ecdsa|dsa)|private[-_]?key|api[-_]?key|service[-_]?account|auth|oauth|channels|keychain|kubeconfig|passwd|netrc|npmrc|ssh|cookies?|env)(?:$|[-_. ])|\.(?:pem|key|p12|pfx|jks|keystore|keychain-db|kdbx|ppk)(?:$|[._-])/i;
type Put = DeskCalls["desk.put"][0];
type Part = Pick<Put, "name" | "size" | "from"> & { file: string; dest: string; fd: number; digest: Hash };
type Read = DeskCalls["desk.file"][0];

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error();
}

const unseen = () => new Refusal(t("这种文件手机上看不了，可以存到手机"));

function relative(base: string, name: string) {
  check(typeof name === "string" && name.length > 0 && name.length <= 2000 && !/[\x00-\x1f\\]/.test(name));
  check(!name.split("/").includes("..") && !name.startsWith("~") && !/\p{Cs}/u.test(name));
  const rel = path.relative(base, path.resolve(base, name));
  check(rel && !path.isAbsolute(rel) && rel.split(path.sep).every(p => !p.startsWith(".") && !secret.test(p)));
  return rel;
}

const same = (a: fs.Stats, b: fs.Stats) => a.dev === b.dev && a.ino === b.ino;
function regular(file: string) {
  const st = fs.lstatSync(file);
  check(st.isFile() && st.nlink === 1);
  return st;
}

function projectFile(home: string, base: string, name: string, entries?: Map<string, Set<string>>) {
  check(path.isAbsolute(base) && !fs.lstatSync(base).isSymbolicLink());
  const root = fs.realpathSync.native(base), rel = relative(base, name);
  check(root !== "/" && root !== os.homedir());
  const pasted = path.join(fs.realpathSync.native(home), "pasted");
  check(!path.join(root, rel).startsWith(pasted + path.sep));
  let file = root;
  // macOS 默认不区分大小写，能打开不等于路径逐段相同。系统的 /var 等前缀只在根目录处解析一次。
  for (const part of rel.split(path.sep)) {
    let names = entries?.get(file);
    if (!names) {
      names = new Set(fs.readdirSync(file));
      entries?.set(file, names);
    }
    check(names.has(part));
    file = path.join(file, part);
    check(!fs.lstatSync(file).isSymbolicLink());
  }
  check(fs.realpathSync.native(file) === file);
  return { file, rel, st: regular(file) };
}

// 桌面把主线的编辑记在步骤里，子任务还记了 files。聊天里提到的路径不能当成改过的。
function edits(base: string, talk: Talk, thread: (id: string) => Item[]) {
  const changes = new Map<string, { at: number; diff: string }>();
  const pathOf = (p: string) => {
    try { return relative(base, p); } catch { return; }
  };
  const scan = (id: string, files?: Map<string, number>) => {
    for (const item of thread(id)) {
      if (item.t !== "steps") continue;
      for (const step of item.list) {
        if (step.verb !== "edit") continue;
        const rel = pathOf(step.what);
        if (!rel) continue;
        // 派活记录在动手时就加了文件，不能拿它盖过未完成或失败的步骤。
        if (files) files.set(rel, -Infinity);
        if (step.ok !== true) continue;
        const old = changes.get(rel);
        if (!old || step.at >= old.at) changes.set(rel, {
          at: step.at, diff: step.out && /^(?:@@ |[+-])/m.test(step.out) ? step.out : "",
        });
      }
    }
    for (const [rel, at] of files ?? []) {
      if (at > (changes.get(rel)?.at ?? -Infinity)) changes.set(rel, { at, diff: "" });
    }
  };
  scan(talk.id);
  const sessions = new Map<string, Map<string, number>>();
  for (const j of talk.jobs) {
    if (j.dir || !talk.ses.some(s => s.id === j.ses && !s.dir)) continue;
    const files = sessions.get(j.ses) ?? new Map<string, number>();
    sessions.set(j.ses, files);
    for (const p of j.files) {
      const rel = pathOf(p);
      if (rel) files.set(rel, Math.max(files.get(rel) ?? -Infinity, j.state === "done" && !j.cut ? j.to ?? j.from ?? 0 : -Infinity));
    }
  }
  for (const [id, files] of sessions) scan(id, files);
  return changes;
}

function prefix(text: string, cut = false) {
  // 最坏一个 UTF-16 单元会转义成六字节。
  let end = 40000;
  if (text.length > end && /[\ud800-\udbff]/.test(text[end - 1])) end--;
  return { text: text.slice(0, end), ...(cut || text.length > end ? { cut: true } : {}) };
}

async function image(data: Buffer) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "desk-image-"));
  try {
    // 让系统解码器只接触已经从核验过的文件描述符读出的副本。
    const src = path.join(dir, "in"), dest = path.join(dir, "out.jpg");
    await fs.promises.writeFile(src, data, { mode: 0o600 });
    for (const edge of [1600, 1000, 640, 400]) {
      await new Promise<void>((resolve, reject) => {
        const child = hire("/usr/bin/sips", ["-Z", String(edge), "-s", "format", "jpeg", "-s", "formatOptions", "75", src, "--out", dest],
          { stdio: "ignore", env: plainEnv(), timeout: 8000 });
        child.once("error", reject);
        child.once("close", code => code === 0 ? resolve() : reject(new Error()));
      });
      const jpg = await fs.promises.readFile(dest);
      check(jpg.readUInt16BE() === 0xffd8);
      if (jpg.length <= 190000) return { image: "data:image/jpeg;base64," + jpg.toString("base64") };
    }
    throw new Error();
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

function discard(p: Part) {
  try {
    if (same(fs.fstatSync(p.fd), fs.lstatSync(p.file))) fs.unlinkSync(p.file);
  } catch { /* 文件已被移走 */ }
  finally { fs.closeSync(p.fd); }
}

const HOLD = 15 * 60000;
interface Held {
  parts: Map<string, Part>;
  /** 传完了的：文件和落盘时的样子、还没发出去的上传编号、砍过名字的原名。 */
  saved: Map<string, fs.Stats>; fresh: Map<string, string>; names: Map<string, string>;
}
const scrap = (h: Held) => {
  h.parts.forEach(discard);
  for (const file of h.fresh.values()) try {
    const st = h.saved.get(file);
    if (st && same(st, regular(file))) fs.unlinkSync(file);
  } catch { /* 已经不在了 */ }
};

// 断线以后替同一台设备留一阵：传到一半的块接着传，传完还没发的附件照样能发。别的设备认的是另一把钥匙，拿不到。
export class Uploads {
  private waiting = new Map<string, { held: Held; timer: NodeJS.Timeout; until: number }>();
  constructor(home: string, private now = Date.now) {
    const dir = path.join(home, "pasted");
    if (!fs.existsSync(dir) || !fs.lstatSync(dir).isDirectory()) return;
    for (const name of fs.readdirSync(dir)) {
      if (/^\.upload-[a-f0-9-]{36}\.part$/.test(name)) fs.rmSync(path.join(dir, name), { force: true });
    }
  }
  take(owner: string): Held | undefined {
    const saved = this.waiting.get(owner);
    if (!saved) return;
    clearTimeout(saved.timer);
    this.waiting.delete(owner);
    if (saved.until > this.now()) return saved.held;
    scrap(saved.held);
  }
  keep(owner: string, held: Held) {
    if (!held.parts.size && !held.fresh.size) return;
    const timer = setTimeout(() => this.drop(owner), HOLD).unref();
    this.waiting.set(owner, { held, timer, until: this.now() + HOLD });
  }
  /** 电脑前的人断开、移除了它：不等到时候，立刻删。 */
  drop(owner: string) {
    const saved = this.waiting.get(owner);
    if (!saved) return;
    clearTimeout(saved.timer);
    this.waiting.delete(owner);
    scrap(saved.held);
  }
  close() { for (const owner of [...this.waiting.keys()]) this.drop(owner); }
}

export class DeskFiles {
  private parts: Map<string, Part>;
  private saved: Map<string, fs.Stats>;
  /** 刚收完、还没人用的：上传编号对应落盘的文件。客户端核对校验值不符时要能删掉。 */
  private fresh: Map<string, string>;
  /** 落盘的名字砍过，这里留着原名。 */
  private names: Map<string, string>;
  private closed = false;
  private converting = false;
  constructor(private readonly home: string, private uploads?: Uploads, private owner?: string) {
    const held = owner ? uploads?.take(owner) : undefined;
    this.parts = held?.parts ?? new Map();
    this.saved = held?.saved ?? new Map();
    this.fresh = held?.fresh ?? new Map();
    this.names = held?.names ?? new Map();
  }

  at(id: string) { return this.parts.get(id)?.from ?? 0; }
  drop(id: string) {
    const part = this.parts.get(id), file = this.fresh.get(id);
    if (part) { this.parts.delete(id); return discard(part); }
    if (!file) return;
    this.fresh.delete(id);
    if (this.isUpload(file)) { this.saved.delete(file); fs.unlinkSync(file); }
  }
  /** 挪进中转站、写进剪贴板时用：只认这次连接刚传完、还没发进对话的那份，交出去就不再归这里管。回它原来的名字。 */
  take(name: string): { name: string } | undefined {
    if (![...this.fresh.values()].includes(name) || !this.use(name)) return;
    this.saved.delete(name);
    const named = this.names.get(name) ?? path.basename(name);
    this.names.delete(name);
    return { name: named };
  }
  /** 发进对话时用。用过的就不再随「不传了」删掉。 */
  use(name: string) {
    if (!this.isUpload(name)) return false;
    for (const [id, file] of this.fresh) if (file === name) this.fresh.delete(id);
    return true;
  }

  isUpload(name: string) {
    const saved = this.saved.get(name);
    if (this.closed || !saved) return false;
    try {
      const st = regular(name);
      return same(saved, st) && st.size === saved.size && st.mtimeMs === saved.mtimeMs &&
        st.ctimeMs === saved.ctimeMs && fs.realpathSync.native(name) === name;
    } catch { return false; }
  }

  attachment(base: string, name: string) {
    check(!this.closed);
    const saved = this.saved.get(name);
    if (saved) {
      check(this.use(name));
      return name;
    }
    return projectFile(this.home, base, name).file;
  }

  /** 问在不在：不准看的、不在的、项目外的都是空，从外面分不出是哪一种。 */
  look(base: string, names: unknown[]) {
    check(!this.closed);
    const entries = new Map<string, Set<string>>();
    return names.map(name => {
      try {
        if (this.isUpload(name as string)) return name as string;
        const { file, rel } = projectFile(this.home, base, name as string, entries);
        return checkedPath(base, rel) === file ? file : undefined;
      } catch { return; }
    });
  }

  list(base: string, talk: Talk, thread: (id: string) => Item[]): DeskCalls["desk.files"][1] {
    check(!this.closed && talk.gone !== "deleted");
    const files: { path: string }[] = [];
    const entries = new Map<string, Set<string>>();
    let bytes = 0;
    for (const [path] of [...edits(base, talk, thread)].sort((a, b) => b[1].at - a[1].at)) {
      try {
        const file = projectFile(this.home, base, path, entries);
        if (file.st.size > uploadMax || checkedPath(base, path) !== file.file) continue;
      } catch { continue; }
      bytes += Buffer.byteLength(JSON.stringify({ path })) + 1;
      if (files.length === 500 || bytes > FRAME_MAX - 1024) return { files, more: true };
      files.push({ path });
    }
    return { files };
  }

  async read(base: string, talk: Talk, a: Read, thread: (id: string) => Item[]): Promise<DeskCalls["desk.file"][1]> {
    check(!this.closed && talk.id === a.talk && talk.gone !== "deleted");
    const { file, st, change } = this.find(base, talk, a, thread);
    if (a.want === "diff") {
      check(change);
      return prefix(change.diff, change.diff.endsWith("…"));
    }
    const picture = a.want === "image";
    if (picture && (st.size > MAX || !/\.(png|jpe?g|gif|webp|heic|avif|bmp|tiff?)$/i.test(file))) throw unseen();
    check(!picture || !this.converting);
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    let bytes: Buffer;
    try {
      check(same(st, fs.fstatSync(fd)) && same(st, regular(file)) && fs.realpathSync.native(file) === file);
      const buf = Buffer.alloc(Math.min(st.size, picture ? MAX : 160000));
      let n = 0;
      while (n < buf.length) {
        const count = fs.readSync(fd, buf, n, buf.length - n, n);
        if (!count) break;
        n += count;
      }
      bytes = buf.subarray(0, n);
    } finally { fs.closeSync(fd); }
    if (picture) {
      this.converting = true;
      try { return await image(bytes); } catch { throw unseen(); } finally { this.converting = false; }
    }
    if (bytes.includes(0)) throw unseen();
    const cut = bytes.length < st.size;
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: cut }); } catch { throw unseen(); }
    return prefix(text, cut);
  }

  // 准不准和 file.pick 一条规矩，再按这边更严的规矩核一遍路径。
  private find(base: string, talk: Talk, a: Read, thread: (id: string) => Item[]) {
    let found: ReturnType<typeof permitted>;
    try { found = permitted({ root: base, talk, thread, pasted: path.join(this.home, "pasted") }, a.talk, a.path); }
    catch (e) { throw e instanceof Refusal ? e : new Error(); }
    if (found.sent) return { file: found.file, st: regular(found.file), change: undefined };
    const { file, rel, st } = projectFile(this.home, base, a.path);
    check(file === found.file);
    return { file, st, change: edits(base, talk, thread).get(rel) };
  }

  put(a: Put): DeskCalls["desk.put"][1] {
    check(!this.closed && Number.isSafeInteger(a.size) && a.size >= 0);
    if (a.size > uploadMax) throw large();
    check(Number.isSafeInteger(a.from) && a.from >= 0 && typeof a.data === "string" && a.data.length <= 256 * 1024);
    const bytes = Buffer.from(a.data, "base64"), next = a.from + bytes.length;
    check(bytes.toString("base64") === a.data && (bytes.length || a.size === 0) && next <= a.size);
    check(next === a.size ? a.last === true : a.last === undefined);
    let p = this.parts.get(a.id);
    if (!p) {
      check(a.from === 0 && this.parts.size < 4);
      const dir = path.join(this.home, "pasted");
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      check(fs.lstatSync(dir).isDirectory());
      room(dir, a.size);
      const clean = path.basename(a.name.replaceAll("\\", "/")).replace(/[^\p{L}\p{N}_. -]/gu, "_").replace(/^[. -]+/, "");
      const name = Array.from(clean).slice(-48).join("") || "file";
      const root = fs.realpathSync.native(dir), uuid = randomUUID();
      const file = path.join(root, ".upload-" + uuid + ".part"), dest = path.join(root, uuid + "-" + name);
      p = { name: a.name, size: a.size, from: 0, file, dest, digest: createHash("sha256"), fd: fs.openSync(file, "wx", 0o600) };
      this.parts.set(a.id, p);
      this.fresh.delete(a.id); // 同一个编号又传一份，前一份就算收下了
    }
    check(p.size === a.size && p.name === a.name && p.from === a.from);
    try {
      check(fs.writeSync(p.fd, bytes) === bytes.length);
      p.digest.update(bytes);
      p.from = next;
      if (!a.last) return {};
      const st = fs.fstatSync(p.fd);
      check(st.size === a.size && same(st, regular(p.file)));
      fs.renameSync(p.file, p.dest);
      p.file = p.dest;
      this.saved.set(p.dest, fs.fstatSync(p.fd));
      this.fresh.set(a.id, p.dest);
      this.names.set(p.dest, p.name);
      fs.closeSync(p.fd);
      this.parts.delete(a.id);
      return { path: p.dest, sum: p.digest.digest("hex") };
    } catch (e) {
      this.drop(a.id);
      throw e;
    }
  }

  /** gone：电脑前的人让它走的，什么都不留。 */
  close(gone = false) {
    if (this.closed) return;
    const held = { parts: this.parts, saved: this.saved, fresh: this.fresh, names: this.names };
    if (this.uploads && this.owner && !gone) this.uploads.keep(this.owner, held);
    else scrap(held);
    this.parts = new Map(); this.saved = new Map(); this.fresh = new Map(); this.names = new Map();
    this.closed = true;
  }
}
