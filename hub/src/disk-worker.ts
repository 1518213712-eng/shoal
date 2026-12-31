// 只在独立的文件进程执行，所有请求和返回值只走父子进程的 IPC。
import fs from "node:fs";
import path from "node:path";
import { cloned } from "./carry/clip";
import type { Request } from "./disk";

if (process.argv[2] === "--disk-worker" && process.send) {
  function stamp(s: import("node:fs").BigIntStats) {
    return [s.dev, s.ino, s.nlink, s.size, s.ctimeNs, s.mtimeNs].join(":");
  }
  async function execute(q: Request) {
    if (q.op === "probe") {
      fs.statSync(q.file);
      if (q.target) fs.statSync(q.target, { throwIfNoEntry: false });
      return true;
    }
    if (q.op === "source" || q.op === "copy") {
      const st = fs.lstatSync(q.file, { bigint: true });
      if (q.op === "source") return { file: st.isFile(), size: st.size, dev: st.dev, blocks: st.blocks, stamp: stamp(st) };
      if (!st.isFile() || stamp(st) !== q.stamp) throw Error();
      if (q.clone) {
        const fd = fs.openSync(q.file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
        try {
          if (stamp(fs.fstatSync(fd, { bigint: true })) !== q.stamp || !await cloned(q.clone, fd, q.dest)) throw Error();
        } finally { fs.closeSync(fd); }
      } else fs.copyFileSync(q.file, q.dest, fs.constants.COPYFILE_EXCL);
      if (stamp(fs.lstatSync(q.file, { bigint: true })) !== q.stamp) throw Error();
      return true;
    }
    if (q.op === "check" || q.op === "create") {
      const root = fs.realpathSync.native(q.file);
      const parts = q.rel.split(path.sep);
      if (!parts.every(p => p && p !== "." && p !== "..")) throw Error();
      let file = root;
      if (q.op === "create") {
        const name = parts.pop()!;
        for (const part of parts) {
          file = path.join(file, part);
          if (!q.parent && !fs.existsSync(file)) fs.mkdirSync(file);
          if (!fs.lstatSync(file).isDirectory()) return null;
        }
        if (fs.realpathSync.native(file) !== file || q.parent && file !== q.parent) return null;
        if (q.data) {
          fs.writeFileSync(path.join(file, name), q.data, { flag: "wx" });
          return file;
        }
        for (let n = 1; ; n++) {
          const dest = path.join(file, n === 1 ? name : name + "-" + n);
          try { fs.mkdirSync(dest); return dest; }
          catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
        }
      }
      if (!fs.lstatSync(q.file).isDirectory()) throw Error();
      for (const part of parts) {
        const dir = file;
        file = path.join(dir, part);
        if (fs.lstatSync(file).isSymbolicLink() || q.exact && !fs.readdirSync(dir).includes(part)) throw Error();
      }
      const st = fs.lstatSync(file, { bigint: true });
      if (fs.realpathSync.native(file) !== file) throw Error();
      return { real: file, file: st.isFile() && st.nlink === 1n, dir: st.isDirectory(), size: Number(st.size),
        ino: Number(st.ino), dev: Number(st.dev), mtimeMs: Number(st.mtimeMs), stamp: stamp(st) };
    }
    if (q.op === "info") return q.files.map(file => {
      try {
        const real = fs.realpathSync.native(file);
        const s = fs.statSync(real);
        return { real, mode: s.mode, dir: s.isDirectory(), file: s.isFile(), size: s.size, mtimeMs: s.mtimeMs, ino: s.ino, dev: s.dev };
      } catch { return null; }
    });
    if (q.op === "resolve") {
      // 新文件看最近的已有父目录。断链不能算项目内。
      for (let at = q.file, tail = ""; ; ) {
        try { return path.join(fs.realpathSync.native(at), tail); } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") return "";
          const up = path.dirname(at);
          if (up === at || fs.lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) return "";
          tail = path.join(path.basename(at), tail);
          at = up;
        }
      }
    }
    const s = q.expected;
    const fd = fs.openSync(s.real, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const actual = fs.fstatSync(fd);
      if (!actual.isFile() || actual.dev !== s.dev || actual.ino !== s.ino || fs.realpathSync.native(q.file) !== s.real) throw Error();
      if (s.stamp && stamp(fs.fstatSync(fd, { bigint: true })) !== s.stamp) throw Error();
      const data = Buffer.alloc(q.length);
      let n = 0;
      while (n < data.length) {
        const count = fs.readSync(fd, data, n, data.length - n, q.start + n);
        if (!count) break;
        n += count;
      }
      if (s.stamp && (stamp(fs.fstatSync(fd, { bigint: true })) !== s.stamp ||
        stamp(fs.lstatSync(q.file, { bigint: true })) !== s.stamp || fs.realpathSync.native(q.file) !== s.real)) throw Error();
      return data.subarray(0, n);
    } finally { fs.closeSync(fd); }
  }
  process.on("disconnect", () => process.exit());
  process.on("message", async ({ id, q }: { id: number; q: Request }) => {
    try { process.send!({ id, value: await execute(q) }); }
    catch (e) { process.send!({ id, failed: true, code: (e as NodeJS.ErrnoException).code }); }
  });
}

