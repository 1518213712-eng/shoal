// nice -n 10 node phone/test/prose.mjs check | perf | shots   回复的排版：手势、边写边排、长按、滚动、快慢，和桌面并排的图。OUT 换出图的目录
import { strict as assert } from "node:assert";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { CdpClient, dispatchTouch, evalIn, launchChrome, sleep, waitFor } from "./chrome.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), out = path.resolve(process.env.OUT || path.join(root, "dist/pocket/four")), task = process.argv[2];
const read = file => readFile(path.join(root, file), "utf8");
const bundle = async (options, plugin) => (await build({ bundle: true, write: false, format: "iife", minify: true, target: "chrome110", loader: { ".png": "dataurl", ".svg": "dataurl" }, ...options, plugins: [{ name: "test", setup: plugin }] })).outputFiles[0].text;
// 和正式的脚本只差一处：把演示的客户端露出来，好从外面推消息
const page = await bundle({ entryPoints: [path.join(root, "phone/src/main.ts")] }, b => {
  b.onResolve({ filter: /deep\.ts\?raw$/ }, () => ({ path: path.join(root, "app/src/deep.ts"), namespace: "light" }));
  b.onLoad({ filter: /./, namespace: "light" }, async a => ({ contents: await readFile(a.path, "utf8"), loader: "text" }));
  b.onLoad({ filter: /phone\/src\/demo\.ts$/ }, async a => {
    const src = await readFile(a.path, "utf8"), hook = "private version = 0;";
    assert(src.includes(hook));
    return { contents: src.replace(hook, "private version = (globalThis.pool = this, 0);"), loader: "ts" };
  });
});
// 桌面用它自己的 md() 和样式，只把连后台的那一层换成空的
const desk = await bundle({ stdin: { contents: 'import{md}from"./app/src/md";import{latin}from"./product/prose";Object.assign(globalThis,{md,latin})', resolveDir: root } }, b => {
  b.onResolve({ filter: /^\.\/live$/ }, () => ({ path: "live", namespace: "stub" }));
  b.onLoad({ filter: /./, namespace: "stub" }, () => ({ contents: "export const shell=undefined" }));
});
const types = { woff2: "font/woff2", html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", png: "image/png", webp: "image/webp" };
const server = http.createServer(async (req, res) => {
  const name = new URL(req.url, "http://x").pathname, type = types[name.split(".").pop()] ?? types.html;
  const send = body => { res.writeHead(200, { "Content-Type": type }); res.end(body); };
  try {
    if (name === "/phone.js") return send(page);
    if (name === "/desk.js") return send(desk);
    if (name === "/desk.html") return send('<!doctype html><link rel="stylesheet" href="/desk.css"><script src="/desk.js"></script><body style="visibility:visible"><main id="work" style="all:unset;display:block"><div id="talk"></div></main>');
    if (name === "/desk.css") return send(await readFile(path.join(root, "app/dist/main.css")));
    send(await readFile(path.join(root, name.endsWith(".woff2") ? "app/fonts/slices" : "phone/dist", path.basename(name) || "index.html")));
  } catch { res.writeHead(name === "/favicon.ico" ? 204 : 404).end(); }
});
await new Promise(ok => server.listen(0, "127.0.0.1", ok));
await mkdir(out, { recursive: true });
const tmp = await mkdtemp(path.join(os.tmpdir(), "prose-")), chrome = await launchChrome(tmp), cdp = new CdpClient(chrome.wsUrl);
await cdp.connect();
const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
const js = x => evalIn(cdp, sid, x), send = (method, args = {}) => cdp.send(method, args, sid), issues = [];
cdp.on(sid, "Runtime.exceptionThrown", e => issues.push("exception " + e.exceptionDetails.exception?.description?.slice(0, 170)));
cdp.on(sid, "Runtime.consoleAPICalled", e => { if (e.type === "error") issues.push("console error"); });
await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
const base = "http://127.0.0.1:" + server.address().port;
const size = (width, height, deviceScaleFactor = 1) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: true });
const media = (value, reduce = true) => send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }, { name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }] });
const demo = async (q = "talk=switch", lang = "zh") => {
  const query = "demo&lang=" + lang + "&water=abyss&" + q;
  await send("Page.navigate", { url: base + "/?" + query });
  await waitFor("demo", () => js('location.search==="?' + query + '" && !!document.querySelector(".answer")').catch(() => false), 6000, 40);
  await js("document.fonts.ready.then(()=>true)");
  await sleep(250);
};
const say = (id, text, more = {}) => js("pool.push(" + JSON.stringify({ t: "item", thread: "switch", item: { id, at: 1, t: "say", text, ...more } }) + ")");
const add = (id, from, text) => js("pool.push(" + JSON.stringify({ t: "add", thread: "switch", id, from, text }) + ")");
const at = id => `document.querySelector('[data-item="${id}"]')`;
const { remote } = JSON.parse(await read("product/mobile/words.json"));
const wide = "五种水各有深浅两套：\n\n| 水色 | 深色底 | 浅色底 | 强调色 | 说明 |\n|---|---|---|---|---|\n| 深海 | `#0b1020` | `#edf3ff` | 蓝 | 默认的一套，正文 **7:1** |\n| 珊瑚礁 | `#03151a` | `#e9fbf8` | 青 | 水面线最亮 |\n| 余烬 | `#1a0c08` | `#fff4ec` | 橙 | |\n\n都量过了。";
const deep = "上线前要做的：\n\n1. 接口\n   - 换成新的\n     - 超时四秒，过了就放弃，再试一次还不行就退回上一次的数据\n     - 失败退回\n   - 缓存 30 分钟\n2. 页面\n   - [x] 七天卡片\n   - [ ] 夜里的图标\n10. 发布\n    1. 先备份\n    2. 再替换";
const long = (remote.zh.reply + "\n\n").repeat(100).slice(0, 30000);

async function check() {
  await size(402, 874);
  await media("dark");
  await demo();
  const cases = JSON.parse(await read("product/mobile/prose.json"));
  const harsh = "`" + "a".repeat(300) + "` " + "https://example.org/" + "b".repeat(200) + "\n\n| 很长的一列" + "字".repeat(60) + " | 短 | " + "x".repeat(120) + " |\n|---|---|---|\n| 好 | 没有了 | 每天十几次 |\n\n```typescript\n" + "const_".repeat(60) + "\n```\n\n" + Array.from({ length: 12 }, (_, i) => " ".repeat(i * 2) + "- 第" + i + "层，这一层的字也要折得开").join("\n");
  for (const [i, text] of [...cases.map(c => c.text), harsh, wide, deep, remote.en.reply].entries()) await say("s" + i, text);
  const audit = `[...document.querySelectorAll(".answer")].flatMap(root=>{
    const bad=[],box=root.getBoundingClientRect();
    for(const n of [root,...root.querySelectorAll("*")]){
      if(!n.getClientRects().length||n.closest("svg"))continue;
      const r=n.getBoundingClientRect(),s=getComputedStyle(n);
      if(r.left<-.6||r.right>innerWidth+.6)bad.push("出边 "+n.tagName+" "+Math.round(r.right));
      if(["auto","scroll"].includes(s.overflowX)&&n.scrollWidth>n.clientWidth+1||s.display!=="inline"&&n.scrollWidth>n.clientWidth+1)bad.push("横滚 "+n.tagName+(n.scrollWidth-n.clientWidth));
    }
    for(const top of root.querySelectorAll(".code-top")){
      const a=top.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(top.nextSibling);
      if([...range.getClientRects()].some(b=>b.left<a.right-.5&&b.right>a.left+.5&&b.top<a.bottom-.5&&b.bottom>a.top+.5))bad.push("代码压着复制");
      const b=top.querySelector("button").getBoundingClientRect();if(b.width<44||b.height<44)bad.push("复制太小");
    }
    const kids=[...root.children].map(n=>n.getBoundingClientRect());
    kids.forEach((r,i)=>{if(i&&r.top<kids[i-1].bottom-.6)bad.push("重叠")});
    return bad.map(x=>root.parentElement.dataset.item+" "+x);
  })`;
  let total = 0;
  for (const w of [320, 402, 820]) for (const px of [16, 20, 24, 32]) {
    await size(w, 874);
    await js(`document.documentElement.style.fontSize="${px}px"`);
    await sleep(120);
    const bad = await js(audit);
    if (await js('(p=>p.scrollWidth>p.clientWidth+1)(document.querySelector(".messages"))||document.documentElement.scrollWidth>innerWidth')) bad.push("页面横滚");
    if (bad.length) issues.push([w, px, ...new Set(bad)].join(" "));
    total++;
  }
  console.log("replies", cases.length + 4, "layouts", total);
  await js('document.documentElement.style.fontSize=""');
  await size(402, 874);

  // 从表格和代码块上起手也能换页
  await demo();
  await media("dark", false);
  for (const [what, x, to, want] of [["td", 21, 330, "1"], [".code", 21, 330, "1"], [".code", 381, 70, "-1"]]) {
    await js(`document.querySelector(".answer ${what}").scrollIntoView({block:"center"})`);
    await sleep(80);
    const y = await js(`(r=>r.top+Math.min(r.height/2,14))(document.querySelector(".answer ${what}").getBoundingClientRect())`);
    assert(await js(`!!document.elementFromPoint(${x},${y})?.closest(".answer ${what === "td" ? ".tbl" : what}")`), what + " 不在手指下面");
    await dispatchTouch(cdp, sid, "touchStart", [{ x, y }]);
    for (let i = 1; i <= 10; i++) { await sleep(16); await dispatchTouch(cdp, sid, "touchMove", [{ x: x + (to - x) * i / 10, y }]); }
    await dispatchTouch(cdp, sid, "touchEnd", []);
    await waitFor("换页 " + what, () => js(`document.querySelector("#app").dataset.page==="${want}"`), 1500, 30);
    await sleep(500);
    await js(want === "1" ? 'document.querySelector("#shade").click()' : 'document.querySelector("#screen .extra").click()');
    await sleep(600);
  }
  console.log("swipe ok");

  // 边写边排：记住每个块的节点，选中一段，看写完以后还是不是它们
  await say("w", "", { live: true });
  const source = remote.zh.reply;
  await js(`window.seen=[];window.draws=0;new MutationObserver(()=>draws++).observe(${at("w")}.querySelector(".answer"),{childList:true,subtree:true,characterData:true});
    window.watch=setInterval(()=>{const a=${at("w")}?.querySelector(".answer");if(a&&/\\*\\*|\`|\\||\\]\\(|^#/m.test([...a.querySelectorAll("p,h3,h4,h5,td,th")].map(n=>n.innerText).join("\\n")))seen.push(a.innerText.slice(-30))},16);void 0`);
  const began = performance.now();
  let first = false, kept = 0;
  for (let i = 0; i < source.length; i += 4) {
    await add("w", i, source.slice(i, i + 4));
    if (!first && i > source.indexOf("- `src")) {
      first = true;
      await sleep(120);
      await js(`window.old=[...${at("w")}.querySelector(".answer").children].slice(0,2);getSelection().selectAllChildren(old[0]);window.picked=getSelection().toString();void 0`);
      await js(`(p=>{p.scrollTop-=200})(document.querySelector(".messages"))`);
      kept = await js('document.querySelector(".messages").scrollTop');
    }
    await sleep(12);
  }
  const took = performance.now() - began;
  await say("w", source);
  await sleep(150);
  const flow = await js(`({draws,seen,same:old.every((n,i)=>${at("w")}.querySelector(".answer").children[i]===n),picked:picked&&getSelection().toString()===picked,top:document.querySelector(".messages").scrollTop,html:${at("w")}.querySelector(".answer").innerHTML===${at("2")}.querySelector(".answer").innerHTML})`);
  console.log("stream", Math.round(took) + "ms", "draws", flow.draws, "marks seen", flow.seen.length, "same", flow.same, "selection", flow.picked, "scroll", kept, flow.top, "final", flow.html);
  assert(flow.draws <= took / 100 + 3 && !flow.seen.length && flow.same && flow.picked && Math.abs(flow.top - kept) < 1 && flow.html);
  await js("clearInterval(watch)");

  // 名单到了路径才能点，点开看文件；网址长按能复制，点了不在本页打开
  await demo();
  assert.equal(await js('document.querySelector(".answer [data-path]").getAttribute("role")'), "link");
  await js('document.querySelector(".answer [data-path]").click()');
  await waitFor("看文件", () => js('document.querySelector("#pocket-layer .panel-content b")?.textContent==="src/api/forecast.ts"'), 1500, 30);
  await js('document.querySelector("#pocket-layer .done").click()');
  await say("x", "不在名单里的 `src/other.ts` 和 /etc/hosts.txt，[网址](https://example.org/path)");
  assert.equal(await js(`[...${at("x")}.querySelectorAll("[data-path]")].filter(n=>n.getAttribute("role")||n.tabIndex>=0).length`), 0);
  await js(`${at("x")}.querySelector("[data-path]").click()`);
  assert(await js('document.querySelector("#pocket-layer").hidden'));
  await js(`window.copied=[];Object.defineProperty(navigator,"clipboard",{value:{writeText:async s=>void copied.push(s)}});${at("x")}.scrollIntoView();void 0`);
  const p = await js(`(r=>({x:r.left+12,y:r.top+r.height/2}))(${at("x")}.querySelector("a").getClientRects()[0])`);
  assert(await js(`!!document.elementFromPoint(${p.x},${p.y})?.closest("a")`), "链接不在手指下面 " + JSON.stringify(p));
  await dispatchTouch(cdp, sid, "touchStart", [p]);
  await sleep(620);
  await dispatchTouch(cdp, sid, "touchEnd", []);
  await sleep(120);
  assert.deepEqual(await js('[...document.querySelectorAll("#pocket-layer .panel-head h2,#pocket-layer .choice")].map(n=>n.textContent)'), ["https://example.org/path", "复制"]);
  await js('document.querySelector("#pocket-layer .choice").click()');
  await sleep(60);
  const p2 = await js(`(r=>({x:r.left+30,y:r.top+12}))(${at("2")}.querySelector("h5").getBoundingClientRect())`);
  if (p2.y < 100) await js(`${at("2")}.querySelector("h5").scrollIntoView({block:"center"})`);
  const q2 = await js(`(r=>({x:r.left+30,y:r.top+12}))(${at("2")}.querySelector("h5").getBoundingClientRect())`);
  await dispatchTouch(cdp, sid, "touchStart", [q2]);
  await sleep(620);
  await dispatchTouch(cdp, sid, "touchEnd", []);
  await sleep(120);
  const options = await js('[...document.querySelectorAll("#pocket-layer .choice")].map(n=>n.textContent)');
  await js('document.querySelectorAll("#pocket-layer .choice")[0].click()');
  await sleep(60);
  await js(`${at("2")}.querySelector(".code-top button").click()`);
  await sleep(60);
  const copied = await js("copied");
  console.log("menu", options.join("/"), "copied", copied.map(s => s.length).join("/"));
  assert.deepEqual(options, ["复制", "选字", "引用到输入框"]);
  assert.deepEqual(copied, ["https://example.org/path", source, "const days = await forecast(city, { days: 7 });"]);

  // 任务页：要求和交回的内容都排好，自己说的照原样；往下写的时候前面选中的字还在
  await demo("talk=week");
  await js('document.querySelector(".messages .job").click()');
  await waitFor("过程", () => js('!!document.querySelector("[data-job] .answer")'), 2000, 30);
  const thread = await js('document.querySelector("[data-job]").dataset.job'), tell = p => js("pool.push(" + JSON.stringify({ thread, ...p }) + ")");
  await tell({ t: "item", item: { id: "want", at: 1, t: "say", by: "Claude", text: "只改 **这一个** 文件：`src/home/WeekCard.tsx`，别碰 `src/other.ts`" } });
  await tell({ t: "item", item: { id: "mine", at: 1, t: "me", text: "**原样**" } });
  await tell({ t: "item", item: { id: "give", at: 1, t: "say", live: true, text: source.slice(0, 60) } });
  await js('getSelection().selectAllChildren([...document.querySelectorAll("[data-job] .answer p")].find(n=>n.textContent.startsWith("只改")));void 0');
  await tell({ t: "add", id: "give", from: 60, text: source.slice(60) });
  await sleep(200);
  await tell({ t: "item", item: { id: "give", at: 1, t: "say", text: source } });
  await sleep(200);
  const work = await js('({table:document.querySelectorAll("[data-job] table").length,bold:[...document.querySelectorAll("[data-job] .answer b")].map(n=>n.textContent),mine:[...document.querySelectorAll("[data-job] .mine")].some(n=>n.textContent==="**原样**"),links:[...document.querySelectorAll("[data-job] [data-path][role=link]")].map(n=>n.textContent),picked:getSelection().toString(),wide:(p=>p.scrollWidth-p.clientWidth)(document.querySelector("[data-job]"))})');
  console.log("job", JSON.stringify(work));
  assert(work.table === 1 && work.bold.includes("这一个") && work.mine && work.links.join() === "src/home/WeekCard.tsx" && work.picked.startsWith("只改") && work.wide <= 1);

  // 带表格和代码的长回复滚出去再滚回来
  await demo();
  await say("t0", source + "\n\n" + wide + "\n\n" + source);
  for (let i = 1; i < 70; i++) await say("t" + i, i % 9 ? "短的 " + i : source);
  const back = await js(`(async()=>{
    const p=document.querySelector(".messages"),step=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))),n=()=>${at("t0")};
    p.scrollTop=0;await step();
    for(let i=0;i<400&&!n();i++){p.scrollTop+=500;await step();}
    // 没露过面的行先按估的高度占位，走一遍都量过，再看滚出去滚回来
    for(p.scrollTop=0;p.scrollTop<p.scrollHeight-p.clientHeight-2;p.scrollTop+=400)await step();
    for(;p.scrollTop>1;p.scrollTop-=400)await step();
    for(let i=0;i<400&&!n();i++){p.scrollTop+=500;await step();}
    n().scrollIntoView();await step();await step();
    const first=n(),was=[p.scrollTop,p.scrollHeight,n().getBoundingClientRect().height,n().getBoundingClientRect().top];
    let gone=0,jump=0;
    for(const way of [1,-1]) for(let i=0;i<40;i++){
      const mark=[...p.querySelectorAll("[data-item]")].find(x=>x.getBoundingClientRect().bottom>200),y=mark.getBoundingClientRect().top,s=p.scrollTop,go=Math.min(p.scrollHeight-p.clientHeight,Math.max(0,s+way*400))-s;
      p.scrollTop=s+go;await step();
      if(mark.isConnected)jump=Math.max(jump,Math.abs(mark.getBoundingClientRect().top-y+go));
      if(!n())gone++;
    }
    p.scrollTop=was[0];await step();
    return {gone,jump,fresh:first!==n(),was,now:[p.scrollTop,p.scrollHeight,n().getBoundingClientRect().height,n().getBoundingClientRect().top]};
  })()`);
  console.log("return", JSON.stringify(back));
  assert(back.gone && back.fresh && back.jump < 1.5);
  back.was.forEach((v, i) => assert(Math.abs(v - back.now[i]) < 1.5, "高度跳了"));
}

async function perf() {
  await size(402, 874, 2);
  await media("dark", false);
  await send("Performance.enable");
  const cost = async () => { const { metrics } = await send("Performance.getMetrics"), of = n => metrics.find(m => m.name === n).value * 1000; return of("ScriptDuration") + of("LayoutDuration") + of("RecalcStyleDuration"); };
  for (const rate of [1, 4]) {
    await demo();
    await send("Emulation.setCPUThrottlingRate", { rate });
    const open = [];
    for (let i = 0; i < 5; i++) {
      open.push(await js(`(async()=>{const text=${JSON.stringify(long)}+${i},at=performance.now();pool.push({t:"item",thread:"switch",item:{id:"long",at:1,t:"say",text,by:"${i}"}});await new Promise(r=>requestAnimationFrame(()=>setTimeout(r)));return performance.now()-at})()`));
      await sleep(250);
    }
    const frames = [];
    let last = await cost();
    for (let i = 0; i < 150; i++) {
      await js(`new Promise(r=>requestAnimationFrame(()=>{const p=document.querySelector(".messages");p.scrollTop=(p.scrollHeight-p.clientHeight)*${(.5 + .5 * Math.cos(i * Math.PI / 75)).toFixed(4)};requestAnimationFrame(()=>r())}))`);
      const now = await cost();
      frames.push((now - last) / 2);
      last = now;
    }
    // 边写边排时每次重排要多久
    await say("live", long.slice(0, 29000), { live: true });
    const live = [];
    for (let i = 29000; i < 29400; i += 20) {
      await sleep(110);
      const was = await cost();
      await add("live", i, long.slice(i, i + 20));
      await js("new Promise(r=>setTimeout(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())),20))");
      live.push(await cost() - was);
    }
    await js(`(()=>{const n=document.querySelector('[data-item="live"] .answer');if(!n||n.textContent.length<15000||document.querySelector('[data-item="long"] .answer').textContent.length<15000)throw Error("没画出来")})()`);
    const mid = a => a.toSorted((x, y) => x - y)[a.length >> 1].toFixed(1), top = a => Math.max(...a).toFixed(1), p95 = a => a.toSorted((x, y) => x - y)[Math.floor(a.length * .95)].toFixed(1);
    console.log(`cpu/${rate}`, "open", mid(open), "max", top(open), "| scroll per frame", mid(frames), "p95", p95(frames), "| stream 29000", mid(live), "max", top(live));
    if (rate === 1 && (Math.max(...open) > 300 || Number(mid(frames)) > 5)) issues.push("slow");
  }
  await send("Emulation.setCPUThrottlingRate", { rate: 1 });
}

async function shots() {
  const snap = async (name, clip) => { const { data } = await send("Page.captureScreenshot", { format: "jpeg", quality: 92, ...(clip ? { clip: { ...clip, scale: 1 }, captureBeyondViewport: true } : {}) }); const b = Buffer.from(data, "base64"); if (name) await writeFile(path.join(out, name + ".jpg"), b); return data; };
  const paint = {}, tall = 1240;
  for (const theme of ["dark", "light"]) for (const lang of ["zh", "en"]) {
    await size(402, tall, 2);
    await media(theme);
    await demo("talk=switch", lang);
    await js('document.querySelector(".messages").scrollTop=0');
    await sleep(200);
    const data = await snap(`reply-${theme}-${lang}`);
    if (lang === "zh") paint[theme] = { data, vars: await js(`(s=>Object.fromEntries([...document.documentElement.style,...document.body.style].filter(k=>/^--(w-|sky)/.test(k)).map(k=>[k,s.getPropertyValue(k)])))(getComputedStyle(document.body))`), box: await js('(r=>({x:0,y:r.top-16,width:402,height:r.height+22}))(document.querySelector(".answer").getBoundingClientRect())') };
  }
  await media("dark");
  await size(402, 2600, 2);
  await demo();
  await js('document.documentElement.style.fontSize="32px"');
  await js('document.querySelector(".messages").scrollTop=0');
  await sleep(250);
  await snap("reply-largest");
  await size(402, 874, 2);
  await demo();
  for (const [name, text] of [["table-wide", wide], ["list-deep", deep]]) {
    await say("one", text, { at: Date.now() });
    await js(`document.querySelectorAll("[data-item]").forEach(n=>n.hidden=n.dataset.item!=="one")`);
    await js('document.querySelector(".messages").scrollTop=0');
    await sleep(150);
    await snap(name);
  }
  // 左边桌面、右边网页，同一条回复、同一种水
  const rows = [];
  for (const theme of ["dark", "light"]) {
    await size(620, 900, 2);
    await media(theme);
    await send("Page.navigate", { url: base + "/desk.html" });
    await waitFor("desk", () => js("!!window.md&&!!document.querySelector('#talk')").catch(() => false), 4000, 40);
    await js(`(()=>{const h=document.documentElement;Object.assign(h.dataset,{hue:"abyss",theme:"${theme === "dark" ? "black" : "white"}",font:"serif"});for(const[k,v]of Object.entries(${JSON.stringify(paint[theme].vars)}))h.style.setProperty(k,v);
      document.body.style.cssText="visibility:visible;display:block;margin:0;height:auto;overflow:visible;background:linear-gradient(var(--sky-top),var(--w-deep))";
      const text=${JSON.stringify(remote.zh.reply)},n=document.createElement("div");n.className="say"+(latin(text)?" lat":"");n.style.cssText="position:fixed;left:0;top:0;padding:16px 24px;width:620px;box-sizing:border-box";n.innerHTML=md(text);document.querySelector("#talk").replaceChildren(n)})()`);
    await js("document.fonts.ready.then(()=>true)");
    await sleep(300);
    const height = await js('document.querySelector(".say").getBoundingClientRect().height');
    rows.push({ desk: await snap("", { x: 0, y: 0, width: 620, height }), web: paint[theme].data, box: paint[theme].box, height, back: theme === "dark" ? "#0b1020" : "#edf3ff", ink: theme === "dark" ? "#e0eeff" : "#132339" });
  }
  await send("Page.navigate", { url: "about:blank" });
  await sleep(100);
  const b64 = await js(`(async()=>{
    const rows=${JSON.stringify(rows)},pic=async s=>{const i=new Image;i.src="data:image/jpeg;base64,"+s;await i.decode();return i},c=document.createElement("canvas"),g=c.getContext("2d");
    const high=rows.map(r=>Math.max(r.height,r.box.height)*2+110);c.width=(620+402)*2+120;c.height=high.reduce((a,b)=>a+b);let y=0;
    for(const [i,r] of rows.entries()){g.fillStyle=r.back;g.fillRect(0,y,c.width,high[i]);g.fillStyle=r.ink;g.font="600 30px system-ui";g.fillText("桌面",40,y+56);g.fillText("手机网页",1320,y+56);
      g.drawImage(await pic(r.desk),40,y+80);const b=r.box;g.drawImage(await pic(r.web),b.x*2,b.y*2,b.width*2,b.height*2,1320,y+80,b.width*2,b.height*2);y+=high[i]}
    return c.toDataURL("image/jpeg",.92).split(",")[1]})()`);
  await writeFile(path.join(out, "compare.jpg"), Buffer.from(b64, "base64"));
  console.log("shots", out);
}
try { await ({ check, perf, shots })[task](); }
finally {
  console.log("browser issues", issues.slice(0, 12));
  if (issues.length) process.exitCode = 1;
  cdp.close();
  chrome.proc.kill("SIGTERM");
  server.close();
  server.closeAllConnections();
  await sleep(300);
  await rm(tmp, { recursive: true, force: true }).catch(() => {});
}
