// 配对页拍一遍：390 和 360 宽，中英深浅，几种说法。量有没有截断、挤到屏幕外。node phone/test/pair-shots.mjs [存哪儿]
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CdpClient, evalIn, launchChrome, sleep, waitFor } from "./chrome.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), dist = path.join(root, "phone/dist"), out = path.resolve(process.argv[2] ?? await mkdtemp(path.join(os.tmpdir(), "shoal-pair-shots-")));
await mkdir(out, { recursive: true });
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".woff2": "font/woff2" };
const server = http.createServer(async (q, s) => {
  const name = new URL(q.url, "http://x").pathname.slice(1) || "index.html";
  try { const b = await readFile(path.join(dist, path.normalize("/" + name))); s.writeHead(200, { "Content-Type": types[path.extname(name)] ?? "application/octet-stream" }).end(b); } catch { s.writeHead(404).end(); }
});
await new Promise(ok => server.listen(0, "127.0.0.1", ok));
const dir = await mkdtemp(path.join(os.tmpdir(), "shoal-pair-")), chrome = await launchChrome(dir), cdp = new CdpClient(chrome.wsUrl);
let bad = 0;
try {
  await cdp.connect();
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (m, p = {}) => cdp.send(m, p, sid), js = x => evalIn(cdp, sid, x);
  await send("Page.enable");
  for (const width of [390, 360]) for (const lang of ["zh", "en"]) for (const look of ["light", "dark"]) for (const state of ["pair", "pair-off", "pair-net"]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: width === 390 ? 844 : 640, deviceScaleFactor: 2, mobile: true });
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: look }] });
    await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?demo&lang=${lang}&state=${state}` });
    await waitFor("配对页", () => js(`document.readyState === "complete" && document.getElementById("pair-title")?.textContent && !document.getElementById("pair-layer").hidden`));
    await sleep(500);
    const name = `${state}-${width}-${lang}-${look}`;
    const wrong = await js(`(() => {
      const all = ["pair-title", "pair-how", "pair-code", "pair-until", "btn-pair"].map(id => document.getElementById(id)).filter(e => e.offsetHeight), o = [];
      all.forEach((e, i) => { const r = e.getBoundingClientRect(); if (r.left < 16 || r.right > innerWidth - 16 || r.top < 0 || r.bottom > innerHeight) o.push(e.id + " 出界"); if (e.scrollWidth > e.clientWidth + 1) o.push(e.id + " 截断"); if (i && r.top < all[i - 1].getBoundingClientRect().bottom + 6) o.push(e.id + " 太挤"); });
      if (document.querySelectorAll("#pair-code span").length !== 6) o.push("不是六格");
      return o;
    })()`);
    if (wrong.length) { bad++; console.log("FAIL", name, wrong.join("，")); }
    await writeFile(path.join(out, name + ".png"), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  }
  console.log(bad ? `不合格 ${bad} 张` : "PASS 配对页 24 张");
} finally { cdp.close(); chrome.proc.kill("SIGTERM"); server.close(); await sleep(200); await rm(dir, { recursive: true, force: true }).catch(() => {}); }
process.exit(bad ? 1 : 0);
