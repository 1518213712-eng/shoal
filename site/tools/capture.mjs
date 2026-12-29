#!/usr/bin/env node
// 用法：
//   site/tools/capture.sh shots    # 28 张界面图
//   node site/tools/capture.mjs shots en black    # 只补拍电脑上的这一组 6 张
//   CHROME_PATH=/path/to/chrome node site/tools/capture.mjs shots
// 数据来自 tools/try/stage.ts 和 phone/dist，均为假账号、假引擎，不花额度。

import { readFile, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SHOTS = path.join(ROOT, "site/media/shots");
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
/** README 一次要载十来张，每张不超过这么大。 */
const MAX = 300_000;
/** 对话没停在最新那一段就点一下「回到最新」；还没到就是 true。 */
const LATEST = "(()=>{const b=document.querySelector('#jumpLatest');if(!b||b.hidden)return false;b.click();return true})()";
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
  const port = await freePort();
  const args = ["tsx", "tools/try/stage.ts", String(port)];
  if (lang === "en") args.push("--en");
  if (theme === "white") args.push("--white");
  // 主目录和临时目录都换成用完就删的：不读写这台电脑的真数据，画面里也不会带出用户名
  const home = await mkdtemp(path.join(tmpdir(), "shark-capture-home-"));
  const speed = path.join(home, "speed.mjs");
  await writeFile(speed, `const timer=global.setTimeout;global.setTimeout=(fn,d,...args)=>timer(fn,d===22?3:d===2600?600:d>650&&d<950&&d%1?1350:d,...args)`);
  const child = spawn(path.join(ROOT, "node_modules/.bin/tsx"), args.slice(1), { cwd: ROOT, detached: true, stdio: ["ignore","ignore","pipe"], env: { ...process.env, SHARK_HOME: home, HOME: home, TMPDIR: home, NODE_OPTIONS: `--import ${speed}` } });
  child.home = home;
  kids.add(child);
  let errors="";
  child.stderr.on("data",b=>errors+=b);
  try { await waitHttp(port,30000); } catch(e) {
    killGroup(child);
    console.error(errors.match(/(?:Error|TypeError|SyntaxError): [^\n]{1,160}/g)?.slice(-2));
    await rm(home,{force:true,recursive:true});
    throw e;
  }
  await fetch(`http://127.0.0.1:${port}/api/settings.set`, { method: "POST", headers: { "content-type": "application/json", "x-shark-key": KEY }, body: JSON.stringify({ water: "abyss" }) });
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
    "--headless=new", "--disable-background-networking","--disable-sync","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--no-first-run", "--no-sandbox", `--remote-debugging-port=${port}`,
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
  await tab.call("Page.addScriptToEvaluateOnNewDocument", { source: "try{localStorage.setItem('shark-opening','off')}catch{}" });
  await tab.call("Page.navigate", { url });
  await wait(1500);
  await tab.eval("document.fonts.ready.then(()=>1)");
  await tab.eval(`document.documentElement.style.scrollbarWidth="none";document.documentElement.classList.add("capture-clean");document.activeElement?.blur();(()=>{const s=document.createElement("style");s.textContent="#sample{display:none!important}*{scrollbar-width:none!important}::-webkit-scrollbar{display:none!important}*:focus{outline:none!important}";document.head.append(s)})()`);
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
  try { return await fn(stage.port); } finally { killGroup(stage.child); await wait(400); await rm(stage.child.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }).catch(() => {}); }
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
  if (file.endsWith("-en-black.png") || file.endsWith("-en-white.png")){
    const leaks=await tab.eval('Array.from(document.body.innerText.matchAll(/[一-龥]+/gu)).length');
    console.log(path.basename(file),"CJK",leaks);
  }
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
  for (let q=84;q>=40;q-=4) {
    await run("cwebp", ["-quiet", "-q", String(q), "-m", "5", input, "-o", output]);
    if ((await stat(output)).size <= MAX) return;
  }
  throw Error(output);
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
    await wait(450);
  }
}

async function takeDesktopShotSet(lang, theme, rawRoot) {
  await withStage(lang, theme, async (port) => {
    await withChrome({ width: 1440, height: 900, dpr: 2 }, async (tab) => {
      const url = `http://127.0.0.1:${port}/?demo#key=${KEY}`;
      // 在演示快照里使用额度耗尽时的同一组窗口数据。
      await tab.call("Page.addScriptToEvaluateOnNewDocument",{source:`
        const parse=JSON.parse;
        JSON.parse=function(...args){
          const v=parse(...args);
          const member=v?.state?.members?.find?.(x=>x.id==="gemini");
          if(member) member.wins=[{name:"5h",left:0,reset:Date.now()+8400000}];
          return v;
        }`});
      await navigate(tab, url, { width: 1440, height: 900, dpr: 2 });
      const prompt = lang === "en" ? "Show a seven-day forecast" : "把首页改成能看七天的天气卡片";
      await selectProjectAndSend(tab, prompt);
      await waitFor(tab, "document.body.innerText.includes('分好了') || document.body.innerText.includes('split')", 13_000);
      await wait(350);
      // 先保留当前任务的确认卡片，避免切到历史对话后待确认层被收起。
      if (!await waitFor(tab, ASK_VISIBLE, 120_000)) throw new Error(`${lang} ${theme} 没等到批准卡片`);
      await tab.eval("document.querySelector('.ask')?.scrollIntoView({block:'center', inline:'nearest'})");
      await wait(350);
      await capturePng(tab, path.join(rawRoot, `ask-${lang}-${theme}.png`));
      await dismissAsks(tab);
      // 点掉确认后活还在做，这时好几家同时在忙，正好拍全。
      // 电脑忙的时候它会停在上面，先回到最新那一段
      for (let i = 0; i < 6 && await tab.eval(LATEST); i++) await wait(250);
      await capturePng(tab, path.join(rawRoot, `team-${lang}-${theme}.png`));
      if (theme==="black" || process.argv[4]==="white") {
        await capturePng(tab, path.join(rawRoot, `wide-${lang}.png`));
        await tab.call("Emulation.setDeviceMetricsOverride",{width:940,height:1640,deviceScaleFactor:2,mobile:false});
        await wait(650);
        await capturePng(tab,path.join(rawRoot,`tall-${lang}.png`));
        await tab.call("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:2,mobile:false});
      }
      for (const page of ["table", "quota", "pair", "tray"]) {
        await tab.eval(`([...document.querySelectorAll('[data-act=page]')].find(e=>e.dataset.id==='${page}')?.click(),1)`);
        await tab.call("Emulation.setDeviceMetricsOverride",{width:1664,height:1040,deviceScaleFactor:2880/1664,mobile:false});
        await wait(800);
        if(page==="quota") {
          await tab.eval('document.querySelector(".q-tab[data-sub=gemini]")?.click()');
          await wait(750);
        }
        // 中转站的演示数据有一条只有中文（app/src/tray.ts），拍英文时换掉
        if (page === "tray" && lang === "en") await tab.eval(`(()=>{const w=document.createTreeWalker(document.querySelector("#tray"),4);while(w.nextNode())if(w.currentNode.data.includes("去机场路上要买的东西"))w.currentNode.data="Things to buy on the way to the airport"})()`);
        await capturePng(tab, path.join(rawRoot, `${{ pair: "connect", tray: "shelf" }[page] ?? page}-${lang}-${theme}.png`));
      }
    });
  });
}

async function takePhoneShots(lang, staticPort, rawRoot, themes) {
  await withChrome({ width: 390, height: 844, dpr: 3, mobile: true }, async (tab) => {
    // 手机网页的深浅跟着系统走，两种各拍一张
    for (const theme of themes) {
      await tab.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme === "black" ? "dark" : "light" }] });
      await navigate(tab, `http://127.0.0.1:${staticPort}/?demo&lang=${lang}&water=abyss`, { width: 390, height: 844, dpr: 3, mobile: true });
      const src=(await readFile(path.join(rawRoot,`team-${lang}-${theme}.png`))).toString("base64");
      console.log(await tab.eval(`(async()=>{
        const c=document.querySelector("canvas[data-wall]"),img=new Image();
        img.src="data:image/png;base64,${src}";await img.decode();
        c.width=img.width;c.height=img.height;c.getContext("2d").drawImage(img,0,0);
        document.dispatchEvent(new Event("screen"));return [document.querySelector("#app").dataset.page,c.getBoundingClientRect().width]
      })()`));
      await wait(950);
      await capturePng(tab, path.join(rawRoot, `phone-${lang}-${theme}.png`));
    }
  });
}

async function shots(only) {
  await mkdir(SHOTS, { recursive: true });
  await mkdir("dist/shots", { recursive: true });
  const rawRoot = await mkdtemp(path.join(tmpdir(), "shark-shot-raw-"));
  const phonePort = await freePort();
  const phoneServer = await startStatic(path.join(ROOT, "phone/dist"), phonePort);
  try {
    const themes=only.length?[only[1]]:["black","white"];
    for(const lang of only.length?[only[0]]:["zh","en"]){
      for(const theme of themes){
        console.log(lang,theme);
        await takeDesktopShotSet(lang,theme,rawRoot);
      }
      await takePhoneShots(lang,phonePort,rawRoot,themes);
      for(const theme of themes) for(const name of ["team","ask","table","quota","phone","connect","shelf"]){
        const key=`${name}-${lang}-${theme}`;
        await toWebp(path.join(rawRoot,key+".png"),path.join(SHOTS,key+".webp"));
      }
      if(themes.length) for(const frame of ["wide","tall"]){
        const file=frame+"-"+lang+".png";
        await writeFile("dist/shots/"+file,await readFile(path.join(rawRoot,file)));
      }
    }
  } finally {
    await new Promise((resolve) => phoneServer.close(resolve));
    await rm(rawRoot, { recursive: true, force: true });
  }
}

const [mode = "shots", ...only] = process.argv.slice(2);
if (mode === "shots" && (!only.length || (/^(zh|en)$/.test(only[0]) && /^(black|white)$/.test(only[1] ?? "")))) await shots(only);
else throw new Error("用法：node site/tools/capture.mjs shots [zh|en black|white]");
