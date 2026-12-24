// nice -n 10 node phone/test/steps.mjs check [名字开头…] | layout | shots   步骤、派出去的活、看文件；shots 出图到 OUT（默认 dist/pocket/six），桌面那张用同一份数据
import { strict as assert } from "node:assert";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { CdpClient, evalIn, launchChrome, sleep, waitFor } from "./chrome.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), out = path.resolve(process.env.OUT || path.join(root, "dist/pocket/six")), task = process.argv[2] ?? "check";
const loader = Object.fromEntries([".png", ".svg", ".webp", ".woff", ".woff2"].map(x => [x, "dataurl"]));
// 和正式的脚本只差两处：客户端露出来好推消息，模拟的电脑换成下面这份数据
const hooks = { "demo.ts": ["private version = 0;", "private version = (globalThis.pool = this, 0);"], "simulator.ts": ["return structuredClone(desk);", "globalThis.fill?.(desk, threads, onMac); return structuredClone(desk);"] };
const page = (await build({ entryPoints: [path.join(root, "phone/src/main.ts")], bundle: true, write: false, format: "iife", minify: true, target: "chrome110", loader, plugins: [{ name: "test", setup(b) {
  b.onResolve({ filter: /deep\.ts\?raw$/ }, () => ({ path: path.join(root, "app/src/deep.ts"), namespace: "light" }));
  b.onLoad({ filter: /./, namespace: "light" }, async a => ({ contents: await readFile(a.path, "utf8"), loader: "text" }));
  b.onLoad({ filter: /phone\/src\/(demo|simulator)\.ts$/ }, async a => {
    const src = await readFile(a.path, "utf8"), [from, to] = hooks[path.basename(a.path)];
    assert(src.includes(from), a.path);
    return { contents: src.replace(from, to), loader: "ts" };
  });
} }] })).outputFiles[0].text;
const desktop = task !== "shots" ? [] : (await build({ entryPoints: [path.join(root, "dist/pocket/five/audit/desktop.ts")], bundle: true, write: false, outfile: "desktop.js", loader, external: ["/f/*"], logLevel: "silent" })).outputFiles;

/** 两边吃同一份数据。在页面里跑，所以自成一体。 */
function data(lang) {
  const zh = lang === "zh", now = Date.now(), at = now - 200000, n = (a, b) => zh ? a : b;
  const step = (id, verb, what, more = {}) => ({ id, at, verb, what, ok: true, ...more });
  const thought = n("先看卡片现在怎么排。\n七天放一行，窄屏放不下。\n可以横着滑，也可以折成两行。\n横着滑会和换页抢手势。\n折成两行，字还能留在十五。\n今天那张放大一点。\n夜里的图标另外准备。\n数据只有五天时要留空位。", "Check how the cards sit now.\nSeven in one row will not fit.\nThey could scroll sideways or wrap.\nSideways fights with the page swipe.\nTwo rows keep the text at fifteen.\nMake today a little larger.\nNight icons need their own set.\nLeave gaps when only five days arrive.");
  const log = Array.from({ length: 1500 }, (_, i) => `✓ WeekCard › day ${i + 1} (${i % 9 + 1} ms)`).join("\n");
  const done = [
    step("a1", "think", "", { out: thought }), step("a2", "read", "src/home/WeekCard.tsx", { out: "export function WeekCard() {}" }), step("a3", "read", "src/api/weather.ts"), step("a4", "read", "src/styles/tokens.css", { out: ":root {}" }),
    step("a5", "edit", "src/home/WeekCard.tsx", { out: "+42 −7" }), step("a6", "edit", "src/styles/week-card-responsive-breakpoints.css", { out: "+18 −2" }), step("a7", "run", "npm test WeekCard -- --reporter=verbose", { out: log }),
    step("a8", "run", "npm run check", { ok: false, out: "\u001b[31mERROR\u001b[0m src/home/WeekCard.tsx:42\nExpected 7, received 5" }), step("a9", "search", "forecast_days"), step("b1", "web", "open-meteo.com/en/docs"), step("b2", "tool", "browser.screenshot", { ok: false, out: "Timed out after 30 s" }), step("b3", "think", ""),
  ];
  const live = [step("c1", "think", ""), step("c2", "read", "src/api/weather.ts"), step("c3", "read", "src/api/cache.ts"), step("c4", "edit", "src/api/weather.ts"), step("c5", "run", "npm test weather", { ok: false }), step("c6", "edit", "src/api/cache.ts"), step("c7", "run", "npm test weather"), step("c8", "think", "", { ok: undefined, out: n("缓存三十分钟够了。\n再看超时怎么退回。", "Thirty minutes of cache is enough.\nNext, what to do on a timeout.") })];
  const until = now + 36 * 3600000, title = [["写七天天气卡片", "Build the seven-day card"], ["查接口一次最多给几天", "Check how many days the API returns"], ["核对多天预报接口字段与限流", "Check forecast fields and rate limits"], ["重写七天预报组件与单元测试", "Rewrite the forecast component and tests"], ["检查预报数据", "Check the forecast data"]].map(x => n(...x));
  const who = ["codex", "claude", "codex", "codex", "claude"], state = [{ now: n("修改 src/home/WeekCard.tsx", "Edit src/home/WeekCard.tsx") }, { state: "done", to: at + 95000, now: n("能拿到七天的逐日预报。", "Seven daily forecasts are available.") }, { state: "cut", why: "you", to: at + 60000 }, { hold: { until } }, { state: "ask", now: n("请求运行此命令", "Asks to run this command") }];
  const jobs = title.map((title, i) => ({ id: "j" + i, thread: "t" + i, who: who[i], name: who[i] === "codex" ? "Codex" : "Claude", title, state: "work", from: at + i * 4000, ...state[i] }));
  const text = n("七天的卡片排好了，窄屏折成两行。", "The seven cards are in place and wrap to two rows on narrow screens.");
  const lines = { fold: [{ id: "f0", at, t: "me", text: n("把首页改成能看七天的天气卡片", "Show seven days of weather on the home page") }, { id: "g1", at: at + 1, t: "steps", list: done }, { id: "f2", at: at + 2, t: "say", text }],
    live: [{ id: "l0", at, t: "me", text: n("接口偶尔超时，查一下", "The API sometimes times out. Take a look") }, { id: "g2", at: at + 1, t: "steps", list: live }], team: [{ id: "m0", at, t: "me", text: n("几件一起做", "Do these together") }, { id: "m1", at: at + 1, t: "team", jobs: jobs.map(j => j.id) }] };
  return { at, now, until, jobs, lines };
}
const fill = `globalThis.fill=(desk,threads,onMac)=>{const make=${data},lang=new URLSearchParams(location.search).get("lang")||"zh",d=make(lang),face=w=>w==="codex"?"openai":w,base=desk.talks[0];
  desk.members.forEach(m=>{if(m.id==="openai")m.id="codex"});const jobs=d.jobs.map(j=>({...j,face:face(j.who)}));
  for(const [k,v] of Object.entries(d.lines))threads.set(k,v);
  jobs.forEach((j,i)=>threads.set(j.thread,[{id:"x"+i,at:d.at,t:"say",by:"claude",text:j.title},{id:"y"+i,at:d.at+i*4000+1,t:"steps",list:d.lines.live[1].list.slice(0,i?3:8)}]));
  onMac["src/home/old.tsx"]="gone";
  const talk=(id,state,more={})=>({...base,id,title:d.lines[id][0].text,boss:"Claude",who:"claude",face:"claude",state,from:state==="done"?undefined:d.at,since:d.at,now:undefined,jobs:[],more:undefined,count:undefined,why:undefined,wait:undefined,...more});
  desk.talks=[talk("fold","done"),talk("live","work"),talk("team","work",{jobs:jobs,count:{back:1,work:1,ask:1,held:1,lost:1}})]}`;

const types = { woff2: "font/woff2", html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", png: "image/png" };
const server = http.createServer(async (req, res) => {
  const name = path.basename(new URL(req.url, "http://x").pathname), send = body => { res.writeHead(200, { "Content-Type": types[name.split(".").pop()] ?? types.html }); res.end(body); };
  try {
    if (name === "phone.js") return send(page);
    if (name.startsWith("desktop.")) return send(desktop.find(f => f.path.endsWith(name)).text);
    if (name === "desk.html") return send(`<!doctype html><link rel="stylesheet" href="/desktop.css">${(await readFile(path.join(root, "app/index.html"), "utf8")).match(/<body[\s\S]*<\/body>/)[0].replace(/<script[\s\S]*?<\/script>/g, "")}<script src="/desktop.js"></script>`);
    send(await readFile(path.join(root, name.endsWith(".woff2") ? "app/fonts/slices" : "phone/dist", name || "index.html")));
  } catch { res.writeHead(204).end(); }
});
await new Promise(ok => server.listen(0, "127.0.0.1", ok));
const tmp = await mkdtemp(path.join(os.tmpdir(), "steps-")), chrome = await launchChrome(tmp), cdp = new CdpClient(chrome.wsUrl);
await cdp.connect();
const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
const js = x => evalIn(cdp, sid, x), send = (m, a = {}) => cdp.send(m, a, sid), issues = [];
let phone = true;
cdp.on(sid, "Runtime.exceptionThrown", e => phone && issues.push("exception " + e.exceptionDetails.exception?.description?.slice(0, 200)));
cdp.on(sid, "Runtime.consoleAPICalled", e => { if (phone && e.type === "error") issues.push("console error"); });
await send("Runtime.enable"); await send("Page.enable");
await send("Page.addScriptToEvaluateOnNewDocument", { source: fill });
const base = "http://127.0.0.1:" + server.address().port;
const size = (width, height, deviceScaleFactor = 1, mobile = true) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile });
const media = (tone, reduce = true) => send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: tone }, { name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }] });
let visits = 0;
const go = async (talk, lang = "zh", px = 16) => {
  const mark = "v=" + ++visits;
  await send("Page.navigate", { url: `${base}/?demo&asks=0&lang=${lang}&water=abyss&talk=${talk}&${mark}` });
  await waitFor(talk, () => js(`location.search.endsWith("${mark}")&&!!document.querySelector(".history [data-item]")`).catch(() => false), 8000, 30);
  if (px !== 16) await js(`document.documentElement.style.fontSize="${px}px"`);
  await js("document.fonts.ready.then(()=>true)");
  await sleep(200);
};
const q = s => `document.querySelector(${JSON.stringify(s)})`;
const click = async (s, n = 0) => { await waitFor(s, () => js(`!!document.querySelectorAll(${JSON.stringify(s)})[${n}]`), 2500, 30); await js(`document.querySelectorAll(${JSON.stringify(s)})[${n}].click()`); await sleep(120); };
const push = p => js(`pool.push(${JSON.stringify(p)})`);
const step = (id, verb, what, more = {}) => ({ id, at: Date.now(), verb, what, ok: true, ...more });
const lines = s => js(`[...document.querySelectorAll(${JSON.stringify(s)})].map(n=>n.innerText.replace(/\\s+/g," ").trim())`);

async function check() {
  const only = process.argv.slice(3), pass = async (name, fn) => { if (only.length && !only.some(x => name.startsWith(x))) return; try { await fn(); console.log("过 ", name); } catch (e) { process.exitCode = 1; console.log("没过", name, "\n   ", String(e.message).slice(0, 600)); } };
  await size(390, 844); await media("dark");
  await pass("概括一行、点开、失败的开着、长输出点开才有", async () => {
    await go("fold");
    assert.deepEqual(await lines(".steps .sum"), ["思考 · 读 3 个文件 · 改 2 个文件 · 运行 2 条命令 · 搜索 1 次 · 查网页 1 次 · 调用 1 个工具 2 步失败"]);
    const nodes = await js('document.querySelectorAll("*").length');
    assert.equal(await js('document.querySelectorAll(".steps li").length'), 0);
    await click(".sum");
    assert.equal((await lines(".steps li")).length, 12);
    assert.deepEqual(await lines(".steps .output"), ["ERROR src/home/WeekCard.tsx:42 Expected 7, received 5", "Timed out after 30 s"]);
    assert(!(await js(`${q(".messages")}.textContent`)).includes("day 900"), "长输出没点就塞进了页面");
    await js(`[...document.querySelectorAll("button.step")].find(b=>b.textContent.includes("verbose")).click()`);
    assert((await js(`${q(".messages")}.textContent`)).includes("day 900"));
    assert.deepEqual(await js(`(b=>[b.hidden,b.textContent,b.getAttribute("aria-expanded")])(${q(".steps .more")})`), [false, "展开全文", "false"]);
    const h = await js(`${q("blockquote")}.offsetHeight`);
    await click(".steps .more");
    assert(await js(`${q("blockquote")}.offsetHeight`) > h);
    assert.deepEqual(await js('[...document.querySelectorAll(".steps button")].filter(b=>b.offsetHeight<44).map(b=>b.textContent)'), []);
    // 收起再点开，点过的都记得
    await click(".sum"); await click(".sum");
    assert.equal(await js('document.querySelectorAll(".steps .output").length'), 3);
    console.log("    收着时页面节点", nodes);
  });
  await pass("步骤一步一步来：别的行、展开的输出、滚动位置都不动", async () => {
    await go("live");
    assert.deepEqual(await lines(".steps .sum"), ["前面还有 4 步"]);
    assert.deepEqual((await lines(".steps li")).map(x => x.slice(0, 6)), ["运行 npm", "修改 src", "运行 npm", "思考中..."].map(x => x.slice(0, 6)));
    // 前面垫一组做完的，点开它的输出
    await push({ t: "item", thread: "live", item: { id: "g3", at: Date.now(), t: "steps", list: [step("d1", "run", "ls", { ok: undefined, out: "" })] } });
    assert.equal(await js('document.querySelectorAll(".steps.live").length'), 1, "同时只有一组在做");
    assert.equal(await js('document.querySelectorAll(".steps.settled").length'), 1);
    await click('[data-item=g2] .sum');
    await push({ t: "step", thread: "live", id: "g2", step: step("c5", "run", "npm test weather", { ok: false, out: "ERR\n".repeat(60) }) });
    await sleep(80);
    await js(`(p=>{p.scrollTop=0;globalThis.mark=[...document.querySelectorAll("[data-item],[data-item=g2] li,.output")];globalThis.was=[p.scrollTop,${q(".output")}.getBoundingClientRect().top];globalThis.seen=[];new MutationObserver(l=>seen.push(...l.map(m=>m.target.closest?.("[data-item]")?.dataset.item??"外面"))).observe(p,{childList:true,subtree:true})})(${q(".messages")})`);
    await sleep(60); // 等滚动事件到，页面才知道人离开了底部
    assert.equal(await js(`${q(".latest")}.hidden`), false, "离底部太近，这一条量不出来");
    for (let i = 2; i < 12; i++) { await push({ t: "step", thread: "live", id: "g3", step: step("d" + i, "read", "f" + i) }); await sleep(20); }
    assert.deepEqual(await js(`[mark.every(n=>n.isConnected),[${q(".messages")}.scrollTop,${q(".output")}.getBoundingClientRect().top].join()===was.join(),[...new Set(seen)].join()]`), [true, true, "g3"]);
    assert.deepEqual(await lines('[data-item=g3] li'), ["读取 f8", "读取 f9", "读取 f10", "读取 f11"]);
  });
  for (const reduce of [false, true]) await pass("做完收成一行，" + (reduce ? "减弱动态时直接换" : "淡入") + "，视口里的字不跳", async () => {
    await media("dark", reduce);
    await go("live");
    await push({ t: "item", thread: "live", item: { id: "z", at: Date.now(), t: "say", text: "A\n\n".repeat(60) } });
    await sleep(250);
    // 那一组有半截在视口上面，正看着后面的字
    await js(`(p=>{p.scrollTop+=${q("[data-item=g2]")}.getBoundingClientRect().bottom-p.getBoundingClientRect().top-40})(${q(".messages")})`);
    await sleep(80);
    const top = () => js(`${q("[data-item=z]")}.getBoundingClientRect().top`), a = await top();
    await js(`pool.push({t:"talk",talk:{id:"live",project:"x",title:"T",boss:"Claude",who:"claude",face:"claude",perm:"ask",state:"done",since:Date.now(),jobs:[]}})`);
    const anim = await js(`getComputedStyle(${q(".settled .sum")}).animationName`);
    await sleep(60);
    assert.equal(anim, reduce ? "none" : "step-fade");
    assert(Math.abs(await top() - a) < 1.5, `跳了 ${await top() - a}`);
    assert.equal(await js('document.querySelectorAll(".steps li").length'), 0);
  });
  await media("dark");
  await pass("五种状态、等额度那件能改派、连按只发一次", async () => {
    await go("team");
    await click(".jobs>.fold");
    const l = await lines(".job .result");
    assert(/^\d\d:\d\d$/.test(l[0]) && l[1] === "01:31" && l[2] === "已手动停止" && l[3].startsWith("等待额度恢复，预计 ") && l[4] === "", JSON.stringify(l));
    assert((await lines(".job"))[2].endsWith("核对多天预报接口字段与限流"), "原因又写到标题下面去了");
    await js("globalThis.sent=[];const old=pool.call.bind(pool);pool.call=async(...a)=>{if(a[0]==='talk.move'){sent.push(a[1]);await new Promise(r=>setTimeout(r,300))}return old(...a)}");
    await click(".job", 0);
    assert(!(await lines(".panel-content button")).includes("不等了，改派给其他成员"));
    await click(".panel-head .done");
    await click(".job", 3);
    await js(`(b=>{b.click();b.click()})([...document.querySelectorAll(".panel-content button")].find(b=>b.textContent.startsWith("不等了")))`);
    await sleep(500);
    assert.deepEqual(await js("sent"), [{ talk: "team", job: "j3" }]);
    assert(!(await lines(".panel-content button")).includes("不等了，改派给其他成员"));
  });
  await pass("过程页：正在做的同一套，只动变了的那一行", async () => {
    await go("team");
    await click(".job", 0);
    await waitFor("steps", () => js(`!!${q(".flow .steps.live")}`), 2000, 30);
    await js(`globalThis.mark=[...document.querySelectorAll(".flow>*")]`);
    await push({ t: "step", thread: "t0", id: "y0", step: step("e1", "run", "npm test") });
    assert.deepEqual([await js("mark.every(n=>n.isConnected)"), (await lines(".flow .steps li")).at(-1)], [true, "运行 npm test"]);
    assert.deepEqual(await lines(".flow .sum"), ["前面还有 5 步"]);
  });
  await pass("文件不在了只写那句", async () => {
    await go("fold");
    await push({ t: "item", thread: "fold", item: { id: "p", at: 1, t: "me", text: "", files: ["src/home/old.tsx"] } });
    await click(".messages .file"); await sleep(150);
    assert.deepEqual(await lines(".panel-content"), ["src/home/old.tsx 文件已经不在了"]);
  });
  await pass("输入框提示三种", async () => {
    const hint = () => js(`${q(".capsule textarea")}.placeholder`), l = [];
    await go("fold"); l.push(await hint());
    await go("live"); l.push(await hint());
    await push({ t: "talk", talk: { id: "live", project: "x", title: "T", boss: "Claude", who: "claude", face: "claude", perm: "ask", state: "done", since: 1, jobs: [] } }); l.push(await hint());
    
    assert.deepEqual(l, ["接着说…", "补充要求，或调整方向…", "接着说…"]);
    await size(320, 740); await go("live", "zh", 32); assert.equal(await hint(), "说点什么"); await size(390, 844);
  });
}

const scenes = {
  "收着": ["fold"], "展开": ["fold", async () => { await click(".sum"); await js(`${q(".messages")}.scrollTop=0`); }],
  "展开-长输出": ["fold", async () => { await click(".sum"); await js(`[...document.querySelectorAll("button.step")].find(b=>b.textContent.includes("verbose")).click()`); await js(`${q(".messages")}.scrollTop=1e6`); }],
  "正在做": ["live"], "派活": ["team", async () => { await click(".jobs>.fold"); }], "等额度": ["team", async () => { await click(".job", 3); }],
  "文件没了": ["fold", async lang => { await push({ t: "item", thread: "fold", item: { id: "p", at: 1, t: "me", text: "", files: ["src/home/old.tsx"] } }); await click(".messages .file"); }],
};
const audit = lang => js(`(()=>{const out=[],host=document.querySelector("dialog[open]")||document.querySelector("#chat");
  if(document.documentElement.scrollWidth>innerWidth)out.push("整页横滚");
  for(const n of host.querySelectorAll("*")){if(!(n instanceof HTMLElement)||!n.offsetWidth||n.closest("[inert],[hidden]"))continue;const r=n.getBoundingClientRect(),name=n.className||n.tagName;
    if(r.left<-.6||r.right>innerWidth+.6)out.push("出边 "+name);
    if(n.matches(".messages,.panel-content,.output")&&n.scrollWidth>n.clientWidth+1)out.push("横滚 "+name);
    if(n.matches(".steps .bad,.steps .turn,.result,.result *")&&(n.scrollWidth>n.clientWidth+1&&n.clientWidth||!r.width))out.push("挤掉 "+name);
    if(n.matches(".steps button,.panel-content button,.job")&&r.height<43.9)out.push("太矮 "+name+r.height);
    if(${JSON.stringify(lang)}==="en"&&[...n.childNodes].some(x=>x.nodeType===3&&/\\p{Script=Han}/u.test(x.data)))out.push("中文 "+n.textContent.slice(0,20))}
  for(const l of host.querySelectorAll(".steps :is(.sum,.step),.job .line,.panel-content>.line")){const k=[...l.children].filter(x=>x.offsetWidth).map(x=>x.getBoundingClientRect());for(let i=0;i<k.length;i++)for(let j=i+1;j<k.length;j++)if(Math.min(k[i].right,k[j].right)-Math.max(k[i].left,k[j].left)>1&&Math.min(k[i].bottom,k[j].bottom)-Math.max(k[i].top,k[j].top)>1)out.push("重叠 "+l.className)}
  return [...new Set(out)]})()`);
async function layout() {
  const bad = []; let n = 0;
  await media("dark");
  for (const w of [320, 390, 820]) { await size(w, 844); for (const lang of ["zh", "en"]) for (const [name, [talk, act]] of Object.entries(scenes)) {
    await go(talk, lang); await act?.(lang);
    for (const px of [16, 32]) { await js(`document.documentElement.style.fontSize="${px}px"`); await sleep(130); const l = await audit(lang); n++; if (l.length) bad.push([w, lang, name, px, l.slice(0, 5)]); }
  } }
  console.log("steps layouts", n, "issues", bad.length); for (const b of bad.slice(0, 20)) console.log(JSON.stringify(b));
  if (bad.length) process.exitCode = 1;
}
async function shots() {
  await mkdir(out, { recursive: true });
  const snap = async (name, clip) => writeFile(path.join(out, name + ".jpg"), Buffer.from((await send("Page.captureScreenshot", { format: "jpeg", quality: 90, ...(clip ? { clip: { ...clip, scale: 1 } } : {}) })).data, "base64"));
  const take = async (name, key, lang, px) => { const [talk, act] = scenes[key]; await go(talk, lang, px); await act?.(lang); await sleep(250); const l = await audit(lang); if (l.length) { console.log(name, l); process.exitCode = 1; } await snap(name); };
  for (const tone of ["dark", "light"]) { await media(tone); await size(390, 844, 2); for (const lang of ["zh", "en"]) for (const key of Object.keys(scenes)) await take(`${key}-${tone}-${lang}`, key, lang); }
  await media("dark");
  await size(320, 740, 2); await take("窄屏320", "展开", "zh");
  await size(390, 844, 2); await take("字号200", "展开", "zh", 32); await take("字号200-派活", "派活", "en", 32);
  // 桌面：同一份数据，失败的两步替它点开
  phone = false; // 桌面的预览没有后台，秒表和报错都不算
  await size(1440, 1760, 1.5, false);
  await send("Page.navigate", { url: base + "/desk.html" });
  await waitFor("desk", () => js("!!window.compare").catch(() => false), 8000, 50);
  const said = await js(`(()=>{const d=(${data})("zh"),members=["claude","codex"].map((id,i)=>({id,name:["Claude","Codex"][i],base:id,harness:id,kind:"sub",state:"ready",models:[{id:"m",name:"M",efforts:["low","high"]}]}));
    const jobs=d.jobs.map(j=>({id:j.id,ses:j.thread,who:j.who,title:j.title,lane:"dev",task:"x",steps:1,files:[],state:j.state==="cut"||j.state==="done"?"done":j.state==="ask"?"wait":"work",cut:j.why,hold:j.hold,from:j.from,to:j.to,result:j.state==="done"?j.now:undefined}));
    const talk={id:"a0",project:"p0",boss:"claude",title:d.lines.fold[0].text,mode:"split",model:"m",effort:"high",perm:"ask",at:d.at,touched:d.now,state:"work",jobs,ses:jobs.map((j,i)=>({id:j.ses,who:j.who,model:"m",effort:"high",at:j.from,n:i+1,used:0,cap:0})),rounds:[{from:d.at}],marks:[],tokens:{},used:0,cap:0};
    const l=d.lines,asks=[{id:"q",at:d.at,project:"p0",talk:"a0",job:"j4",who:"claude",by:"claude",kind:"run",title:"请求运行此命令",detail:"npm test"}];
    const r=window.compare({state:{members,projects:[{id:"p0",name:"天气小站",path:"/x",boss:"claude",at:d.at,memo:[],keep:false,spend:{}}],talks:[talk],asks,settings:{lang:"zh",theme:"dark",lean:true,full:85}},lines:{a0:[l.fold[0],l.fold[1],l.fold[2],l.team[1],l.live[1]]}},"g1 a8 b2");return JSON.stringify(r)})()`);
  console.log("desktop", said.slice(0, 300));
  await sleep(700);
  await js(`document.querySelector("#talk").closest("#chat")?.scrollTo(0,0)`);
  await sleep(200);
  await snap("桌面");
  console.log("shots", out);
}
try { await ({ check, layout, shots })[task](); }
finally {
  console.log("browser issues", issues.slice(0, 8));
  if (issues.length) process.exitCode = 1;
  cdp.close(); chrome.proc.kill("SIGTERM"); server.close(); server.closeAllConnections();
  await sleep(300);
  await rm(tmp, { recursive: true, force: true }).catch(() => {});
}
process.exit(process.exitCode ?? 0);
