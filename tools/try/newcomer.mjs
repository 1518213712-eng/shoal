// 无头新用户试跑。只通过浏览器操作公开界面，不读取真实配置，也不连接真实服务商。
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";

const root = path.resolve(import.meta.dirname, "../..");
const out = path.resolve(process.argv[2] && !process.argv[2].startsWith("-") ? process.argv[2] : path.join(tmpdir(), "shark-newcomer"));
const chromePath = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const port = 4900 + Math.floor(Math.random() * 300);
const stagePort = port - 1;
const key = "s".repeat(40);
const temp = await mkdtemp(path.join(tmpdir(), "shark-newcomer-"));
const project = path.join(temp, "first-project");
await mkdir(project, { recursive: true });
await mkdir(out, { recursive: true });

const stage = spawn("npx", ["tsx", "tools/try/stage.ts", String(stagePort), "--fresh"], { cwd: root, env: { ...process.env, SHARK_HOME: path.join(temp, "home") }, stdio: ["ignore", "pipe", "pipe"] });
let stageLog = "";
stage.stdout.on("data", (x) => { stageLog += String(x); });
stage.stderr.on("data", (x) => { stageLog += String(x); });
const stop = async () => { stage.kill("SIGTERM"); chrome?.kill("SIGTERM"); await sleep(120); await rm(temp, { recursive: true, force: true }); };
process.on("exit", () => { stage.kill("SIGTERM"); chrome?.kill("SIGTERM"); });

let chrome;
const waitFor = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const x = await fn(); if (x) return x; } catch { /* 服务尚未起来 */ } await sleep(100); }
  throw new Error("等待超时");
};
const backend = `http://127.0.0.1:${stagePort}`;
await waitFor(async () => (await fetch(`${backend}/`)).ok, 20000);

const chromePort = stagePort + 2;
chrome = spawn(chromePath, ["--headless=new", "--disable-gpu", "--no-sandbox", `--remote-debugging-port=${chromePort}`, `--user-data-dir=${path.join(temp, "chrome")}`, "about:blank"], { stdio: "ignore" });
const version = await waitFor(async () => { const r = await fetch(`http://127.0.0.1:${chromePort}/json/version`); return r.ok ? r.json() : undefined; }, 15000);
const target = await waitFor(async () => { const r = await fetch(`http://127.0.0.1:${chromePort}/json/list`); const a = await r.json(); return a.find((x) => x.type === "page"); }, 5000);
const ws = new WebSocket(target.webSocketDebuggerUrl || version.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
let seq = 0;
const pending = new Map();
ws.on("message", (raw) => { const m = JSON.parse(String(raw)); const p = pending.get(m.id); if (!p) return; pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); });
const cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
const pressEscape = async () => { await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); };
const evaluate = async (expression, awaitPromise = true) => (await cdp("Runtime.evaluate", { expression, awaitPromise, returnByValue: true })).result?.value;
const waitLocation = async (p) => waitFor(async () => String(await evaluate("location.port")) === String(p), 10000);
const setViewport = (width, height) => cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
const waitText = async (needle, ms = 12000) => {
  try { return await waitFor(async () => String(await evaluate("document.body?.innerText || \"\"" )).includes(needle), ms); }
  catch (e) {
    const body = String(await evaluate("document.body?.innerText || \"\"" )).replace(/\s+/g, " ").slice(0, 800);
    const buttons = String(await evaluate("[...document.querySelectorAll('button')].map(x => (x.innerText || '').trim()).filter(Boolean).join(' | ')" )).slice(0, 500);
    throw new Error(`${e instanceof Error ? e.message : String(e)}，等待「${needle}」，当前页面：${body}，按钮：${buttons}`);
  }
};
const waitStep = async (title, ms = 12000) => waitFor(async () => Boolean(await evaluate(`document.querySelector('.welcome-step h1')?.textContent?.includes(${JSON.stringify(title)})`)), ms);
const click = async (needle) => {
  const q = JSON.stringify(needle);
  const ok = await evaluate(`(() => { const n=${q}; const e=[...document.querySelectorAll('button,[role=button],a,label')].find(x => (x.innerText||x.textContent||'').trim().includes(n)); if (!e) return false; e.click(); return true })()`);
  if (!ok) throw new Error(`找不到按钮：${needle}`);
};
const clickIn = async (parentText, childText) => {
  const p = JSON.stringify(parentText), c = JSON.stringify(childText);
  const result = await evaluate(`(() => { const p=${p}, c=${c}; const row=[...document.querySelectorAll('.welcome-account,article,li,section,div')].find(x => (x.innerText||'').trim().startsWith(p) && [...x.querySelectorAll('button')].some(b => (b.innerText||'').includes(c))); const b=row && [...row.querySelectorAll('button')].find(x => (x.innerText||'').includes(c)); if(!b)return {ok:false};b.click();return {ok:true,id:b.dataset.id,row:(row.innerText||'').slice(0,180)} })()`);
  if (!result?.ok) {
    const rows = await evaluate(`JSON.stringify([...document.querySelectorAll('.welcome-account')].map(x => ({text:(x.innerText||'').slice(0,220),buttons:[...x.querySelectorAll('button')].map(b=>b.innerText)})))`);
    throw new Error(`找不到 ${parentText} / ${childText}，账号行=${rows}`);
  }
};
const waitIn = async (parentText, childText, ms = 12000) => waitFor(async () => Boolean(await evaluate(`(() => { const p=${JSON.stringify(parentText)}, c=${JSON.stringify(childText)}; const row=[...document.querySelectorAll('.welcome-account')].find(x => (x.innerText||'').trim().startsWith(p)); return !!row && ([...row.querySelectorAll('button')].some(b => (b.innerText||'').includes(c)) || [...row.querySelectorAll('small')].some(x => (x.innerText||'').trim() === c)); })()`)), ms);
const fill = async (value) => {
  const v = JSON.stringify(value);
  const ok = await evaluate(`(() => { const e=document.querySelector('#welcome input:not([type=hidden]),#welcome textarea') || document.querySelector('textarea,input:not([type=hidden])'); if(!e)return false; e.focus(); const setter=Object.getOwnPropertyDescriptor(e.constructor.prototype,'value')?.set; setter?.call(e,${v}); e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return true })()`);
  if (!ok) throw new Error("找不到输入框");
};
const fillField = async (needle, value) => {
  const n = JSON.stringify(needle), v = JSON.stringify(value);
  const ok = await evaluate(`(() => { const e=[...document.querySelectorAll('input,textarea')].find(x => (x.placeholder||x.getAttribute('aria-label')||'').includes(${n})); if(!e)return false; e.focus(); const setter=Object.getOwnPropertyDescriptor(e.constructor.prototype,'value')?.set; setter?.call(e,${v}); e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return true })()`);
  if (!ok) throw new Error(`找不到输入字段：${needle}`);
};
const shot = async (name) => { const r = await cdp("Page.captureScreenshot", { format: "png" }); await writeFile(path.join(out, `${name}.png`), Buffer.from(r.data, "base64")); };
const assertRects = async (selector, label) => {
  const result = await evaluate(`(() => { const w=innerWidth,h=innerHeight; return [...document.querySelectorAll(${JSON.stringify(selector)})].map(e=>{const r=e.getBoundingClientRect();return {text:(e.innerText||'').trim().slice(0,80),top:r.top,bottom:r.bottom,left:r.left,right:r.right,visible:r.width>0&&r.height>0&&r.bottom>0&&r.top<h}}) })()`);
  const width = Number(await evaluate("innerWidth")), height = Number(await evaluate("innerHeight"));
  if (!Array.isArray(result) || !result.length || result.some(x => !x.visible || x.top < -1 || x.bottom > height + 1 || x.left < -1 || x.right > width + 1)) throw new Error(`${label} 不在视口内（${width}×${height}）：${JSON.stringify(result)}`);
  return result;
};
const assertActionBar = async () => { await assertRects(".welcome-actions", "引导底部操作栏"); };
const assertTankClear = async (label) => {
  const result = await evaluate(`(() => {
    const tank = document.querySelector('.welcome-sea')?.getBoundingClientRect();
    if (!tank || tank.width <= 0 || tank.height <= 0) return { ok: true };
    const boxes = [...document.querySelectorAll('.welcome-step h1,.welcome-step p,.welcome-step li,.welcome-step button')]
      .map(e => { if (e.matches('button')) return e.getBoundingClientRect(); const range = document.createRange(); range.selectNodeContents(e); return range.getBoundingClientRect(); })
      .filter(r => r.width > 0 && r.height > 0)
      .filter(r => r.right > tank.left && r.left < tank.right && r.bottom > tank.top && r.top < tank.bottom);
    return { ok: boxes.length === 0, boxes: boxes.map(r => ({ top:r.top, bottom:r.bottom, left:r.left, right:r.right })) };
  })()`);
  if (!result?.ok) throw new Error(`${label} 鲨鱼画布与文字或按钮相交：${JSON.stringify(result.boxes)}`);
};
const go = async () => { await cdp("Page.navigate", { url: `${backend}/#key=${key}` }); await waitLocation(stagePort); await waitText("群游", 15000); await sleep(300); };
const branch = async (name, action) => {
  const p = 5200 + Math.floor(Math.random() * 100), dir = await mkdtemp(path.join(tmpdir(), `shark-branch-${name}-`));
  const child = spawn("npx", ["tsx", "tools/try/stage.ts", String(p), "--fresh"], { cwd: root, env: { ...process.env, SHARK_HOME: path.join(dir, "home") }, stdio: "ignore" });
  try {
    const url = `http://127.0.0.1:${p}`;
    await waitFor(async () => (await fetch(`${url}/`)).ok, 18000);
    await cdp("Page.navigate", { url: `${url}/#key=${key}` }); await waitLocation(p); await waitStep("让多家", 12000);
    await action(); await shot(`branch-${name}`);
  } finally { child.kill("SIGTERM"); await rm(dir, { recursive: true, force: true }); }
};

try {
  await cdp("Page.enable");
  // 真应用里选文件夹走系统的选择框，这里给一个假的外壳，直接交回试跑的文件夹。
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `window.shark = { pickFolder: async () => ({ path: ${JSON.stringify(project)}, name: "first-project" }), pickFiles: async () => [], theme() {}, onGo() {}, notify() {}, open() {} };` });
  // 三条恢复支线各用独立 fresh 后台，防止互相污染主流程状态。
  await branch("api-key", async () => {
    await click("开始设置"); await waitStep("连接 AI"); await click("API 密钥"); await shot("branch-api-tab"); await click("添加 API"); await waitFor(async () => Boolean(await evaluate("document.querySelector('#settings [data-form=api]')")), 5000);
    await fillField("地址", "https://api.example.test/v1"); await fillField("sk-", "demo-key"); await click("连接"); await waitFor(async () => Boolean(await evaluate("document.querySelector('#welcome') && !document.querySelector('#welcome').hidden && document.querySelector('#welcome .welcome-list')")), 7000); await waitStep("连接 AI");
    // 什么命令行都没装：接口收下了，但要写明缺什么，也还不能继续。
    if (!String(await evaluate("document.querySelector('#welcome .welcome-list')?.innerText")).includes("请先安装") || !(await evaluate("document.querySelector('[data-welcome-action=next]').disabled"))) throw new Error("缺命令行的 API 没有说明原因");
    await sleep(3000);
  });
  await branch("skip", async () => {
    await setViewport(1440, 900); await click("开始设置"); await waitStep("连接 AI"); await assertActionBar(); await click("稍后设置"); await waitText("任务无法执行", 5000);
    await assertRects(".onboard-todo li", "跳过后的首页清单");
    const ids = await evaluate("[...document.querySelectorAll('.onboard-todo [data-id]')].map(x=>x.dataset.id)");
    if (!Array.isArray(ids) || !["connect", "project", "task", "phone"].every(x => ids.includes(x))) throw new Error(`首页清单缺少项目：${ids}`);
    await evaluate("document.querySelector('.onboard-todo [data-id=connect]').click()"); await waitStep("连接 AI"); await click("稍后设置");
    await evaluate("document.querySelector('.onboard-todo [data-id=project]').click()"); await waitFor(async () => Boolean(await evaluate("document.querySelector('#pop[data-key=newp]')")), 3000); await pressEscape();
    await evaluate("document.querySelector('.onboard-todo [data-id=task]').click()");
    await evaluate("document.querySelector('.onboard-todo [data-id=phone]').click()"); await waitFor(async () => Boolean(await evaluate("document.querySelector('#pair:not([hidden])')")), 3000);
    await evaluate("document.querySelector('[data-act=page][data-id=pair]')?.click()"); await waitFor(async () => Boolean(await evaluate("document.querySelector('#pair[hidden]')")), 3000);
  });
  await branch("refresh", async () => { await click("开始设置"); await waitStep("连接 AI"); await cdp("Page.reload", { ignoreCache: true }); await waitStep("连接 AI"); });
  await go();
  await setViewport(1440, 900); await shot("01-start-wide");
  await assertTankClear("1440×900");
  await setViewport(1080, 760); await shot("01-start-medium"); await assertTankClear("1080×760");
  await setViewport(1000, 700); await shot("01-start-small"); await assertActionBar(); await assertTankClear("1000×700");
  const startButton = await evaluate("(() => { const b=[...document.querySelectorAll('#welcome button')].find(x=>(x.innerText||'').includes('开始设置')); if(!b)return null; const s=getComputedStyle(b); return {disabled:b.disabled,background:s.backgroundColor,color:s.color,opacity:s.opacity} })()"); if (!startButton || startButton.disabled || startButton.opacity === "0") throw new Error(`开始设置不可用：${JSON.stringify(startButton)}`);
  await evaluate("window.dispatchEvent(new CustomEvent('shoal-theme',{detail:'light'}))"); await sleep(900); await shot("01-start-white");
  await click("English"); await waitText("Start setup"); await shot("01-start-en");
  await click("中文"); await waitText("开始设置"); await evaluate("window.dispatchEvent(new CustomEvent('shoal-theme',{detail:'dark'}))"); await sleep(900); await shot("01-start");
  await waitText("开始设置");
  await click("开始设置"); await waitStep("连接 AI"); await assertActionBar(); await shot("02-connect");
  // Codex 首次安装由 fresh 后台故意失败，第二次点击重试后继续登录。
  await clickIn("Codex", "安装"); await waitIn("Codex", "重试", 6000); await shot("03-install-failed");
  await sleep(1200); await clickIn("Codex", "重试");
  try { await waitIn("Codex", "登录", 12000); } catch { await clickIn("Codex", "重试"); await waitIn("Codex", "登录", 12000); }
  await clickIn("Codex", "登录"); await waitIn("Codex", "已连接", 10000); await sleep(3500); await shot("04-connected");
  await click("继续"); await waitStep("选择项目"); await assertActionBar(); await shot("05-project");
  await click("选择文件夹"); await waitText("first-project"); await shot("05-project-picked"); await click("继续"); await waitStep("确认分工"); await assertActionBar(); await shot("06-lanes");
  await click("继续"); await waitStep("第一项任务"); await assertActionBar(); await shot("07-task");
  await click("介绍这个项目的结构").catch(async () => click("找出可能的问题"));
  for (const [width, height] of [[1440, 900], [1080, 760], [1000, 700]]) {
    await setViewport(width, height); await sleep(900); await assertRects(".onboard-todo li", `任务前首页清单 ${width}×${height}`);
    if (await evaluate("document.querySelector('.onboard-todo li:last-child').getBoundingClientRect().bottom > document.querySelector('#box').getBoundingClientRect().top")) throw new Error(`清单被输入框盖住 ${width}×${height}`); await shot(`08-example-${width}`);
  }
  await setViewport(1440, 900); await shot("08-example");
  const sent = await evaluate("(() => { const b=document.querySelector('#send'); if (!b || b.disabled) return false; b.click(); return true; })()"); if (!sent) throw new Error("发送按钮不可用");
  await waitText("我看过这个项目了", 15000); await shot("09-result");
  if (await evaluate("Boolean(document.querySelector('.onboard-todo'))")) throw new Error("第一项任务完成后待办没有自动收起");
  // 刷新恢复检查。完成后的首页不应再次自动显示引导。
  await cdp("Page.reload", { ignoreCache: true }); await waitText("群游", 12000); await sleep(500); const body = String(await evaluate("document.body?.innerText || \"\""));
  if (body.includes("开始设置")) throw new Error("完成后刷新又进入新手引导");
  await shot("10-home");
  console.log(`PASS newcomer flow screenshots=${out} branches=api-key,skip,refresh`);
} catch (e) {
  console.error(`FAIL newcomer: ${e instanceof Error ? (e.stack || e.message) : String(e)}`);
  console.error(stageLog.slice(-1200));
  await stop(); process.exitCode = 1;
} finally {
  ws.close(); await stop();
}
