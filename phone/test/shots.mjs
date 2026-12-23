// 五种尺寸 × 深浅 × 两种水 × 八个画面，存成图自己看。node phone/test/shots.mjs <目录> [尺寸…]
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CdpClient, evalIn, launchChrome, sleep } from "./chrome.mjs";

const out = path.resolve(process.argv[2] ?? "phone/shots/all"), sizes = process.argv.length > 3 ? process.argv.slice(3) : ["390x844", "360x740", "430x932", "844x390", "820x1180"];
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
const server = http.createServer(async (req, res) => {
  const name = path.basename(new URL(req.url, "http://x").pathname) || "index.html";
  try { const body = await readFile(path.join(dist, name)); res.writeHead(200, { "Content-Type": types[path.extname(name)] ?? "application/octet-stream" }); res.end(body); } catch { res.writeHead(404); res.end(); }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
await mkdir(out, { recursive: true });
/** 页面里横着溢出的、被切掉的、太矮的按钮。 */
const audit = `(() => { const W = innerWidth, bad = []; for (const el of document.querySelectorAll("button, h1, h2, h3, p, b, span, small, .ask-detail")) { if (!el.offsetParent || el.closest(".key-strip, .turn-hint, .ime-input") || el.closest('.ask-card:not([data-front="true"])')) continue; const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
  if (r.left < -1 || r.right > W + 1) bad.push("出边 " + (el.id || el.className) + " " + Math.round(r.left) + "~" + Math.round(r.right)); if (el.tagName === "BUTTON" && r.height < 47.5) bad.push("矮 " + (el.id || el.className) + " " + Math.round(r.height)); } if (document.documentElement.scrollWidth > W) bad.push("整页横向溢出"); return [...new Set(bad)]; })()`;

async function shoot(size) {
  const [w, h] = size.split("x").map(Number), dir = await mkdtemp(path.join(os.tmpdir(), "shoal-shots-")), chrome = await launchChrome(dir), cdp = new CdpClient(chrome.wsUrl);
  await cdp.connect();
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Page.enable", {}, sid);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }, sid);
  const js = (x) => evalIn(cdp, sid, x), size_ = (height) => cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height, deviceScaleFactor: 2, mobile: true }, sid);
  for (const theme of ["dark", "light"]) for (const water of ["ember", "abyss"]) {
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] }, sid);
    const go = async (q, wait = 650) => { await size_(h); await cdp.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?demo&lang=zh&water=${water}${q}` }, sid); await sleep(wait); };
    const snap = async (name) => {
      for (const b of await js(audit)) console.log(`${size} ${theme} ${water} ${name}：${b}`);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, sid);
      await writeFile(path.join(out, `${size}-${theme}-${water}-${name}.png`), Buffer.from(data, "base64"));
    };
    await go("&state=wait"); await snap("1等待");
    await go("&asks=0"); await snap("2连上");
    await js(`document.getElementById("btn-kb").click()`); await size_(w > h ? 200 : Math.round(h * 0.6)); await sleep(350); await snap("7键盘");
    await go("&asks=long"); await snap("3待确认");
    await js(`document.getElementById("btn-progress").click()`); await sleep(520); await snap("4进度半屏");
    // 用手指往上甩，和人一样进全屏
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: w * 0.4, y: h * 0.8 }] }, sid);
    for (let i = 1; i < 8; i++) { void cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: w * 0.4, y: h * 0.8 - i * 26 }] }, sid); await sleep(14); }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }, sid); await sleep(520); await snap("5进度全屏");
    await js(`document.querySelector(".talk-main").click()`); await sleep(450); await snap("6详情");
    await go("&state=reconnecting"); await snap("8断线");
  }
  cdp.close(); chrome.proc.kill("SIGTERM"); await sleep(150); await rm(dir, { recursive: true, force: true }).catch(() => {});
}
await Promise.all(sizes.map(shoot));
server.close();
console.log("存到", out);
process.exit(0);
