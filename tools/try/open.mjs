// 打开一段很长的对话要多久、后台花多少 CPU、传多少字节，接着说 30 秒写多少盘。数据是编的，全在临时目录里。
// nice -n 10 node tools/try/open.mjs [另一份代码的目录]      给了目录就两份同时跑，好对比改动前后
// nice -n 10 node tools/try/open.mjs --ui [另一份代码的目录]  开无头浏览器：切换、重连、往前翻、搜索跳转，和正在输出时页面的开销
// 机器忙的时候看 CPU 时间，别看耗时。SHOTS=目录 存图。
import { build } from "esbuild";
import { fork } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { CdpClient, evalIn, launchChrome, sleep, waitFor } from "../../phone/test/chrome.mjs";

const here = path.resolve(import.meta.dirname, "../.."), ui = process.argv.includes("--ui"), other = process.argv.slice(2).find((x) => !x.startsWith("--"));
const tmp = await mkdtemp(path.join(os.tmpdir(), "shoal-open-")), KEY = "k".repeat(40), t0 = Date.now(), say = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
const kb = (n) => (n < 10240 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(0)} KB` : `${(n / (1 << 20)).toFixed(2)} MB`), ms = (n) => `${n.toFixed(1)} ms`;
const COPIES = 4;
const lowLoad = () => os.loadavg()[0] < 8;

/** 真后台，假账号。写盘的字节在这里数，CPU 时间也从这里报。 */
const HUB = `
import fs from "node:fs"; import path from "node:path"; import { monitorEventLoopDelay } from "node:perf_hooks"; import { Session } from "node:inspector/promises";
import { Accounts } from "./accounts/accounts"; import { serve } from "./server";
const dir = process.env.SHARK_HOME!, wrote = { threads: 0, talks: 0 }, kind = (f: unknown) => (String(f).includes("/threads/") ? "threads" : String(f).includes("/talks/") ? "talks" : undefined);
const fds = new Map<number, unknown>(), real = { file: fs.writeFileSync, write: fs.writeSync, open: fs.openSync }; let inside = false;
const size = (v: unknown) => (typeof v === "string" ? Buffer.byteLength(v) : (v as Buffer).length);
fs.openSync = ((f: string, ...a: []) => { const fd = real.open(f, ...a); fds.set(fd, f); return fd; }) as never;
fs.writeFileSync = ((f: string, v: string, ...a: []) => { const k = kind(f); if (k) wrote[k] += size(v); inside = true; try { real.file(f, v, ...a); } finally { inside = false; } }) as never;
fs.writeSync = ((fd: number, b: Buffer, ...a: []) => { const n = real.write(fd, b, ...a), k = kind(fds.get(fd)); if (k && !inside) wrote[k] += n; return n; }) as never;
const lag = monitorEventLoopDelay({ resolution: 1 }); lag.enable();
const h = await serve({ dir, port: 0, key: "${KEY}", root: process.env.PAGE!, env: { HOME: dir, SHARK_HOME: dir, PATH: dir }, log() {}, fake: { start: () => { throw new Error("unused"); }, command: async () => "",
  accounts: (changed) => new Accounts({ dir, env: { HOME: dir, SHARK_HOME: dir, PATH: dir }, log() {}, changed, exec: async () => ({ ok: false, stdout: "", stderr: "" }) }) } });
const store = h.pool.store, probe = new Session(); probe.connect();
process.on("message", async (m: { do: string; id: string; item: string; text: string; row: never; n: number }) => {
  let out: unknown;
  if (m.do === "cpu") { const c = process.cpuUsage(); out = { cpu: (c.user + c.system) / 1000, lag: lag.max / 1e6, wrote: { ...wrote } }; lag.reset(); }
  if (m.do === "profile") { await probe.post("Profiler.enable"); await probe.post("Profiler.start"); }
  if (m.do === "profiled") fs.writeFileSync(m.text, JSON.stringify((await probe.post("Profiler.stop")).profile));
  if (m.do === "add") store.add(m.id, m.item, m.text);
  if (m.do === "item") store.item(m.id, m.row);
  if (m.do === "touch") { const s = store.talks.get(m.id)!; s.talk.used += 1; s.talk.jobs.at(-1)!.steps++; store.saveTalk(s); }
  if (m.do === "work") { const s = store.talks.get(m.id)!; s.talk.state = "work"; s.talk.rounds.push({ from: Date.now() }); store.saveTalk(s); }
  process.send!({ n: m.n, out });
});
process.send!({ port: h.port });
`;
// ---------- 编出来的数据，按真机上量到的大小 ----------
const line = "把天气卡片改成横着滑的七格，窄屏先看今天，\\\"断网\\\"时显示上一次的数据。\n- `src/card.ts` 第 12 行\n";
const text = (n, i) => `第 ${i} 条。` + line.repeat(Math.ceil(n / line.length)).slice(0, n);
const start = Date.now() - 86400e3 * 2;
function thread(n, each) {
  return Array.from({ length: n }, (_, i) => {
    const at = start + i * 40000, id = `i-${i}`;
    if (i % 10 === 0) return { id, at, t: "me", text: text(60, i) };
    if (i % 3 === 0) return { id, at, t: "steps", list: Array.from({ length: 4 }, (_, k) => ({ id: `${id}-${k}`, at, verb: ["read", "edit", "run", "search"][k], what: `src/card-${i}-${k}.ts`, ok: true, out: text(each / 8, i) })) };
    return { id, at, t: "say", text: text(i % 97 === 0 ? each * 8 : each / 2, i) };
  });
}
async function data(dir) {
  await mkdir(path.join(dir, "talks"), { recursive: true }); await mkdir(path.join(dir, "threads"), { recursive: true }); await mkdir(path.join(dir, "work"));
  const tokens = { in: 100, read: 1000, write: 10, out: 50 }, seen = Date.now();
  await writeFile(path.join(dir, "state.json"), JSON.stringify({ projects: [{ id: "p", name: "天气", path: path.join(dir, "work"), boss: "claude", keep: true, memo: [], spend: {}, at: start }], settings: { lang: "zh", theme: "dark", full: 85, lean: true } }));
  const long = thread(4000, 2300); long[0].text += "\n海獭";
  const big = JSON.stringify(long);
  for (let k = 0; k < 58; k++) {
    const id = `t-${k}`, jobs = k === 0 ? 192 : 16, from = start + k * 1000;
    const talk = { id, project: "p", title: `第 ${k} 段`, mode: "split", boss: "claude", model: "opus", effort: "high", perm: "ask", state: "done", at: from, touched: seen - k * 60000, seen, used: 1000, cap: 200000, tokens: { claude: tokens }, end: "做完了",
      ses: [{ id: `s-${k}`, who: "codex", n: 1, model: "gpt", effort: "high", used: 10, cap: 1000 }],
      jobs: Array.from({ length: jobs }, (_, i) => ({ id: `j-${k}-${i}`, ses: `s-${k}`, who: "codex", lane: "a", title: `第 ${i} 件`, state: "done", task: text(1900, i), result: text(190, i), steps: 9, files: [], from: from + i * 5000, to: from + i * 5000 + 4000, tokens, trail: { every: 1, n: "9".repeat(60), k: 1, at: 60 } })),
      marks: Array.from({ length: k ? 20 : 300 }, (_, i) => ({ at: start + i * 400000, kind: "say", who: "me", text: text(40, i) })), rounds: [{ from, to: seen - k * 60000 }] };
    await writeFile(path.join(dir, `talks/${id}.json`), JSON.stringify({ talk, back: { ses: {}, queue: [], inbox: [], round: 0 } }));
    await writeFile(path.join(dir, `threads/${id}.json`), k < COPIES ? big : JSON.stringify(thread(150, 400)));
  }
  return Buffer.byteLength(big);
}
const kids = [];
async function hub(root, name) {
  const dir = path.join(tmp, name, "home"); const size = await data(dir);
  const page = path.join(tmp, name, "src");
  if (ui) {
    // 构建脚本按自身路径找输出目录。只复制脚本，源码只读链接，dist 留在临时目录。
    await mkdir(path.join(page, "app"), { recursive:true });
    await mkdir(path.join(page, "tools"));
    await cp(path.join(root,"tools/build.mjs"),path.join(page,"tools/build.mjs"));
    for (const d of ["app/src","app/fonts","app/index.html","app/icons","app/public","app/person","shared","product","phone","package.json","tsconfig.json"])
      await symlink(path.join(root,d), path.join(page,d));
    await symlink(path.join(here, "node_modules"), path.join(page, "node_modules"));
    const b = fork(path.join(page, "tools/build.mjs"), ["--app"], { cwd: page, stdio: ["ignore", "ignore", "inherit", "ipc"] }); kids.push(b);
    if (await new Promise((ok) => b.once("exit", ok))) throw new Error("界面没编译成");
  } else await mkdir(page, { recursive: true });
  const file = path.join(tmp, name, "hub.mjs");
  await build({ stdin: { contents: HUB, resolveDir: path.join(root, "hub/src"), loader: "ts" }, outfile: file, bundle: true, platform: "node", format: "esm", target: ["node22"], logLevel: "error", banner: { js: 'import { createRequire as __r } from "node:module"; const require = __r(import.meta.url);' } });
  const p = fork(file, [], { env: { PATH: dir, HOME: dir, SHARK_HOME: dir, PAGE: page }, stdio: ["ignore", "ignore", "inherit", "ipc"] }), wait = new Map(); kids.push(p);
  let n = 0;
  const port = await new Promise((ok, no) => { p.once("exit", () => no(new Error("后台没起来"))); p.on("message", (m) => (m.port ? ok(m.port) : (wait.get(m.n)?.(m.out), wait.delete(m.n)))); });
  return { name, port, size, ask: (m) => new Promise((ok) => { wait.set(++n, ok); p.send({ ...m, n }); }), stop: () => new Promise((ok) => { p.once("exit", ok); p.kill("SIGKILL"); }) };
}
const mid = (l) => [...l].sort((a, b) => a - b)[l.length >> 1];

async function numbers(root, name) {
  const h = await hub(root, name), out = { "正文大小": kb(h.size) }, got = [];
  const ws = new WebSocket(`ws://127.0.0.1:${h.port}/ws`, ["shark", `key.${KEY}`], { headers: { origin: `http://127.0.0.1:${h.port}` } });
  ws.on("message", (b) => got.push(b));
  await waitFor("hello", () => got.length, 15000, 20); out["hello"] = kb(got[0].length);
  const post = async (id, more = {}) => { const r = await fetch(`http://127.0.0.1:${h.port}/api/thread`, { method: "POST", headers: { "content-type": "application/json", "x-shark-key": KEY }, body: JSON.stringify({ id, ...more }) }), b = Buffer.from(await r.arrayBuffer()); if (!r.ok) throw new Error(b.toString()); return { bytes: b.length, page: JSON.parse(b) }; };
  await sleep(1500); await post("t-20"); await sleep(300); // 起来以后先静一静，也让代码热一下
  const opens = [];
  for (let k = 0; k < COPIES; k++) {
    const a = await h.ask({ do: "cpu" }), at = performance.now(), r = await post(`t-${k}`), took = performance.now() - at, b = await h.ask({ do: "cpu" });
    opens.push({ cpu: b.cpu - a.cpu, took, lag: b.lag, ...r });
  }
  out["打开：后台 CPU（第一次 / 中位）"] = `${ms(opens[0].cpu)} / ${ms(mid(opens.map((x) => x.cpu)))}`;
  out["打开：耗时（中位）"] = ms(mid(opens.map((x) => x.took)));
  out["打开：事件循环最长停顿（中位）"] = ms(mid(opens.map((x) => x.lag)));
  out["打开：传输"] = `${kb(opens[0].bytes)}，${opens[0].page.items.length} 条`;
  got.length = 0; await h.ask({ do: "touch", id: "t-0" }); await waitFor("推送", () => got.length, 5000, 10);
  out["talk 推送：头一次"] = kb(got[0].length);
  await sleep(500); got.length = 0; await h.ask({ do: "touch", id: "t-0" }); await waitFor("推送", () => got.length, 5000, 10); out["talk 推送：之后"] = kb(got[0].length);
  await sleep(500); got.length = 0; for (let i = 0; i < 20; i++) { await h.ask({ do: "touch", id: "t-0" }); await sleep(10); } await sleep(700);
  out["连着改 20 次状态"] = `${got.length} 次推送，共 ${kb(got.reduce((n, b) => n + b.length, 0))}`;
  await h.ask({ do: "work", id: "t-0" });
  await h.ask({ do: "item", id: "t-0", row: { id: "i-live", at: Date.now(), t: "say", text: "", live: true } }); await sleep(1200);
  if (process.env.PROFILE) await h.ask({ do: "profile" });
  const a = await h.ask({ do: "cpu" }), end = performance.now() + 30000; let turn = 0;
  say(`${name}：开始接着说 30 秒`);
  while (performance.now() < end) { await h.ask({ do: "add", id: "t-0", item: "i-live", text: "接着往下说，一次几个字。" }); if (++turn % 10 === 0) await h.ask({ do: "touch", id: "t-0" }); await sleep(100); }
  const b = await h.ask({ do: "cpu" });
  if (process.env.PROFILE) await h.ask({ do: "profiled", text: `${process.env.PROFILE}-${name}-hub.cpuprofile` });
  out["说 30 秒：正文写盘"] = kb(b.wrote.threads - a.wrote.threads); out["说 30 秒：状态写盘"] = kb(b.wrote.talks - a.wrote.talks); out["说 30 秒：后台 CPU"] = ms(b.cpu - a.cpu); out["说 30 秒：最长停顿"] = ms(b.lag);
  ws.terminate(); await h.stop(); return out;
}

async function screens(root, name) {
  const h = await hub(root, name), out = { "正文大小": kb(h.size), "负载":os.loadavg()[0] }, chrome = await launchChrome(path.join(tmp, name, "chrome")); kids.push(chrome.proc);
  const cdp = new CdpClient(chrome.wsUrl); await cdp.connect(); say(`${name}：浏览器好了`);
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true }), send = (m, p = {}) => cdp.send(m, p, sid), js = (x) => evalIn(cdp, sid, x), errors = [];
  cdp.on(sid, "Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text));
  for (const d of ["Page", "Runtime", "Network"]) await send(`${d}.enable`);
  await send("Performance.enable", {timeDomain:"threadTicks"});
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false }); await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  // 「正在加载对话」和「暂时无法加载」有没有闪过，逐次改动都看；接口可以人为拖慢或弄断
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.SEEN=[];localStorage.setItem("shark-welcome-todo-closed","1");
    addEventListener("DOMContentLoaded",()=>new MutationObserver(()=>{const e=document.querySelector('#talk [data-k="load"]');if(e)SEEN.push(e.textContent);if(document.querySelector("#talk .earlier")?.disabled)window.LATE=1}).observe(document.querySelector("#talk"),{childList:true,subtree:true}));
    window.SLOW=0;window.BREAK=0;window.TOOK=[];const f=window.fetch;window.fetch=async(u,o)=>{if(String(u)==="/api/thread"){if(SLOW)await new Promise(r=>setTimeout(r,SLOW));if(BREAK){BREAK--;throw new Error("x")}}const r=await f(u,o);if(String(u)==="/api/thread"&&!window.SKIP_BYTES)r.clone().text().then(x=>TOOK.push(new Blob([x]).size));return r};
    const W=window.WebSocket;window.WebSocket=class extends W{constructor(...a){super(...a);window.SOCK=this}};` });
  await send("Page.navigate", { url: `http://127.0.0.1:${h.port}/#key=${KEY}` });
  const until = (label, x, t = lowLoad()?20000:60000) => waitFor(label, () => js(x), t, 40).catch(async (e) => { await shot("stuck").catch(() => {}); console.log("卡住时", await js(`[...document.querySelectorAll("#talk>[data-k]")].slice(0,3).map(e=>e.dataset.k+" "+Math.round(e.getBoundingClientRect().top)).join("，")+" 共 "+document.querySelectorAll("#talk>[data-k]").length+" 块，"+SEEN.slice(-2)`).catch(() => "页面没有回应"), errors.slice(0, 2)); throw e; }), shot = async (n) => { if (process.env.SHOTS) { await mkdir(process.env.SHOTS, { recursive: true }); await writeFile(path.join(process.env.SHOTS, `${name}-${n}.jpg`), Buffer.from((await send("Page.captureScreenshot", { format: "jpeg", quality: 75 })).data, "base64")); } };
  const last = `#talk [data-k="i-3999"],#talk [data-k="i-live"]`, open = (id) => js(`(()=>{const b=document.createElement("button");b.dataset.act="talk";b.dataset.id=${JSON.stringify(id)};document.querySelector("#talk").parentElement.append(b);b.click();b.remove()})()`);
  await until("页面", `document.querySelector("#talk")?.children.length>0&&!!window.SOCK`); await sleep(1500);
  const check = (label, ok, more = "") => { out[label] = `${ok ? "对" : "不对"}${more ? `，${more}` : ""}`; if (!ok) process.exitCode = 1; };
  await js("TOOK.length=0"); await open("t-0"); await until("打开长对话", `!!document.querySelector('${last}')`); await sleep(1200); await shot("open");
  const took = JSON.parse(await js("JSON.stringify(TOOK)")), total = took.reduce((n, x) => n + x, 0); check("打开只取末尾", name === "之前" || (took.length < 3 && total < 700_000), `取了 ${took.length} 次，${kb(total)}`);
  const rows = await js(`document.querySelectorAll("#talk>[data-k]").length`); check("打开后在末尾", await js(`(()=>{const c=document.querySelector("#chat");return c.scrollHeight-c.scrollTop-c.clientHeight<60})()`), `${rows} 块`);
  const metrics = async () => Object.fromEntries((await send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  async function scroll(label) {
    const from = await metrics();
    await js(`new Promise(done=>{let i=0; const start=performance.now(), step=()=>{document.querySelector("#chat").scrollTop+=i%60<30?52:-52; if(++i<180&&performance.now()-start<3500)requestAnimationFrame(step);else done()};requestAnimationFrame(step)})`);
    const to = await metrics(), per = k => Math.round((to[k]-from[k])*1000/(to.Timestamp-from.Timestamp));
    const script=per("ScriptDuration"), style=per("RecalcStyleDuration"), layout=per("LayoutDuration");
    check(label, script+style+layout<=250, `每秒脚本 ${script}，样式 ${style}，排版 ${layout}，三项共 ${script+style+layout} ms，总任务 ${per("TaskDuration")} ms`);
  }
  await open("t-5"); await until("普通对话",`!!document.querySelector('#talk [data-k="i-149"]')`);
  await sleep(500); await js('document.querySelector("#chat").scrollTop/=2'); await scroll("普通滚动");
  if (!process.argv.includes("--bench")) {
    await h.ask({do:"work",id:"t-5"});
    await h.ask({do:"item",id:"t-5",row:{id:"small",at:Date.now(),t:"say",text:text(3000,1),live:true}});
    await js('document.querySelector("#jumpLatest").click()');
    await sleep(500);
    const from=await metrics();
    for(let i=0;i<30;i++){await h.ask({do:"add",id:"t-5",item:"small",text:"追加"});await sleep(100);}
    const to=await metrics();
    out["普通输出每秒脚本、样式、排版合计"]=ms(["ScriptDuration","LayoutDuration","RecalcStyleDuration"].reduce((n,k)=>n+to[k]-from[k],0)*1000/(to.Timestamp-from.Timestamp));
    check("输出跟随末尾",await js('(()=>{const c=document.querySelector("#chat");return c.scrollHeight-c.scrollTop-c.clientHeight<60})()'));
  }
  if (process.argv.includes("--ordinary")) return finish();
  await open("t-0"); await until("返回长对话",`!!document.querySelector('${last}')`);
  if (!process.argv.includes("--bench")) {
    // 正在输出：已经写了三千来字，每秒再来十截
    await h.ask({ do: "work", id: "t-0" }); await h.ask({ do: "item", id: "t-0", row: { id: "i-live", at: Date.now(), t: "say", text: text(3000, 0), live: true } }); await until("开始输出", `!!document.querySelector('#talk [data-k="i-live"]')`);
    await js(`(()=>{const c=document.querySelector("#chat");c.scrollTop=c.scrollHeight})()`); await sleep(1500);
    const a = await metrics();
    if (process.env.PROFILE) { await send("Profiler.enable"); await send("Profiler.start"); }
    const end = performance.now() + 10000; while (performance.now() < end) { await h.ask({ do: "add", id: "t-0", item: "i-live", text: "接着往下说，`一次`几个字。" }); await sleep(100); }
    if (process.env.PROFILE) await writeFile(process.env.PROFILE + `-${name}.cpuprofile`, JSON.stringify((await send("Profiler.stop")).profile));
    const b = await metrics(), per = (k) => `${(((b[k] - a[k]) / (b.Timestamp - a.Timestamp)) * 1000).toFixed(0)}`;
    out["正在输出，每秒占用（毫秒）"] = `脚本 ${per("ScriptDuration")}，排版 ${per("LayoutDuration")}，样式 ${per("RecalcStyleDuration")}，合计 ${per("TaskDuration")}`; await shot("live");
    if (name === "现在") {
      await js("SEEN.length=0"); await open("t-5"); await until("切走", `document.querySelector("#talk").dataset.at==="t-5/"&&!!document.querySelector('#talk [data-k="i-149"]')`);
      const back = await js(`(()=>{const b=document.createElement("button");b.dataset.act="talk";b.dataset.id="t-0";document.body.append(b);b.click();b.remove();return !!document.querySelector('${last}')})()`); check("切回来当场就有", back);
      // 往上翻，记住眼前那条；翻页、重连都不能让它动
      const spot = `(()=>{const t=document.querySelector("#chat").getBoundingClientRect().top;const e=[...document.querySelectorAll("#talk>[data-k]")].find(e=>e.dataset.k!=="older"&&e.getBoundingClientRect().bottom>t+80);return [e.dataset.k,Math.round(e.getBoundingClientRect().top)]})()`;
      const same = async (label, was) => { await sleep(500); const now = await js(`(()=>{const e=document.querySelector('#talk>[data-k="${was[0]}"]');return e?Math.round(e.getBoundingClientRect().top):null})()`); check(label, now !== null && Math.abs(now - was[1]) <= 1, `差 ${now === null ? "没了" : now - was[1]} 像素`); };
      for (const lag of [0, 900, 0]) {
        // 先滚到阈值外等这一屏排好；直接从末尾瞬移到页首，同一帧读到的仍是 88px 占位高度。
        await js(`new Promise(done=>{
          const c=document.querySelector("#chat");
          c.dispatchEvent(new WheelEvent("wheel",{deltaY:-9}));
          c.scrollTop=c.clientHeight+50;
          requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())));
        })`);
        const was = await js(`(()=>{
          window.SLOW=${lag}; window.LATE=0; TOOK.length=0;
          const c=document.querySelector("#chat");
          c.dispatchEvent(new WheelEvent("wheel",{deltaY:-9}));
          c.scrollTop=150;
          const key=document.querySelector("#talk>[data-k]:not([data-k=older])").dataset.k;
          window.FIRST=key;
          const was=${spot};
          window.DRIFT=[];
          const sample=()=>{
            const e=document.querySelector('#talk>[data-k="'+was[0]+'"]');
            DRIFT.push(e ? Math.round(e.getBoundingClientRect().top)-was[1] : 9999);
            window.FRAME=requestAnimationFrame(sample);
          };
          sample();
          return was;
        })()`);
        if (lag) {
          await until("慢时提示","!!window.LATE");
          await js('for(let i=0;i<10;i++)document.querySelector("#chat").dispatchEvent(new Event("scroll"))');
        }
        await until("滚到一屏以内自动取上一页", 'document.querySelector("#talk>[data-k]:not([data-k=older])").dataset.k!==FIRST');
        await same(lag ? "慢着往前翻，眼前不动" : "往前翻，眼前不动 "+was[0], was);
        const drift=await js("cancelAnimationFrame(FRAME);[Math.min(...DRIFT),Math.max(...DRIFT)]");
        check("逐帧偏移 "+was[0], drift.every(n=>Math.abs(n)<=1), drift.join(" 至 ")+" px");
        check("只取一次 "+was[0], await js("TOOK.length===1"));
        await js("window.SLOW=0");
      }
      await js("SEEN.length=0;window.SLOW=1200"); { const was = await js(spot); await js("window.OLD=SOCK;SOCK.close()"); await until("重连", "SOCK!==OLD&&SOCK.readyState===1"); await sleep(2600); await same("重连，眼前不动", was); }
      check("切换、重连没出现正在加载", (await js("SEEN.length")) === 0); await js("window.SLOW=0");
      // 取不到：先说，再自己好
      await js("SEEN.length=0;window.SLOW=700;window.BREAK=1"); await open("t-1"); await until("慢了才说正在加载", `SEEN.some(x=>x.includes("正在加载对话"))`); await until("没取到给按钮", `!!document.querySelector('#talk [data-act="retryThread"]')`); await shot("failed"); await js("window.SLOW=0"); await until("自己好了", `!!document.querySelector('${last}')`); check("没取到会自己再试", true);
    }
  }
  {
    // 最慢的跳转放最后，超时仍能看到其它结果。
    await open("t-0"); await sleep(500);
    let timer; const slow = new Promise((_, no) => { timer = setTimeout(() => no(new Error("等待跳转和滚动超时")), lowLoad()?25000:80000); });
    try {
      await Promise.race([slow, (async () => {
        await js(`dispatchEvent(new KeyboardEvent("keydown",{key:"k",metaKey:true,bubbles:true}))`); await until("指挥台", `!document.querySelector("#find").hidden`);
        await js(`(()=>{const q=document.querySelector("#fq");q.value="海獭";q.dispatchEvent(new Event("input",{bubbles:true}))})()`);
        await until("搜到", `[...document.querySelectorAll("#fl [role=option]")].some(e=>e.textContent.includes("第 0 段"))`); await js('window.SKIP_BYTES=true;window.STALL=[];new PerformanceObserver(l=>STALL.push(...l.getEntries().map(e=>e.duration))).observe({type:"longtask"})');
        if(process.env.PROFILE){await send("Profiler.enable");await send("Profiler.start");}
        const jumpCpu=await metrics(), timed=lowLoad(), jumped = timed && performance.now();
        await js(`[...document.querySelectorAll("#fl [role=option]")].find(e=>e.textContent.includes("第 0 段")).click()`);
        await until("跳到那条", `(()=>{const e=document.querySelector('#talk>[data-k="i-0"]');if(!e)return false;const r=e.getBoundingClientRect();return r.top<innerHeight&&r.bottom>0})()`);
        await js("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))");
        const took=timed && lowLoad() ? performance.now()-jumped : null;
        const landed=await metrics();
        if(process.env.PROFILE)await writeFile(process.env.PROFILE+"-jump.cpuprofile",JSON.stringify((await send("Profiler.stop")).profile));
        await sleep(350);
        const stall=await js("Math.max(0,...STALL)");
        if(took!==null) check("跳到首条",took<=1000&&stall<=200,`${ms(took)}，最长任务 ${stall} ms`);
        else out["跳到首条"]=`负载 ${os.loadavg()[0]}，主线程 CPU ${ms((landed.ThreadTime-jumpCpu.ThreadTime)*1000)}，跳过墙钟验收`;
        if(process.env.PROFILE){await send("Profiler.enable");await send("Profiler.start");}
        check("搜索高亮", await js('CSS.highlights.get("found")?.size>0'));
        check("限制同时显示的消息", await js('document.querySelectorAll("#talk>[data-k]").length<320'));
        await scroll("长对话滚动");
        if(process.env.PROFILE)await writeFile(process.env.PROFILE+"-scroll.cpuprofile",JSON.stringify((await send("Profiler.stop")).profile));
        await js('document.querySelector("#chat").scrollTop=document.querySelector("#chat").scrollHeight');
        await until("向下接页",`!!document.querySelector('#talk>[data-k="i-200"]')`);
        check("向下接页后仍可回到最新",await js('!document.querySelector("#jumpLatest").hidden'));
        const backCpu=await metrics(), back=lowLoad() && performance.now();
        await js('document.querySelector("#jumpLatest").click()');
        await until("回到最新",`(()=>{const c=document.querySelector("#chat");return !!document.querySelector('${last}')&&c.scrollHeight-c.scrollTop-c.clientHeight<60})()`);
        if(back && lowLoad()) {
          const elapsed=performance.now()-back;
          check("回到最新",elapsed<=500,ms(elapsed));
        } else out["回到最新"]=`负载 ${os.loadavg()[0]}，主线程 CPU ${ms(((await metrics()).ThreadTime-backCpu.ThreadTime)*1000)}，跳过墙钟验收`;
      })()]);
    } catch (e) { check("搜索跳到最早的一条", false, e.message); } finally { clearTimeout(timer); }
  }
  return finish();
  async function finish() {
    check("页面没报错", !errors.length, errors[0]?.slice(0, 200));
    cdp.close();
    await new Promise(done => { chrome.proc.once("exit", done); chrome.proc.kill("SIGKILL"); });
    await h.stop();
    return out;
  }
}

try {
  const list = [...(other ? [[path.resolve(other), "之前"]] : []), [here, "现在"]], run = ui ? screens : numbers, all = [];
  // 浏览器一次只开一个；只量后台时两份一起跑
  if (ui) for (const [root, name] of list) all.push([name, await run(root, name)]); else all.push(...await Promise.all(list.map(async ([root, name]) => [name, await run(root, name)])));
  for (const [name, r] of all) { console.log(`\n${name}`); for (const [k, v] of Object.entries(r)) console.log(`  ${k}：${v}`); }
  say("跑完");
} finally {
  for (const p of kids) if (p.exitCode === null && p.signalCode === null) p.kill("SIGKILL");
  await sleep(300); await rm(tmp, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(); // 卡住的页面还有没到时的等待，不等了
