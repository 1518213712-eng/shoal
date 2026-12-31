// 对话里提到的本机文件：问有没有、多大；影音和图片发一个只认这一个文件的地址，给界面就地播放。
// 地址里的口令是随机的，只有拿着应用口令的界面问得到；除了影音和图片，什么都不从这里出去。
import { randomBytes } from "node:crypto";
import { disks } from "./disk";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { pipeline, Readable } from "node:stream";
import { ext, kindOf, MIME, type FileInfo } from "../../shared/files";

const KEEP = 4000;
type Entry = { path: string; roots: string[]; exact?: string };
export interface LookOpts { pasted?: string; attached?: Iterable<string> }
const inside = (root: string, target: string) => {
  const rel = path.relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};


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
    const pasted = opts?.pasted ?? path.join(this.home, "pasted"), attached = [...(opts?.attached ?? [])];
    const paths = (Array.isArray(list) ? list : []).slice(0, 100).map(x =>
      typeof x === "string" && x && x.length <= 2000 && !x.includes("\0") ? path.resolve(base, x.replace(/^~(?=\/)/, os.homedir())) : "");
    const info = await disks.inspect([base, pasted, ...attached, ...paths.filter(Boolean)]);
    const baseReal = info.get(base)?.real, pastedReal = info.get(pasted)?.real;
    const attachedReal = new Set(attached.map(f => info.get(f)?.real));
    return paths.map((full): FileInfo | null => {
      const s = info.get(full);
      if (!s || (!s.file && !s.dir)) return null;
      const kind = (s.file && kindOf(full)) || "file";
      if (!s.file || kind === "file") return { path: full, size: s.file ? s.size : 0, kind };
      const real = s.real;
      const realKind = real && kindOf(real);
      const inBase = !!baseReal && !!real && inside(baseReal, real);
      const inPasted = realKind === "image" && !!pastedReal && !!real && inside(pastedReal, real);
      const inAttached = realKind === "image" && !!real && attachedReal.has(real);
      if (!real || !MIME[ext(real)] || (!inBase && !inPasted && !inAttached)) return { path: full, size: s.size, kind };
      const roots = [...(inBase && baseReal ? [baseReal] : []), ...(inPasted && pastedReal ? [pastedReal] : [])];
      return { path: full, size: s.size, kind, src: `/f/${this.pass(real, { path: real, roots, ...(inAttached ? { exact: real } : {}) })}?v=${Math.round(s.mtimeMs)}` };
    });
  }
  async serve(id: string, q: http.IncomingMessage, s: http.ServerResponse): Promise<void> {
    const entry = this.byId.get(id);
    const gone = () => void s.writeHead(404, { "content-type": "text/plain", "x-content-type-options": "nosniff" }).end();
    if (!entry) return gone();
    const st = await disks.info(entry.path).catch(() => null);
    if (!st?.file || !this.allowed(st.real, entry)) return gone();
    const type = MIME[ext(st.real)], size = st.size;
    if (!type) return gone();
    const head = { "content-type": type, "accept-ranges": "bytes", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cross-origin-resource-policy": "same-origin" };
    // 播放器拖进度条靠 Range，长视频也不用整份读进来
    const m = /^bytes=(\d*)-(\d*)$/.exec(q.headers.range ?? "");
    let from = 0, to = size - 1, code = 200;
    if (m && (m[1] || m[2])) {
      if (m[1]) { from = Number(m[1]); if (m[2]) to = Math.min(to, Number(m[2])); } else from = Math.max(0, size - Number(m[2]));
      if (from > to) { return void s.writeHead(416, { ...head, "content-range": `bytes */${size}` }).end(); }
      code = 206;
    }
    s.writeHead(code, { ...head, "content-length": String(Math.max(0, to - from + 1)), ...(code === 206 ? { "content-range": `bytes ${from}-${to}/${size}` } : {}) });
    if (!size || q.method === "HEAD") { return void s.end(); }
    async function* chunks() {
      for (let at = from; at <= to;) {
        const data = await disks.read(entry!.path, st!, at, Math.min(512 * 1024, to - at + 1));
        if (!data.length) throw Error("EOF");
        at += data.length;
        yield data;
      }
    }
    pipeline(Readable.from(chunks()), s, () => {});
  }
}
