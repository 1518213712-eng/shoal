import type { Clip } from "../../../product/tray";
import type { Copied } from "../../../product/far";
import { call, can, offline } from "./api";
import { Download, Upload } from "./carry";
// 两台 Mac 的剪贴板：谁最后复制算谁的。只在另一台 Mac 的窗口里有，手机浏览器碰不到剪贴板。
const TEXT = 128 * 1024, IMAGE = 20 * 1048576;
let stamp: string | undefined, mine: Copied | undefined, line = Promise.resolve();
/** 一件一件来：放过去还没回话时，电脑推来的多半就是刚放的那份，要等拿到编号才认得出。 */
const queue = (work: () => Promise<unknown>) => { line = line.then(work).then(() => {}, () => {}); return line; };
async function send() {
  const c = mine;
  if (!c || offline() || !can("tray")) return;
  if ("text" in c ? !c.text || new TextEncoder().encode(c.text).length > TEXT : c.image.length > IMAGE) { mine = undefined; return; }
  try {
    const arg = "text" in c ? { text: c.text } : { path: await new Upload(new File([c.image as Uint8Array<ArrayBuffer>], "clipboard.png", { type: "image/png" })).run(() => mine === c) };
    if (mine !== c) return;
    ({ stamp } = await call("clip.put", arg));
    if (mine === c) mine = undefined;
  }
  // 断线就留着，接上再放；电脑不收的不再试
  catch { if (!offline() && mine === c) mine = undefined; }
}
async function take(c: Clip) {
  if (!c.stamp || c.stamp === stamp) return;
  stamp = c.stamp;
  // 这边又复制了新的还没送过去，以这边的为准
  if (mine || c.none) return;
  const write = (what: Copied) => window.shoalFar!.clip!.write(what);
  if (c.text !== undefined) await write({ text: c.text });
  else if (c.image && c.image.size <= IMAGE) {
    const image = c.image, { blob } = await new Download(async () => image).run(() => !mine && stamp === c.stamp);
    await write({ image: new Uint8Array(await blob.arrayBuffer()) });
  }
}
/** 电脑推来的。 */
export function clipPush(c: Clip) { if (window.shoalFar?.clip) void queue(() => take(c)); }
let started = false;
/** 每次接上叫一次。头一次只记下编号：窗口刚开时分不出哪边是后复制的，不动任何一边。 */
export function clipSync() {
  const clip = window.shoalFar?.clip;
  if (!clip || !can("tray")) return;
  if (!started) {
    started = true;
    clip.onCopy(c => { mine = c; void queue(send); });
  }
  void queue(async () => {
    const first = stamp === undefined;
    if (mine) { await send(); return; }
    const c = await call("clip.now", {});
    if (first) stamp = c.stamp;
    else await take(c);
  });
}
