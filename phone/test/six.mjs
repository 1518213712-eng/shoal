// 配对码、熄屏锁屏、中转站、提醒：手机上每一页的样子。
// nice -n 10 node phone/test/six.mjs <目录> [zh-dark zh-light en-dark en-light] [-- 名字…]
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CdpClient, evalIn, launchChrome, sleep } from "./chrome.mjs";

const args = process.argv.slice(2), cut = args.indexOf("--"), only = cut < 0 ? [] : args.splice(cut).slice(1);
const out = path.resolve(args.shift() ?? "dist/pocket/six"), looks = args.length ? args : ["zh-dark", "zh-light", "en-dark", "en-light"];
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const types = { ".woff2": "font/woff2", ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
const server = http.createServer(async (req, res) => {
  const name = path.basename(new URL(req.url, "http://x").pathname) || "index.html";
  try { const body = await readFile(path.join(dist, name.endsWith(".woff2") ? "f" : "", name)); res.writeHead(200, { "Content-Type": types[path.extname(name)] ?? "application/octet-stream" }); res.end(body); } catch { res.writeHead(404); res.end(); }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
await mkdir(out, { recursive: true });

const click = (sel) => `document.querySelector(${JSON.stringify(sel)}).click()`;
const pages = [
  ["配对码", "&state=pair"], ["配对码-没开", "&state=pair-off"], ["配对码-断网", "&state=pair-net"], ["配对码-忙", "&state=pair-busy"], ["配对码-不认了", "&state=pair&forgotten"],
  ["熄屏", "&page=screen&mac=dark"], ["锁屏", "&page=screen&mac=locked"], ["画面断了", "&page=screen&mac=lost"], ["正在接上", "&state=reconnecting&slow"], ["正在接上-画面", "&page=screen&state=reconnecting&slow"], ["不认这次", "&state=reconnecting&slow=stale"],
  ["解锁框", "&page=unlock&mac=locked"], ["菜单", "&page=screen", [click("#btn-more")]], ["电脑面板", "&page=computer"], ["快捷键", "&page=shortcuts"], ["左边栏", "&page=sidebar"],
  ["中转站-空", "&page=shelf&shelf=empty"], ["中转站", "&page=shelf"],
  ["中转站-正在传", "&page=shelf&crawl", [`(() => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array(4200000)], "IMG_2043.MOV")); d.items.add(new File([new Uint8Array(900000)], "IMG_2044.HEIC")); document.querySelector(".paste").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`]],
  ["中转站-点开", "&page=shelf", [click(".shelf-item")]], ["提醒", "&page=notify&web"], ["提醒-先加主屏幕", "&page=notify&tab"],
];
async function shoot(look) {
  const [lang, theme] = look.split("-"), dir = await mkdtemp(path.join(os.tmpdir(), "shoal-six-")), chrome = await launchChrome(dir), cdp = new CdpClient(chrome.wsUrl);
  await cdp.connect();
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Page.enable", {}, sid);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }, sid);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sid);
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] }, sid);
  for (const [name, q, then = []] of pages) {
    if (only.length && !only.includes(name)) continue;
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?demo&asks=0&lang=${lang}${q}` }, sid);
    await sleep(1300);
    for (const js of then) { await evalIn(cdp, sid, js).catch((e) => console.log(name, "点不到：", e.message)); await sleep(700); }
    const wide = await evalIn(cdp, sid, `document.documentElement.scrollWidth > innerWidth`);
    if (wide) console.log(look, name, "横着溢出了");
    const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 88 }, sid);
    await writeFile(path.join(out, `${name}-${lang}-${theme}.jpg`), Buffer.from(data, "base64"));
  }
  console.log(look, "好了");
  cdp.close(); chrome.proc.kill("SIGTERM"); await sleep(150); await rm(dir, { recursive: true, force: true }).catch(() => {});
}
// 一个一个来：同时只开一个浏览器
for (const look of looks) await shoot(look);
server.close();
process.exit(0);
