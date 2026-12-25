// iPhone App 那一章用的真截图。node site/build.mjs 每次先看一眼：
// dist/ios/look/eight/site/ 里有新拍的就换成新的，没有就用 seven/ 里现成的，两边都没有就留着仓库里上一回那份。
// 小组件只有 eight/site/ 里有，没拍到那一格就不出现。
import { execFileSync } from "node:child_process"; import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises"; import path from "node:path";
const here = import.meta.dirname, root = path.resolve(here, "../../.."), store = path.join(here, "../app-shots"), fresh = path.join(root, "dist/ios/look/eight/site"), old = path.join(root, "dist/ios/look/seven");
/** 名字 → 新拍的叫什么，没到之前拿哪一张顶。 */
export const FROM = { alert: ["widget-lock", "noticeon"], widget: ["widget-home", ""], chat: ["app-chat", "sidebar"], screen: ["app-screen", "desktop"], shelf: ["app-shelf", "shelf"], unlock: ["app-unlock", "unlock"] };
const when = (f) => stat(f).then((s) => s.mtimeMs, () => 0);
export async function pocket() {
  await mkdir(store, { recursive: true }); const book = path.join(store, "from.json"), from = await readFile(book, "utf8").then(JSON.parse, () => ({})), have = {};
  for (const [name, [now, was]] of Object.entries(FROM)) {
    // 中英两张要一起换，不能一半新一半旧
    const find = async (d, f) => { const l = await Promise.all(["zh", "en"].map(f)); return (await Promise.all(l.map((x) => when(path.join(d, x))))).every(Boolean) ? l.map((x) => path.join(d, x)) : undefined; };
    const src = await find(fresh, (l) => `${now}-${l}.png`) ?? (was && from[name]?.from !== now ? await find(old, (l) => `${was}-${l}-dark.png`) : undefined);
    const out = ["zh", "en"].map((l) => path.join(store, `${name}-${l}.webp`));
    if (src) { const stamp = Math.round((await Promise.all(src.map(when))).reduce((a, b) => a + b)), tag = path.basename(src[0]).replace(/-zh.*/, ""); if (from[name]?.stamp !== stamp || !(await when(out[1]))) { src.forEach((f, i) => execFileSync("cwebp", ["-quiet", "-resize", "804", "0", "-q", "82", "-m", "6", "-sharp_yuv", f, "-o", out[i]])); from[name] = { from: tag, stamp }; } }
    if (await when(out[0]) && await when(out[1])) have[name] = from[name]?.from ?? name;
  }
  await writeFile(book, JSON.stringify(from, null, 1) + "\n"); return have;
}
export const files = async () => (await readdir(store)).filter((f) => f.endsWith(".webp")).map((f) => path.join(store, f));
