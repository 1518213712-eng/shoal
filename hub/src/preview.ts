import { disks } from "./disk";
import os from "node:os";
import path from "node:path";
import { documentKind, type DocumentResult } from "./documents";

const limit = 256 * 1024;
function permitted(base: string, file: string, unknown: boolean) {
  const rel = path.relative(base, file);
  return !!rel && !path.isAbsolute(rel) && !!documentKind(rel) &&
    !rel.split(path.sep).some(part => /^\./.test(part) || /(?:^|[-_.])(credentials?|secrets?|passwords?|tokens?|id_rsa|private[-_]?key|service[-_]?account)(?:$|[-_.])/i.test(part));
}

export async function preview(base: string | undefined, target: string, unknown = false): Promise<DocumentResult> {
  const denied = { problem: "outside" } as const;
  if (!base || typeof target !== "string" || target.length > 2048 || /[\0\r\n]/.test(target)) return denied;
  try {
    const basePath = path.resolve(base), full = path.resolve(base, target.replace(/^~(?=\/)/, os.homedir()));
    if (!permitted(basePath, full, unknown)) return denied;
    const info = await disks.inspect([basePath, full]);
    const root = info.get(basePath)?.real, st = info.get(full);
    if (!root || !st) return { problem: "missing" };
    if (root === path.parse(root).root || root === os.homedir() || !permitted(root, st.real, unknown) || !st.file) return denied;
    if (st.size > limit) return { problem: "large" };
    const bytes = await disks.read(full, st, 0, st.size + 1);
    if (bytes.length > limit) return { problem: "large" };
    if (bytes.includes(0)) return { problem: "binary" };
    try { return { path: full, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) }; }
    catch { return { problem: "binary" }; }
  } catch { return { problem: "missing" }; }
}
