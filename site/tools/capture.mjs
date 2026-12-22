#!/usr/bin/env node
// 用法：
//   node site/tools/capture.mjs shots    # 20 张界面图
//   CHROME_PATH=/path/to/chrome node site/tools/capture.mjs shots
// 数据来自 tools/try/stage.ts 和 phone/dist，均为假账号、假引擎，不花额度。

import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SHOTS = path.join(ROOT, "site/media/shots");
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const KEY = "s".repeat(40);
const ASK_VISIBLE = "(()=>{const e=document.querySelector('.ask');return !!e && e.getBoundingClientRect().width>0 && e.getBoundingClientRect().height>0})()";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function waitHttp(port, timeout = 20_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`);
      if (response.ok) return;
    } catch {}
    await wait(120);
  }
  throw new Error(`端口 ${port} 未启动`);
}

const kids = new Set();
// 中途被停掉时也要把浏览器和演示后台带走，不然会一直占着处理器。
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { for (const child of kids) killGroup(child); process.exit(1); });

function killGroup(child) {
  if (!child?.pid) return;
  kids.delete(child);
  try { process.kill(-child.pid, "SIGTERM"); } catch { try { child.kill("SIGTERM"); } catch {} }
}

async function startStage(lang, theme) {
  // 演示后台还要占下一个端口，两种语言一起拍时错开，不然会串到对方那里
  const port = await freePort() + (lang === "en" ? 40 : 0);
  const args = ["tsx", "tools/try/stage.ts", String(port)];
  if (lang === "en") args.push("--en");
  if (theme === "white") args.push("--white");
  const child = spawn("npx", args, { cwd: ROOT, detached: true, stdio: "ignore" });
  kids.add(child);
  await waitHttp(port);
  return { port, child };
}

async function startStatic(root, port) {
  const rootPath = path.resolve(root);
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const relative = path.normalize(decodeURIComponent(url.pathname)).replace(/^[/\\]+/, "");
    const file = path.resolve(rootPath, relative || "index.html");
    if (!file.startsWith(rootPath + path.sep)) { response.writeHead(403).end(); return; }
    try {
      const ext = path.extname(file);
      const type = ext === ".html" ? "text/html; charset=utf-8" : ext === ".js" ? "text/javascript" : ext === ".css" ? "text/css" : ext === ".webp" ? "image/webp" : "image/png";
      response.writeHead(200, { "content-type": type, "cache-control": "no-store" });
      const stream = createReadStream(file);
      stream.on("error", () => { if (!response.headersSent) response.writeHead(404).end(); else response.destroy(); });
      stream.pipe(response);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve));
  return server;
}

class Tab {
  constructor(ws) {
    this.ws = ws;
    this.next = 0;
    this.pending = new Map();
    this.handlers = new Set();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.method) for (const handler of this.handlers) handler(message);
      const done = this.pending.get(message.id);
      if (done) { this.pending.delete(message.id); done(message.result ?? message.error); }
    };
  }
  call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      this.pending.set(id, (value) => value?.code ? reject(new Error(value.message ?? value.code)) : resolve(value));
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const result = await this.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result?.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "Runtime.evaluate 失败");
    return result?.result?.value;
  }
  on(handler) { this.handlers.add(handler); return () => this.handlers.delete(handler); }
  async close() { try { await this.call("Browser.close"); } catch {} }
}

async function openTab({ width, height, dpr, mobile = false, port, profile }) {
  const child = spawn(CHROME, [
    "--headless=new", "--no-first-run", "--no-sandbox", `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`, `--window-size=${width},${height}`, "about:blank",
  ], { stdio: "ignore", detached: true });
  kids.add(child);
  let tabs;
  for (let i = 0; i < 120; i++) {
    try { tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch { await wait(100); }
  }
  const page = tabs?.find((item) => item.type === "page");
  if (!page) { killGroup(child); throw new Error("Chrome 没有打开页面"); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const tab = new Tab(ws);
  await tab.call("Page.enable");
  await tab.call("Runtime.enable");
  await tab.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile });
  return { tab, child };
}

async function navigate(tab, url, { width, height, dpr, mobile = false }) {
  await tab.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile });
  await tab.call("Page.navigate", { url });
  await wait(1500);
  await tab.eval(`document.documentElement.style.scrollbarWidth="none";document.documentElement.classList.add("capture-clean");document.activeElement?.blur();(()=>{const s=document.createElement("style");s.textContent="*{scrollbar-width:none!important}::-webkit-scrollbar{display:none!important}*:focus{outline:none!important}";document.head.append(s)})()`);
}

async function withChrome(options, fn) {
  const port = await freePort();
  const profile = await mkdtemp(path.join(tmpdir(), "shark-capture-chrome-"));
  const opened = await openTab({ ...options, port, profile });
  try { return await fn(opened.tab); } finally {
    await opened.tab.close();
    killGroup(opened.child);
    await wait(350);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }).catch(() => {});
  }
}

async function withStage(lang, theme, fn) {
  const stage = await startStage(lang, theme);
  try { return await fn(stage.port); } finally { killGroup(stage.child); }
}

async function waitFor(tab, expression, timeout = 20_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (await tab.eval(expression)) return true;
    await wait(120);
  }
  return false;
}

async function capturePng(tab, file) {
  await tab.eval("document.activeElement?.blur();");
  const shot = await tab.call("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false });
  await writeFile(file, Buffer.from(shot.data, "base64"));
}

async function run(command, args) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: ROOT, stdio: "ignore" });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`${command} 退出 ${code}`)));
  });
}

async function toWebp(input, output) {
  await run("cwebp", ["-quiet", "-q", "80", "-m", "6", input, "-o", output]);
}

async function selectProjectAndSend(tab, text) {
  await waitFor(tab, "document.querySelector('[data-act=project]')");
  await tab.eval("([...document.querySelectorAll('[data-act=project]')].find(e=>e.textContent.trim())?.click(),1)");
  await wait(300);
  await tab.eval("document.querySelector('#text').focus();document.querySelector('#text').value='' ");
  await tab.call("Input.insertText", { text });
  await wait(240);
  await tab.eval("document.querySelector('#send')?.click()");
}

async function dismissAsks(tab) {
  for (let i = 0; i < 4; i++) {
    if (!await tab.eval(ASK_VISIBLE)) return;
    await tab.eval("document.querySelector('.ask .rows button[data-act=yes]')?.click()");
    await wait(900);
  }
}

async function takeDesktopShotSet(lang, theme, rawRoot) {
  await withStage(lang, theme, async (port) => {
    await withChrome({ width: 1440, height: 900, dpr: 2 }, async (tab) => {
      const url = `http://127.0.0.1:${port}/#key=${KEY}`;
      await navigate(tab, url, { width: 1440, height: 900, dpr: 2 });
      const prompt = lang === "en" ? "Make the home page show a seven-day forecast" : "把首页改成能看七天的天气卡片";
      await selectProjectAndSend(tab, prompt);
      await waitFor(tab, "document.body.innerText.includes('分好了') || document.body.innerText.includes('split')", 13_000);
      await wait(350);
      // 先保留当前任务的确认卡片，避免切到历史对话后待确认层被收起。
      await waitFor(tab, ASK_VISIBLE, 35_000);
      await tab.eval("document.querySelector('.ask')?.scrollIntoView({block:'center', inline:'nearest'})");
      await wait(350);
      await capturePng(tab, path.join(rawRoot, `ask-${lang}-${theme}.png`));
      await dismissAsks(tab);
      // 点掉确认后活还在做，这时好几家同时在忙，正好拍全。
      await wait(900);
      await capturePng(tab, path.join(rawRoot, `team-${lang}-${theme}.png`));
      for (const page of ["table", "quota"]) {
        await tab.eval(`([...document.querySelectorAll('[data-act=page]')].find(e=>e.dataset.id==='${page}')?.click(),1)`);
        await wait(1100);
        await capturePng(tab, path.join(rawRoot, `${page}-${lang}-${theme}.png`));
      }
    });
  });
}

async function takePhoneShots(lang, staticPort, rawRoot) {
  await withChrome({ width: 390, height: 844, dpr: 3, mobile: true }, async (tab) => {
    await navigate(tab, `http://127.0.0.1:${staticPort}/?demo&lang=${lang}`, { width: 390, height: 844, dpr: 3, mobile: true });
    await wait(1200);
    const file = path.join(rawRoot, `phone-${lang}-black.png`);
    await capturePng(tab, file);
    await writeFile(path.join(rawRoot, `phone-${lang}-white.png`), await readFile(file));
  });
}

async function shots() {
  await mkdir(SHOTS, { recursive: true });
  const rawRoot = await mkdtemp(path.join(tmpdir(), "shark-shot-raw-"));
  const phonePort = await freePort();
  const phoneServer = await startStatic(path.join(ROOT, "phone/dist"), phonePort);
  try {
    await Promise.all(["zh", "en"].map(async (lang) => { for (const theme of ["black", "white"]) await takeDesktopShotSet(lang, theme, rawRoot); }));
    for (const lang of ["zh", "en"]) await takePhoneShots(lang, phonePort, rawRoot);
    for (const name of ["team", "ask", "table", "quota", "phone"]) await Promise.all(["zh-black", "zh-white", "en-black", "en-white"].map((k) => toWebp(path.join(rawRoot, `${name}-${k}.png`), path.join(SHOTS, `${name}-${k}.webp`))));
  } finally {
    await new Promise((resolve) => phoneServer.close(resolve));
    await rm(rawRoot, { recursive: true, force: true });
  }
}

const mode = process.argv[2] ?? "shots";
if (mode === "shots") await shots();
else throw new Error("用法：node site/tools/capture.mjs shots");
