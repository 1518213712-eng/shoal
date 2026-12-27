// 真后台、真桌面界面、真手机网页一起跑一遍。两个无头标签页，全靠界面上的点按；只有断线和换屏幕用演示后台的开关。
// nice -n 10 node tools/try/meet.mjs [pair cut screen crisp tray leave restart] ；SHOTS=目录 没过时、过了都存图
// crisp 是清晰度：真采集页、真的发送规则，画面是编的，直连（crisp:direct）和强制中转（crisp:relay）各算一段。两份网页每次用眼下的源码现编。
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { CdpClient, dispatchTouch, evalIn, launchChrome, sleep, waitFor } from "../../phone/test/chrome.mjs";
import { feeder } from "../../native/input/tests/feeder.mjs";
import { pages } from "./pages.mjs";

const repo = path.resolve(import.meta.dirname, "../.."), all = ["pair", "cut", "screen", "crisp:direct", "crisp:relay", "tray", "leave", "restart"], parts = process.argv.slice(2).flatMap((x) => all.filter((y) => y === x || y.startsWith(x + ":")));
if (process.argv.includes("routes")) parts.push("routes");
const feed = !parts.length || parts.some((x) => x.startsWith("crisp")) ? feeder() : "";
const t0 = Date.now(), say = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
const tmp = await mkdtemp(path.join(os.tmpdir(), "shoal-meet-")), keep = path.join(tmp, "keep"), web = await pages(repo, path.join(tmp, "web")), sum = (b) => createHash("sha256").update(b).digest("hex");
const free = (p) => new Promise((ok) => { const s = net.createServer().once("error", () => ok(false)).listen(p, "127.0.0.1", () => s.close(() => ok(true))); });
let port;
do port = 20000 + Math.floor(Math.random() * 9000); while (!(await free(port) && await free(port + 1) && await free(port + 2)));
const at = `http://127.0.0.1:${port}`, stage = (what) => fetch(`${at}/stage/${what}`);

// ---------- 后台 ----------
let hub, log = "";
const gone = (p) => p.exitCode !== null || p.signalCode !== null;
async function start() {
  log = "";
  hub = spawn(path.join(repo, "node_modules/.bin/tsx"), ["tools/try/stage.ts", String(port), "--door", ...(process.argv.includes("--en") ? ["--en"] : []), `--keep=${keep}`, `--pages=${web}`, ...(feed ? [`--feed=${feed}`] : [])], { cwd: repo, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOME: tmp, SHARK_HOME: tmp } });
  for (const s of [hub.stdout, hub.stderr]) s.on("data", (d) => { log += d; });
  await waitFor("后台起来", () => log.includes("#key="), 40000);
}
async function stop() {
  // 记住要停的是哪一个：重启时 hub 会换成新的，晚到的强杀不能落到新的头上
  const old = hub;
  if (!old || gone(old)) return;
  const over = new Promise((ok) => old.once("exit", ok)), kill = (sig) => { try { process.kill(-old.pid, sig); } catch { /* 已经退了 */ } };
  kill("SIGTERM");
  const late = setTimeout(() => kill("SIGKILL"), 6000);
  await over; clearTimeout(late);
}

// ---------- 浏览器 ----------
let chrome, cdp, desk, phone;
async function tab(url, { w, h, mobile = false, before = "" }) {
  const context = (await cdp.send("Target.createBrowserContext")).browserContextId;
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", browserContextId: context }), { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (m, p = {}) => cdp.send(m, p, sid), js = (x) => evalIn(cdp, sid, x), touch = (type, points) => dispatchTouch(cdp, sid, type, points), errors = [];
  cdp.on(sid, "Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text));
  await send("Page.enable"); await send("Runtime.enable"); await send("DOM.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  if (mobile) await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const down = path.join(tmp, `down-${mobile ? "phone" : "desk"}`); await mkdir(down, { recursive: true });
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", browserContextId: context, downloadPath: down });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: before });
  await send("Page.setInterceptFileChooserDialog", { enabled: true });
  let chooser;
  cdp.on(sid, "Page.fileChooserOpened", (p) => chooser?.(p));
  await send("Page.navigate", { url });
  const until = (label, x, ms = 10000) => waitFor(label, () => js(x), ms, 60);
  /** 在元素正中间真按一下：被盖住、点不到的，这里就会露馅。 */
  const press = async (label, x) => {
    // 还在滑动的不按：人也是等它停下来才点得准
    const look = () => js(`(() => { const e = ${x}; if (!e) return; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, on = document.elementFromPoint(x, y); return r.width && !e.disabled && on && (e.contains(on) || on.contains(e)) ? [x, y] : undefined; })()`);
    const spot = await waitFor(label, async () => { const one = await look(); if (!one) return; await sleep(70); const two = await look(); return two && Math.hypot(one[0] - two[0], one[1] - two[1]) < 1 && two; }, 10000, 40);
    const mouse = (type) => send("Input.dispatchMouseEvent", { type, x: spot[0], y: spot[1], button: "left", clickCount: 1 });
    if (mobile) { await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: spot[0], y: spot[1] }] }); await sleep(30); await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); }
    else { await mouse("mousePressed"); await mouse("mouseReleased"); }
  };
  const named = (text, inside = "document") => `[...${inside}.querySelectorAll("button")].filter((b) => b.offsetWidth && [b.getAttribute("aria-label"), b.textContent].some((s) => s?.trim() === ${JSON.stringify(text)})).at(-1)`;
  return {
    send, js, until, touch, errors, down, press, named, tap: (text, inside) => press(`「${text}」`, named(text, inside)), type: (text) => send("Input.insertText", { text }),
    pick: async (files, open) => {
      const got = new Promise((ok, no) => { chooser = ok; setTimeout(() => no(new Error("没弹出选文件")), 6000); });
      await open(); const { backendNodeId } = await got; chooser = undefined;
      await send("DOM.setFileInputFiles", { files, backendNodeId });
    },
    close: () => cdp.send("Target.closeTarget", { targetId }).catch(() => {}),
    shot: async (name) => { if (process.env.SHOTS) { await mkdir(process.env.SHOTS, { recursive: true }); await writeFile(path.join(process.env.SHOTS, name + ".jpg"), Buffer.from((await send("Page.captureScreenshot", { format: "jpeg", quality: 80 })).data, "base64")); } },
  };
}
/** 桌面界面要外壳给文件的位置。这里顶一个：选文件的窗口回哪几个路径由脚本说了算。 */
const shell = `if (location.port === "${port}") window.shark = new Proxy({ key: "${"s".repeat(40)}", pickFiles: async () => window.picked ?? [], onGo() {}, theme() {} }, { get: (o, k) => o[k] });`;
/** 记下露过面的整页。 */
const watch = `window.seen = []; delete window.showSaveFilePicker; { const look = () => { for (const id of ["pair-layer", "status-layer"]) { const e = document.getElementById(id); if (e && !e.hidden && e.offsetWidth && !e.dataset.leaving && window.seen.at(-1) !== id) window.seen.push(id); } requestAnimationFrame(look); }; look(); }`;
const openPhone = async () => { phone = await tab(`http://127.0.0.1:${port + 2}/`, { w: 390, h: 844, mobile: true, before: watch }); };
/** 左边栏的项再点一次是收起，已经开着就不点。 */
const page = async (id) => { const q = `document.querySelector('#side [data-act="page"][data-id="${id}"]')`; if (!await desk.js(`${q}?.classList.contains("on")`)) await desk.press(`左边栏的 ${id}`, q); };

const code = () => phone.until("手机上的 6 位码", `(document.querySelector("#pair-layer:not([hidden]) #pair-code")?.dataset.code || "").match(/^\\d{6}$/)?.[0]`, 15000);
const inside = `!!document.querySelector("#chat .messages")?.children.length && document.getElementById("app").dataset.phase === "live" && document.getElementById("status-layer").hidden && document.getElementById("pair-layer").hidden`;
const live = `document.querySelector('#pair .pair-badge[data-stage="connected"]')`, note = `document.getElementById("pair-pin-say")?.textContent`;
async function enterCode(value) { await desk.press("配对码的格子", `document.getElementById("pair-pin")`); await desk.type(value); }
/** 手机没连着就配一次。每一项都能单独跑。 */
async function joined() {
  if (await phone.js(inside)) return;
  await page("pair");
  await enterCode(await code());
  await phone.until("手机进到对话", inside, 15000);
  await phone.until("内容铺好", `document.querySelectorAll("#chat .history [data-item]").length > 1`);
}
/** 手机回到对话那一页，浮层都收起来。 */
async function home() {
  for (let i = 0; i < 6 && await phone.js(`!!document.querySelector("dialog[open], #pocket-layer:not([hidden])")`); i++) { await phone.press("收起浮层", `(document.querySelector("#pocket-layer .panel-head button, #pocket-layer header button") ?? document.querySelector("#pocket-layer button"))`); await sleep(350); }
}
const shelfRow = (name) => `[...document.querySelectorAll(".shelf .shelf-item")].find((x) => x.querySelector("b").textContent === ${JSON.stringify(name)})`, trayRow = (name) => `[...document.querySelectorAll("#tray .tr-row")].find((x) => x.querySelector("b").textContent === ${JSON.stringify(name)})`;
const openShelf = async () => { await home(); await side(); await phone.press("手机的中转站", `document.querySelector("#sidebar .side-foot .shelf-badge").closest("button")`); await phone.until("中转站打开", `!!document.querySelector(".shelf .paste")`); };
const side = async () => {
  // 画面页上没有对话的按钮，先退回来
  if (await phone.js(`document.getElementById("app").dataset.page === "-1"`)) { await phone.press("从画面页回来", `document.querySelector("#topbar .extra")`); await phone.until("回到对话页", `document.getElementById("app").dataset.page !== "-1"`); await sleep(350); }
  if (await phone.js(`document.getElementById("app").dataset.page !== "1"`)) await phone.press("打开左边栏", `document.querySelector('#chat .tool[aria-label="对话列表"], #chat header button, #chat .subject button')`); await phone.until("左边栏出来", `document.getElementById("app").dataset.page === "1"`); await sleep(350); };

/** 装在手机网页里的眼睛：收发的明文消息、每一帧多大、右上角那块是黑是白、有没有露过黑。 */
function witness() {
  if (localStorage.getItem("meet-relay")) for (const n of ["RTCPeerConnection", "webkitRTCPeerConnection"]) Object.defineProperty(window, n, { value: undefined });
  // 不联网：不去问外面的 STUN，本机两页用不着
  else { const Peer = window.RTCPeerConnection; window.RTCPeerConnection = class extends Peer { constructor() { super(); window.pc = this; } }; }
  const w = window.meet = { said: [], pics: [], black: 0, shown: 0, taps: [], light: false }, at = () => performance.now(), { parse, stringify } = JSON, $ = (id) => document.getElementById(id);
  const dot = new OffscreenCanvas(2, 1).getContext("2d", { willReadFrequently: true });
  const seen = (from, width, height, n) => {
    const t = at();
    // 每帧都读像素会拖慢页面，量帧率的时候十张看一张
    if (w.light && w.pics.length % 10) return void w.pics.push({ at: t, w: width, h: height, n });
    // 左边栏那条灰的什么时候都亮着；它黑了就是真露了黑
    dot.drawImage(from, width * (1 - 150 / 3024), height * 50 / 1964, width * 100 / 3024, height * 100 / 1964, 0, 0, 1, 1); dot.drawImage(from, width * 3 / 3024, height * .4, width * 12 / 3024, height * .2, 1, 0, 1, 1);
    const d = dot.getImageData(0, 0, 2, 1).data; w.pics.push({ at: t, w: width, h: height, dark: d[0] < 128, n }); if (d[4] < 128) w.black++;
  };
  JSON.parse = (...a) => { const v = parse(...a); if (v?.t === "ok" || v?.t === "look") w.said.push({ in: true, at: at(), ...v }); return v; };
  JSON.stringify = (...a) => { const v = a[0]; if (v?.t === "ack") { const c = $("relay-canvas"); if (c?.width) seen(c, c.width, c.height); } else if (["fit", "look", "relay"].includes(v?.t)) w.said.push({ at: at(), ...v }); else if (v?.k === "click" || v?.e?.k === "click") w.taps.push(at()); return stringify(...a); };
  document.addEventListener("DOMContentLoaded", () => {
    const v = $("video"), step = (_, m) => { v.requestVideoFrameCallback(step); if (v.videoWidth) seen(v, v.videoWidth, v.videoHeight, m.presentedFrames); };
    v.requestVideoFrameCallback(step);
    setInterval(() => { const any = ["relay-canvas", "video", "hold-canvas"].some((x) => { const e = $(x); return !e.hidden && (e.width || e.videoWidth); }); if (any) w.shown = 1; else if (w.shown) w.black++; }, 8);
  });
}
async function crispOver(link, row, eye, check) {
  const js = phone.js, direct = link === "direct", FULL = 3024, mid = (l) => [...l].sort((a, b) => a - b)[l.length >> 1];
  const starts = async () => (await readFile(path.join(keep, "home/stage-feed/log"), "utf8")).split("\n").filter((x) => x.startsWith("start ")).length;
  const transform = () => js(`document.getElementById("surface").style.transform`), last = () => js(`meet.pics.at(-1)`), now = () => js(`performance.now()`);
  const picsSince = (t) => js(`meet.pics.filter((p) => p.at >= ${t})`), native = (label, ms = 4000) => phone.until(label, `(p => p?.w === ${FULL} && p)(meet.pics.at(-1))`, ms);
  await stage("scene?to=still");
  await js(`${direct ? `localStorage.removeItem("meet-relay")` : `localStorage.setItem("meet-relay", "1")`}`);
  await phone.send("Page.reload"); await sleep(500); await phone.until("连上", inside, 15000);
  row["ok.can 里有 crisp"] = await js(`meet.said.some((m) => m.t === "ok" && m.can.includes("crisp"))`) ? "有" : "没有"; check(row["ok.can 里有 crisp"] === "有", "没报 crisp");
  if (await js(`document.getElementById("app").dataset.page !== "-1"`)) await phone.press("去画面页", `document.querySelector("#chat .thumb-btn, #chat [aria-label*='画面'], #chat canvas").closest("button")`);
  await phone.until("画面走这一路", `meet.pics.length > 0 && meet.said.filter((m) => m.in && m.t === "look").at(-1)?.link === "${link}" && document.getElementById("hold-canvas").hidden`, 15000); await sleep(900);
  const fit = await js(`meet.said.filter((m) => m.t === "fit").at(-1)`); row["连上后发的 fit"] = fit ? `px ${fit.px}，${fit.quality}` : "没发"; check(fit?.px === 1170 && fit.quality === "auto", "连上后的 fit 不对");
  row["没放大时的尺寸"] = (({ w, h }) => `${w}×${h}`)(await last());

  // 放大 3 倍
  const box = await js(`(r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))(document.getElementById("stage").getBoundingClientRect())`), fingers = (d) => [{ id: 1, x: box.x - d, y: box.y }, { id: 2, x: box.x + d, y: box.y }];
  const touch = (type, points) => phone.touch(type, points);
  await touch("touchStart", fingers(40)); await touch("touchMove", fingers(52)); for (let i = 1; i <= 12; i++) { await touch("touchMove", fingers(52 + 68 * i / 12)); await sleep(16); } await touch("touchEnd", []);
  const loose = await now(), big = await native("放大后到原生").catch(() => undefined); row["放大 3 倍后到 3024×1964"] = big ? `${Math.max(0, Math.round(big.at - loose))} 毫秒` : "没到"; check(big && big.at - loose <= 1000, "放大后一秒内没到原生"); check(big?.h === 1964, "高不对");
  await sleep(700); const place = await transform(), epoch = await js(`meet.said.filter((m) => m.in && m.t === "look").at(-1).epoch`), opened = await starts(), from = await now();
  row["编码器"] = direct ? await eye.js(`(async () => { let s = ""; (await pc.getStats()).forEach((r) => { if (r.type === "outbound-rtp" && r.kind === "video") s = r.encoderImplementation + (r.powerEfficientEncoder ? "（硬件）" : "（软件）") + " " + r.frameWidth + "×" + r.frameHeight; }); return s; })()`) : "JPEG";

  // 静止：网页每 3 秒看一次、6.6 秒没图就催，要等过第 9 秒
  await sleep(direct ? 3000 : 10500); const calm = await picsSince(from); row[`静止 ${direct ? 3 : 10.5} 秒又收到`] = `${calm.length} 张`; check(await starts() === opened, "静止时重开了采集"); check(calm.every((p) => p.w === FULL), "静止时变小了");

  // 只有一小块在变。中转约一秒才补一张整图，半秒闪一次的正好同拍，看着像没变，所以换成一秒一次、多看两秒
  const span = direct ? 3000 : 5000, least = direct ? 4 : 2;
  await stage(`scene?to=${direct ? "tick" : "tock"}`); await sleep(300); const t1 = await now(); await sleep(span); const small = await picsSince(t1), flips = small.filter((p, i) => i && p.dark !== small[i - 1].dark).length, sizes = [...new Set(small.map((p) => p.w))];
  const gap = Math.round(Math.max(...[...small.map((p) => p.at), t1 + span].map((at, i, l) => at - (i ? l[i - 1] : t1))));
  row[`一小块在变，${span / 1000} 秒`] = `长边 ${sizes.join("、")}，${small.length} 张，变了 ${flips} 次，最长隔 ${gap} 毫秒`; check(sizes.length === 1 && sizes[0] === FULL, `一小块在变时长边 ${sizes.join("、")}`); check(flips >= least, `那一块只更新了 ${flips} 次`); check(gap <= 1800, `一小块在变时隔了 ${gap} 毫秒才有新图`);

  // 整屏滚动，再停。刚滚起来和滚稳以后分开量：头一秒多编码器还在还前面那几张大图欠的账
  await js(`meet.light = true`); const t2 = await now(); await stage("scene?to=scroll"); await sleep(4200); const ran = await picsSince(t2);
  const rate = (a, b) => { const l = ran.filter((p) => p.at >= t2 + a && p.at <= t2 + b); return l.length < 2 ? 0 : +((direct ? l.at(-1).n - l[0].n : l.length - 1) / (l.at(-1).at - l[0].at) * 1000).toFixed(1); }, sizeOf = (a) => Object.entries(Object.groupBy(ran.filter((p) => p.at >= t2 + a), (p) => p.w)).map(([w, l]) => `${w}×${l.length}`).join("、");
  const fps = rate(1600, 4200); row["刚滚起来 1.5 秒的帧率"] = String(rate(100, 1600)); row["滚稳以后的帧率"] = `${fps}，长边 ${sizeOf(1600)}`; if (direct) check(fps >= 50, `滚稳以后只有 ${fps} 帧`);
  await js(`meet.light = false`);
  const marks = async () => (await readFile(path.join(keep, "home/stage-feed/log"), "utf8")).split("\n").filter((x) => x.startsWith("still ")), had = (await marks()).length;
  await stage("scene?to=stop"); const halt = await waitFor("停下", async () => Number((await marks())[had]?.split(" ")[1]), 3000, 20), t3 = await js(`${halt} - performance.timeOrigin`);
  const back = await phone.until("停下后到原生", `meet.pics.find((p) => p.at > ${t3} && p.w === ${FULL})`, 5000).catch(() => undefined); row["停下后到原生"] = back ? `${Math.round(back.at - t3)} 毫秒` : "没到"; check(back, "停下后没回到原生"); await sleep(900); check((await last()).w === FULL, "停下后又变小了");

  // 三档各换一次
  const t4 = await now(), said = [];
  for (const [name, w] of [["流畅", direct ? 1280 : 1100], ["清晰", FULL], ["自动", FULL]]) {
    const open = async () => { await phone.press("更多", `document.getElementById("btn-more")`); await phone.press("清晰度", `document.getElementById("btn-quality")`); await phone.until("清晰度面板", `!!document.querySelector("#pocket-layer .incoming")`); };
    await open(); const was = await now(); await phone.press(name, `[...document.querySelectorAll("#pocket-layer .choice")].find((b) => b.getAttribute("aria-label") === "${name}")`);
    const got = await phone.until(`${name}的画面`, `(p => p?.w === ${w} && p)(meet.pics.at(-1))`, 4000).catch(() => undefined); check(got, `换到${name}没变成 ${w}`); await sleep(500); await open();
    const [line, real] = await js(`(() => { const r = document.getElementById("video").hidden ? document.getElementById("relay-canvas") : document.getElementById("video"); return [document.querySelector("#pocket-layer .incoming").textContent, "正在传 " + (r.videoWidth || r.width) + " × " + (r.videoHeight || r.height)]; })()`), p = await last();
    said.push(`${name} ${line.replace("正在传 ", "")}${got ? `（${Math.max(0, Math.round(got.at - was))} 毫秒）` : ""}`); check(line === real && line === `正在传 ${p.w} × ${p.h}`, `${name}：写的是「${line}」，收到 ${p.w} × ${p.h}`);
    await phone.shot(`清晰度-${link}-${name}`); await phone.js(`document.querySelector("#pocket-layer .shut").click()`); await sleep(250); check(await transform() === place, `换到${name}，放大的位置动了`);
  }
  row["三档（面板上写的）"] = said.join("，");
  const looks = await js(`meet.said.filter((m) => m.t === "look" && m.at > ${from})`); row["期间 look 几次、采集重开几次"] = `${looks.length}、${await starts() - opened}`; check(!looks.length && await starts() === opened, "有新的 look"); check(await js(`meet.said.filter((m) => m.in && m.t === "look").at(-1).epoch`) === epoch, "epoch 变了");

  // 点一下到看见变化
  await sleep(500); const waits = [], own = [];
  // 前面几段可能留下一张待确认的卡，盖着触控板的一部分：找没盖住的地方点。
  // 上下各留 30：离卡片太近，浏览器会把这一下算到卡片头上
  const pad = await js(`(() => { const p = document.getElementById("pad"), r = p.getBoundingClientRect(); for (const v of [.5, .3, .15, .7, .85]) for (const u of [.5, .2, .8]) { const x = r.x + r.width * u, y = r.y + r.height * v; if ([0, -30, 30].every((d) => p.contains(document.elementFromPoint(x, y + d)))) return { x, y }; } })()`); assert(pad, "触控板整个被盖住了"); await js(`meet.pad = ${JSON.stringify(pad)}`);
  for (let i = 0; i < (Number(process.env.TAPS) || 11); i++) {
    const dark = (await last()).dark, n = await js(`meet.taps.length`);
    await touch("touchStart", [{ id: 1, ...pad }]); await sleep(25); await touch("touchEnd", []);
    const [t, p] = await phone.until("点了有变化", `(t => { const p = t && meet.pics.find((p) => p.at > t && p.dark !== ${dark}); return p && [t, p]; })(meet.taps[${n}])`, 4000);
    waits.push(p.at - t); own.push(p.w); await sleep(420);
  }
  if (process.env.MEET_LOG) console.log("  每一下", waits.map(Math.round).join(" "));
  row["点一下到看见 中位 / 最慢"] = `${Math.round(mid(waits))} / ${Math.round(Math.max(...waits))} 毫秒`; if (direct) check(mid(waits) <= 45, `点一下到看见中位 ${Math.round(mid(waits))} 毫秒`);
  // 歇一会儿再点：静止三秒没有帧，浏览器会当成断了去要整张关键帧，那一下就要等一两兆走完
  const rested = []; for (let i = 0; i < 2; i++) { await sleep(4000); const dark = (await last()).dark, n = await js(`meet.taps.length`); await touch("touchStart", [{ id: 1, ...pad }]); await sleep(25); await touch("touchEnd", []); rested.push(Math.round(await phone.until("歇了再点有变化", `(t => { const p = t && meet.pics.find((p) => p.at > t && p.dark !== ${dark}); return p && p.at - t; })(meet.taps[${n}])`, 4000))); }
  row["歇 4 秒再点一下，两次"] = rested.join("、") + " 毫秒";
  const black = await js(`meet.black`); row["黑帧"] = String(black); check(!black, `露了 ${black} 次黑`);
}

const tests = {
  async routes() {
    const lang = process.argv.includes("--en") ? "en" : "zh";
    for (const link of ["direct", "relay"]) {
      await desk.send("Page.navigate", { url: `${at}/?demo=live,${link}` });
      await desk.until("侧栏", '!!document.querySelector("#side .tray-in")', 20000);
      await page("pair");
      await phone.send("Page.addScriptToEvaluateOnNewDocument", { source: `history.replaceState(null, "", "/?demo&page=computer&lang=${lang}&${link}")` });
      await phone.send("Page.navigate", { url: `http://127.0.0.1:${port+2}/` });
      for (const [tab, name, selector] of [[desk, "desk", ".pair-panel:has(.pair-stats)"], [phone, "phone", ".computer"]]) {
        const el = `document.querySelector("${selector}")`;
        await tab.until(name, `${el}?.offsetWidth`, 15000);
        await tab.js(`${el}.scrollIntoView({block:"center"})`);
        await sleep(1200);
        const clip = await tab.js(`(() => {const e=${el}, r=e.getBoundingClientRect(); return { x:Math.max(0,r.x-18), y:Math.max(0,r.y-10), width:Math.min(innerWidth,r.width+36), height:Math.min(innerHeight,r.height+20), scale:1 }})()`);
        assert(await tab.js(`${el}.scrollWidth <= ${el}.clientWidth+1`));
        if (process.env.SHOTS) {
          await mkdir(process.env.SHOTS, { recursive:true });
          const shot = await tab.send("Page.captureScreenshot", { format:"png", clip, captureBeyondViewport:false });
          await writeFile(path.join(process.env.SHOTS, `${name}-${link}-${lang}.png`), Buffer.from(shot.data,"base64"));
        }
      }
    }
    return lang;
  },
  async pair() {
    const shown = await code();
    await phone.shot("配对页");
    await page("pair");
    await enterCode(shown === "111111" ? "222222" : "111111");
    const said = await desk.until("桌面说没找到", `document.querySelector("#pair-pin-say.bad")?.textContent`);
    assert.equal(await code(), shown, "输错不影响手机上的码");
    await enterCode(shown);
    await phone.until("手机进到对话", inside, 15000);
    await desk.until("桌面显示已连上", live);
    await desk.shot("桌面已连上");
    return `输错说「${said}」，码没变；输对就进去`;
  },
  async cut() {
    await joined(); await home();
    if (await phone.js(`document.getElementById("app").dataset.page !== "0"`)) { await phone.press("回到对话", `document.querySelector("#sidebar .talk.on, #sidebar [aria-current], #sidebar .row.on") ?? document.querySelector("#sidebar button.talk")`); await phone.until("在对话页", `document.getElementById("app").dataset.page === "0"`); }
    const data = randomBytes(700_000), file = path.join(tmp, "断线前挂上的.bin"); await writeFile(file, data);
    await phone.press("输入框", `document.querySelector("#chat textarea")`); await phone.type("断线前写了半句");
    await phone.pick([file], async () => { await phone.tap("添加", `document.getElementById("chat")`); await sleep(350); await phone.tap("文件"); });
    await phone.until("附件挂上", `document.querySelector("#chat .attachments button")?.textContent === "断线前挂上的.bin"`, 15000);
    await home(); await sleep(300);
    await phone.js(`document.activeElement?.blur(); { const m = window.box = document.querySelector("#chat .messages"); m.scrollTop = Math.round((m.scrollHeight - m.clientHeight) / 2); }`);
    await sleep(500); await phone.js(`window.seen = []`);
    const look = `JSON.stringify([document.querySelector("#chat textarea").value, document.querySelector("#chat .attachments").textContent, Math.round(document.querySelector("#chat .messages").scrollTop), document.querySelector("#chat .messages") === window.box, document.querySelector("#chat h1").textContent])`, was = await phone.js(look), times = [];
    assert(JSON.parse(was)[2] > 0, "这段对话要能滚");
    const back = (label) => phone.until(label, `document.getElementById("app").dataset.phase === "live"`, 20000);
    for (let i = 1; i <= 10; i++) {
      const from = Date.now();
      // 半秒就接回来了，隔一会儿看一眼会错过，让页面自己记
      await phone.js(`{ const a = document.getElementById("app"); window.broke = false; const o = new MutationObserver(() => { if (a.dataset.phase !== "live") { window.broke = true; o.disconnect(); } }); o.observe(a, { attributes: true, attributeFilter: ["data-phase"] }); }`);
      await stage("door?to=cut"); await phone.until("知道断了", `window.broke`, 4000); await back(`第 ${i} 次接回来`);
      times.push(Date.now() - from); await sleep(250);
      assert.equal(await phone.js(look), was, `第 ${i} 次断开以后`);
    }
    await stage("door?to=off"); await sleep(8000);
    assert.equal(await phone.js(look), was, "断着的时候");
    await phone.shot("断着八秒"); await stage("door?to=on"); await back("断 8 秒后接回来"); await sleep(500);
    assert.equal(await phone.js(look), was, "断 8 秒以后");
    assert.deepEqual(await phone.js(`window.seen`), [], "没出现过配对页、整页状态");
    await phone.press("发送", `document.querySelector("#chat .submit")`);
    await phone.until("发出去了", `!document.querySelector("#chat textarea").value && !document.querySelector("#chat .attachments button")`);
    const dir = path.join(keep, "home/pasted"), got = await waitFor("后台收到文件", async () => { for (const f of await readdir(dir)) if (f.includes("断线前挂上的") && sum(await readFile(path.join(dir, f))) === sum(data)) return f; });
    const threads = path.join(keep, "home/threads");
    await waitFor("消息带着附件进了对话", async () => { for (const f of await readdir(threads)) { const s = await readFile(path.join(threads, f), "utf8"); if (s.includes("断线前写了半句") && s.includes(got)) return true; } }, 10000);
    times.sort((a, b) => a - b);
    return `断 10 次，接回来中位 ${times[5]} 毫秒，最慢 ${times[9]} 毫秒；断 8 秒也没换页，附件发到了后台`;
  },
  async screen() {
    await joined(); await home();
    if (await phone.js(`document.getElementById("app").dataset.page === "1"`)) { await phone.press("回到对话", `document.querySelector("#sidebar button.talk")`); await sleep(500); }
    await phone.press("去画面页", `document.querySelector("#chat .thumb-btn, #chat [aria-label*='画面'], #chat canvas").closest("button")`);
    const veil = `(v => v.hidden ? "" : v.innerText.replace(/\\s+/g, " ").trim())(document.getElementById("veil"))`, menu = async () => { await phone.press("更多", `document.getElementById("btn-more")`); return phone.until("菜单里的电源", `[...document.querySelectorAll("#menu-power button")].map((x) => x.textContent.trim()).join()`); };
    await stage("screen?to=dark"); await phone.until("黑着", `${veil}.includes("点亮")`); assert(!(await phone.js(veil)).includes("解锁"));
    await phone.press("点亮", `document.querySelector("#veil button")`); await phone.until("亮了", `!/点亮|解锁/.test(${veil})`);
    assert.equal(await menu(), "锁屏,熄屏"); await phone.tap("锁屏", `document.getElementById("menu-power")`);
    await phone.until("锁上了", `${veil}.includes("解锁")`, 15000);
    await phone.shot("锁着");
    await stage("screen?to=asleep"); await sleep(600);
    await phone.press("解锁", `[...document.querySelectorAll("#veil button")].find((x) => x.textContent.includes("解锁") || x.textContent.includes("点亮"))`);
    if (await phone.js(`!document.querySelector("form.unlock")`)) { await sleep(1200); if (await phone.js(`!document.querySelector("form.unlock")`)) await phone.press("再点解锁", `[...document.querySelectorAll("#veil button")].find((x) => x.textContent.includes("解锁"))`); }
    const pass = async (v) => { await phone.press("密码框", `document.querySelector("form.unlock [type=password]")`); await phone.js(`document.querySelector("form.unlock [type=password]").select()`); await phone.type(v); await phone.press("解锁按钮", `document.querySelector("form.unlock [type=submit], form.unlock button:last-of-type")`); };
    await pass("wrong-one"); const why = await phone.until("说密码不对", `document.querySelector("form.unlock .why")?.textContent`, 15000);
    await phone.shot("密码不对"); await pass("demo");
    await phone.until("框自己收走", `!document.querySelector("form.unlock")`, 15000); await phone.until("画面上没有按钮了", `!/点亮|解锁/.test(${veil})`);
    assert(!log.includes("wrong-one"), "日志里没有密码");
    return `点亮、锁屏、解锁都对；输错说「${why}」`;
  },
  async crisp(link) {
    await joined(); await home();
    if (os.loadavg()[0] > 8) say(`一分钟负载 ${os.loadavg()[0].toFixed(1)}，高于 8，帧率和延迟会偏差`);
    const row = {}, bad = [];
    const eye = await tab(`http://127.0.0.1:${port + 1}/capture/index.html`, { w: 800, h: 600, before: `window.sharkCapture = { url: "ws://127.0.0.1:${port + 1}/capture", protocols: ["shark", "key.${"s".repeat(40)}"], sources: async () => [{ id: "1", name: "MacBook Pro", w: 1512, h: 982 }], stream: () => Promise.reject(new Error("none")) }; navigator.mediaDevices.getUserMedia({ video: true }).catch(() => {}); { const Peer = RTCPeerConnection; window.RTCPeerConnection = class extends Peer { constructor() { super(); window.pc = this; } }; }` });
    // 桌面界面的动画和手机页、采集页挤在一个显卡进程里，真机上不会这样
    await desk.send("Page.setWebLifecycleState", { state: "frozen" });
    await eye.until("采集页", `document.readyState === "complete"`);
    await phone.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${witness})()` });
    await phone.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    try { await crispOver(link, row, eye, (ok, what) => { if (!ok) bad.push(what); }); }
    catch (e) { bad.push(e.message); await phone.shot(`没过-${link}-当时`).catch(() => {}); console.log("  采集页", eye.errors, "助手", (await readFile(path.join(keep, "home/stage-feed/log"), "utf8").catch(() => "没起来")).split("\n").slice(-6), "手机收发", await phone.js(`JSON.stringify(meet.said.slice(-8).map(({ at, token, mac, ...m }) => m)).slice(0, 900)`), "点了", await phone.js(`JSON.stringify({ now: Math.round(performance.timeOrigin + performance.now()), relays: meet.said.filter((m) => m.t === "relay").map((m) => Math.round(performance.timeOrigin + m.at)), taps: meet.taps.slice(-4).map((t) => Math.round(performance.timeOrigin + t)), n: meet.taps.length, at: ((e) => e && [e.tagName, e.id, String(e.className).slice(0, 60)])(meet.pad && document.elementFromPoint(meet.pad.x, meet.pad.y)), pics: meet.pics.slice(-8).map((p) => [Math.round(performance.timeOrigin + p.at), p.w, p.dark ? 1 : 0]) })`)); }
    finally {
      await desk.send("Page.setWebLifecycleState", { state: "active" });
      await stage("scene?to=stop"); await phone.js(`localStorage.removeItem("meet-relay")`);
      await phone.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await eye.close(); await phone.send("Page.reload"); await sleep(400); await phone.until("回来", inside, 15000);
    }
    console.log(["", `| | ${link === "direct" ? "直连" : "强制中转"} |`, "|---|---|", ...Object.entries(row).map(([k, v]) => `| ${k} | ${v} |`), ""].join("\n"));
    assert.equal(bad.length, 0, bad.join("；"));
    return "上面各项都对";
  },
  async tray() {
    await joined(); await page("tray"); await desk.until("桌面的中转站", `!!document.querySelector("#tray .sheet")`);
    await openShelf();
    // 桌面停在中转站页时算看过，数字要在别的页才看得到
    await page("pair");
    await phone.press("粘贴框", `document.querySelector(".shelf .paste")`); await phone.type("会议改到三点半"); await phone.tap("放进中转站");
    await desk.until("左边栏出数字", `document.querySelector("#side .tray-n")?.textContent === "1"`);
    await page("tray");
    await desk.until("桌面不刷新就有那段字", trayRow("会议改到三点半"));
    assert(!(await desk.js(`document.querySelector("#side .tray-n")`)), "看过就没数字");
    // 三十兆，传到一半断线
    const big = randomBytes(30 * 1024 * 1024), file = path.join(tmp, "三十兆.bin"); await writeFile(file, big);
    await phone.pick([file], () => phone.tap("加文件"));
    const done = `document.querySelector(".shelf .sending progress")?.value ?? 0`;
    const half = await phone.until("传到三分之一", `(v => v > ${big.length / 3} && v)(${done})`, 40000);
    await stage("door?to=off"); await sleep(1200); const stopped = await phone.js(done); await stage("door?to=on");
    const low = await phone.until("接着传", `(v => v && v !== ${stopped} && v)(${done})`, 15000);
    assert(low >= half, `续传不是重来：断的时候 ${half}，接上以后 ${low}`);
    await phone.until("传完进了列表", shelfRow("三十兆.bin"), 40000);
    const from = await desk.until("桌面不刷新就有大文件", `(r => r && r.querySelector(".tr-from em").textContent)(${trayRow("三十兆.bin")})`);
    assert(from && from !== "这台电脑", "写着是手机放的");
    const stored = async (name) => { for (const d of await readdir(path.join(keep, "home/tray"), { withFileTypes: true })) if (d.isDirectory()) try { return sum(await readFile(path.join(keep, "home/tray", d.name, name))); } catch { /* 不是这一件 */ } };
    assert.equal(await stored("三十兆.bin"), sum(big), "电脑收到的和手机发的一样");
    await desk.shot("桌面中转站"); await phone.shot("手机中转站");
    // 桌面放
    await home();
    const back = randomBytes(3 * 1024 * 1024), out = path.join(tmp, "桌面放的.bin"); await writeFile(out, back);
    await desk.js(`window.picked = ${JSON.stringify([out])}`); await desk.tap("选文件"); await desk.until("桌面放好", trayRow("桌面放的.bin"));
    await side(); await phone.until("手机入口出数字", `document.querySelector("#sidebar .shelf-badge")?.textContent === "1"`);
    await desk.press("中转站页空处", `document.querySelector("#tray .tr-foot small")`);
    await desk.js(`{ const d = new DataTransfer(); d.setData("text/plain", "桌面贴的一段字"); document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); }`);
    await openShelf(); await phone.until("手机有桌面的字", shelfRow("桌面贴的一段字"));
    await phone.press("桌面放的文件", shelfRow("桌面放的.bin")); await phone.tap("存到手机");
    await waitFor("手机存下来", () => access(path.join(phone.down, "桌面放的.bin")).then(() => true), 15000); await sleep(300);
    assert.equal(sum(await readFile(path.join(phone.down, "桌面放的.bin"))), sum(back), "下载后哈希一致");
    await openShelf();
    // 两边各删一件
    await phone.press("那段字", shelfRow("会议改到三点半")); await phone.tap("删掉"); await desk.until("桌面跟着消失", `!${trayRow("会议改到三点半")}`);
    await desk.press("更多操作", `${trayRow("桌面放的.bin")}.querySelector('[data-pop="tray"]')`);
    await desk.press("删掉", `[...document.querySelectorAll("#pop [data-opt]")].find((x) => x.textContent.trim() === "删掉")`); await desk.press("确认删掉", `document.querySelector("dialog.confirm-box [data-confirm-do]")`);
    await phone.until("手机跟着消失", `!!document.querySelector(".shelf .paste") && !${shelfRow("桌面放的.bin")}`);
    return `30 MB 断在 ${(half / 1048576).toFixed(1)} MB，从 ${(low / 1048576).toFixed(1)} MB 接着传；两个方向哈希一致，来源「${from}」`;
  },
  async leave() {
    await joined(); await page("pair");
    await desk.press("断开", `document.querySelector('#pair [data-pair="stop"]')`);
    const title = await phone.until("手机停在说明页", `!document.getElementById("status-layer").hidden && document.getElementById("status-title").textContent`);
    await phone.shot("被断开"); await sleep(6000);
    assert.equal(await phone.js(`document.getElementById("app").dataset.phase`), "closed", "不自己重连"); assert(!(await desk.js(`!!${live}`)));
    await phone.press("重新连接", `document.getElementById("btn-status-action")`); await phone.until("自己点了才连回来", inside, 15000);
    await desk.until("桌面又连上", live);
    await desk.press("移除", `document.querySelector('#pair [data-pair="forget"]')`); await desk.press("确认移除", `document.querySelector("dialog.confirm-box [data-confirm-do]")`);
    await code();
    assert.equal(await phone.js(`getComputedStyle(document.getElementById("chat")).visibility`), "hidden", "不露后面的内容");
    await phone.shot("被移除");
    return `断开停在「${title}」，六秒没自己连；移除后回到配对码`;
  },
  async restart() {
    await joined(); await home();
    await phone.js(`window.seen = []`);
    const from = Date.now(); await stop(); await sleep(1500); await start(); const up = Date.now();
    await phone.until("自己接回来", inside, 40000);
    assert.deepEqual(await phone.js(`window.seen`), [], "没出现配对页、整页状态");
    await desk.until("桌面也接回来", `!!document.querySelector("#side .tray-in")`); await page("pair"); await desk.until("桌面显示已连上", live, 15000);
    return `后台停了 ${((up - from) / 1000).toFixed(1)} 秒，起来后 ${((Date.now() - up) / 1000).toFixed(1)} 秒两边都接上`;
  },
};

let bad = 0;
try {
  await start(); say("后台起来");
  // 外壳给采集页的开关，手机上收到一帧就放；假摄像头只为了让浏览器肯说编码器是谁
  chrome = await launchChrome(path.join(tmp, "chrome"), ["--force-fieldtrials=WebRTC-ForceSendPlayoutDelay/min_ms:0,max_ms:0/", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]); cdp = new CdpClient(chrome.wsUrl); await cdp.connect();
  desk = await tab(`${at}/`, { w: 1280, h: 860, before: shell }); await openPhone();
  await desk.until("桌面界面", `!!document.querySelector("#side .tray-in")`, 20000);
  for (const name of parts.length ? parts : all) {
    try { const [what, how] = name.split(":"); say(`PASS ${name}：${await tests[what](how)}`); }
    catch (e) {
      bad++; say(`FAIL ${name}：${e.message}`);
      if (name === "routes") continue;
      process.env.SHOTS ??= path.join(os.tmpdir(), "shoal-meet-shots");
      await phone.shot(`没过-${name}-手机`).catch(() => {}); await desk.shot(`没过-${name}-桌面`).catch(() => {}); console.log("  图在", process.env.SHOTS); console.log("  后台还在", !gone(hub), "最后几行", log.split("\n").filter((l) => !l.includes("#key=")).slice(-8));
      await stage("door?to=on").catch(() => {});
    }
  }
  const errors = [...desk.errors, ...phone.errors]; if (errors.length) { bad++; console.log("页面报错", [...new Set(errors)]); }
  const lines = log.split("\n").filter((l) => /\berror|TypeError|unhandled/i.test(l)); if (lines.length) console.log("后台日志", lines.slice(0, 8));
} catch (e) { bad++; say(`FAIL ${e.message}`); }
finally {
  cdp?.close(); chrome?.proc.kill("SIGTERM"); await stop(); await sleep(300);
  await rm(tmp, { recursive: true, force: true }).catch(() => {});
}
say(bad ? `没过 ${bad} 项` : "全过");
process.exit(bad ? 1 : 0);
