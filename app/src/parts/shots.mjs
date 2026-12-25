// 把连接页、中转站、每个确认框、换过的控件拍下来，顺手量确认框的位置。node app/src/parts/shots.mjs <存哪儿> [只拍名字里带这个词的，几个词用逗号隔开，要都带；「确认|技能」是带哪个都行]
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { lab } from "./browser.mjs";

const out = path.resolve(process.argv[2] ?? "dist/desk-look"), only = process.argv[3] ?? "";
await mkdir(out, { recursive: true });
const l = await lab({ langs: ["zh", "en"] }), boxes = [], wrong = [];
const drag = (on, q) => l.js(`(()=>{const d=new DataTransfer();d.items.add(new File(["x"],"photo.png"));const e=document.querySelector(${JSON.stringify(q)});e.dispatchEvent(new DragEvent(${on ? '"dragover"' : '"drop"'},{bubbles:true,cancelable:true,dataTransfer:d}))})()`);
// 演示数据里没有派单记录和撤销过的技能，那两处折叠就不出来。往收到的数据里各塞一条，只为拍照
await l.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(()=>{const add=(v,d=0)=>{if(!v||typeof v!=="object"||d>7)return v;if(Array.isArray(v)){v.forEach(x=>add(x,d+1));return v}if(Array.isArray(v.jobs))v.jobs.forEach((j,i)=>{if(j&&j.state==="done"&&j.who&&!j.route)j.route={who:j.who,reused:i%2===1,swaps:0}});if(v.sources)v.audit=[{name:"css-token-lint",who:"claude",scope:"global",available:false,status:"revoked",version:"1.2.0"}];Object.values(v).forEach(x=>add(x,d+1));return v},p=JSON.parse,r=Response.prototype.json;JSON.parse=(...a)=>add(p(...a));Response.prototype.json=async function(){return add(await r.call(this))}})()` });
// 「存到…」要有外壳才出来。只在这一个场景里顶一个空的
await l.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `if (/[?&]demo=[^&]*shell/.test(location.search)) window.shark = { key: "${"s".repeat(40)}", saveAs: async () => "no", theme() {}, onGo() {}, notify() {} }` });
const press = (q) => l.js(`(()=>{const e=document.querySelector(${JSON.stringify(q)});if(!e)throw Error("没有 "+${JSON.stringify(q)});e.focus();e.click()})()`);
const box = async (name) => {
  await l.sleep(320);
  const m = await l.js(`(()=>{const d=document.querySelector("dialog[open]"),b=d.getBoundingClientRect(),c=getComputedStyle(d),s=document.querySelector("#side").getBoundingClientRect(),x0=parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--x0")),bs=[...d.querySelectorAll("h2,p:not([hidden]),input,button")].map(e=>e.getBoundingClientRect());return {w:b.width,h:Math.round(b.height),pad:c.padding,left:b.left,side:s.right,off:Math.round((b.left+b.right)/2-(x0+innerWidth)/2),inner:Math.round(Math.min(...bs.map(r=>r.left-b.left),...bs.map(r=>b.right-r.right),...bs.map(r=>b.bottom-r.bottom),...bs.map(r=>r.top-b.top)))}})()`);
  boxes.push(`${name}：宽 ${m.w}，高 ${m.h}，内边距 ${m.pad}，内容离边最近 ${m.inner}，左边 ${m.left}，左边栏右边 ${m.side}，隔 ${Math.round(m.left - m.side)}，偏离内容区中线 ${m.off}`);
  if (m.w !== 400 || m.inner < 24 || m.left <= m.side || Math.abs(m.off) > 1) wrong.push(name);
};
// 页面里看得见的字有没有被切掉、有没有横向顶出去
const spill = async (name) => { for (const x of await l.js(`(()=>{const p=document.querySelector(".page:not([hidden])");if(!p)return [];const r=p.getBoundingClientRect(),o=[];for(const e of p.querySelectorAll("*")){if(!e.checkVisibility({opacityProperty:true,visibilityProperty:true})||e.closest("svg,canvas,.tr-veil,.q-rail"))continue;const b=e.getBoundingClientRect(),c=getComputedStyle(e);if(b.width&&b.right>r.right+1)o.push("顶出右边 "+e.className);if(e.matches("button")&&e.scrollWidth>e.clientWidth+1&&c.textOverflow!=="ellipsis")o.push("按钮装不下 "+e.textContent.trim().slice(0,20))}return [...new Set(o)].slice(0,6)})()`)) wrong.push(`${name} ${x}`); };
const VIEWS = [["中文-深-1280", { theme: "dark" }], ["中文-浅-1000", { theme: "light", w: 1000, h: 700 }], ["英文-浅-1280", { lang: "en", theme: "light" }], ["英文-深-1000", { lang: "en", theme: "dark", w: 1000, h: 700 }]];
const SCENES = {
  "连接页": ["", async () => { await l.page("pair"); }],
  "连接页-往下": ["", async () => { await l.page("pair"); await l.js(`document.querySelector("#pair").scrollTop=9999`); }],
  "连接页-有设备在等": ["codes,old", async () => { await l.page("pair"); await l.js(`const p=document.querySelector("#pair-pin");p.focus();p.value="122";p.setSelectionRange(3,3);document.querySelector("#pair-pin").dispatchEvent(new Event("input",{bubbles:true}))`); await l.sleep(300); }],
  "连接页-没找到": ["codes", async () => { await l.page("pair"); await l.js(`const p=document.querySelector("#pair-pin");p.value="000 000";p.dispatchEvent(new Event("input",{bubbles:true}))`); await l.sleep(500); }],
  "连接页-折叠展开": ["", async () => { await l.page("pair"); await press("#fold-pair-check"); await press("#fold-cx-add"); await l.sleep(300); }],
  "连接页-局域网地址": ["", async () => { await l.page("pair"); await press("#pair-lan"); await l.sleep(300); }],
  "连接页-已连上": ["live,fixed", async () => { await l.page("pair"); }],
  "连接页-没开权限": ["off,bare", async () => { await l.page("pair"); }],
  "中转站-空": ["empty,alone,ask", async () => { await l.page("tray"); }],
  "中转站-有东西": ["", async () => { await l.sleep(100); await l.page("tray"); await press('[data-tray="text"]'); await l.sleep(300); }],
  "中转站-拖着": ["", async () => { await l.page("tray"); await drag(true, "#tray .sheet"); await l.sleep(250); }],
  "中转站-拖到左边栏": ["", async () => { await drag(true, ".tray-in"); await l.sleep(250); }],
  "中转站-更多": ["", async () => { await l.page("tray"); await press('#tray [data-pop="tray"]'); await l.sleep(350); }],
  "中转站-存到": ["shell", async () => { await l.page("tray"); await press('#tray [data-pop="tray"]'); await l.sleep(350); if (!await l.js(`[...document.querySelectorAll("#pop [data-opt]")].some((x) => /存到…|Save to…/.test(x.textContent))`)) wrong.push("没有「存到…」"); }],
  "确认-移除设备": ["", async (n) => { await l.page("pair"); await press('[data-pair="forget"]'); await box(n); }],
  "确认-删固定地址": ["fixed", async (n) => { await l.page("pair"); await press('[data-pair="unfix"]'); await box(n); }],
  "确认-移除电脑": ["", async (n) => { await l.page("pair"); await press(".cx-more"); await press('[data-connect="forget"]'); await box(n); }],
  "确认-允许关机": ["", async (n) => { await l.page("pair"); await press('[data-connect="allow"]'); await box(n); }],
  "确认-分工同步": ["", async (n) => { await l.page("table"); await press("#tbar [data-spread]"); await box(n); }],
  "确认-中转站删掉": ["", async (n) => { await l.page("tray"); await press('#tray [data-pop="tray"]'); await l.js(`[...document.querySelectorAll("#pop [data-opt]")].at(-1).click()`); await box(n); }],
  "总览-自动派单": ["", async () => { await l.sleep(300); await press("#fold-routing"); await l.js(`document.querySelector("#fold-routing").scrollIntoView({block:"center"})`); await l.sleep(300); }],
  "技能-审计": ["", async () => { await l.page("skills"); await l.sleep(300); await press("#fold-audit"); await l.sleep(300); }],
  "确认-中转站清空": ["", async (n) => { await l.page("tray"); await press('[data-tray="clear"]'); await box(n); }],
};
// 没换控件的页也要过一遍眼，点名「其它」才拍
const tab = (i) => async () => { await l.page("settings"); await l.js(`document.querySelectorAll(".settings-nav [role=tab]")[${i}].click()`); await l.sleep(250); };
const REST = {
  "其它-总览": ["", async () => { await l.sleep(400); }],
  "其它-对话": ["", async () => { await l.js(`document.querySelector("#side .talk").click()`); await l.sleep(700); }],
  ...Object.fromEntries(["memo", "table", "skills", "quota"].map((p) => [`其它-${p}`, ["", async () => { await l.page(p); await l.sleep(400); }]])),
  ...Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`其它-设置${i + 1}`, ["", tab(i)]])),
};
if (only.includes("其它")) Object.assign(SCENES, REST);
try {
  for (const [vn, v] of VIEWS) {
    for (const [n, [demo, go]] of Object.entries(SCENES)) {
      const name = `${n}-${vn}`;
      if (only && !only.split(",").every((x) => RegExp(x).test(name))) continue;
      await l.view({ ...v, demo });
      // 换深浅色时整页有一次扫过的动画，等它走完
      await l.until(`!document.getAnimations().some((a)=>/view-transition/.test(a.effect?.pseudoElement??""))`); await go(name); await spill(name);
      await l.shot(path.join(out, `${name}.png`));
    }
    l.log(vn);
  }
  for (const b of boxes) console.log(b);
  console.log(`确认框 ${boxes.length} 个。不合格 ${wrong.length} 处`, [...new Set(wrong)], "页面报错", [...new Set(l.errors)]);
  if (wrong.length || l.errors.length) process.exitCode = 1;
} finally { await l.close(); }
