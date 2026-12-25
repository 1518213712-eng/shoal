// 只用键盘走一遍：折叠、菜单、配对码、确认框、中转站粘贴和未读数。node app/src/parts/keys.mjs
import { lab } from "./browser.mjs";
const l = await lab({}), bad = [];
const is = (what, ok, got) => { console.log(ok ? "对" : "错", what, ok ? "" : JSON.stringify(got)); if (!ok) bad.push(what); };
const type = async (s) => { for (const c of s) await l.cdp("Input.insertText", { text: c }); };
const focus = (q) => l.js(`document.querySelector(${JSON.stringify(q)}).focus()`);
const at = () => l.js(`(document.activeElement.id||document.activeElement.dataset.pair||document.activeElement.className)`);
const cell = () => l.js(`[...document.querySelectorAll(".pin i")].map(e=>e.textContent+(e.classList.contains("at")?"|":"")).join(",")`);
try {
  await l.view({ demo: "codes" });
  await l.page("pair"); await l.sleep(300);
  is("有设备在等，键盘已经在格子里", (await at()) === "pair-pin", await at());
  await type("12"); await l.sleep(80);
  is("输两位，光标到第三格", (await cell()) === "1,2,|,,,", await cell());
  await l.key("Backspace"); await l.sleep(80);
  is("退格删一位", (await cell()) === "1,|,,,,", await cell());
  await l.js(`(()=>{const p=document.querySelector("#pair-pin");p.select();const d=new DataTransfer();d.setData("text/plain","234 567");if(p.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:d})))document.execCommand("insertText",false,"234 567")})()`);
  await l.sleep(700);
  is("一次粘贴就提交，说连上了谁", await l.js(`document.querySelector("#pair").textContent.includes("已连上 iPhone")`), await l.js(`document.querySelector(".pair-code")?.textContent`));

  await l.view({ demo: "" }); await l.page("pair"); await l.sleep(200);
  await focus("#fold-pair-check"); await l.key("Enter"); await l.sleep(450);
  is("回车展开折叠", await l.js(`document.querySelector("#fold-pair-check").getAttribute("aria-expanded")==="true"&&document.activeElement.id==="fold-pair-check"`));
  await l.key(" "); await l.until(`getComputedStyle(document.querySelector("#fold-pair-check").closest(".fd").querySelector(".fd-b")).visibility==="hidden"`, 3000).catch(() => {});
  is("空格收起，里面的东西按 Tab 走不进去", await l.js(`document.querySelector("#fold-pair-check").getAttribute("aria-expanded")==="false"&&getComputedStyle(document.querySelector("#fold-pair-check").closest(".fd").querySelector(".fd-b")).visibility==="hidden"`));
  await focus("#pair-lan"); await l.key("Enter"); await l.sleep(300); await l.key("ArrowDown"); await l.sleep(60); await l.key("Enter"); await l.sleep(300);
  is("局域网地址用方向键换", await l.js(`document.querySelector("#pair-lan").textContent.includes("198.51.100.7")`), await l.js(`document.querySelector("#pair-lan").textContent`));
  is("选完菜单收起，焦点回到按钮", (await at()) === "pair-lan", await at());

  await focus('[data-pair="forget"]'); await l.key("Enter"); await l.sleep(300);
  is("确认框先停在取消上", await l.js(`document.activeElement.matches("dialog.confirm-box [data-confirm-cancel]")`));
  const page = await l.js(`document.querySelector("#pair").hidden`);
  await l.key("Tab"); await l.key("Tab"); await l.key("Tab");
  is("Tab 走不出确认框", await l.js(`document.activeElement===document.body||!!document.activeElement.closest("dialog")`), await at());
  await focus("dialog [data-confirm-cancel]"); await l.key("Escape"); await l.sleep(300);
  is("Esc 只关确认框，不关页面，焦点回到移除", await l.js(`!document.querySelector("dialog")&&document.querySelector("#pair").hidden===${page}`) && (await at()) === "forget", await at());

  const words = await l.js(`document.querySelectorAll('[data-fold][aria-expanded="false"]').forEach(e=>e.click()),document.querySelector("#pair").textContent`);
  is("连接页没有定时、夜里、重启", !/定时|夜里|重启|唤醒时间/.test(words), words.match(/.{0,8}(定时|夜里|重启).{0,8}/)?.[0]);

  await l.view({}); await l.sleep(300);
  is("没打开过，左边栏有数字", Number(await l.js(`document.querySelector(".tray-n")?.textContent??0`)) > 0);
  await focus(".tray-in"); await l.key("Enter"); await l.sleep(400);
  is("打开中转站，数字清掉", await l.js(`!document.querySelector("#tray").hidden&&!document.querySelector(".tray-n")`));
  const n = await l.js(`document.querySelectorAll(".tr-row").length`);
  await l.js(`(()=>{const d=new DataTransfer();d.setData("text/plain","粘贴进来的一句");document.activeElement.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:d}))})()`); await l.sleep(300);
  is("粘贴文字多一行，排在最前", await l.js(`document.querySelectorAll(".tr-row").length===${n + 1}&&document.querySelector(".tr-row").textContent.includes("粘贴进来的一句")`), await l.js(`document.querySelector(".tr-row").textContent`));

  await l.view({ calm: true }); await l.page("pair"); await l.sleep(200);
  is("减弱动态效果时折叠不滑动", !(await l.js(`getComputedStyle(document.querySelector(".fd-b")).transitionProperty`)).includes("grid"));
  console.log(`没过 ${bad.length} 条，页面报错 ${l.errors.length} 条`, [...new Set(l.errors)].slice(0, 3));
  if (bad.length || l.errors.length) process.exitCode = 1;
} finally { await l.close(); }
