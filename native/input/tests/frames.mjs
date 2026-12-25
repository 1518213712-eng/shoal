// 画面怎么发：尺寸、什么时候补原画、只补变了的一块、放大了不重开。画面是编的，不录屏。
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { feeder } from "./feeder.mjs";

const W = 3024, H = 1964, dir = mkdtempSync(path.join(os.tmpdir(), "frames-")), sleep = ms => new Promise(r => setTimeout(r, ms));
const want = s => writeFileSync(dir + "/want", s);
want("still");
const child = spawn(feeder(), [dir, W, H], { stdio: ["pipe", "pipe", "inherit", "pipe"] });
const frames = [];
let parts = [], got = 0;
/** JPEG 自己写的宽高。 */
function jpeg(b) {
  assert.equal(b.readUInt16BE(0), 0xffd8);
  for (let i = 2; ;) { const m = b[i + 1]; if (m >= 0xc0 && m <= 0xc2) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + b.readUInt16BE(i + 2); }
}
child.stdio[3].on("data", d => {
  parts.push(d); got += d.length;
  let all = Buffer.concat(parts);
  while (all.length >= 8) {
    const n = all.readUInt32BE(4) & 0x3fffffff, flags = all.readUInt32BE(4) >>> 30;
    if (all.length < n + 8) break;
    const b = all.subarray(8, n + 8), f = { at: Date.now(), epoch: all.readUInt32BE(0), moving: flags >= 2, bytes: n };
    if (flags & 1) {
      const count = b.readUInt16BE(4), rects = [];
      let at = 12 + count * 12;
      for (let i = 0; i < count; i++) {
        const o = 12 + i * 12, r = [0, 2, 4, 6].map(k => b.readUInt16BE(o + k)), size = b.readUInt32BE(o + 8);
        assert.deepEqual(jpeg(b.subarray(at, at + size)), r.slice(2));
        at += size; rects.push(r);
      }
      assert.equal(at, n);
      Object.assign(f, { size: [b.readUInt16BE(0), b.readUInt16BE(2)], whole: b.readUInt16BE(6) === 1, id: b.readUInt32BE(8), rects });
    } else Object.assign(f, { size: jpeg(b), whole: true });
    frames.push(f);
    all = all.subarray(n + 8);
  }
  parts = [all]; got = all.length;
});
const say = m => child.stdin.write(JSON.stringify(m) + "\n");
const next = async (n = 1) => { const to = frames.length + n; for (let i = 0; i < 300 && frames.length < to; i++) await sleep(10); assert.ok(frames.length >= to, "没等到画面"); return frames.at(-1); };
const quiet = async () => { const n = frames.length; await sleep(300); assert.equal(frames.length, n, "没变也在发"); };
try {
  await new Promise(r => child.stdout.once("data", r));
  say({ k: "display", epoch: 7, quality: "auto", still: 1920 });
  let f = await next();
  assert.deepEqual([f.epoch, f.size, f.whole, f.moving], [7, [1920, 1246], true, false]);
  await quiet();
  // 放大：同一轮里补一张更细的，宽高都是偶数，几条拼满整张；缩小不用再发
  say({ k: "fit", quality: "auto", still: 4096 });
  const full = f = await next();
  assert.deepEqual([f.epoch, f.size, f.whole], [7, [W, H], true]);
  assert.equal(f.rects.reduce((n, r) => n + r[3], 0), H);
  say({ k: "fit", quality: "auto", still: 2048 }); await quiet();
  say({ k: "fit", quality: "auto", still: 4096 }); await quiet();
  // 点一下：只补右上角那块，变回去也要补
  for (let i = 0; i < 2; i++) {
    say({ k: "click" });
    f = await next();
    const [x, y, w, h] = f.rects[0];
    assert.deepEqual([f.whole, f.id, f.size], [false, full.id, [W, H]]);
    assert.ok(x > W - 260 && y === 0 && x + w === W && h >= 200 && h < 260, String(f.rects[0]));
    assert.ok(f.bytes < 20000);
    await sleep(200);
  }
  // 动：1280 起，让它大就大，要它慢就慢；停下来补一张整的原画
  want("scroll"); await sleep(500);
  assert.deepEqual([frames.at(-1).size, frames.at(-1).moving], [[1280, 832].map((v, i) => i ? Math.round(H * 1280 / W) & ~1 : v), true]);
  say({ k: "pace", edge: 1920, gap: 84 }); await sleep(200);
  const n = frames.length; await sleep(1000);
  assert.ok(frames.length - n >= 9 && frames.length - n <= 13, "一秒 " + (frames.length - n));
  assert.equal(frames.at(-1).size[0], 1920);
  want("still"); await sleep(400);
  f = frames.at(-1);
  assert.deepEqual([f.size, f.whole, f.moving], [[W, H], true, false]);
  assert.notEqual(f.id, full.id);
  await quiet();
  say({ k: "fit", quality: "smooth", still: 1280 });
  f = await next();
  assert.deepEqual([f.size[0], f.moving], [1280, false]);
  // 清晰档动着也是原来的像素
  say({ k: "fit", quality: "sharp", still: 4096 }); await next();
  say({ k: "pace", edge: 1280, gap: 0 }); want("scroll"); await sleep(300);
  const m = frames.length; await sleep(1000);
  assert.ok(frames.length - m >= 28, "清晰档一秒 " + (frames.length - m));
  assert.ok(frames.slice(m).every(f => f.size[0] === W));
  want("still"); await sleep(300);
  say({ k: "stopFrames" }); await quiet();
  console.log("frames passed", frames.length);
} finally { child.kill("SIGKILL"); rmSync(dir, { recursive: true, force: true }); }
