#!/usr/bin/env node
/**
 * 拍短片要用的真实界面：node site/tools/film/shoot.mjs desk|phone zh|en [放慢倍数]
 * 界面和演示后台一起放慢，逐帧截真像素（电脑 3840×2160，手机 1170×2532），一条长镜头拍完整件事。
 * 产出 系统临时目录 shoal-film/（要换地方设 SHOAL_TAKE）里的 {desk|phone}-{zh|en}/<毫秒>.jpg 和 meta.json（每个动作的时刻、光标和关键元素的位置）。
 */
import { spawn } from "node:child_process"; import { createServer } from "node:http"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import net from "node:net"; import { WebSocket } from "ws";
const ROOT = path.resolve(import.meta.dirname, "../../.."), [, , what = "desk", lang = "zh", slow = "8"] = process.argv, K = Number(slow), T0 = Date.now(), KEY = "s".repeat(40), desk = what === "desk";
const out = path.join(process.env.SHOAL_TAKE || path.join(os.tmpdir(), "shoal-film"), `${what}-${lang}`), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "shoal-take-")); fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const real = (n) => new Promise((r) => setTimeout(r, n)), nap = (n) => real(n * K), kids = [];
const free = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const stop = (code) => { for (const c of kids) try { process.kill(-c.pid, "SIGKILL"); } catch {} fs.rmSync(tmp, { recursive: true, force: true }); process.exit(code); };
process.on("SIGINT", () => stop(1)); process.on("SIGTERM", () => stop(1)); for (const k of ["unhandledRejection", "uncaughtException"]) process.on(k, (e) => { console.error(e); stop(1); });
let port = await free(), url;
if (desk) {
  if (lang === "en") port += 40; // 演示后台还要占下一个端口，两种语言一起拍时错开
  kids.push(spawn("npx", ["tsx", "tools/try/stage.ts", String(port), ...(lang === "en" ? ["--en"] : [])], { cwd: ROOT, detached: true, stdio: "ignore", env: { ...process.env, SHARK_HOME: tmp, SLOW: String(K), SLOW_T0: String(T0), NODE_OPTIONS: `--import ${path.join(import.meta.dirname, "slow.mjs")}` } }));
  url = `http://127.0.0.1:${port}/#key=${KEY}`;
} else {
  const root = path.join(ROOT, "phone/dist"); createServer((q, s) => { const f = path.join(root, path.normalize(new URL(q.url, "http://x").pathname).replace(/\/$/, "/index.html")); fs.readFile(f, (e, b) => e ? s.writeHead(404).end() : s.writeHead(200, { "content-type": { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" }[path.extname(f)] ?? "application/octet-stream" }).end(b)); }).listen(port, "127.0.0.1");
  url = `http://127.0.0.1:${port}/?demo&lang=${lang}`;
}
for (let i = 0; i < 200; i++) { try { await fetch(`http://127.0.0.1:${port}/`); break; } catch { await real(100); } }
const dbg = await free(), [w, h, dpr] = desk ? [1440, 810, 8 / 3] : [390, 844, 3];
kids.push(spawn(process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--no-first-run", "--mute-audio", "--hide-scrollbars", `--lang=${lang === "en" ? "en-US" : "zh-CN"}`, `--remote-debugging-port=${dbg}`, `--user-data-dir=${tmp}/c`, "about:blank"], { detached: true, stdio: "ignore" }));
let page; for (let i = 0; i < 100 && !page; i++) { try { page = (await (await fetch(`http://127.0.0.1:${dbg}/json`)).json()).find((x) => x.type === "page"); } catch { await real(150); } }
const ws = new WebSocket(page.webSocketDebuggerUrl, { maxPayload: 1e9 }), pend = new Map(); let id = 0; await new Promise((r) => ws.on("open", r));
ws.on("message", (m) => { const d = JSON.parse(m); pend.get(d.id)?.(d); pend.delete(d.id); });
const call = (method, params = {}) => new Promise((r, x) => { const i = ++id; pend.set(i, (d) => d.error ? x(new Error(`${method}: ${d.error.message}`)) : r(d.result)); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => { const r = await call("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "eval"); return r.result.value; };
const until = async (e, sec = 40) => { const end = Date.now() + sec * 1000 * K; while (Date.now() < end) { if (await ev(`!!(${e})`)) return true; await real(120); } console.error("没等到", e); return false; };
await call("Page.enable"); await call("Animation.enable"); await call("Animation.setPlaybackRate", { playbackRate: 1 / K });
await call("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: dpr, mobile: !desk });
await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
await call("Page.addScriptToEvaluateOnNewDocument", { source: `(()=>{const K=${K},T0=${T0},D=Date,n=D.now.bind(D),p=performance.now.bind(performance),st=setTimeout,si=setInterval,ra=requestAnimationFrame;const v=()=>T0+(n()-T0)/K;
window.Date=class extends D{constructor(...a){a.length?super(...a):super(v())}static now(){return Math.round(v())}};performance.now=()=>p()/K;window.requestAnimationFrame=f=>ra(t=>f(t/K));window.setTimeout=(f,d=0,...a)=>st(f,d*K,...a);window.setInterval=(f,d=0,...a)=>si(f,d*K,...a)})()` });
await call("Page.navigate", { url });

const log = [], mark = (name, more = {}) => { log.push({ name, at: at(), ...more }); console.log(name, at()); };
let zero = 0, on = false, frames = 0; const at = () => Math.round((Date.now() - zero) / K);
const loop = async () => { while (on) { const a = Date.now(), g = await call("Page.captureScreenshot", { format: "jpeg", quality: 92, optimizeForSpeed: true }); fs.writeFileSync(path.join(out, `${String(Math.round((a + 40 - zero) / K)).padStart(6, "0")}.jpg`), Buffer.from(g.data, "base64")); frames++; } };
const box = (sel) => ev(`(()=>{const e=${sel};if(!e)return null;const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(Math.round)})()`), q = (s) => `[...document.querySelectorAll(${JSON.stringify(s)})].find(e=>e.offsetParent!==null)`;
let mx = w * 0.62, my = h * 0.6; const trail = [];
const move = async (x, y, ms) => { const a = at(), x0 = mx, y0 = my; for (;;) { const k = Math.min(1, (at() - a) / ms), e = k < .5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2; mx = x0 + (x - x0) * e; my = y0 + (y - y0) * e - Math.sin(k * Math.PI) * 14; trail.push([at(), Math.round(mx * 10) / 10, Math.round(my * 10) / 10]); await call("Input.dispatchMouseEvent", { type: "mouseMoved", x: mx, y: my }); if (k === 1) return; await real(60); } };
const press = async (name) => { mark(name, { x: mx, y: my }); await call("Input.dispatchMouseEvent", { type: "mousePressed", x: mx, y: my, button: "left", clickCount: 1 }); await nap(70); await call("Input.dispatchMouseEvent", { type: "mouseReleased", x: mx, y: my, button: "left", clickCount: 1 }); };
const go = async (sel, ms, name) => { const b = await box(sel); if (!b) { console.error("没有", sel); return false; } await move(b[0] + b[2] / 2, b[1] + b[3] / 2, ms); await nap(180); await press(name); return true; };
const start = () => { zero = Date.now(); on = true; return loop(); };

if (desk) {
  const text = lang === "en" ? "Make the home page show a seven-day forecast" : "把首页改成能看七天的天气卡片";
  await until("document.querySelector('[data-act=project]') && document.querySelector('#text')"); await ev("([...document.querySelectorAll('[data-act=project]')][0].click(),1)"); await nap(1600);
  await ev("document.querySelector('#text').focus()"); const run = start(); mark("start", { dock: await box("document.querySelector('#dock')") }); await nap(700); mark("type");
  for (const c of text) { await call("Input.insertText", { text: c }); await nap(lang === "en" ? 52 : 135); } mark("typed"); await nap(250);
  await go("document.querySelector('#send')", 550, "send"); await nap(500);
  await until(q(".ask button[data-act=yes]")); await nap(300); mark("ask", { card: await box(q(".ask")), dock: await box("document.querySelector('#dock')") }); await nap(1500);
  await go(q(".ask button[data-act=yes]"), 900, "allow"); await nap(500);
  // 后面再有确认就直接点掉，短片只拍第一次
  const end = at() + 45000; while (at() < end && !await ev("/没做的：下雨|Not included: rain/.test(document.querySelector('main,#talk,body').innerText)")) { await ev(`${q(".ask button[data-act=yes]")}?.click()`); await nap(200); }
  await nap(1600);
  mark("done"); await nap(1200); const white = "document.documentElement.dataset.theme==='white'"; await go("document.querySelector('#side [data-act=theme]')", 900, "theme"); await nap(400);
  // 放慢以后按下和松开之间边栏可能刚好重画，这一下就落空：没变亮就抹掉记录再点
  for (let i = 0; i < 4 && !await ev(white); i++) { log.pop(); await press("theme"); await nap(400); } if (!await ev(white)) throw new Error("没有切到浅色"); await nap(2200); mark("end"); on = false; await run;
} else {
  await nap(1500); const run = start(); mark("start"); await nap(1400); const b = await box(`[...document.querySelectorAll("button")].find(e=>/允许一次|Allow once/.test(e.textContent)&&e.offsetParent!==null)`); mark("tap", { box: b });
  if (b) { await call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: b[0] + b[2] / 2, y: b[1] + b[3] / 2 }] }); await nap(80); await call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); }
  await nap(2200); mark("end"); on = false; await run;
}
fs.writeFileSync(path.join(out, "meta.json"), JSON.stringify({ w, h, dpr, frames, seconds: at() / 1000, log, trail }, null, 1)); console.log(what, lang, "帧", frames, "每秒", (frames / (at() / 1000)).toFixed(1)); stop(0);
