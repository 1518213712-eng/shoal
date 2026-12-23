// 截图和量数：开一个无头 Chrome，照步骤点一遍，存图、读值。只连本机预览，不读真实配置。
// node tools/try/shot.mjs --url <网址> --size 1440x900 [--mobile] [--theme dark|light] [--scale 2] [--reduce]
//   --do click:<选择器> --do key:Escape --do wait:600 --do eval:<表达式> --do shot:<文件.png> --do frames:<目录>:<张数>:<间隔毫秒>
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";

const args = process.argv.slice(2), one = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args[i + 1]; }, has = (n) => args.includes(`--${n}`);
const steps = args.flatMap((a, i) => (a === "--do" ? [args[i + 1]] : []));
const url = one("url"), [width, height] = one("size", "1440x900").split("x").map(Number), scale = Number(one("scale", "1")), theme = one("theme", "dark");
if (!url) throw new Error("要有 --url");
const LIMIT = Number(one("limit", "45"));

const temp = await mkdtemp(path.join(tmpdir(), "shoal-shot-"));
const chrome = spawn(process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--no-sandbox", "--hide-scrollbars", "--mute-audio", "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${temp}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const done = async (code) => { chrome.kill("SIGTERM"); await sleep(150); await rm(temp, { recursive: true, force: true }).catch(() => {}); process.exit(code); };
let at = "启动 Chrome"; const timer = setTimeout(() => { console.error(`超过 ${LIMIT} 秒，停在：${at}`); void done(1); }, LIMIT * 1000);
try {
  const port = await new Promise((ok, no) => { let log = ""; chrome.stderr.on("data", (x) => { log += x; const m = log.match(/ws:\/\/127\.0\.0\.1:(\d+)\//); if (m) ok(m[1]); }); chrome.once("exit", () => no(new Error("Chrome 没起来：" + log.slice(-400)))); });
  at = "连上页面"; let page; for (let i = 0; i < 60 && !page; i++) { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === "page"); if (!page) await sleep(50); }
  const ws = new WebSocket(page.webSocketDebuggerUrl, { maxPayload: 1 << 28 }); await new Promise((ok, no) => { ws.once("open", ok); ws.once("error", no); });
  let seq = 0; const waits = new Map();
  ws.on("message", (raw) => {
    const m = JSON.parse(String(raw));
    if (m.method === "Runtime.exceptionThrown") console.log("页面报错", m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type)) console.log(m.params.type, m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 400));
    const w = waits.get(m.id); if (!w) return; waits.delete(m.id); m.error ? w.no(new Error(m.error.message)) : w.ok(m.result);
  });
  const cdp = (method, params = {}) => new Promise((ok, no) => { const id = ++seq; waits.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params })); });
  const read = async (expression) => { const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result?.value; };
  const shot = async (file) => { const r = await cdp("Page.captureScreenshot", { format: file.endsWith(".jpg") ? "jpeg" : "png", ...(file.endsWith(".jpg") ? { quality: 82 } : {}) }); await mkdir(path.dirname(path.resolve(file)), { recursive: true }); await writeFile(file, Buffer.from(r.data, "base64")); };
  at = "打开网址"; await cdp("Runtime.enable"); await cdp("Page.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: has("mobile") });
  if (has("mobile")) await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }, ...(has("reduce") ? [{ name: "prefers-reduced-motion", value: "reduce" }] : [])] });
  await cdp("Page.navigate", { url });
  for (const s of steps) {
    at = s;
    const i = s.indexOf(":"), k = i < 0 ? s : s.slice(0, i), v = i < 0 ? "" : s.slice(i + 1);
    if (k === "wait") await sleep(Number(v));
    else if (k === "shot") await shot(v);
    else if (k === "eval") { const r = await read(v); if (r !== undefined) console.log(typeof r === "string" ? r : JSON.stringify(r)); }
    else if (k === "key") { for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: v, code: v, windowsVirtualKeyCode: { Escape: 27, Enter: 13, Tab: 9, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35 }[v] ?? v.toUpperCase().charCodeAt(0) }); }
    else if (k === "type") await cdp("Input.insertText", { text: v });
    else if (k === "click" || k === "drag") {
      // drag:<选择器>|<横向比例 0–1>，从中间按下拖过去
      const [sel, to] = k === "drag" ? v.split("|") : [v];
      const b = await read(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
      if (!b) throw new Error(`页面上没有 ${sel}`);
      const y = b.y + b.h / 2, x = b.x + b.w / 2, m = (type, at, more = {}) => cdp("Input.dispatchMouseEvent", { type, x: at, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...more });
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); await m("mousePressed", x);
      if (to) for (let n = 1; n <= 8; n++) await m("mouseMoved", x + (b.x + b.w * Number(to) - x) * (n / 8));
      await m("mouseReleased", to ? b.x + b.w * Number(to) : x);
    } else if (k === "frames") {
      const [dir, n, gap] = v.split(":"); for (let j = 0; j < Number(n); j++) { await shot(path.join(dir, String(j).padStart(3, "0") + ".jpg")); await sleep(Number(gap)); }
    } else throw new Error(`不认识的步骤 ${s}`);
  }
  clearTimeout(timer); await done(0);
} catch (e) { console.error(e instanceof Error ? e.message : e); await done(1); }
