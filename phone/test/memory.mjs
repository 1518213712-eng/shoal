// 连着喂 3000 帧电脑画面（走中转那条真的加密通道），前后各量一次内存：图像用完有没有马上还回去。
// node phone/test/memory.mjs [帧数]
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { Channel, b64, ephemeral, newSecret, openHello, sealHello, text, utf8 } from "../../shared/secure.ts";
import { CdpClient, evalIn, launchChrome, sleep, waitFor } from "./chrome.mjs";

const FRAMES = Number(process.argv[2] ?? 3000), WINDOW = 3;
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const psk = newSecret();
let channel = null, phone = null, acked = 0, sent = 0;
const server = http.createServer(async (req, res) => {
  const name = path.basename(new URL(req.url, "http://x").pathname) || "index.html";
  try { const body = await readFile(path.join(dist, name)); res.writeHead(200, { "Content-Type": types[path.extname(name)] ?? "application/octet-stream" }); res.end(body); } catch { res.writeHead(404); res.end(); }
});
const tell = (msg) => phone.send(channel.seal(0, utf8(JSON.stringify(msg))));
new WebSocketServer({ server }).on("connection", (ws) => {
  let own = null, met = false;
  ws.on("message", (data) => {
    if (!own) {
      const hello = openHello(psk, "phone", JSON.parse(data.toString())), mine = ephemeral();
      if (!hello) return ws.close();
      ws.send(JSON.stringify(sealHello(psk, "mac", mine, {})));
      own = new Channel("mac", psk, mine, hello.key);
      return;
    }
    const frame = own.open(new Uint8Array(data));
    if (!frame) return ws.close();
    const msg = JSON.parse(text(frame.body));
    if (!met) {
      met = true; phone = ws; channel = own;
      tell({ t: "ok", token: b64(newSecret()), mac: "MacBook Pro", lang: "zh", displays: [{ id: "1", name: "A", w: 1920, h: 1200 }], display: "1", ice: [] });
      tell({ t: "look", display: "1", w: 1920, h: 1200, link: "relay" });
    }
    if (msg.t === "ack") acked = msg.n;
    if (msg.t === "ping") tell({ t: "pong", at: msg.at });
  });
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));

const dir = await mkdtemp(path.join(os.tmpdir(), "shoal-memory-"));
const chrome = await launchChrome(dir), cdp = new CdpClient(chrome.wsUrl);
let code = 0;
try {
  await cdp.connect();
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const js = (x) => evalIn(cdp, sid, x), errors = [];
  cdp.on(sid, "Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text));
  for (const x of ["Page", "Runtime", "Performance"]) await cdp.send(`${x}.enable`, {}, sid);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true }, sid);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }, sid);
  // 数着：解出来的图还有几张没还，建的地址还有几个没撤
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    const n = window.__n = { made: 0, open: 0, most: 0, urls: 0 }, make = window.createImageBitmap, close = ImageBitmap.prototype.close, put = URL.createObjectURL, drop = URL.revokeObjectURL;
    window.createImageBitmap = async (...a) => { const im = await make.apply(window, a); n.made++; n.most = Math.max(n.most, ++n.open); return im; };
    ImageBitmap.prototype.close = function () { n.open--; return close.call(this); };
    URL.createObjectURL = (x) => { n.urls++; return put.call(URL, x); }; URL.revokeObjectURL = (x) => { n.urls--; return drop.call(URL, x); };
  })()` }, sid);
  await cdp.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/#${b64(psk)}` }, sid);
  await waitFor("连上", () => phone && js(`!document.getElementById("topbar").hidden`));

  const jpeg = (w, h, i) => js(`(() => { const c = document.createElement("canvas"), g = c.getContext("2d"); c.width = ${w}; c.height = ${h};
    g.fillStyle = "hsl(${i * 40} 60% 40%)"; g.fillRect(0, 0, ${w}, ${h}); g.fillStyle = "#fff"; g.font = "40px sans-serif";
    for (let y = 60; y < ${h}; y += 60) g.fillText("frame ${i} " + "abc 0123 ".repeat(12), 20 + ${i} * 9, y); return c.toDataURL("image/jpeg", .8).split(",")[1]; })()`);
  const pics = []; for (let i = 0; i < 9; i++) pics.push(Buffer.from(await jpeg(1920, 1200, i), "base64"));
  const feed = async (many) => {
    const end = sent + many;
    while (sent < end) {
      if (sent - acked < WINDOW) { phone.send(channel.seal(1, pics[sent % pics.length])); sent++; if (sent % 8) continue; }
      await sleep(1);
    }
    await waitFor("都画完了", () => acked >= sent, 8000, 10);
  };
  /** 整个网页进程占的内存（系统记的），和脚本堆。 */
  const footprint = async () => {
    const events = [];
    cdp.listeners.set(":Tracing.dataCollected", [(p) => events.push(...p.value)]);
    await cdp.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["disabled-by-default-memory-infra"], excludedCategories: ["*"] } });
    await cdp.send("Tracing.requestMemoryDump", { deterministic: true });
    const over = new Promise((ok) => cdp.listeners.set(":Tracing.tracingComplete", [ok]));
    await cdp.send("Tracing.end"); await over;
    const pages = new Set(events.filter((e) => e.name === "process_name" && e.args?.name === "Renderer").map((e) => e.pid));
    const all = events.filter((e) => e.ph === "v" && e.args?.dumps?.process_totals).map((e) => ({ pid: e.pid, mb: parseInt(e.args.dumps.process_totals.private_footprint_bytes ?? "0", 16) / 1048576 }));
    return { renderer: all.filter((x) => pages.has(x.pid)).reduce((n, x) => n + x.mb, 0), total: all.reduce((n, x) => n + x.mb, 0) };
  };
  const measure = async (name) => {
    await cdp.send("HeapProfiler.collectGarbage", {}, sid); await sleep(400); await cdp.send("HeapProfiler.collectGarbage", {}, sid);
    const m = Object.fromEntries((await cdp.send("Performance.getMetrics", {}, sid)).metrics.map((x) => [x.name, x.value])), f = await footprint(), n = await js("window.__n");
    const out = { heap: m.JSHeapUsedSize / 1048576, nodes: m.Nodes, ...f, ...n };
    console.log(`${name}：脚本堆 ${out.heap.toFixed(2)} MB，网页进程 ${f.renderer.toFixed(1)} MB，整个 Chrome ${f.total.toFixed(1)} MB，节点 ${m.Nodes}；解过 ${n.made} 张，没还的 ${n.open} 张，同时最多 ${n.most} 张，没撤的地址 ${n.urls} 个`);
    return out;
  };
  await feed(120);
  const a = await measure("喂之前（先热身 120 帧）"), t0 = performance.now();
  await feed(FRAMES);
  const secs = (performance.now() - t0) / 1000, b = await measure(`喂完 ${FRAMES} 帧`);
  console.log(`用了 ${secs.toFixed(1)} 秒，每秒 ${(FRAMES / secs).toFixed(0)} 帧`);
  assert.equal(b.open, 0, "解出来的图都得还");
  assert.equal(b.urls, 0, "建的地址都得撤");
  assert.ok(b.heap - a.heap < 2, "脚本堆不该跟着帧数长");
  if (a.renderer) assert.ok(b.renderer - a.renderer < 40, "网页进程不该跟着帧数长");

  pics.splice(0, 9, Buffer.from(await jpeg(3840, 2400, 1), "base64")); await feed(1);
  const size = await js(`(() => { const c = document.getElementById("relay-canvas"); const f = document.getElementById("fine-canvas"); return [c.width, c.height, f.hidden ? 0 : f.width, screen.width * devicePixelRatio]; })()`);
  console.log("4K 的画面进来，画布是", size.slice(0, 2).join("×"), "，盖在上面缩好的那张宽", size[2]);
  assert.deepEqual(size.slice(0, 2), [3840, 2400], "放大以后要看得见原图的每个点");
  assert.equal(size[2], size[3], "缩好的那张正好一个点对一个物理像素");
  // 旧 Safari 可能有这个方法却不接受当前图片，确认回退路径也画出不同尺寸且释放地址。
  await js(`window.createImageBitmap = () => Promise.reject(new Error("unsupported"))`);
  pics.fill(Buffer.from(await jpeg(420, 260, 2), "base64"));
  await feed(1);
  assert.deepEqual(await js(`[document.getElementById("relay-canvas").width, __n.urls]`), [420, 0]);
  await js(`document.getElementById("btn-disconnect").click()`); await sleep(100);
  assert.equal(await js(`document.getElementById("relay-canvas").width`), 0, "断开以后画布的内存要还");
  assert.deepEqual(errors, []);
  console.log("PASS 内存");
} catch (e) { console.error("FAILED", e); code = 1; } finally {
  cdp.close(); chrome.proc.kill("SIGTERM"); server.close(); await sleep(200); await rm(dir, { recursive: true, force: true }).catch(() => {});
  process.exit(code);
}
