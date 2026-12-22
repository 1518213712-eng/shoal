#!/usr/bin/env node
// 查网页：先 node site/build.mjs，再 [CHROME_PATH=…] node site/tools/check.mjs
// 4 种屏宽 × 黑白 × 中英，逐屏往下滚：不许横向溢出、文字出屏、图裂、报错，英文版不许漏中文；再各语言放一次短片，并直接打开文件（不经服务器）再放一次。
import { spawn } from "node:child_process"; import { mkdtemp, rm } from "node:fs/promises"; import net from "node:net"; import os from "node:os"; import path from "node:path"; import { pathToFileURL } from "node:url"; import { WebSocket } from "ws";
const HERE = import.meta.dirname, CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FILE = pathToFileURL(path.join(HERE, "../dist/index.html")).href;
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), kids = [], dirs = [], bad = []; let looked = 0;
const free = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)); }); });
const stop = async (code) => { for (const k of kids) try { process.kill(-k.pid, "SIGKILL"); } catch {} await wait(300); for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}); process.exit(code); };
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => stop(1)); process.on("unhandledRejection", (e) => { console.error(e); stop(1); });

const port = await free(), home = `http://127.0.0.1:${port}/`;
kids.push(spawn("node", [path.join(HERE, "../serve.mjs"), String(port)], { detached: true, stdio: "ignore" }));
for (let i = 0; i < 100; i++) { try { await fetch(home); break; } catch { await wait(100); } }

async function browser() { // 每个浏览器只开一个前台页：后台标签页的画布和视频会停
  const dbg = await free(), dir = await mkdtemp(path.join(os.tmpdir(), "shoal-check-")); dirs.push(dir);
  kids.push(spawn(CHROME, ["--headless=new", "--no-first-run", "--mute-audio", "--autoplay-policy=no-user-gesture-required", `--remote-debugging-port=${dbg}`, `--user-data-dir=${dir}`, "about:blank"], { detached: true, stdio: "ignore" }));
  let page; for (let i = 0; i < 150 && !page; i++) { try { page = (await (await fetch(`http://127.0.0.1:${dbg}/json`)).json()).find((x) => x.type === "page"); } catch {} await wait(100); }
  const ws = new WebSocket(page.webSocketDebuggerUrl), pend = new Map(), b = { errors: [] }; let id = 0; await new Promise((r) => ws.once("open", r));
  ws.on("message", (m) => { const d = JSON.parse(m); if (d.id) { pend.get(d.id)?.(d); pend.delete(d.id); }
    else if (d.method === "Runtime.exceptionThrown") b.errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
    else if (d.method === "Network.responseReceived" && d.params.response.status >= 400) b.errors.push(`${d.params.response.status} ${d.params.response.url}`); });
  b.call = (method, params = {}) => new Promise((r, x) => { pend.set(++id, (d) => d.error ? x(new Error(`${method} ${d.error.message}`)) : r(d.result)); ws.send(JSON.stringify({ id, method, params })); });
  b.ev = async (expression) => { const r = await b.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
  for (const d of ["Page", "Runtime", "Network"]) await b.call(`${d}.enable`);
  b.open = async (w, h, lang, theme, from = home) => { b.errors.length = 0; await b.call("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 }); await b.call("Page.navigate", { url: `${from}?lang=${lang}&theme=${theme}` }); for (let i = 0; i < 60; i++) { await wait(100); if (await b.ev("document.readyState==='complete'")) break; } await wait(400); };
  return b;
}

// 只看用户看得见的字：透明的、给读屏用的、在自己会横向滚动的框里的都不算出屏
const LOOK = (en) => `(()=>{const W=innerWidth,out=[],han=/[\\u4e00-\\u9fff]/;if(document.documentElement.scrollWidth>W)out.push("横向溢出 "+document.documentElement.scrollWidth);
const it=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);for(let n=it.nextNode();n;n=it.nextNode()){const s=n.data.trim(),e=n.parentElement;if(!s||e.closest("script,style,noscript,canvas")||e.closest("[data-lang=zh]"))continue;const r=document.createRange();r.selectNodeContents(n);const b=r.getBoundingClientRect();if(!b.width||b.bottom<0||b.top>innerHeight)continue;if(${en}&&han.test(s))out.push("英文版有中文 "+s.slice(0,30));}
if(${en}){for(const e of document.querySelectorAll("*")){if(e.matches("script,style,noscript,canvas,[data-lang=zh]"))continue;for(const pseudo of ["::before","::after"]){const c=getComputedStyle(e,pseudo).content;if(c&&c!=="none"&&han.test(c))out.push("英文版伪元素有中文 "+c.slice(0,30));}}for(const e of document.querySelectorAll("meta[content]")){const c=e.getAttribute("content")||"";if(han.test(c))out.push("英文版元数据有中文 "+c.slice(0,30));}if(han.test(document.title))out.push("英文版标题有中文");}
for(const i of document.images)if(i.complete&&i.currentSrc&&!i.naturalWidth)out.push("图裂 "+i.currentSrc);return [...new Set(out)]})()`

async function walk(b, [w, h], lang, theme) {
  const tag = `${w} ${lang} ${theme}`; await b.open(w, h, lang, theme); const seen = new Set();
  const got = await b.ev("[document.documentElement.dataset.theme,document.documentElement.lang].join()"); if (!got.startsWith(theme) || !got.split(",")[1].startsWith(lang)) seen.add(`主题或语言不对 ${got}`);
  await b.ev("document.documentElement.style.scrollBehavior='auto'");
  const tall = await b.ev("document.documentElement.scrollHeight");
  for (let y = 0; y < tall; y += h * 0.8) { await b.ev(`scrollTo(0,${y})`); await wait(120); for (const s of await b.ev(LOOK(lang === "en"))) seen.add(s); looked++; }
  for (const e of b.errors) seen.add(`报错 ${e}`); for (const s of seen) bad.push(`${tag}：${s}`);
}
async function play(b, [w, h], lang, from) {
  const tag = `${w} ${lang} ${from ? "双击打开的网页" : "短片"}`; await b.open(w, h, lang, "black", from); const before = bad.length;
  const v = "document.querySelector('dialog[open] video')", clock = () => b.ev(`${v}?.currentTime??-1`);
  await b.ev("document.querySelector('.watch').click()"); await wait(1500); const a = await clock(); await wait(1500); const z = await clock();
  if (!(z > a && a >= 0)) bad.push(`${tag}：没有在放（${a} → ${z}）`);
  const src = await b.ev(`${v}?.currentSrc??""`); if (!src.includes(`${w < 600 ? "tall" : "wide"}-${lang}.mp4`)) bad.push(`${tag}：片子不对 ${src}`);
  for (const type of ["keyDown", "keyUp"]) await b.call("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await wait(500);
  if (await b.ev("!!document.querySelector('dialog[open]')||[...document.querySelectorAll('video')].some(v=>!v.paused)")) bad.push(`${tag}：按 Esc 没有关掉或还在放`);
  if (await b.ev("document.querySelectorAll('.transcript li').length") < 5) bad.push(`${tag}：没有字幕文字`);
  if (!await b.ev("document.fonts.ready.then(()=>[...document.fonts].some(f=>f.status==='loaded')&&![...document.fonts].some(f=>f.status==='error'))")) bad.push(`${tag}：字体没读到`);
  for (const e of b.errors) bad.push(`${tag}：报错 ${e}`);
  if (bad.length === before) console.log(`${tag}：能放，Esc 能关`);
}
const sizes = [[1440, 900], [1024, 768], [390, 844], [360, 740]];
await Promise.all(["zh", "en"].map(async (lang) => { const b = await browser(); for (const s of sizes) for (const theme of ["black", "white"]) await walk(b, s, lang, theme); for (const s of [sizes[0], sizes[2]]) await play(b, s, lang); await play(b, sizes[0], lang, FILE); }));
console.log(`看了 ${looked} 屏，${bad.length ? `有 ${bad.length} 处问题：\n${bad.join("\n")}` : "没有问题"}`); await stop(bad.length ? 1 : 0);
