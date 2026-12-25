// 清晰度走一遍：连上、放大、转屏、三档、大图、直连、老电脑，再把打开的面板拍下来。不碰真的群游。
// nice -n 10 node --import tsx phone/test/crisp.mjs [walk big direct old shots]；先 node phone/build.mjs。OUT=截图目录
// REAL=3（或 2）：整个浏览器按真的倍率开，只跑这个倍率的尺寸。模拟出来的倍率按 CSS 像素取整，画面会差一行，量不准一比一。
import { strict as assert } from "node:assert";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CdpClient, dispatchTouch, evalIn, launchChrome, sleep, waitFor } from "./chrome.mjs";
import { fakeMac } from "./mac.mjs";

for (let i = 0; os.loadavg()[0] > 12; i++) { if (i > 5) { console.log("负载一直高，先不跑"); process.exit(2); } console.log("等负载降下来", os.loadavg()[0].toFixed(1)); await sleep(6000); }
const REAL = Number(process.env.REAL) || 0;
const out = path.resolve(process.env.OUT || "dist/crisp-web"), FULL = [3024, 1964], home = await mkdtemp(path.join(os.tmpdir(), "crisp-"));
await mkdir(out, { recursive: true });
const { proc, wsUrl } = await launchChrome(home, REAL ? [`--force-device-scale-factor=${REAL}`, "--window-size=1600,1100"] : []), cdp = new CdpClient(wsUrl);
await cdp.connect();
const mac = await fakeMac();
mac.displays = [{ id: "1", name: "MacBook Pro", w: 1512, h: 982 }];
await mac.serve(cdp);

// 电脑的画面在另一个标签里画：细线、小字、同心圆，缩得不干净一眼就看得出
const { targetId: deskId } = await cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId: desk } = await cdp.send("Target.attachToTarget", { targetId: deskId, flatten: true });
await cdp.send("Page.navigate", { url: mac.base + "/desk.js" }, desk); await sleep(300);
await evalIn(cdp, desk, `(() => {
  const [W, H] = ${JSON.stringify(FULL)}, full = window.full = new OffscreenCanvas(W, H), g = full.getContext("2d", { willReadFrequently: true });
  g.fillStyle = "#fff"; g.fillRect(0, 0, W, H); g.fillStyle = "#111";
  for (let i = 0; i < 84; i++) { g.font = 18 + i % 14 + "px Helvetica"; g.fillText("const forecast = await weather(city).slice(0, 7) // the quick brown fox 0123456789 " + i, 20, 30 + i * 22); }
  for (let x = 1600; x < 2200; x += 2) g.fillRect(x, 20, 1, 500);
  for (let y = 560; y < 1000; y += 3) g.fillRect(1600, y, 600, 1);
  const im = g.createImageData(700, 700); for (let y = 0; y < 700; y++) for (let x = 0; x < 700; x++) { const i = (y * 700 + x) * 4; im.data[i] = im.data[i + 1] = im.data[i + 2] = 128 + 127 * Math.cos((x * x + y * y) / 450); im.data[i + 3] = 255; } g.putImageData(im, 2250, 100);
  window.srcs = {};
  const b64 = async (c, quality) => { const u = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality })).arrayBuffer()); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
  const area = (d, W, H, x0, y0, sx, sy, w, h) => { const o = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = y0 + y * sy, b = a + sy, l = x0 + x * sx, r = l + sx; let sum = 0, n = 0; for (let j = Math.max(0, Math.floor(a)); j < b && j < H; j++) for (let i = Math.max(0, Math.floor(l)); i < r && i < W; i++) { const k = (Math.min(r, i + 1) - Math.max(l, i)) * (Math.min(b, j + 1) - Math.max(a, j)); sum += k * d[(j * W + i) * 4 + 1]; n += k; } o[y * w + x] = sum / n; } return o; };
  window.make = async (w, h) => { let c = full; if (w < W) { const o = area(g.getImageData(0, 0, W, H).data, W, H, 0, 0, W / w, H / h, w, h); c = new OffscreenCanvas(w, h); const q = c.getContext("2d", { willReadFrequently: true }), p = q.createImageData(w, h); o.forEach((v, i) => { p.data[i * 4] = p.data[i * 4 + 1] = p.data[i * 4 + 2] = v; p.data[i * 4 + 3] = 255; }); q.putImageData(p, 0, 0); } srcs[w] = c; return b64(c, .95); };
  window.noisy = async () => { const c = new OffscreenCanvas(4096, 2660), q = c.getContext("2d"); q.drawImage(full, 0, 0, 4096, 2660); const p = q.getImageData(0, 0, 4096, 2660); for (let i = 0; i < p.data.length; i++) if (i % 4 < 3) p.data[i] += (Math.random() - .5) * 75; q.putImageData(p, 0, 0); return b64(c, .92); };
  /** 截下来的画面和「源图按面积平均缩到这么大」差多少，越大越像。 */
  window.like = async (shot, from, x0, y0, sx, sy) => { const i = await createImageBitmap(await (await fetch("data:image/png;base64," + shot)).blob()), c = new OffscreenCanvas(i.width, i.height), q = c.getContext("2d", { willReadFrequently: true }); q.drawImage(i, 0, 0); const s = srcs[from] ?? full, a = q.getImageData(0, 0, i.width, i.height).data, r = area(s.getContext("2d").getImageData(0, 0, s.width, s.height).data, s.width, s.height, x0, y0, sx, sy, i.width, i.height); let e = 0; r.forEach((v, k) => e += (a[k * 4 + 1] - v) ** 2); return +(10 * Math.log10(65025 / Math.max(1e-6, e / r.length))).toFixed(1); };
})()`);
const made = new Map(), make = async (w) => { const h = Math.round(w * FULL[1] / FULL[0]); if (!made.has(w)) made.set(w, [w, h, new Uint8Array(Buffer.from(await evalIn(cdp, desk, `make(${w}, ${h})`), "base64"))]); return made.get(w); };

let fits = [], looks = [], acks = 0, want = {}, direct = false;
const give = async () => { const w = want.quality === "sharp" ? FULL[0] : want.quality === "smooth" ? 1280 : Math.min(FULL[0], want.px ?? 1280), pic = await make(w); if (mac.peer) mac.ws.send(mac.peer.seal(1, pic[2])); };
const relay = () => { mac.send({ t: "look", display: "1", w: FULL[0], h: FULL[1], link: "relay", local: true, epoch: ++mac.epoch }); return give(); };
mac.got = (m) => {
  if (m.t === "fit") { fits.push(m); Object.assign(want, m); if (!direct) void give(); return true; }
  if (m.t === "ack") { acks++; return true; }
  if (m.t === "look") { looks.push(m); if (m.quality) want.quality = m.quality; }
  if (m.t === "rtc") { if (m.sdp) void evalIn(cdp, desk, `pc.setRemoteDescription(${JSON.stringify(m.sdp)})`); if (m.ice) void evalIn(cdp, desk, `pc.addIceCandidate(${JSON.stringify(m.ice)}).catch(() => {})`); return true; }
  if (direct) return m.t !== "call";
  if (m.t === "look" || m.t === "relay" || m.t === "eyes" && m.on) return void relay(), true;
};

let sid, id;
const js = (x) => evalIn(cdp, sid, x), send = (m, p = {}) => cdp.send(m, p, sid), until = (label, x, ms = 8000) => waitFor(label, () => js(x), ms, 50);
const size = (w, h, dpr, mobile = true) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: REAL ? 0 : dpr, mobile, screenOrientation: w > h ? { type: "landscapePrimary", angle: 90 } : { type: "portraitPrimary", angle: 0 } });
async function enter({ w = 390, h = 844, dpr = 3, mobile = true, lang = "zh", scheme = "dark" } = {}) {
  if (id) await cdp.send("Target.closeTarget", { targetId: id }).catch(() => {});
  const { browserContextId } = await cdp.send("Target.createBrowserContext");
  ({ targetId: id } = await cdp.send("Target.createTarget", { url: "about:blank", browserContextId }));
  ({ sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId: id, flatten: true }));
  await send("Page.enable"); await size(w, h, dpr, mobile);
  if (mobile) await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.getItem("shoal.pocket.phone") || localStorage.setItem("shoal.pocket.phone", ${JSON.stringify(JSON.stringify({ lang, scheme }))})` });
  fits = []; looks = []; want = {};
  await send("Page.navigate", { url: mac.base + "/" });
  await until("6 位码", `document.getElementById("pair-code")?.dataset.code`); mac.accept();
  await until("进到对话", `!!document.querySelector("#chat .messages")?.children.length && (${direct} || document.getElementById("status-layer").hidden)`);
}
const PICTURE = `(["relay-canvas", "video"].some(x => { const e = document.getElementById(x); return !e.hidden && (e.width || e.videoWidth) > 300; }) && document.getElementById("hold-canvas").hidden)`;
async function screen() {
  if (await js(`!!document.querySelector("#app[data-layout=wide]")`)) return void await until("画面出来", PICTURE);
  await js(`(document.querySelector("#chat .thumb-btn, #chat [aria-label*='画面'], #chat [aria-label*='creen'], #chat canvas").closest("button")).click()`);
  await until("画面出来", PICTURE); await sleep(500);
}
async function pinch(to) {
  const r = await js(`(r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))(document.getElementById("stage").getBoundingClientRect())`), at = (d) => [{ id: 1, x: r.x - d, y: r.y }, { id: 2, x: r.x + d, y: r.y }];
  const n = fits.length; await dispatchTouch(cdp, sid, "touchStart", at(40)); await dispatchTouch(cdp, sid, "touchMove", at(52));
  let last = Date.now(), gap = 0;
  for (let i = 1; i <= 20; i++) { await dispatchTouch(cdp, sid, "touchMove", at(52 + (40 * to - 52) * i / 20)); await sleep(16); gap = Math.max(gap, Date.now() - last); last = Date.now(); }
  // 电脑忙到两下之间隔了一百多毫秒，那就真算停过
  if (gap < 120) assert.equal(fits.length, n, "还在捏的时候不发"); else console.log("  电脑太忙，两下隔了", gap, "毫秒，这次不判"); await dispatchTouch(cdp, sid, "touchEnd", []); await sleep(450);
}
const state = () => js(`(() => { const q = x => document.getElementById(x), s = q("surface").getBoundingClientRect(), f = q("fine-canvas"); return { zoom: +(q("surface").style.transform.match(/scale\\(([\\d.]+)/)[1]), move: q("surface").style.transform, shown: Math.round(Math.max(s.width, s.height) * devicePixelRatio), source: q("video").hidden ? q("relay-canvas").width : q("video").videoWidth, fine: f.hidden ? 0 : f.width }; })()`);
/** 画面区中间那块（避开顶上的字和鼠标）和理想的缩小结果比。 */
async function like(from) {
  const b = await js(`(() => { const s = document.getElementById("surface").getBoundingClientRect(), t = document.getElementById("stage").getBoundingClientRect(), d = devicePixelRatio, r = v => Math.round(v * d) / d; for (const x of document.querySelectorAll("#surface>svg,#pointer,#turn-hint,#btn-zoom")) x.style.visibility = "hidden"; const l = r(Math.max(s.left, t.left)) + 4, y = r(Math.max(s.top, t.top)) + 4, w = Math.min(280, Math.floor(Math.min(s.right, t.right) - l - 4)), h = Math.min(170, Math.floor(Math.min(s.bottom, t.bottom) - y - 4)); return { l, y, w, h, x: (l - s.left) / s.width, v: (y - s.top) / s.height, sw: s.width * d, sh: s.height * d }; })()`);
  const { data } = await send("Page.captureScreenshot", { format: "png", clip: { x: b.l, y: b.y, width: b.w, height: b.h, scale: 1 } }), [W, H] = await make(from);
  return evalIn(cdp, desk, `like("${data}", ${from}, ${b.x * W}, ${b.v * H}, ${W / b.sw}, ${H / b.sh})`);
}
const open = () => js(`document.getElementById("btn-more").click(), document.getElementById("btn-quality").click()`);
const pick = async (i) => { await open(); await sleep(260); await js(`document.querySelectorAll("#pocket-layer .choice")[${i}].click()`); await sleep(450); };
/** 只要露过一次黑（原图、缩好的、垫着的都没有），就记下来。 */
const watch = () => js(`window.dark = 0, window.held = 0, clearInterval(window.eye), window.eye = setInterval(() => { const q = x => document.getElementById(x); if (!["relay-canvas", "video", "hold-canvas"].some(x => !q(x).hidden && (q(x).width || q(x).videoWidth))) window.dark++; if (!q("hold-canvas").hidden) window.held++; }, 8)`);
const say = (label, more = "") => console.log(`${label.padEnd(14)} fit ${JSON.stringify(fits.splice(0).map(({ t, ...m }) => m))} ${more}`);

const tests = {
  async walk() {
    for (const [w, h, dpr, mobile] of [[390, 844, 3, true], [844, 390, 3, true], [1440, 900, 2, false]].filter(x => !REAL || x[2] === REAL)) {
      console.log(`— ${w}×${h} DPR ${dpr}`);
      want = {}; await enter({ w, h, dpr, mobile }); await screen(); await sleep(300);
      let s = await state(); assert.equal(want.px, s.shown); assert.equal(want.quality, "auto"); say("连上", JSON.stringify(s) + ` 像不像 ${await like(s.source)} dB`);
      // 连上 0.8 秒时网页会要一次中转，假电脑跟着换编号、垫一下旧图：等它过去再盯，要看的是换档
      await sleep(900); await watch();
      if (mobile) {
        await pinch(3); s = await state(); assert(Math.abs(want.px / s.shown - 1) < .08); say("放大", JSON.stringify(s));
        const kept = s.zoom, before = s.move;
        for (const [i, name] of [[1, "流畅"], [2, "清晰"], [0, "自动"]]) { await pick(i); s = await state(); assert.equal(s.move, before, "放大的位置不动"); say(name, `画面宽 ${s.source}`); }
        await size(h, w, dpr); await sleep(600); s = await state(); assert(Math.abs(s.zoom - kept) < .01); assert(Math.abs(want.px / s.shown - 1) < .08); say("转屏", JSON.stringify(s));
        await size(w, h, dpr); await sleep(600); say("转回来");
        if (!await js(`document.getElementById("btn-zoom").hidden`)) await js(`document.getElementById("btn-zoom").click()`); await sleep(400); say("回到整屏");
      }
      await pick(2); s = await state(); assert.equal(s.source, 3024); const good = await like(3024);
      await js(`document.getElementById("fine-canvas").style.visibility = "hidden"`); const plain = await like(3024); await js(`document.getElementById("fine-canvas").style.visibility = ""`);
      say("清晰", `${JSON.stringify(s)} 缩小：现在 ${good} dB，浏览器自己缩 ${plain} dB`); if (s.fine && REAL) assert(good > plain + 3);
      const seen = await js(`({ dark: window.dark, held: window.held })`); assert.deepEqual(seen, { dark: 0, held: 0 }); assert.equal(looks.length, 0, "没有重开采集");
      if (mobile && w < h) { await pinch(4); s = await state(); say("清晰再放大", `${JSON.stringify(s)} 一个源像素占 ${(s.shown / s.source).toFixed(2)} 个物理像素`); assert(s.shown >= s.source && !s.fine); }
      await js(`location.reload()`); await sleep(300); await until("重新打开", `document.getElementById("app")?.dataset.phase === "live"`); await sleep(300); assert.equal(want.quality, "sharp", "记住的档"); say("重新打开");
    }
  },
  async big() {
    await enter(); await screen(); await pick(2); const jpeg = Buffer.from(await evalIn(cdp, desk, `noisy()`), "base64"), was = mac.shakes, had = acks;
    mac.ws.send(mac.peer.seal(1, new Uint8Array(jpeg))); const at = Date.now();
    await until("大图画出来", `document.getElementById("relay-canvas").width === 4096`); const ms = Date.now() - at; await waitFor("回执", () => acks > had, 4000);
    await open(); await sleep(250); const line = await js(`document.querySelector(".incoming").textContent`); assert.equal(line, "正在传 4096 × 2660"); assert.equal(mac.shakes, was); console.log(`大图 ${(jpeg.length / 1e6).toFixed(1)} MB，${ms} 毫秒画出来，有回执，没断线；面板写「${line}」`);
  },
  async direct() {
    direct = true;
    for (const [w, h, dpr, mobile] of [[390, 844, 3, true], [1440, 900, 2, false]].filter(x => !REAL || x[2] === REAL)) {
      await enter({ w, h, dpr, mobile });
      await evalIn(cdp, desk, `(async () => { window.pc?.close(); pc = window.pc = new RTCPeerConnection(); const c = document.createElement("canvas"); c.width = 3024; c.height = 1964; const g = c.getContext("2d"); clearInterval(window.beat); window.beat = setInterval(() => { g.drawImage(full, 0, 0); g.fillStyle = Date.now() % 2 ? "#fff" : "#eee"; g.fillRect(3010, 1950, 9, 9); }, 100); const track = c.captureStream(10).getVideoTracks()[0]; track.contentHint = "detail"; const s = pc.addTrack(track, new MediaStream([track])); const p = s.getParameters(); p.degradationPreference = "maintain-resolution"; p.encodings[0].maxBitrate = 4e7; await s.setParameters(p).catch(() => {}); pc.createDataChannel("input"); await pc.setLocalDescription(); await new Promise(ok => pc.iceGatheringState === "complete" ? ok() : pc.onicegatheringstatechange = () => pc.iceGatheringState === "complete" && ok()); })()`);
      mac.send({ t: "look", display: "1", w: 3024, h: 1964, link: "direct", local: true, epoch: ++mac.epoch });
      mac.send({ t: "rtc", sdp: await evalIn(cdp, desk, `({ type: "offer", sdp: pc.localDescription.sdp })`) });
      await screen(); await until("视频到了", `document.getElementById("video").videoWidth === 3024`, 15000); await sleep(2500);
      const s = await state(), good = await like(3024); await js(`document.getElementById("fine-canvas").style.visibility = "hidden"`); const plain = await like(3024); await js(`document.getElementById("fine-canvas").style.visibility = ""`);
      await open(); await sleep(250); assert.equal(await js(`document.querySelector(".incoming").textContent`), "正在传 3024 × 1964");
      console.log(`直连 ${w}×${h} ${JSON.stringify(s)} 缩小：现在 ${good} dB，浏览器自己缩 ${plain} dB`); assert(good > plain + 2);
    }
    direct = false; await evalIn(cdp, desk, `pc.close(), clearInterval(window.beat)`);
  },
  async old() {
    const all = mac.can; mac.can = all.filter(x => x !== "crisp"); await enter(); await screen(); await pinch(3); const move = (await state()).move; await watch();
    for (const i of [1, 2, 0]) { await pick(i); await until("新画面", PICTURE); assert.equal((await state()).move, move); }
    const dark = await js(`window.dark`); console.log("老电脑", "fit", fits.length, "look", JSON.stringify(looks.map(x => x.quality).filter(Boolean)), "露黑", dark); assert.equal(fits.length, 0); assert.equal(dark, 0); mac.can = all;
  },
  async shots() {
    for (const lang of ["zh", "en"]) for (const scheme of ["dark", "light"]) {
      mac.lang = lang; await enter({ lang, scheme }); await screen();
      for (const [w, h, dpr, mobile] of [[390, 844, 3, true], [844, 390, 3, true], [1440, 900, 2, false]]) {
        await size(w, h, dpr, mobile); await sleep(500); await js(`document.getElementById("btn-more").click()`); await sleep(300);
        const save = async (name) => { const { data } = await send("Page.captureScreenshot", { format: "jpeg", quality: 86 }); await writeFile(path.join(out, `${name}-${lang}-${scheme}-${w}x${h}.jpg`), Buffer.from(data, "base64")); };
        if (scheme === "dark") await save("menu");
        await js(`document.getElementById("btn-quality").click()`); await sleep(350); await save("panel");
        const bad = await js(`(() => { const d = document.getElementById("pocket-layer"), b = d.getBoundingClientRect(), c = d.querySelector(".panel-content"); return [b.left < 0 || b.top < 0 || b.right > innerWidth || b.bottom > innerHeight ? "出界" : "", c.scrollHeight > c.clientHeight + 1 ? "要滚动" : "", ...[...d.querySelectorAll(".choice *, .incoming, h2")].filter(x => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).display !== "inline").map(x => "溢出 " + x.textContent)].filter(Boolean); })()`);
        console.log(`面板 ${lang} ${scheme} ${w}×${h}`, bad.length ? bad.join("；") : "没有溢出"); await js(`document.querySelector("#pocket-layer .shut").click()`); await sleep(150);
      }
    }
  },
};
let failed = 0;
mac.can.push("crisp");
try {
  for (const name of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(tests)) {
    const at = Date.now();
    try { await tests[name](); console.log("过", name, Math.round((Date.now() - at) / 1000) + " 秒"); } catch (e) { failed++; console.log("没过", name, e.stack.split("\n").slice(0, 12).join("\n")); }
  }
} finally { await mac.close?.(); cdp.close(); proc.kill(); await sleep(400); await rm(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }).catch(() => {}); }
process.exit(failed ? 1 : 0);
