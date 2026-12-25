// 拍短片要用的画面，全从官网那套真软件里逐帧导出：同一个后台、同一场戏，Mac 和手机对得上。
//   node site/tools/film/shoot.mjs desk [zh] [en]         先出 App 里「看电脑画面」要用的那张 Mac 截图
//   node site/tools/film/shoot.mjs all|<哪几条> [zh] [en]  产出 dist/take/live/{语言}/{哪一条}/，每帧一张 jpg，meta.json 记着按钮、卡片在哪
// 真 App 的画面另外拍，见 site/tools/app-take.sh。
import fs from "node:fs"; import path from "node:path"; import { studio } from "../frames.mjs"; import { fourth } from "./tape.mjs";
process.chdir(path.resolve(import.meta.dirname, "../../.."));
const STEP = 1000 / 30, ROOT = "dist/take/live", MAC = [1120, 720], TALL = [760, 860];
const CARD = '#ask-track [data-front="true"]', DIM = "#pocket-layer .power button:nth-child(2)";

/** 夜里那三小节一帧一个时刻：23:02 起，23:10 额度用完，23:25 点熄屏，03:00 额度回来。钟点和节拍表钉死。 */
export const minuteAt = f => {
  const keys = [[784, 2], [798, 10], [811, 18.2], [833, 24.4], [839, 24.9], [840, 25], [852, 34], [860, 42], [884, 205], [895, 238], [896, 240], [951, 268]];
  const k = Math.max(0, keys.findLastIndex(([a]) => a <= f)), a = keys[k], b = keys[k + 1] ?? a;
  return b === a ? a[1] : a[1] + (b[1] - a[1]) * (f - a[0]) / (b[0] - a[0]);
};
const TAKES = {
  // 派活、四家同时开工
  split: { scene: "story", from: 5000, frames: 175, mac: true, marks: { row: "#talk .jrow", dock: "#dock" } },
  // 卡片弹在手机上，点「允许一次」
  ask: { scene: "story", from: 11400, frames: 75, phone: true, acts: [[12400, "once"]], marks: { card: CARD, yes: `${CARD} .ask-allow` } },
  // 四件交回来，总控写结论
  back: { scene: "story", from: 18300, frames: 130, mac: true, acts: [[12400, "once"]], marks: { say: "#talk .say", dock: "#dock" } },
  pad: { scene: "control", mac: true, phone: true, frames: 64, marks: { pad: "#pad" } },
  power: { scene: "power", mac: true, phone: true, frames: 90, marks: { dim: DIM } },
  night: { scene: "night", mac: true, phone: true, frames: 168, marks: { row: "#talk .jrow,#chat .jobs", dim: DIM } },
  // 填地址、出六位数字、那台上输进去、连上
  link: { scene: "other", from: 2600, frames: 215, mac: true, other: true, marks: { pin: "#pair-pin", url: "#cx-link" } },
};
const TOOLS = `(()=>{const S=n=>document.querySelector("#"+n+">div");
  window.rects=(n,q)=>[...S(n).querySelector("iframe").contentDocument.querySelectorAll(q)].map(e=>{const r=e.getBoundingClientRect();return r.width&&r.height?[r.x,r.y,r.width,r.height].map(v=>Math.round(v*10)/10).concat((e.innerText||e.value||"").replace(/\\s+/g," ").slice(0,50)):null}).filter(Boolean);
  window.touch=(n,type,x,y)=>{const g=S(n).lastElementChild;g.style.display="";g.dispatchEvent(new PointerEvent("pointer"+type,{pointerId:7,pointerType:"touch",isPrimary:true,button:0,buttons:type==="up"?0:1,clientX:x,clientY:y,bubbles:true,cancelable:true}))};
  // 指针在片子里要一眼看见，按同一个图形放大；黑屏那一下要踩在拍点上，淡入淡出收短
  const s=document.createElement("style");s.textContent="#mac>div>div[aria-hidden]{transition-duration:.1s!important}#mac>div>div[aria-hidden] svg{width:46px;height:48px}#mac>div>div:not([aria-hidden]):nth-child(2){transition-duration:.13s!important}";document.head.append(s)})();0`;

async function shoot(cast, name, lang, screen, tall) {
  const t = TAKES[name], dir = path.join(ROOT, lang, `${name}-${screen}${tall ? "-tall" : ""}`), size = screen === "phone" ? undefined : tall ? TALL : MAC;
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const p = await cast({ scene: t.scene, screen, size, scale: screen === "phone" ? 3 : 2.5, look: { lang, water: "abyss", night: true }, ...(t.scene === "night" ? { minute: minuteAt(784) } : {}) });
  await p.js(TOOLS);
  // 窄窗口里标题从红黄绿按钮后面开始
  if (tall) await p.js(`(()=>{const d=document.querySelector("#mac iframe").contentDocument,s=d.createElement("style");s.textContent="#head{padding-left:84px!important}";d.head.append(s)})();0`);
  const zero = await p.js("l.hand.now()"), acts = [...t.acts ?? []], marks = []; let n = 0;
  const snap = async () => {
    const m = {}; for (const [k, q] of Object.entries(t.marks)) { const r = await p.js(`rects(${JSON.stringify(screen)},${JSON.stringify(q)})`); if (r.length) m[k] = r; }
    marks.push(m); fs.writeFileSync(path.join(dir, `${n++}.jpg`), await p.shot("jpeg"));
    if (n % 40 === 0) console.log(lang, name, screen, `${n}/${t.frames}`);
  };
  const touch = (type, x, y) => p.js(`touch("phone","${type}",${x},${y})`), spot = async q => { const [r] = await p.js(`rects("phone",${JSON.stringify(q)})`); return [r[0] + r[2] / 2, r[1] + r[3] / 2]; };
  const fingers = [];
  if (t.scene === "story" || t.scene === "other") {
    const skip = Math.round(t.from / STEP);
    for (let i = 0; i < skip + t.frames; i++) { while (acts.length && acts[0][0] <= i * STEP + 1e-6) await p.js(`l.answer("${acts.shift()[1]}");0`); if (i >= skip) await snap(); await p.go(STEP); }
  } else if (name === "pad") {
    await p.go(STEP, 45);
    // 先悄悄把指针挪到左下，再开拍：往右上划一道，抬手，再往左划回一道
    const [px, py, pw, ph] = (await p.js(`rects("phone","#pad")`))[0], line = async (a, b, k, film) => { for (let i = 0; i <= k; i++) { const u = i / k, e = u * u * (3 - 2 * u), x = px + pw * (a[0] + (b[0] - a[0]) * e), y = py + ph * (a[1] + (b[1] - a[1]) * e - .06 * Math.sin(Math.PI * e)); await touch(i ? "move" : "down", x, y); fingers.push(film ? [n, x, y, i === k ? 0 : 1] : null); if (film) await snap(); await p.go(STEP); } await touch("up", px + pw * b[0], py + ph * b[1]); };
    await line([.85, .2], [.15, .62], 16); await p.go(STEP, 5);
    await line([.2, .8], [.82, .3], 27, true); for (let i = 0; i < 5; i++) { await snap(); await p.go(STEP); } await line([.8, .36], [.36, .52], 15, true); while (n < t.frames) { await snap(); await p.go(STEP); }
  } else if (name === "power") {
    // 这场戏自己也会点一次熄屏。手一碰它就不再往下演；按钮要是写着「点亮」，先点回来，等那条提示收走再开拍
    await p.go(STEP, 60); const [x, y] = await spot(DIM), press = async () => { await touch("down", x, y); await p.go(STEP, 4); await touch("up", x, y); await p.go(STEP, 130); }, word = async () => (await p.js(`rects("phone",${JSON.stringify(DIM)})`))[0][4], off = /熄屏|off/i;
    if (!off.test(await word())) await press(); if (!off.test(await word())) throw Error("开拍时屏幕没亮：" + await word());
    for (let i = 0; i < t.frames; i++) { for (const at of [15, 43]) { if (i === at) { await touch("down", x, y); } if (i === at + 4) await touch("up", x, y); if (i >= at && i < at + 5) fingers.push([n, x, y, 1]); } await snap(); await p.go(STEP); }
  } else if (name === "night") {
    await p.go(STEP, 20); for (let i = 0; i < t.frames; i++) { await p.js(`l.seek(${minuteAt(784 + i)});0`); await p.go(STEP); await snap(); }
  }
  const events = (await p.js("log")).map(e => ({ ...e, frame: Math.round((e.ms - zero - (t.from ?? 0)) / STEP) }));
  fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ w: size?.[0] ?? 390, h: size?.[1] ?? 844, frames: n, marks, fingers: fingers.filter(Boolean), events }));
  if (p.errors.length) throw Error(`${name} ${screen} ${p.errors[0]}`); await p.close(); console.log("好", lang, name, screen, tall ? "竖" : "", n);
}

// 竖版里只有要读字的两条另外按窄窗口排一遍，其余两种版式共用
const t2 = (n, s) => s === "mac" && ["split", "back"].includes(n);
const args = process.argv.slice(2), langs = ["zh", "en"].filter(l => args.includes(l)), names = path.resolve(process.argv[1] ?? "") !== import.meta.filename ? [] : args.filter(a => !["zh", "en", "wide", "tall"].includes(a)), shape = args.filter(a => ["wide", "tall"].includes(a));
if (names.length) {
  await studio(async cast => {
    const todo = [];
    for (const lang of langs.length ? langs : ["zh", "en"]) {
      if (names.includes("desk")) { todo.push(async () => { const p = await cast({ scene: "story", screen: "mac", size: MAC, scale: 2, look: { lang, water: "abyss", night: true } }); await p.go(STEP, 270); fs.mkdirSync("dist/take/tmp/desk", { recursive: true }); fs.writeFileSync(`dist/take/tmp/desk/desk-${lang}.png`, await p.shot()); await p.close(); console.log("好 desk", lang); }); continue; }
      for (const n of names.includes("all") ? Object.keys(TAKES) : names) for (const s of ["mac", "phone", "other"]) if (TAKES[n][s]) for (const tall of t2(n, s) ? [false, true] : [false]) if (!shape.length || shape.includes(tall ? "tall" : "wide")) todo.push(() => shoot(cast, n, lang, s, tall));
    }
    // 一个浏览器里最多同时开四页
    await Promise.all(Array.from({ length: 4 }, async () => { for (let f; (f = todo.shift());) await f(); }));
  }, { story: "9:41", tape: fourth });
  process.exit(0);
}
