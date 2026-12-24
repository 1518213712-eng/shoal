import { constants, lstatSync, readdirSync } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";

export const fontType = "font/woff2";
export const fontCache = "public, max-age=31536000, immutable, no-transform";

// 两个入口都只按原始路径精确匹配，不解码、不拼接请求里的相对路径。
export function fontFiles(dir: string): string[] {
  const folder = join(dir, "f");
  try {
    if (!lstatSync(folder).isDirectory()) return [];
    return readdirSync(folder, { withFileTypes: true })
      .filter(f => f.isFile() && f.name.length <= 255 && /^shoalserif-(400|600)-[a-z0-9-]+\.woff2$/.test(f.name))
      .map(f => "f/" + f.name);
  } catch { return []; }
}

export async function readFont(dir: string, name: string) {
  // 扫描后分片也可能被换成链接。
  if (!(await lstat(join(dir, "f"))).isDirectory()) throw new Error();
  const file = await open(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) throw new Error();
    return await file.readFile();
  } finally { await file.close(); }
}
