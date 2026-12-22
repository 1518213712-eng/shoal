import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { end as fresh, legacy, prefix as head } from "../pool/dispatch";

// 用字节切片保留原文的编码、换行和末尾空白。标记残缺或重复时不猜边界。
export function update(target: string, block: string, created: Set<string>) {
  const entry = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!entry && !block) return;
  const file = entry ? fs.realpathSync(target) : target;
  const stat = entry && fs.statSync(file);
  if (stat && !stat.isFile()) throw new Error();
  const old = stat ? fs.readFileSync(file) : Buffer.alloc(0);
  // 改名前写进去的那段用的是旧标记：认出来，整段换成新的
  const [prefix, end] = old.includes(head) || old.includes(fresh) || !(old.includes(legacy.prefix) || old.includes(legacy.end)) ? [head, fresh] : [legacy.prefix, legacy.end];
  const a = old.indexOf(prefix), b = old.indexOf(end);
  let next: Buffer;
  if (a < 0 && b < 0) {
    // 用户自行移除了整段，之后即使同路径重建空文件也属于用户。
    created.delete(file);
    if (!block) return;
    next = Buffer.concat([old, Buffer.from((old.length ? "\n\n" : "") + block)]);
  } else {
    if (a < 0 || b <= a || old.lastIndexOf(prefix) !== a || old.lastIndexOf(end) !== b) throw new Error();
    const cut = !block && a >= 2 && old[a - 2] === 10 && old[a - 1] === 10 ? a - 2 : a;
    next = Buffer.concat([old.subarray(0, cut), Buffer.from(block), old.subarray(b + Buffer.byteLength(end))]);
  }
  if (old.equals(next)) return;
  if (stat && !created.has(file)) {
    const backup = target + ".sharkpool.bak";
    const saved = fs.lstatSync(backup, { throwIfNoEntry: false });
    if (!saved) fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
    else if (!saved.isFile()) throw new Error();
  }
  if (!block && created.has(file) && !next.toString().trim()) {
    fs.unlinkSync(file);
    created.delete(file);
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    fs.writeFileSync(tmp, next, { flag: "wx", mode: 0o600 });
    if (stat) fs.chmodSync(tmp, stat.mode & 0o777);
    fs.renameSync(tmp, file);
    if (!stat) created.add(fs.realpathSync(file));
    if (!block) created.delete(file);
  } finally { fs.rmSync(tmp, { force: true }); }
}
