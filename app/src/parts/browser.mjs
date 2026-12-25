// 给界面检查用的一套：冻结的演示后台、临时编译的界面、一个无头浏览器。全在临时目录和随机端口上，用完收干净。
import { tsImport } from "tsx/esm/api";
import { build } from "esbuild";
import http from "node:http";
import net from "node:net";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { hire } = await tsImport("../../../hub/src/own", import.meta.url);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".woff2": "font/woff2" };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self'; font-src 'self'; connect-src 'self' ws://127.0.0.1:*; base-uri 'none'; form-action 'none'";
const taken = new Set();
const opens = (port) => new Promise((ok) => { const s = net.createServer().once("error", () => ok(false)).listen(port, "127.0.0.1", () => s.close(() => ok(true))); });
/** 演示后台要占相邻的两个端口。 */
const free = async () => {
  for (;;) {
    const port = 20000 + 2 * Math.floor(Math.random() * 12000);
    if (!taken.has(port) && taken.add(port) && await opens(port) && await opens(port + 1)) return port;
  }
};

/** base 是冻结的那份代码，它的后台没有新调用；old 看它自己那份旧界面，用来和改动前比。 */
const at0 = Date.now(), log = (s) => console.log(`${((Date.now() - at0) / 1000).toFixed(1)}s ${s}`);
export async function lab({ base = process.env.SHOAL_BASE || "/tmp/shoal-base", langs = ["zh"], old = false } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "shoal-look-")), kids = [], servers = [], out = path.join(dir, "dist");
  const close = async () => {
    for (const k of kids) k.kill("SIGTERM");
    for (const s of servers) { s.closeAllConnections(); s.close(); }
    await sleep(500);
    for (const k of kids) if (k.exitCode === null) k.kill("SIGKILL");
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  };
  // 被外面掐断时也要收走浏览器和后台，不然它们会一直留在用户的电脑上
  for (const sig of ["SIGTERM", "SIGINT"]) process.once(sig, () => void close().finally(() => process.exit(1)));
  try {
    const compile = async () => {
      if (old) return;
      await build({
        entryPoints: [path.join(app, "src/main.ts")], outdir: out, entryNames: "main", bundle: true, format: "iife", platform: "browser", target: ["chrome130"], legalComments: "none", logLevel: "warning",
        loader: { ".png": "dataurl", ".svg": "dataurl", ".webp": "file", ".woff2": "file" }, assetNames: "img/[name]", publicPath: "/",
      });
      await writeFile(path.join(out, "index.html"), await readFile(path.join(app, "index.html"), "utf8"));
    };
    const from = old ? path.join(base, "app/dist") : out;
    const stage = async (lang) => {
      const inner = await free(), home = await mkdtemp(path.join(dir, "home-"));
      const kid = hire(process.execPath, ["--import", "tsx", "tools/try/stage.ts", String(inner), ...(lang === "en" ? ["--en"] : [])], { cwd: base, env: { ...process.env, HOME: home, SHARK_HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
      kids.push(kid);
      await new Promise((ok, no) => {
        let err = "";
        kid.stdout.on("data", (b) => { if (String(b).includes("http://127.0.0.1")) ok(); });
        kid.stderr.on("data", (b) => { err = (err + b).slice(-800); });
        kid.once("exit", () => no(Error("演示后台没起来 " + err)));
      });
      const front = http.createServer(async (q, s) => {
        const url = new URL(q.url, "http://x");
        if (q.method === "GET" && !url.pathname.startsWith("/api") && !url.pathname.startsWith("/media")) {
          const file = path.join(from, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname));
          const data = file.startsWith(from) && await readFile(file).catch(() => undefined);
          if (data) return void s.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "content-security-policy": CSP }).end(data);
        }
        q.pipe(http.request({ port: inner, host: "127.0.0.1", path: q.url, method: q.method, headers: q.headers }, (r) => { s.writeHead(r.statusCode, r.headers); r.pipe(s); }).on("error", () => s.destroy()));
      });
      front.on("upgrade", (q, sock) => {
        const up = net.connect(inner, "127.0.0.1", () => {
          up.write(`GET ${q.url} HTTP/1.1\r\n${Object.entries(q.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
          sock.pipe(up).pipe(sock);
        });
        up.on("error", () => sock.destroy()); sock.on("error", () => up.destroy());
      });
      await new Promise((ok) => front.listen(0, "127.0.0.1", ok));
      servers.push(front);
      return [lang, front.address().port];
    };
    log("起演示后台、编界面");
    const [ports] = await Promise.all([Promise.all(langs.map(stage)), compile()]);
    const chrome = hire(process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--no-sandbox", "--no-first-run", "--hide-scrollbars", "--disable-background-networking", "--disable-component-update", "--remote-debugging-port=0", "--user-data-dir=" + path.join(dir, "chrome"), "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
    kids.push(chrome);
    log("开浏览器");
    const debug = await new Promise((ok, no) => {
      chrome.stderr.on("data", (b) => { const m = String(b).match(/127\.0\.0\.1:(\d+)\//); if (m) ok(m[1]); });
      chrome.once("exit", () => no(Error("Chrome 已退出")));
    });
    const tab = (await (await fetch(`http://127.0.0.1:${debug}/json/list`)).json()).find((x) => x.type === "page");
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((ok) => ws.once("open", ok));
    let id = 0; const wait = new Map(), errors = [];
    ws.on("message", (raw) => {
      const m = JSON.parse(raw);
      if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
      const w = wait.get(m.id); if (!w) return;
      wait.delete(m.id); m.error ? w[1](Error(m.error.message)) : w[0](m.result);
    });
    // 卡住的一步要说出是哪一步，不能让整轮检查陪着等
    const cdp = (method, params = {}) => new Promise((ok, no) => {
      const n = ++id, late = setTimeout(() => { wait.delete(n); no(Error(`${method} 15 秒没回应 ${String(params.expression ?? params.url ?? "").slice(0, 90)}`)); }, 15000);
      wait.set(n, [(v) => { clearTimeout(late); ok(v); }, (e) => { clearTimeout(late); no(e); }]); ws.send(JSON.stringify({ method, id: n, params }));
    });
    const js = async (code) => {
      const r = await cdp("Runtime.evaluate", { expression: code, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    await cdp("Page.enable"); await cdp("Runtime.enable");
    // 无头窗口没有焦点，「窗口在后面不算看过」那条会一直成立
    await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    // 演示用的外壳：只有界面要用的几个函数，全不动这台电脑
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "window.__asked=[];window.prompt=(...a)=>{__asked.push(['prompt',...a]);return null};window.confirm=(...a)=>{__asked.push(['confirm',...a]);return false};window.alert=(...a)=>{__asked.push(['alert',...a])};" });
    const until = async (code, ms = 8000) => { for (let n = 0; n < ms / 50; n++) { if (await js(code)) return true; await sleep(50); } throw Error("等不到 " + code); };
    const view = async ({ lang = langs[0], w = 1280, h = 800, theme = "light", demo = "", calm = false, scale = 1 } = {}) => {
      await cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: scale, mobile: false });
      await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: calm ? "reduce" : "no-preference" }] });
      const port = ports.find(([l]) => l === lang)[1];
      await cdp("Page.navigate", { url: `http://127.0.0.1:${port}/robots.txt` });
      await js(`localStorage.clear();localStorage.setItem("shark-theme-mode","${theme}")`);
      await cdp("Page.navigate", { url: `http://127.0.0.1:${port}/?demo${demo ? "=" + demo : ""}#key=${"s".repeat(40)}` });
      await until(`!!document.querySelector("#side .pname") && document.documentElement.lang === "${lang === "en" ? "en" : "zh-CN"}"`, 15000);
      // 深浅记在演示后台里，换一次就一直是它
      if (await js(`document.documentElement.dataset.theme !== "${theme === "light" ? "white" : "black"}"`)) { await js(`document.querySelector("#side [data-act=theme]").click()`); await sleep(300); }
      await sleep(900);
    };
    const page = async (name) => { await js(`document.querySelector('#side [data-act=page][data-id="${name}"]').click()`); await sleep(500); };
    const shot = async (file, clip) => { const { data } = await cdp("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 2 } } : {}) }); await writeFile(file, Buffer.from(data, "base64")); };
    const key = async (k, code = k === " " ? "Space" : k, text = { Enter: "\r", " ": " " }[k]) => { for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: k, code, ...(type === "keyDown" && text ? { text } : {}), windowsVirtualKeyCode: { Enter: 13, Tab: 9, Escape: 27, ArrowDown: 40, ArrowUp: 38, " ": 32, Backspace: 8 }[k] ?? 0 }); };
    return { log, cdp, js, until, view, page, shot, key, errors, sleep, close: async () => { ws.terminate(); await close(); } };
  } catch (e) { await close(); throw e; }
}
