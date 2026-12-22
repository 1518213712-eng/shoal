import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { documentKind, type DocumentResult } from "./documents";

const limit = 256 * 1024;
function permitted(base: string, file: string) {
  const rel = path.relative(base, file);
  return !!rel && !path.isAbsolute(rel) && !!documentKind(rel) &&
    !rel.split(path.sep).some(part => /^\./.test(part) || /(?:^|[-_.])(credentials?|secrets?|passwords?|tokens?|id_rsa|private[-_]?key|service[-_]?account)(?:$|[-_.])/i.test(part));
}

export async function preview(base: string | undefined, target: string): Promise<DocumentResult> {
  const denied = { problem: "outside" } as const;
  if (!base || typeof target !== "string" || target.length > 2048 || /[\0\r\n]/.test(target)) return denied;
  try {
    const root = await fs.promises.realpath(base);
    const full = path.resolve(base, target.replace(/^~(?=\/)/, os.homedir()));
    if (root === path.parse(root).root || root === os.homedir() || !permitted(base, full)) return denied;
    const real = await fs.promises.realpath(full);
    if (!permitted(root, real)) return denied;
    const st = await fs.promises.stat(real);
    if (!st.isFile()) return denied;
    if (st.size > limit) return { problem: "large" };
    const f = await fs.promises.open(real, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const check = await f.stat();
      if (check.ino !== st.ino || check.dev !== st.dev || await fs.promises.realpath(full) !== real) return denied;
      const data = Buffer.alloc(limit + 1);
      let n = 0;
      while (n <= limit) {
        const { bytesRead } = await f.read(data, n, data.length - n, n);
        if (!bytesRead) break;
        n += bytesRead;
      }
      if (n > limit) return { problem: "large" };
      const bytes = data.subarray(0, n);
      if (bytes.includes(0)) return { problem: "binary" };
      try { return { path: full, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) }; }
      catch { return { problem: "binary" }; }
    } finally { await f.close(); }
  } catch { return { problem: "missing" }; }
}
