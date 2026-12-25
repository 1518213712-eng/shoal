// 走遍每一页、每个弹出层，找浏览器自带样子的控件。一个都不许有。
// node app/src/parts/controls.mjs          查现在的
// node app/src/parts/controls.mjs --old    查冻结的那一份，用来对照
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lab } from "./browser.mjs";

const old = process.argv.includes("--old"), src = path.resolve(old ? "/tmp/shoal-base/app/src" : path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
const found = new Map(), add = (where, what) => { const k = `${where}｜${what}`; found.set(k, (found.get(k) ?? 0) + 1); };
// 有些状态走不到（没装外壳、别的系统），再从源码里补一遍
const WRITTEN = [[/<select[\s>]/, "自带下拉框"], [/<details[\s>]/, "自带折叠"], [/type="(date|time|datetime-local|month|week|color|number|checkbox|radio|range)"/, "自带输入控件"], [/window\.(prompt|confirm|alert)\(/, "系统弹窗"]];
for (const f of readdirSync(src, { recursive: true })) if (/\.ts$/.test(f) && !/\.test\.ts$/.test(f))
  readFileSync(path.join(src, f), "utf8").split("\n").forEach((line, i) => { for (const [re, what] of WRITTEN) if (re.test(line)) add(`源码 ${f}:${i + 1}`, what); });

const SCAN = `window.__scan = () => {
  const out = [], name = (e) => (e.id ? "#" + e.id : e.className ? "." + String(e.className).split(" ")[0] : e.localName) + " " + (e.getAttribute("aria-label") || e.textContent || e.placeholder || "").trim().slice(0, 18);
  for (const e of document.querySelectorAll("select, input, textarea, button, summary, details, progress, meter")) {
    if (!e.checkVisibility()) continue;
    const c = getComputedStyle(e), t = e.type;
    if (e.matches("select")) out.push("自带下拉框 " + name(e));
    else if (e.matches("progress, meter")) out.push("自带进度条 " + name(e));
    else if (e.matches("summary")) { if (c.display === "list-item" && c.listStyleType !== "none") out.push("自带三角 " + name(e)); }
    else if (e.matches("input") && /^(date|time|datetime-local|month|week|color|number|file)$/.test(t)) out.push("自带输入控件 " + t + " " + name(e));
    else if (e.matches("input") && /^(checkbox|radio|range)$/.test(t) && c.appearance !== "none") out.push("自带勾选框 " + name(e));
    else if (/^(outset|inset)$/.test(c.borderTopStyle)) out.push((e.matches("button") ? "没样式的按钮 " : "没样式的输入框 ") + name(e));
    else if (e.matches("input, textarea") && Math.abs(parseFloat(c.fontSize) - 13.3333) < .01) out.push("输入框没换字体 " + name(e));
  }
  // 一段字里又有中文又有英文，字体却没写明用哪种中文，粗细就会对不上
  for (const e of document.querySelectorAll("body *")) {
    const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join("");
    if (/[一-鿿]/.test(own) && /[A-Za-z0-9]/.test(own) && e.checkVisibility() && !/PingFang|Songti/.test(getComputedStyle(e).fontFamily)) out.push("中英文粗细不一 " + name(e));
  }
  for (const [kind] of window.__asked.splice(0)) out.push("系统弹窗 " + kind);
  return out;
}`;
const l = await lab({ old });
try {
  await l.cdp("Page.addScriptToEvaluateOnNewDocument", { source: SCAN });
  const scan = async (where) => { for (const x of await l.js("__scan()")) add(where, x); };
  let pages = 0, pops = 0;
  const walk = async (where) => {
    pages++; await scan(where);
    // 弹出层挨个点开。看得见、点得动的才算
    const n = await l.js(`(window.__pops = [...document.querySelectorAll("[data-pop],[data-panel],.picklist,.sk-select")].filter(e => e.checkVisibility() && !e.disabled && !e.closest("#side")).slice(0, 26)).length`);
    for (let i = 0; i < n; i++) {
      const label = await l.js(`(async()=>{const e=__pops[${i}];if(!e.isConnected)return "";e.click();await new Promise(r=>setTimeout(r,60));return e.id||e.dataset.pop||e.dataset.panel||e.className})()`);
      if (!label) continue;
      pops++; await scan(`${where} › ${label}`);
      await l.js(`document.body.click(), new Promise(r=>setTimeout(r,20))`);
    }
  };
  for (const [demo, stages] of [["", true], ...(old ? [] : [["off"], ["off,bare"], ["asking"], ["live,fixed"], ["error"], ["old,codes"]])]) {
    await l.view({ demo });
    if (stages) {
      await walk("总览");
      await l.js(`document.querySelectorAll("#side .pop, #side [data-pop], #side [data-panel]").length`);
      for (const q of ["#switch-mac", '#side [data-panel="newp"]']) { await l.js(`document.querySelector('${q}')?.click()`); await l.sleep(80); await scan(`左边栏 ${q}`); pops++; await l.js(`document.body.click()`); }
      await l.js(`document.querySelector("#side .talk").click()`); await l.sleep(500); await walk("对话");
      await l.js(`document.querySelector("#side .kid,#side .cell")?.click()`); await l.sleep(400); await walk("子任务");
      for (const p of ["memo", "table", "skills", "quota"]) { await l.page(p); await walk(p); }
      await l.page("settings");
      for (let i = 0; i < await l.js(`document.querySelectorAll(".settings-nav [role=tab]").length`); i++) {
        await l.js(`document.querySelectorAll(".settings-nav [role=tab]")[${i}].click()`); await l.sleep(150);
        await l.js(`document.querySelectorAll('#settings [data-set="open"][aria-expanded="false"]').forEach(e=>e.click())`); await l.sleep(150);
        await walk(`设置 ${i + 1}`);
      }
      if (!old) { await l.page("tray"); await walk("中转站"); }
      await l.js(`document.querySelector("#side [data-act=find]").click()`); await l.sleep(300); await scan("搜索"); await l.key("Escape");
    }
    await l.page("pair");
    await l.js(`document.querySelectorAll('[data-fold][aria-expanded="false"]').forEach(e=>e.click()),document.querySelectorAll('details').forEach(e=>e.open=true)`); await l.sleep(300);
    await walk(`连接 ${demo}`);
    l.log(`${demo || "平常"}：到现在看了 ${pages} 页、${pops} 个弹出层，找到 ${found.size} 处`);
  }
  for (const [k, n] of found) console.log(`${k}${n > 1 ? ` ×${n}` : ""}`);
  if (l.errors.length) console.log("页面报错", [...new Set(l.errors)].slice(0, 5));
  console.log(`共 ${pages} 页、${pops} 个弹出层，自带控件 ${found.size} 处，页面报错 ${l.errors.length} 条`);
  if (found.size || l.errors.length) process.exitCode = 1;
} finally { await l.close(); }
