import type { Info } from "../disk";
import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { FRAME_MAX } from "../../../product/desk";
import type { CarryCalls, Parcel } from "../../../product/extras";
import { t } from "../../../product/i18n";

export const MAX = 1024 ** 3;
/** 磁盘至少给这台电脑留这么多。 */
export const SPARE = 2 * 1024 ** 3;
export const TTL = 5 * 60_000;
export const CHUNK = Math.floor((FRAME_MAX - 256) / 4) * 3;
export class Refusal extends Error {}
/** 名字准看，文件却不在了。别的拒绝不能说这一句，不然就能拿它探测文件在不在。 */
export class Gone extends Refusal {}
export const invalid = () => new Refusal(t("这次传输请求无效，请重新选择"));
export const large = () => new Refusal(t("单个文件不能超过 1 GB"));
const expired = () => new Refusal(t("文件链接已失效，请重新选择"));
const changed = () => new Refusal(t("文件已变动或无法读取，请重新选择"));

/** 再放 size 字节还够不够。 */
export function room(dir: string, size: number) {
  const { bavail, bsize } = fs.statfsSync(dir);
  if (bavail * bsize - size < SPARE) throw new Refusal(t("电脑的磁盘剩不到 2 GB，先不收文件"));
}

type Stamp = fs.BigIntStats;
function same(a: Stamp, b: Stamp) {
  return b.isFile() && b.nlink === 1n && a.dev === b.dev && a.ino === b.ino
    && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

function verify(file: string, fd: number, st: Stamp) {
  if (!same(st, fs.fstatSync(fd, { bigint: true })) || fs.realpathSync.native(file) !== file ||
      !same(st, fs.lstatSync(file, { bigint: true }))) throw changed();
}

export function openRegular(input: string, canonical = false) {
  if (!path.isAbsolute(input) || input.includes("\0")) throw invalid();
  const st = fs.lstatSync(input, { bigint: true });
  if (st.isDirectory()) throw new Refusal(t("暂时不能传文件夹，请选择文件"));
  if (!st.isFile() || st.nlink !== 1n) throw invalid();
  if (st.size > BigInt(MAX)) throw large();
  const file = fs.realpathSync.native(input);
  if (canonical && file !== input) throw invalid();
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    verify(file, fd, st);
    return { file, fd, st, size: Number(st.size) };
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
}

type Entry = (ReturnType<typeof openRegular> | { project: Info; file: string; size: number }) & {
  reading?: Promise<number>;
  until: number; timer: NodeJS.Timeout; busy: boolean; hashed: number;
  hash: ReturnType<typeof createHash>; cleanup?: () => void;
};

export class Transfers {
  constructor(private readonly readProject: (file: string, info: Info, at: number, length: number) => Promise<Buffer>) {}
  private entries = new Map<string, Entry>();

  add(input: string, options: { name?: string; project?: Info; canonical?: boolean; cleanup?: () => void } = {}): Parcel {
    if (this.entries.size >= 64) throw new Refusal(t("待传的文件太多，请稍后再试"));
    const ref = randomBytes(24).toString("base64url");
    const project = options.project;
    if (project?.dir) throw new Refusal(t("暂时不能传文件夹，请选择文件"));
    if (project && (!project.file || project.real !== input || !project.stamp)) throw invalid();
    if (project && project.size > MAX) throw large();
    const source = project ? { project, file: input, size: project.size } : openRegular(input, options.canonical);
    // 大文件传起来不止几分钟：每取一块就重新算起，停下来才作废。
    const timer = setTimeout(() => this.drop(ref), TTL).unref();
    this.entries.set(ref, { ...source, timer, until: Date.now() + TTL, busy: false, hashed: 0,
      hash: createHash("sha256"), cleanup: options.cleanup });
    return { name: options.name ?? path.basename(input), size: source.size, ref };
  }

  drop(ref: string) {
    const e = this.entries.get(ref);
    if (!e) return;
    this.entries.delete(ref);
    clearTimeout(e.timer);
    const release = () => { try { if ("fd" in e) fs.closeSync(e.fd); } finally { e.cleanup?.(); } };
    // 异步读完成前不能归还描述符，否则下一个文件可能复用它。
    if (e.reading) void e.reading.then(release, release);
    else release();
  }

  close() {
    for (const ref of this.entries.keys()) this.drop(ref);
  }

  async get({ ref, from }: CarryCalls["file.get"][0]): Promise<CarryCalls["file.get"][1]> {
    const e = this.entries.get(ref);
    if (!e) throw expired();
    const check = () => {
      if (this.entries.get(ref) !== e || Date.now() >= e.until) throw expired();
      if ("fd" in e) verify(e.file, e.fd, e.st);
    };
    if (!Number.isSafeInteger(from) || from < 0 || from > e.size) throw invalid();
    if (e.busy) throw new Refusal(t("这个文件正在传，请稍后再试"));
    e.busy = true;
    try {
      check();
      const data = Buffer.allocUnsafe(Math.min(CHUNK, e.size - from));
      const read = async (buf: Buffer, at: number) => {
        if ("project" in e) {
          const bytes = await this.readProject(e.file, e.project, at, buf.length);
          if (bytes.length !== buf.length) throw changed();
          bytes.copy(buf);
          check();
          return;
        }
        let n = 0;
        while (n < buf.length) {
          e.reading = new Promise<number>((resolve, reject) => {
            fs.read(e.fd, buf, n, buf.length - n, at + n, (error, bytes) => error ? reject(error) : resolve(bytes));
          });
          let count: number;
          try { count = await e.reading; } finally { e.reading = undefined; }
          check();
          if (!count) throw changed();
          n += count;
        }
      };
      // 重取已读区间不重复计入摘要。跳过的前缀也必须用同一描述符补齐。
      if (from > e.hashed) {
        await setImmediate();
        check();
        const buf = Buffer.allocUnsafe(1024 * 1024);
        while (from > e.hashed) {
          const part = buf.subarray(0, from - e.hashed);
          await read(part, e.hashed);
          e.hash.update(part);
          e.hashed += part.length;
        }
      }
      await read(data, from);
      check();
      if (from + data.length > e.hashed) {
        e.hash.update(data.subarray(e.hashed - from));
        e.hashed = from + data.length;
      }
      e.until = Date.now() + TTL;
      e.timer.refresh();
      const result = { data: data.toString("base64") };
      if (from + data.length !== e.size) return result;
      return { ...result, last: true, sum: e.hash.copy().digest("hex") };
    } catch (err) {
      this.drop(ref);
      throw err instanceof Refusal ? err : changed();
    } finally { e.busy = false; }
  }
}
