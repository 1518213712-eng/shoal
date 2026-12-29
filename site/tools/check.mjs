#!/usr/bin/env node
// 官网自查。node site/tools/check.mjs [份…]，不写就全跑（测帧率的 fps 除外，要单独点名）。
// 每份一分钟左右，一次只开一个浏览器；全程不出本机。截图落在 --shots 指的目录。
import { readFile, readdir, stat, mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { inflateSync } from "node:zlib";
import { loadavg } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chrome } from "./ocean/chrome.mjs";

const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i < 0 ? "" : args.splice(i, 2)[1]; };
const shots = opt("--shots"), dist = path.resolve(opt("--dist") || path.join(import.meta.dirname, "../dist"));
const SIZES = { w1920: [1920, 1080], w1440: [1440, 900], w1180: [1180, 820], w390: [390, 844], w360: [360, 740] };
// iPhone App 那章停几回看图来了几张
const BEATS = await readFile(path.join(dist, "index.html"), "utf8").then((s) => { const n = (s.match(/data-beat=/g) ?? []).length; return Array.from({ length: n }, (_, i) => (i + .25) / n); }, () => []);
const PARTS = ["files", "changelog", ...Object.keys(SIZES).flatMap((k) => [k + ":zh", k + ":en"]), "static", "quiet", "keys", "fonts", "load", "sharp"], pick = (args.length ? args : PARTS).flatMap((p) => p in SIZES ? [p + ":zh", p + ":en"] : p);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".vtt": "text/vtt", ".json": "application/json", ".txt": "text/plain; charset=utf-8" };
/** 软件里删掉的功能，页面和文案里一处不留。 */
const GONE = [/\u7ad6\u5c4f/, /\u7761\u7720/, /\u91cd\u542f/, /\u5b9a\u65f6/, /\bBark\b/i, /\u591c\u91cc\u53eb\u9192/, /\bportrait\b/i, /\b(a?sleep(s|ing)?)\b/i, /\brestart/i, /\bschedule/i];
const bad = [], note = [];
const flag = (tag, s) => { const line = `${tag}：${s}`; if (!bad.includes(line)) { bad.push(line); console.log("  ✗ " + line); } };

const server = createServer(async (q, r) => {
  let f = path.join(dist, path.normalize(decodeURIComponent(new URL(q.url, "http://x").pathname))); if (f.endsWith("/")) f += "index.html";
  try {
    const b = await readFile(f), type = TYPES[path.extname(f)] ?? "application/octet-stream", m = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? "");
    if (m) { const a = +m[1], z = m[2] ? Math.min(+m[2], b.length - 1) : b.length - 1; r.writeHead(206, { "content-type": type, "content-range": `bytes ${a}-${z}/${b.length}`, "content-length": z - a + 1 }).end(b.subarray(a, z + 1)); }
    else r.writeHead(200, { "content-type": type, "content-length": b.length }).end(b);
  } catch { r.writeHead(404).end(); }
}).listen(0, "127.0.0.1");
await new Promise((ok) => server.once("listening", ok));
const home = `http://127.0.0.1:${server.address().port}/`;

/** 只解 Chrome 截图会用到的那几种 PNG：8 位、不隔行。 */
function decode(buf) {
  let at = 8, w = 0, h = 0, n = 3; const parts = [];
  while (at < buf.length) { const len = buf.readUInt32BE(at), type = buf.toString("latin1", at + 4, at + 8), d = buf.subarray(at + 8, at + 8 + len); if (type === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); n = d[9] === 6 ? 4 : 3; } else if (type === "IDAT") parts.push(d); at += len + 12; }
  const raw = inflateSync(Buffer.concat(parts)), row = w * n, px = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)], s = y * (row + 1) + 1, o = y * row;
    for (let x = 0; x < row; x++) {
      const a = x >= n ? px[o + x - n] : 0, b = y ? px[o + x - row] : 0, c = x >= n && y ? px[o + x - row - n] : 0; let p = 0;
      if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1; else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[o + x] = raw[s + x] + p;
    }
  }
  return { w, h, n, px };
}
const lin = Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
const light = (r, g, b) => .2126 * lin[r | 0] + .7152 * lin[g | 0] + .0722 * lin[b | 0];
/** 字底下最差的一格：水的一格是 4×6，按这么大一块取平均，逐格挪。 */
function worst(img, r, ink, seen) {
  let low = 99; const x1 = Math.min(img.w - 4, Math.floor(r.x + r.w)), y1 = Math.min(img.h - 6, Math.floor(r.y + r.h));
  for (let y = Math.max(0, Math.ceil(r.y)); y <= y1 - 5; y += 3) for (let x = Math.max(0, Math.ceil(r.x)); x <= x1 - 3; x += 2) {
    let R = 0, G = 0, B = 0; for (let j = 0; j < 6; j++) for (let i = 0; i < 4; i++) { const o = ((y + j) * img.w + x + i) * img.n; R += img.px[o]; G += img.px[o + 1]; B += img.px[o + 2]; }
    R /= 24; G /= 24; B /= 24; const f = (c, b) => c * seen + b * (1 - seen), a = light(f(ink[0], R), f(ink[1], G), f(ink[2], B)), b = light(R, G, B), k = (Math.max(a, b) + .05) / (Math.min(a, b) + .05); if (k < low) low = k;
  }
  return low;
}

// 页面里跑的那一段：把看得见的字一行一行量出来，顺手查出屏、被截、叠在一起、按钮大小
const LOOK = `(()=>{const W=innerWidth,H=innerHeight,out=[],lines=[],R=document.documentElement,show=R.classList.contains("show"),en=R.lang==="en",han=/[\\u4e00-\\u9fff]/;
if(R.scrollWidth>W||document.body.scrollWidth>W+1)out.push("横向溢出 "+Math.max(R.scrollWidth,document.body.scrollWidth));
const seen=(e)=>{let o=1;for(let n=e;n;n=n.parentElement){const c=getComputedStyle(n);if(c.visibility==="hidden"||c.display==="none")return 0;o*=+c.opacity}return o};
const it=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
for(let n=it.nextNode();n;n=it.nextNode()){const s=n.data.trim(),e=n.parentElement;if(!s||e.closest("script,style,noscript,canvas,.sr,.skip,video,.live,#brand"))continue;if(!e.checkVisibility())continue;const o=seen(e);if(o<.6)continue;
const g=document.createRange();g.selectNodeContents(n);const rows=[];for(const r of g.getClientRects()){if(r.width<1||r.height<1)continue;const l=rows.find(q=>Math.abs(q.y-r.y)<4);if(l){const x=Math.min(l.x,r.x);l.w=Math.max(l.x+l.w,r.right)-x;l.x=x}else rows.push({x:r.x,y:r.y,w:r.width,h:r.height})}
const c=getComputedStyle(e),m=c.color.match(/[\\d.]+/g).map(Number),ink=/^color\\(/.test(c.color)?m.slice(0,3).map(v=>v*255):m.slice(0,3),wide=!!e.closest("pre"),bar=!!e.closest("#bar"),lid=document.querySelector(".bar").getBoundingClientRect().bottom;
if(en&&han.test(s)&&!e.closest("#lang-sw"))out.push("英文版有中文 "+s.slice(0,24));
for(const r of rows){if(r.y>H||r.y+r.h<0)continue;/* 滚到顶栏底下的字看不见，不算 */if(!bar&&r.y<lid+6)continue;const id=e.closest("section,#bar,footer,#stage")?.id||"foot";
if(!wide&&(r.x<-1||r.x+r.w>W+1))out.push("字出屏 "+id+" "+s.slice(0,18));
if(show&&e.closest(".pane")&&r.y+r.h>H-4&&!e.closest(".course"))out.push("字掉到屏幕下面 "+id+" "+s.slice(0,18));
for(let a=e;a&&a!==document.body;a=a.parentElement){const q=getComputedStyle(a);if(q.overflowX==="auto"||q.overflowX==="scroll")break;if(q.overflowX==="hidden"||q.overflowX==="clip"){const b=a.getBoundingClientRect();if(r.x<b.x-1.5||r.x+r.w>b.right+1.5||r.y+r.h/2<b.y||r.y+r.h*.6>b.bottom){if(b.height>4)out.push("字被截 "+id+" "+s.slice(0,18))}}}
lines.push({id,s:s.slice(0,18),x:r.x,y:r.y,w:r.w,h:r.h,ink,o:o*(m.length>3?m[3]:1),bar,cue:!!e.closest("#cue,.demo")})}}
const trim=(l)=>({x:l.x+1,y:l.y+l.h*.2,r:l.x+l.w-1,b:l.y+l.h*.8}),hit=(a,b)=>Math.min(a.r,b.r)-Math.max(a.x,b.x)>2&&Math.min(a.b,b.b)-Math.max(a.y,b.y)>2;
for(let i=0;i<lines.length;i++)for(let j=i+1;j<lines.length;j++){if((lines[i].bar||lines[j].bar)&&!show)continue;if(hit(trim(lines[i]),trim(lines[j])))out.push("字叠在一起 "+lines[i].s+" / "+lines[j].s)}
if(show)for(const d of document.querySelectorAll(".dev")){if(seen(d)<.3||getComputedStyle(d).visibility==="hidden")continue;const b=d.getBoundingClientRect();for(const l of lines)if(!l.bar&&!l.cue&&l.id!=="stage"&&hit(trim(l),{x:b.x,y:b.y,r:b.right,b:b.bottom}))out.push("字压在屏上 "+l.id+" "+l.s)}
if(W<=760)for(const b of document.querySelectorAll("a,button,summary")){if(!b.checkVisibility()||seen(b)<.5||b.closest(".sr,.live")||b.matches(".skip"))continue;const r=b.getBoundingClientRect();if(r.bottom<0||r.top>H)continue;if(r.width<43.5||r.height<43.5)out.push("按钮太小 "+(b.textContent.trim()||b.getAttribute("aria-label"))+" "+Math.round(r.width)+"×"+Math.round(r.height))}
for(const i of document.images)if(i.complete&&i.currentSrc&&!i.naturalWidth&&i.checkVisibility())out.push("图裂 "+i.currentSrc.split("/").pop());
for(const i of document.images)if(i.complete&&i.naturalWidth&&i.checkVisibility()&&!i.closest(".live")&&getComputedStyle(i).objectFit==="fill"){const w=i.clientWidth,h=i.clientHeight;if(w>40&&h>40&&Math.abs(w/h/(i.naturalWidth/i.naturalHeight)-1)>.04)out.push("图被压扁 "+i.currentSrc.split("/").pop())}
for(const r of performance.getEntriesByType("resource"))if(!r.name.startsWith(location.origin)&&!/^(data|blob):/.test(r.name))out.push("站外请求 "+r.name);
for(const v of window.__csp||[])out.push("被拦的请求 "+v);
return {out:[...new Set(out)],lines:lines.filter(l=>l.y>=0&&l.y+l.h<=H)}})()`;
const goTo = (id, u) => `(()=>{const h=innerHeight,ids=["hero","night","phone","app","others","nod"],e=document.getElementById("${id}"),y=e.getBoundingClientRect().top+scrollY;scrollTo(0,ids.includes("${id}")?y+(e.offsetHeight-h)*${u}:e.offsetHeight>h?y-h*.04+(e.offsetHeight-h*.96)*${u}:y+e.offsetHeight/2-h/2);return scrollY})()`;

let count = 0, lowest = { k: 99 };
async function audit({ call, ev, errors }, tag, { file = "", contrast = true, wantShow } = {}) {
  const hide = `document.head.insertAdjacentHTML("beforeend","<style id=hide>*{-webkit-text-fill-color:transparent!important;caret-color:transparent!important}</style>");1`;
  const one = async (where) => {
    for (let i = 0; i < 24 && await ev(`document.documentElement.classList.contains("tide")`); i++) await wait(90);
    const { out, lines } = await ev(LOOK); out.forEach((s) => flag(`${tag} ${where}`, s)); count++;
    if (contrast) {
      await ev(hide); const { data } = await call("Page.captureScreenshot", { format: "png" }), img = decode(Buffer.from(data, "base64")); await ev(`document.getElementById("hide").remove();1`);
      for (const l of lines) { if (!lines.length || (l.bar && where !== "hero 0" && !wantShow)) continue; const k = worst(img, l, l.ink, l.o); if (k < lowest.k) lowest = { k, where: `${tag} ${where} ${l.s}` }; if (k < 4.5) flag(`${tag} ${where}`, `对比 ${k.toFixed(2)} ${l.s}`); }
    }
    if (shots && file) { const { data } = await call("Page.captureScreenshot", { format: "jpeg", quality: 80 }); await writeFile(path.join(shots, `${file}-${where.replace(/\W+/g, "-")}.jpg`), Buffer.from(data, "base64")); }
  };
  if (wantShow !== undefined && (await ev(`document.documentElement.classList.contains("show")`)) !== wantShow) flag(tag, "排法不对，该" + (wantShow ? "" : "不") + "是一镜到底");
  if (await ev(`document.documentElement.classList.contains("show")`)) {
    for (const [id, us] of [["hero", [0]], ["night", [.03, .2, .5, .7, 1]], ["phone", [.08, .42, .92]], ["app", BEATS], ["others", [.5]], ["nod", [.5]], ["film", [.5]], ["fleet", [.5]], ["download", [0, 1]], ["faq", [0, 1]]]) for (const u of us) { await ev(goTo(id, u)); await wait(id === "download" || u === .03 ? 1250 : 560); await one(`${id} ${u}`);
      // 屏没露面时字和对比照样全过，只能单独问一句
      const gone = await ev(`[...document.querySelectorAll(${JSON.stringify({ hero: "#mac,#phone-dev", night: "#mac,#phone-dev", phone: "#phone-dev", app: "#mac,.shot[style*=\"z-index: 50\"]", others: "#mac,#other", nod: "#mac,#phone-dev" }[id] ?? "")}||"#none")].filter(d=>{const b=d.getBoundingClientRect(),q=getComputedStyle(d.querySelector(".scr"));return q.visibility!=="visible"||b.width<100||b.right<40||b.left>innerWidth-40||b.top>innerHeight-40}).map(d=>d.id)`);
      if (gone.length) flag(tag, `${id} ${u} 看不到屏 ${gone}`);
      // 屏里有没有跟着换场：到了这一章，真界面里该有这几个字
      const must = { "night 0.2": ["#phone-dev", /随时连得上|Always reachable/i, "#mac", /去年每天|last year/i], "night 0.5": ["#phone-dev", /去年每天|last year/i], "night 1": ["#mac", /365/, "#phone-dev", /365/], "phone 0.42": ["#phone-dev", /键盘在本机|keyboard/i], "phone 0.92": ["#phone-dev", /加照片|Add photos/], "nod 0.5": ["#mac", /npm install/] }[`${id} ${u}`] ?? [];
      for (let k = 0; k < must.length; k += 2) { const words = () => ev(`(()=>{const f=document.querySelector("${must[k]} .live iframe");return document.documentElement.classList.contains("real")&&f?f.contentDocument.body.innerText:null})()`); let s = await words(); for (let n = 0; s !== null && !must[k + 1].test(s) && n < 12; n++) { await wait(150); s = await words(); } if (s !== null && !must[k + 1].test(s)) flag(tag, `${id} ${u} 屏里没换场 ${must[k]}`); }
    }
    const pages = await ev(`document.documentElement.scrollHeight/innerHeight`); note.push(`${tag} 高 ${pages.toFixed(2)} 屏`); if (pages > 16.5) flag(tag, "太长 " + pages.toFixed(1));
  } else {
    const [H, h] = await ev(`[document.documentElement.scrollHeight,innerHeight]`); let n = 0;
    for (let y = 0; ; y = Math.min(y + h * .86, H - h)) { await ev(`scrollTo(0,${y});1`); await wait(n ? 330 : 500); await ev(`Promise.race([Promise.all([...document.images].filter(i=>{const r=i.getBoundingClientRect();return r.top<innerHeight&&r.bottom>0}).map(i=>i.decode().catch(()=>0))),new Promise(r=>setTimeout(r,1500))]).then(()=>1)`).catch(() => 0); await one(n++ ? `第${n}屏` : "hero 0"); if (y >= H - h - 1) break; }
    note.push(`${tag} 高 ${(H / h).toFixed(1)} 屏`);
  }
  for (const e of new Set(errors)) flag(tag, "控制台 " + e.slice(0, 160)); errors.length = 0;
}
async function open(c, [w, h], query, { settle = 2600, lang = "zh", url = "" } = {}) {
  c.errors.length = 0;
  await c.call("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 760 });
  await c.call("Page.navigate", { url: home + url + `?lang=${lang}` + query }); await wait(settle);
}
const inject = (c, source) => c.call("Page.addScriptToEvaluateOnNewDocument", { source });
const CSP = `window.__csp=[];document.addEventListener("securitypolicyviolation",e=>window.__csp.push(e.violatedDirective+" "+e.blockedURI))`;
const LOOKS = [["&water=abyss&night=1", "深海夜"], ["&water=reef&night=0", "暗礁日"]];

const run = {
  async files() {
    const list = []; const walk = async (d) => { for (const e of await readdir(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) await walk(p); else list.push(p); } }; await walk(dist);
    for (const l of ["", "en/", "changelog/", "en/changelog/"]) {
      const base = path.join(dist, l), s = await readFile(path.join(base, "index.html"), "utf8");
      const ids = new Set([...s.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
      for (const [, u] of s.matchAll(/(?:href|src)="([^"]+)"/g)) {
        if (u.startsWith("#")) { if (u.length > 1 && !ids.has(u.slice(1))) flag(l, "断掉的锚点 " + u); }
        else if (/^https?:/.test(u)) { if (!u.startsWith("https://github.com/1518213712-eng/shoal")) flag(l, "不认识的外链 " + u); }
        else { const f = path.join(base, u.split(/[?#]/)[0]); if (!(await stat(f.endsWith("/") ? f + "index.html" : f).then(() => 1, () => 0))) flag(l, "断掉的链接 " + u); }
      }
      if (/\{\{|undefined|\bNaN\b/.test(s.replace(/<script[\s\S]*?<\/script>/g, ""))) flag(l, "页面里有没填上的占位");
      const og = /og:image" content="[^"]*\/(img\/[^"]+)"/.exec(s)?.[1]; if (!og || !(await stat(path.join(dist, og)).then(() => 1, () => 0))) flag(l, "分享图不在");
      const words = s.replace(/<!--[\s\S]*?-->|<(script|style|pre)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, "\n"); if (/[!！]/.test(words)) flag(l, "文案里有感叹号"); for (const w of GONE) if (w.test(s)) flag(l, "还有删掉的功能 " + w.source); if (/成功/.test(words)) flag(l, "文案里有「成功」");
    }
    for (const f of list) if (/\.(html|js|css|json|vtt|txt)$/.test(f)) { const s = await readFile(f, "utf8"), n = path.relative(dist, f); for (const [re, what] of [[/\/Users\/(?!you\b|me\b|demo\b|name\b)[a-z][\w.-]*/i, "本机路径"], [/\b(?:192\.168|10\.\d+)\.\d+\.\d+\b/, "局域网地址"], [/[\w.+-]+@(?:gmail|qq|icloud|163|outlook)\.\w+/i, "邮箱"]]) { const m = re.exec(s); if (m) flag(n, what + " " + m[0].slice(0, 12) + "…"); } }
    // live/ 里打包的是软件自己的源码，它说什么归软件管；官网自己写的一处不留
    for (const f of list) { const n = path.relative(dist, f); if (!/\.(js|css|vtt|json)$/.test(f) || n.startsWith("live/")) continue; const s = (await readFile(f, "utf8")).replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))); for (const w of GONE) if (w.test(s)) flag(n, "还有删掉的功能 " + w.source); }
    note.push(`输出 ${list.length} 个文件`);
  },
  async changelog() {
    const entries = JSON.parse(await readFile(path.join(import.meta.dirname, "../changelog.json"), "utf8"));
    const ids = entries.filter(e => !e.draft).map(e => "v" + e.version).sort((a,b) => b.localeCompare(a, "en", { numeric: true }));
    await chrome(async c => {
      for (const lang of ["zh", "en"]) for (const [k, size] of Object.entries(SIZES)) {
        const tag = "changelog-" + lang + "-" + k, url = (lang === "en" ? "en/" : "") + "changelog/";
        await open(c, size, "&static", {lang, url:lang==="en" ? "en/" : "", settle:500});
        for (const target of [lang, lang==="en" ? "zh" : "en"]) {
          if (target!==lang) await c.ev('document.querySelector("#lang-sw").click();1');
          const href = home + (target==="en" ? "en/" : "") + "changelog/";
          const ok = await c.ev(`["nav","footer"].every(parent=>{
            const a=document.querySelector(parent+' a[data-t="更新日志"]');
            if (!a || a.href!==${JSON.stringify(href)} || a.textContent!==${JSON.stringify(target==="en" ? "Changelog" : "更新日志")}) return false;
            a.focus({preventScroll:true});
            const box=a.getBoundingClientRect();
            return document.activeElement===a && box.width>0 && box.left>=0 && box.right<=innerWidth;
          })`);
          if (!ok) flag(tag, "首页导航或页脚入口有误 " + target);
        }
        for (const night of [1, 0]) {
          await open(c, size, "&night=" + night, { lang, url, settle: 350 });
          await c.ev("document.fonts.ready.then(()=>1)");
          const page = await c.ev(`({
            theme:document.documentElement.dataset.theme,
            wide:document.documentElement.scrollWidth>innerWidth || [...document.querySelectorAll("nav,main,li,a,button")].some(e=>e.getBoundingClientRect().right>innerWidth+1 || e.getBoundingClientRect().left < -1),
            ids:[...document.querySelectorAll("article")].map(e=>e.id),
            links:[...document.querySelectorAll("article")].every(e=>e.querySelector("h2 a").hash==="#"+e.id && e.querySelector("header>a").href==="https://github.com/1518213712-eng/shoal/releases/tag/"+e.id)
          })`);
          if (page.wide || page.theme !== (night ? "black" : "white") || !page.links || String(page.ids)!==String(ids)) flag(tag, JSON.stringify(page));
          if (shots && (k==="w1440" || k==="w390")) {
            const {data} = await c.call("Page.captureScreenshot", {format:"png"});
            await writeFile(path.join(shots, tag + (night ? "-night" : "-day") + ".png"), Buffer.from(data,"base64"));
          }
        }
        const count = await c.ev('document.querySelectorAll("a,button").length');
        const seen = new Set();
        for (let i=0;i<count;i++) {
          for (const type of ["keyDown","keyUp"]) await c.call("Input.dispatchKeyEvent",{type,key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
          seen.add(await c.ev('[...document.querySelectorAll("a,button")].indexOf(document.activeElement)'));
        }
        if (seen.has(-1) || seen.size!==count) flag(tag, "键盘没有走完所有入口");
      }
      await c.call("Emulation.setScriptExecutionDisabled", { value:true });
      for (const url of ["changelog/", "en/changelog/"]) {
        await open(c, SIZES.w390, "", {url, settle:500});
        if (!await c.ev(`[...document.querySelectorAll("article")].every(e=>e.offsetHeight && e.querySelector("li").innerText) && document.querySelectorAll("article").length===${ids.length}`)) flag(url, "没有 JS 时日志不全");
      }
    });
  },
  async static() { await chrome(async (c) => { await inject(c, CSP); for (const [k, s] of Object.entries(SIZES)) for (const lang of ["zh", "en"]) { await open(c, s, "&static&water=reef&night=0", { settle: 900, lang }); if (await c.ev(`document.documentElement.dataset.hue+document.documentElement.dataset.theme`) !== "abyssblack") flag("static", "没固定成深海夜"); await audit(c, `静态 ${k.slice(1)} ${lang}`, { file: `static-${k}-${lang}`, wantShow: false, contrast: lang === "zh" || k === "w390" }); } }); },
  async quiet() {
    // 三种不动的来路，内容都得在
    const need = `(()=>{const t=document.body.innerText;return ["一句话","屏幕黑着也自己接着做","当触控板和键盘","6 位数字","面容","不装也能用","下载 iPhone 版","先问你","常用的 AI","放它们下水","常见问题"].filter(s=>!t.includes(s))})()`;
    await chrome(async (c) => { await c.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] }); for (const s of [SIZES.w1440, SIZES.w390]) for (const [q, l] of LOOKS) { await open(c, s, q, { settle: 900 }); const tag = `减少动态 ${s[0]} ${l}`; if (!await c.ev(`document.documentElement.classList.contains("calm")`)) flag(tag, "没走不动的那一版"); for (const x of await c.ev(need)) flag(tag, "少了 " + x); await audit(c, tag, { file: `reduce-${s[0]}-${l === "深海夜" ? "night" : "day"}` }); } });
    await chrome(async (c) => { await inject(c, `const g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(k,...a){return k==="webgl2"?null:g.call(this,k,...a)}`); for (const s of [SIZES.w1440, SIZES.w390]) { await open(c, s, "", { settle: 900 }); const tag = `没有 WebGL2 ${s[0]}`; if (!await c.ev(`document.documentElement.classList.contains("calm")`)) flag(tag, "没走不动的那一版"); for (const x of await c.ev(need)) flag(tag, "少了 " + x); await audit(c, tag, { contrast: false }); } });
    await chrome(async (c) => { await c.call("Emulation.setScriptExecutionDisabled", { value: true }); for (const s of [SIZES.w1440, SIZES.w390]) for (const url of ["", "en/"]) { await open(c, s, "", { settle: 900, url }); const tag = `没有 JS ${s[0]} ${url || "zh"}`; if (!url) for (const x of await c.ev(need)) flag(tag, "少了 " + x); await audit(c, tag, { file: `nojs-${s[0]}${url ? "-en" : ""}` }); } });
  },
  async keys() {
    await chrome(async (c) => {
      const { call, ev } = c, key = async (k, code = k, n = 0, mod = 0) => { for (const type of ["keyDown", "keyUp"]) await call("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: n, modifiers: mod, ...(k === "Enter" && type === "keyDown" ? { text: "\r" } : {}) }); };
      const now = () => ev(`(()=>{const e=document.activeElement;if(!e||e===document.body)return null;const r=e.getBoundingClientRect();let o=1;for(let n=e;n;n=n.parentElement)o*=+getComputedStyle(n).opacity;return{s:(e.getAttribute("aria-label")||e.textContent).trim().slice(0,16)||e.id||e.tagName,o,in:r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth,ring:getComputedStyle(e).outlineStyle!=="none",sec:e.closest("section,#bar,footer,#stage")?.id||""}})()`);
      for (const [size, tag] of [[SIZES.w1440, "键盘 1440"], [SIZES.w390, "键盘 390"]]) {
        await open(c, size, ""); await key("Tab", "Tab", 9); await wait(200); const first = await now(); if (!/跳过/.test(first?.s ?? "") || !first.in) flag(tag, "第一下 Tab 不是跳过演示");
        await key("Enter", "Enter", 13); await wait(900); if (!await ev(`Math.abs(document.getElementById("download").getBoundingClientRect().top)<innerHeight`)) flag(tag, "跳过以后没到下载");
        await open(c, size, ""); const walk = []; let nodded = false, stuck = 0, before = "";
        for (let i = 0; i < 90; i++) {
          await key("Tab", "Tab", 9); await wait(size[0] > 760 ? 260 : 90); let e = await now(); if (!e) break; if (e.o < .5) { await wait(700); e = await now(); }
          if (e.s + e.sec === before) { if (++stuck > 3) { flag(tag, "Tab 卡在 " + e.s); break; } } else stuck = 0; before = e.s + e.sec;
          walk.push(e.s); if (i && !e.in) flag(tag, "焦点在屏外 " + e.s); if (e.o < .5) flag(tag, "焦点看不见 " + e.s); if (!e.ring) flag(tag, "没有焦点框 " + e.s);
          if (e.sec === "nod" && !nodded && e.s === "允许一次") { nodded = true; await wait(700); await key("Enter", "Enter", 13); await wait(700); if (!await ev(`/允许了/.test(document.querySelector("#nod .now").textContent)`)) flag(tag, "点头那屏按回车没有反应"); }
          if (e.sec === "faq" && walk.at(-2) !== e.s && /群游收费吗|要钱|免费/.test(e.s)) { await key("Enter", "Enter", 13); await wait(200); }
        }
        if (!nodded) flag(tag, "Tab 走不到「允许一次」"); note.push(`${tag} 走过 ${walk.length} 处`); console.log("  " + walk.join(" › ").slice(0, 700));
      }
    });
  },
  async fonts() {
    await chrome(async (c) => {
      for (const [name, stack] of [["本机普惠体", ""], ["苹方加 SF", `-apple-system,"PingFang SC",sans-serif`], ["自带 Noto", `"Shoal Noto"`]]) for (const [k, s] of Object.entries(SIZES)) for (const lang of ["zh", "en"]) {
        await open(c, s, "&static", { settle: 420, lang }); if (stack) await c.ev(`document.documentElement.style.setProperty("--sans",${JSON.stringify(stack)});1`);
        for (const mode of ["calm", ...(s[0] >= 1024 ? ["show"] : [])]) {
          if (mode === "show") await c.ev(`document.documentElement.classList.add("show");1`); await c.ev(`document.fonts.load('600 40px "Shoal Noto"',"群").then(()=>document.fonts.ready).then(()=>1)`); await wait(60);
          // 折错行：中文短语自己断成两行；英文长句可以折一次，但末行不能只剩一个词
          for (const x of await c.ev(`[...document.querySelectorAll("h1,h2")].flatMap(h=>{const q=[];for(const p of (h.children.length?h.children:[h])){const g=document.createRange();g.selectNodeContents(p);const rows=[...g.getClientRects()].filter(r=>r.width>1),en=document.documentElement.lang==="en",wide=Math.max(...rows.map(r=>r.width));if(rows.length>1&&(!en||rows.length>2||rows.at(-1).width<wide*.4))q.push("短语断成两行 "+p.textContent);const r=p.getBoundingClientRect();if(r.right>innerWidth-4&&getComputedStyle(h).display!=="none")q.push("标题出屏 "+p.textContent)}return q})`)) flag(`字体 ${name} ${k.slice(1)} ${lang} ${mode}`, x);
        }
      }
    });
    note.push("标题：三种字体 × 五种尺寸 × 中英，两种排法");
  },
  async load() {
    await chrome(async (c) => {
      await inject(c, `window.__cls=0;window.__worst=[];new PerformanceObserver(l=>{for(const e of l.getEntries()){if(e.hadRecentInput)continue;window.__cls+=e.value;window.__worst.push(e.value.toFixed(4)+" "+(e.sources||[]).map(s=>s.node&&(s.node.id||s.node.className||s.node.nodeName)).join(","))}}).observe({type:"layout-shift",buffered:true})`);
      for (const [k, s] of Object.entries(SIZES)) for (const lang of ["zh", "en"]) {
        await c.call("Network.clearBrowserCache"); await open(c, s, "", { settle: 3200, lang }); const tag = `加载 ${k.slice(1)} ${lang}`;
        const v = await c.ev(`(()=>{const R=performance.getEntriesByType("resource").filter(r=>!/\\/live\\/|\\/film\\//.test(r.name)),n=performance.getEntriesByType("navigation")[0];return{size:R.reduce((a,r)=>a+r.decodedBodySize,n.decodedBodySize),fcp:performance.getEntriesByName("first-contentful-paint")[0]?.startTime,cls:window.__cls,worst:window.__worst}})()`);
        const H = await c.ev(`document.documentElement.scrollHeight`); for (let y = 0; y < H; y += s[1] * .5) { await c.ev(`scrollTo(0,${y});1`); await wait(70); } const cls = await c.ev(`window.__cls`), why = await c.ev(`window.__worst`);
        note.push(`${tag} ${(v.size / 1e6).toFixed(2)} MB，标题 ${Math.round(v.fcp)} ms，CLS ${cls.toFixed(4)}`); if (v.size > 1.2e6) flag(tag, "首次加载 " + v.size); if (v.fcp > 1000) flag(tag, "标题太晚 " + v.fcp); if (cls >= .02) flag(tag, "布局位移 " + cls.toFixed(3) + " " + why.slice(0, 4).join(" | "));
      }
    });
  },
  // 停稳以后屏里的字糊不糊：同一块画面，页面上截一张，再按同样大小 1:1 摆一张，比边缘有多利
  async sharp() {
    const edge = (img, [x0, y0, w, h]) => { let s = 0, n = 0; for (let y = y0 + 1; y < y0 + h - 1; y++) for (let x = x0 + 1; x < x0 + w - 1; x++) { const at = (a, b) => img.px[(b * img.w + a) * img.n + 1]; s += Math.abs(4 * at(x, y) - at(x - 1, y) - at(x + 1, y) - at(x, y - 1) - at(x, y + 1)); n++; } return s / n; };
    await chrome(async (c) => {
      const look = async () => decode(Buffer.from((await c.call("Page.captureScreenshot", { format: "png" })).data, "base64"));
      await open(c, SIZES.w1440, "", { settle: 5200 }); const live = await c.ev(`document.documentElement.classList.contains("real")`); if (!live) flag("清楚", "屏里还是静图，真软件没起来");
      // 只量不动的字：电脑的侧栏、手机的「互传」那页
      for (const [id, sec, u, part] of [["mac", "phone", .75, [.02, .1, .2, .42]], ["phone-dev", "phone", .75, [.05, .1, .9, .5]], ["mac", "nod", .5, [.02, .1, .15, .6]], ["mac", "others", .5, [.02, .1, .15, .6]]]) {
        await c.ev(goTo(sec, u)); await wait(2200); const r = await c.ev(`(()=>{const d=document.querySelector("#${id}"),e=d.querySelector(".scr"),b=e.getBoundingClientRect(),q=getComputedStyle(d);return{x:b.x,y:b.y,w:b.width,h:b.height,t:q.transform,wc:q.willChange,moving:document.documentElement.classList.contains("moving")||!!d.closest(".moving")}})()`);
        const box = [r.x + r.w * part[0], r.y + r.h * part[1], r.w * part[2], r.h * part[3]].map(Math.round), got = [], ref = [];
        for (let i = 0; i < 3; i++) {
          got.push(edge(await look(), box));
          await c.ev(`(()=>{const e=document.querySelector("#${id}"),s=e.querySelector(".scr");document.getElementById("near").style.visibility="hidden";e.dataset.was=e.style.cssText;e.style.transform="none";e.style.zoom=${r.w}/s.offsetWidth;const q=s.getBoundingClientRect(),z=+e.style.zoom;e.style.left=(${r.x}-q.x)/z+"px";e.style.top=(${r.y}-q.y)/z+"px"})();1`); await wait(350); ref.push(edge(await look(), box));
          await c.ev(`(()=>{const e=document.querySelector("#${id}");e.style.cssText=e.dataset.was;document.getElementById("near").style.visibility=""})();1`); await wait(350);
        }
        const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length, k = mean(got) / mean(ref);
        note.push(`清楚 ${sec}/${id}：停稳时边缘 ${mean(got).toFixed(2)}，按同样大小直接排版 ${mean(ref).toFixed(2)}，比 ${k.toFixed(3)}；${r.t}`); if (r.moving || r.wc !== "auto" || /3d/.test(r.t)) flag(`清楚 ${sec}/${id}`, "停稳了还带着合成设置"); if (k < .95) flag(`清楚 ${sec}/${id}`, "停稳以后发虚 " + k.toFixed(2));
      }
    });
  },
  // 分两份量：一起跑时，前一段会把负载抬到 8 以上，后一段就不算数了
  async "fps:story"() { await run.fps("story"); },
  async "fps:scroll"() { await run.fps("scroll"); },
  async fps(only) {
    const load = loadavg()[0]; if (load >= 8) note.push(`测帧率时负载 ${load.toFixed(1)}，高于 8，数字只作参考`);
    await chrome(async (c) => {
      const run = async (name, before, ms, during) => {
        const l0 = loadavg()[0]; await c.ev(before); const v = await c.ev(`new Promise(ok=>{const T=[],t0=performance.now(),H=document.documentElement.scrollHeight-innerHeight;let last=t0;const f=t=>{T.push(t-last);last=t;const u=Math.min(1,(t-t0)/${ms});${during};u<1?requestAnimationFrame(f):ok(T.slice(2))};requestAnimationFrame(f)})`);
        v.sort((a, b) => a - b); const avg = 1000 / (v.reduce((a, b) => a + b, 0) / v.length), p95 = v[Math.floor(v.length * .95)]; note.push(`${name}：平均 ${avg.toFixed(1)} 帧，最慢 5% ${p95.toFixed(1)} ms，最久 ${v.at(-1).toFixed(1)} ms，${v.length} 帧，负载 ${l0.toFixed(1)}→${loadavg()[0].toFixed(1)}`); if (avg < 59.4) flag(name, "平均帧率 " + avg.toFixed(1)); if (p95 > 20) flag(name, "最慢 5% " + p95.toFixed(1) + " ms");
      };
      if (only !== "scroll") { await open(c, SIZES.w1440, "", { settle: 1200 }); await run("首屏故事 20 秒", "1", 20000, ""); }
      if (only !== "story") { await open(c, SIZES.w1440, "", { settle: 3000 }); await run("匀速滚到底 24 秒", "1", 24000, "scrollTo(0,H*u)"); }
    });
  }
};
for (const [k, s] of Object.entries(SIZES)) for (const L of ["zh", "en"]) run[`${k}:${L}`] = async () => { await chrome(async (c) => { await inject(c, CSP); for (const lang of [L]) for (const [q, l] of LOOKS) { await open(c, s, q, { lang }); await audit(c, `${k.slice(1)} ${lang} ${l}`, { file: `${k}-${lang}-${l === "深海夜" ? "night" : "day"}`, wantShow: s[0] >= 1024 }); } }); };

if (shots) await mkdir(shots, { recursive: true });
for (const p of pick) { if (!run[p]) { console.log("没有这一份：" + p); process.exitCode = 1; continue; } const t = Date.now(), n = bad.length; console.log(`[${p}] 负载 ${loadavg()[0].toFixed(1)}`); try { await run[p](); } catch (e) { flag(p, "没跑完 " + (e.message ?? e)); } console.log(`[${p}] ${bad.length - n ? bad.length - n + " 处问题" : "零问题"}，${Math.round((Date.now() - t) / 1000)} 秒`); }
server.closeAllConnections(); server.close();
note.forEach((s) => console.log("· " + s)); if (lowest.k < 99) console.log(`· 看过 ${count} 屏，最低对比 ${lowest.k.toFixed(2)}（${lowest.where}）`);
console.log(bad.length ? `共 ${bad.length} 处问题` : "全部零问题"); if (bad.length) process.exitCode = 1;
