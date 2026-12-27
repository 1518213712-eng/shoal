// 对话里提到的本机文件：问有没有、多大；影音和图片发一个只认这一个文件的地址，给界面就地播放。
// 地址里的口令是随机的，只有拿着应用口令的界面问得到；除了影音和图片，什么都不从这里出去。
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream";
import { ext, kindOf, MIME, type FileInfo } from "../../shared/files";

const KEEP = 4000;
type Entry = { path: string; roots: string[]; exact?: string };
export interface LookOpts { pasted?: string; attached?: Iterable<string> }
const inside = (root: string, target: string) => {
  const rel = path.relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

export class Files {
  private byId = new Map<string, Entry>(); private ids = new Map<string, string>();
  constructor(private home = process.env.SHARK_HOME || path.join(os.homedir(), ".sharkpool")) {}
  private pass(p: string, entry: Entry) {
    let id = this.ids.get(p);
    if (!id) {
      id = randomBytes(24).toString("base64url"); this.ids.set(p, id); this.byId.set(id, entry);
      if (this.ids.size > KEEP) { const [old, gone] = this.ids.entries().next().value!; this.ids.delete(old); this.byId.delete(gone); }
    } else this.byId.set(id, entry);
    return id;
  }
  private allowed(real: string, entry: Entry) {
    return entry.exact === real || entry.roots.some((r) => inside(r, real));
  }
  async look(base: string, list: unknown, opts?: LookOpts): Promise<(FileInfo | null)[]> {
    const baseReal = await fs.promises.realpath(base).catch(() => undefined);
    const pastedReal = await fs.promises.realpath(opts?.pasted ?? path.join(this.home, "pasted")).catch(() => undefined);
    const attachedReal = new Set<string>();
    if (opts?.attached) {
      await Promise.all([...opts.attached].map(async (f) => {
        const r = await fs.promises.realpath(f).catch(() => undefined);
        if (r) attachedReal.add(r);
      }));
    }
    return Promise.all((Array.isArray(list) ? list : []).slice(0, 100).map(async (x): Promise<FileInfo | null> => {
      if (typeof x !== "string" || !x || x.length > 2000 || x.includes("\0")) return null;
      const full = path.resolve(base, x.replace(/^~(?=\/)/, os.homedir())), s = await fs.promises.stat(full).catch(() => undefined);
      if (!s || (!s.isFile() && !s.isDirectory())) return null;
      const kind = (s.isFile() && kindOf(full)) || "file";
      if (!s.isFile() || kind === "file") return { path: full, size: s.isFile() ? s.size : 0, kind };
      // 查软链接后的真实路径，避免 pasted 里的软链接指到外面去
      const real = await fs.promises.realpath(full).catch(() => undefined);
      const realKind = real && kindOf(real);
      const inBase = !!baseReal && !!real && inside(baseReal, real);
      const inPasted = realKind === "image" && !!pastedReal && !!real && inside(pastedReal, real);
      const inAttached = realKind === "image" && !!real && attachedReal.has(real);
      if (!real || !MIME[ext(real)] || (!inBase && !inPasted && !inAttached)) return { path: full, size: s.size, kind };
      const roots = [...(inBase && baseReal ? [baseReal] : []), ...(inPasted && pastedReal ? [pastedReal] : [])];
      return { path: full, size: s.size, kind, src: `/f/${this.pass(real, { path: real, roots, ...(inAttached ? { exact: real } : {}) })}?v=${Math.round(s.mtimeMs)}` };
    }));
  }
  async serve(id: string, q: http.IncomingMessage, s: http.ServerResponse): Promise<void> {
    const entry = this.byId.get(id);
    const gone = () => void s.writeHead(404, { "content-type": "text/plain", "x-content-type-options": "nosniff" }).end();
    if (!entry) return gone();
    const real = await fs.promises.realpath(entry.path).catch(() => undefined);
    const type = real && MIME[ext(real)];
    if (!real || !type || !this.allowed(real, entry)) return gone();
    const h = await fs.promises.open(real, fs.constants.O_RDONLY | NOFOLLOW | fs.constants.O_NONBLOCK).catch(() => undefined), size = h && (await h.stat().then((x) => (x.isFile() ? x.size : -1), () => -1));
    if (!h || size === undefined || size < 0) { await h?.close(); return gone(); }
    const head = { "content-type": type, "accept-ranges": "bytes", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cross-origin-resource-policy": "same-origin" };
    // 播放器拖进度条靠 Range，长视频也不用整份读进来
    const m = /^bytes=(\d*)-(\d*)$/.exec(q.headers.range ?? "");
    let from = 0, to = size - 1, code = 200;
    if (m && (m[1] || m[2])) {
      if (m[1]) { from = Number(m[1]); if (m[2]) to = Math.min(to, Number(m[2])); } else from = Math.max(0, size - Number(m[2]));
      if (from > to) { await h.close(); return void s.writeHead(416, { ...head, "content-range": `bytes */${size}` }).end(); }
      code = 206;
    }
    s.writeHead(code, { ...head, "content-length": String(Math.max(0, to - from + 1)), ...(code === 206 ? { "content-range": `bytes ${from}-${to}/${size}` } : {}) });
    if (!size || q.method === "HEAD") { await h.close(); return void s.end(); }
    pipeline(h.createReadStream({ start: from, end: to }), s, () => {});
  }
}
