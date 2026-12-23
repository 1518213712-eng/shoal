// 手感：真的 Chrome 里用手指拖面板、滑卡片、点水，量水的帧率，试键盘被系统收起、返回键、常亮。用演示数据，不连电脑。
// node phone/test/feel.mjs
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CdpClient, dispatchTouch, evalIn, launchChrome, sleep, waitFor } from "./chrome.mjs";

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const server = http.createServer(async (req, res) => {
  const name = path.basename(new URL(req.url, "http://x").pathname) || "index.html";
  try { const body = await readFile(path.join(dist, name)); res.writeHead(200, { "Content-Type": types[path.extname(name)] ?? "application/octet-stream" }); res.end(body); } catch { res.writeHead(404); res.end(); }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${server.address().port}/?demo&lang=zh&water=abyss`;

/** 每组自己一个 Chrome：水的帧率要看得见的页面才准，放在一起会互相压着。 */
async function page(query, fn, { reduce = false, before = "" } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "shoal-feel-")), chrome = await launchChrome(dir), cdp = new CdpClient(chrome.wsUrl);
  try {
    await cdp.connect();
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true }), errors = [];
    cdp.on(sid, "Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text));
    await cdp.send("Page.enable", {}, sid); await cdp.send("Runtime.enable", {}, sid);
    const size = (width, height) => cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true }, sid);
    await size(390, 844);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }, sid);
    if (reduce) await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] }, sid);
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__puts = {}; { const put = CanvasRenderingContext2D.prototype.putImageData; CanvasRenderingContext2D.prototype.putImageData = function (...a) { const id = this.canvas.id; __puts[id] = (__puts[id] ?? 0) + 1; return put.apply(this, a); }; } ${before}` }, sid);
    await cdp.send("Page.navigate", { url: base + query }, sid);
    const js = (x) => evalIn(cdp, sid, x), touch = (type, ...at) => dispatchTouch(cdp, sid, type, at.map(([x, y], id) => ({ id: id + 1, x, y })));
    await waitFor("页面好了", () => js(`document.readyState === "complete" && !!document.getElementById("app").dataset.mode`));
    /** 从 a 拖到 b，ms 毫秒走完，最后 stay 毫秒不动再松手（不动就不算甩）。 */
    const drag = async (a, b, ms, stay = 0) => {
      const n = Math.max(3, Math.round(ms / 16));
      await touch("touchStart", a);
      // 不等每一步的回执：等的话一步要五十毫秒，永远甩不起来
      for (let i = 1; i <= n; i++) { void touch("touchMove", [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]); await sleep(ms / n); }
      if (stay) { await sleep(stay); }
      await touch("touchEnd");
    };
    const tap = async (sel) => { const [x, y] = await js(`(() => { const r = ${sel.startsWith("(") ? sel : `document.querySelector(${JSON.stringify(sel)})`}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`); await touch("touchStart", [x, y]); await sleep(40); await touch("touchEnd"); };
    const fps = async (id, ms) => { const n = `__puts[${JSON.stringify(id)}] ?? 0`, a = await js(n), t = performance.now(); await sleep(ms); return ((await js(n)) - a) / ((performance.now() - t) / 1000); };
    await fn({ cdp, sid, js, touch, drag, tap, fps, size });
    assert.deepEqual(errors, [], "页面不该报错");
  } finally { cdp.close(); chrome.proc.kill("SIGTERM"); await sleep(150); await rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

const top = `document.getElementById("progress-sheet").getBoundingClientRect().top`, layer = `document.getElementById("progress-layer")`;
const groups = {
  async 面板() {
    await page("", async ({ js, drag, tap, touch }) => {
      await sleep(400);
      await tap("#btn-progress"); await sleep(600);
      assert.ok(await js(`(() => {
        const b = document.getElementById("btn-kb");
        b.focus(); b.click();
        return document.getElementById("bottombar").getAttribute("aria-hidden") === "true" &&
          getComputedStyle(b).pointerEvents === "none" && ${layer}.contains(document.activeElement) &&
          document.getElementById("app").dataset.kb === "false";
      })()`), "面板隔离背景的读屏、焦点和点击");
      const half = await js(top);
      assert.ok(half > 200 && half < 500, `先开到半屏：${half}`);
      // 慢慢拖一点再停住：回原来那档；拖着的时候跟手
      await touch("touchStart", [195, half + 20]);
      for (let i = 1; i <= 8; i++) { await touch("touchMove", [195, half + 20 - i * 8]); await sleep(16); }
      const held = await js(top);
      assert.ok(half - held > 40 && half - held <= 66, `跟着手指走（头几像素用来认方向）：${half - held}`);
      await sleep(120); await touch("touchEnd"); await sleep(500);
      assert.equal(await js(top), half, "放手停住的，回半屏");
      await drag([195, half + 200], [195, half + 60], 120); await sleep(600);
      const full = await js(top);
      assert.ok(full < 30, `往上甩去全屏：${full}`);
      // 全屏里滚列表，滚的是列表不是面板
      await drag([195, 600], [195, 380], 160); await sleep(400);
      const rolled = await js(`document.getElementById("progress-list-view").scrollTop`);
      assert.ok(rolled > 60 && (await js(top)) === full, `列表滚了 ${rolled}`);
      // 展开一段再回来：还在原来的位置，焦点回到那一行
      await tap(`([...document.querySelectorAll(".talk-main")].find((x) => { const r = x.getBoundingClientRect(); return r.top > 120 && r.bottom < 800; }))`); await sleep(500);
      assert.ok(await js(`!document.getElementById("progress-detail-view").hidden && document.activeElement.id === "btn-progress-back"`), "展开成详情");
      await tap("#btn-progress-back"); await sleep(500);
      assert.ok(await js(`document.getElementById("progress-detail-view").hidden && document.activeElement.classList.contains("talk-main")`), "回到列表");
      assert.equal(await js(`document.getElementById("progress-list-view").scrollTop`), rolled, "回到原来的位置");
      // 中途改主意：展开到一半就返回，不留半张
      await js(`document.querySelector(".talk-main").click()`); await sleep(90); await js(`document.getElementById("btn-progress-back").click()`); await sleep(600);
      assert.ok(await js(`document.getElementById("progress-detail-view").hidden && !document.getElementById("progress-list-view").inert`));
      // 往下甩：先回半屏，再甩就关
      await drag([195, 40], [195, 180], 130); await sleep(600);
      assert.equal(await js(top), half, "从全屏往下甩回半屏");
      await drag([195, half + 20], [195, half + 160], 110); await sleep(600);
      assert.deepEqual(await js(`[${layer}.hidden,document.activeElement.id,${layer}.dataset.open]`), [true,"btn-progress","false"], "再甩就关，焦点还给按钮");
      // 返回键：先退详情，再收面板，不离开网页
      await tap("#btn-progress"); await sleep(500); await js(`document.querySelector(".talk-main").click()`); await sleep(500);
      await js("history.back()"); await sleep(500);
      assert.ok(await js(`document.getElementById("progress-detail-view").hidden && !${layer}.hidden`), "返回键先退详情");
      await js("history.back()"); await sleep(600);
      assert.ok(await js(`${layer}.hidden && !!document.getElementById("app")`), "再按收面板");
      // 带着详情关掉再开，历史不乱
      await tap("#btn-progress"); await sleep(500); await js(`document.querySelector(".talk-main").click()`); await sleep(400); await tap("#btn-progress-close"); await sleep(700);
      await tap("#btn-mac"); await sleep(400); await js("history.back()"); await sleep(500);
      assert.ok(await js(`document.getElementById("menu-layer").hidden && ${layer}.hidden && location.search.includes("demo")`), "菜单也归返回键管");
      // 关到一半又点开
      await tap("#btn-progress"); await sleep(500); await js(`document.getElementById("btn-progress-close").click()`); await sleep(100); await js(`document.getElementById("btn-progress").click()`); await sleep(900);
      assert.equal(await js(top), half, "关到一半再开，照样到半屏");
      assert.ok(await js('!document.querySelector("#progress-list-view").inert && !document.querySelector("#progress-list-view").hasAttribute("aria-hidden")'), "带着详情关闭再开，可以操作列表");
    });
  },
  async 按下反馈() {
    await page("", async ({ js, touch, drag, tap }) => {
      await sleep(800);
      const front = '.ask-card[data-front="true"]';
      for (const i of [1, 2]) {
        if (i === 2) { await drag([300, 720], [60, 720], 140); await sleep(800); }
        for (const part of ["deny", "allow"]) {
          const sel = JSON.stringify(front + " .ask-" + part);
          const [x,y] = await js(`(() => {const r = document.querySelector(${sel}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
          const read = `(() => {const b=document.querySelector(${sel}),s=getComputedStyle(b); return [b.closest("article").dataset.id,document.elementFromPoint(${x},${y})===b,b.hasAttribute("data-down"),s.transform,s.filter,s.backgroundColor]})()`;
          const before = await js(read);
          await touch("touchStart", [x,y]); await sleep(110);
          const down = await js(read);
          assert.deepEqual(down.slice(0,3), ["demo-ask-"+i,true,true]);
          assert.notEqual(down[3], before[3]);
          assert.notDeepEqual(down.slice(4), before.slice(4));
          console.log(i, part, down.slice(3).join(" "));
          await touch("touchCancel"); await sleep(390);
          assert.deepEqual(await js(read), before);
        }
      }
      await js('document.querySelector("#ask-track").style.scrollSnapType="none";document.querySelector("#ask-track").scrollLeft=240');
      await sleep(800);
      await tap(front + " .ask-allow"); await sleep(350);
      assert.equal(await js('document.querySelectorAll(".ask-card").length'), 2, "滑到半路停着也不能批准");
      await tap("#btn-progress"); await sleep(600);
      await js('document.getElementById("btn-kb").focus();document.getElementById("btn-kb").click()');
      assert.ok(await js(`${layer}.contains(document.activeElement) && document.getElementById("app").dataset.kb === "false"`), "没有 inert 时焦点和点击也不能穿过面板");
      await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",bubbles:true}))');
      assert.ok(await js(`${layer}.contains(document.activeElement)`));
    }, { before: "delete HTMLElement.prototype.inert; delete Array.prototype.at; delete window.structuredClone;" });
  },
  async 卡片() {
    await page("&asks=long", async ({ js, drag, tap, touch }) => {
      const front = `document.querySelector('.ask-card[data-front="true"]')`;
      await sleep(700);
      assert.equal(await js(`${front}.dataset.id`), "demo-ask-1");
      assert.equal(await js(`${front}.querySelector(".ask-allow").textContent`), "先核对详情");
      // 从正文上起手也滑得动
      const mid = await js(`(() => { const r = ${front}.querySelector(".ask-detail").getBoundingClientRect(); return r.top + r.height / 2; })()`);
      await drag([300, mid], [60, mid], 140); await sleep(700);
      assert.equal(await js(`${front}.dataset.id`), "demo-ask-2", "从命令上起手，左滑到第二条");
      await drag([100, 720], [330, 720], 140); await sleep(700);
      assert.equal(await js(`${front}.dataset.id`), "demo-ask-1", "右滑回第一条");
      await sleep(300);
      // 在页面里掐着时间连点，不受这边来回通信快慢的影响
      await js(`(async () => { const b = ${front}.querySelector(".ask-allow"); b.click(); await new Promise((r) => setTimeout(r, 420)); b.click(); })()`); await sleep(200);
      assert.equal(await js(`document.querySelectorAll(".ask-card").length`), 2, "连点两下只是展开，不会批掉");
      assert.ok(await js(`(() => { const d = ${front}.querySelector(".ask-detail"); return ${front}.dataset.open === "true" && d.scrollHeight <= d.clientHeight + 1; })()`), "完整命令都露出来");
      await sleep(400);
      await tap('.ask-card[data-front="true"] .ask-allow');
      assert.equal(await js(`document.querySelectorAll(".ask-card:not([data-leaving])").length`), 2, "慢速第三次补点也不批");
      await drag([300, 720], [60, 720], 140); await sleep(700);
      assert.equal(await js(`${front}.dataset.id`), "demo-ask-2", "左滑到第二条");
      await tap('.ask-card[data-front="true"] .ask-allow'); await sleep(700);
      assert.deepEqual(await js(`[...document.querySelectorAll(".ask-card")].map((x) => x.dataset.id)`), ["demo-ask-1"], "批的是眼前这条");
      await sleep(500);
      const kind = await js(`(() => { const a = ${front}.querySelector(".ask-allow").getBoundingClientRect(), d = ${front}.querySelector(".ask-deny").getBoundingClientRect(); return [d.right <= a.left, d.height >= 48, a.height >= 48]; })()`);
      assert.deepEqual(kind, [true, true, true], "拒绝在左，允许在右，都够高");
      for (const sel of [".ask-card .ask-deny", ".ask-card .ask-allow", "#btn-kb", "#btn-mac"]) {
        const look = `(() => { const c = getComputedStyle(document.querySelector("${sel}")); return c.transform + c.opacity + c.backgroundColor; })()`, was = await js(look), [x, y] = await js(`(() => { const r = document.querySelector("${sel}").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
        await touch("touchStart", [x, y]); const now = await js(look); await touch("touchCancel"); await sleep(350);
        assert.notEqual(now, was, `${sel} 手指一按就有反应`);
        assert.equal(await js(look), was, `${sel} 抬手就还原`);
      }
      // 双击、双指都不放大网页，整页拉不动
      await touch("touchStart", [100, 24]); await touch("touchEnd"); await sleep(60); await touch("touchStart", [100, 24]); await touch("touchEnd"); await sleep(400);
      await js(`document.getElementById("menu-layer").hidden || document.getElementById("menu-backdrop").click()`); await sleep(400);
      await touch("touchStart", [150, 100], [240, 100]); for (let i = 1; i < 8; i++) await touch("touchMove", [150 - i * 9, 100], [240 + i * 9, 100]); await touch("touchEnd");
      await drag([195, 24], [195, 300], 120); await sleep(200);
      assert.deepEqual(await js("[visualViewport.scale, scrollY, document.getElementById('app').getBoundingClientRect().top]"), [1, 0, 0]);
      const small = await js(`[...document.querySelectorAll("#bottombar button, .ask-card button, .mac-btn")].filter((x) => x.offsetParent && x.getBoundingClientRect().height < 48).map((x) => x.id || x.className)`);
      assert.deepEqual(small, [], "按钮都不矮于 48");
    });
  },
  async 水() {
    await page("&asks=0", async ({ cdp, sid, js, touch, tap, fps }) => {
      await sleep(900);
      const calm = await fps("pad-water", 1500);
      assert.ok(calm > 18 && calm < 38, `平时每秒 30 帧上下：${calm.toFixed(1)}`);
      const seen = await js(`new Promise((ok) => { const pad = document.getElementById("pad"); pad.addEventListener("touchstart", () => { const t = performance.now(), n = __puts["pad-water"]; const look = () => __puts["pad-water"] > n ? ok(performance.now() - t) : requestAnimationFrame(look); look(); }, { once: true, passive: true });
        const t = new Touch({ identifier: 9, target: pad, clientX: 195, clientY: 500 }); pad.dispatchEvent(new TouchEvent("touchstart", { touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true })); pad.dispatchEvent(new TouchEvent("touchend", { touches: [], targetTouches: [], changedTouches: [t], bubbles: true, cancelable: true })); })`);
      assert.ok(seen < 100, `按下 ${seen.toFixed(0)} 毫秒内水面有反应`);
      await touch("touchStart", [100, 450]); const swipe = (async () => { for (let i = 0; i < 40; i++) { await touch("touchMove", [100 + i * 5, 450 + i * 3]); await sleep(16); } })(), busy = await fps("pad-water", 600); await swipe; await touch("touchEnd");
      assert.ok(busy > 40, `划的时候跟得上：${busy.toFixed(1)}`);
      const last = performance.now();
      await tap("#btn-progress"); await sleep(500);
      assert.equal(await fps("pad-water", 500), 0, "面板盖住就停");
      await tap("#btn-progress-close"); await sleep(400);
      assert.ok((await fps("pad-water", 500)) > 10, "收起来接着动");
      await js(`Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange"))`);
      assert.equal(await fps("pad-water", 500), 0, "切到后台就停");
      await js(`delete document.hidden; document.dispatchEvent(new Event("visibilitychange"))`);
      await sleep(Math.max(0, 20_600 - (performance.now() - last)));
      const idle = await fps("pad-water", 3000);
      assert.ok(idle > 2 && idle <= 10, `20 秒没碰，每秒不超过 10 帧：${idle.toFixed(1)}`);
      // 脚本花的时间
      await cdp.send("Performance.enable", {}, sid);
      const cost = async () => (await cdp.send("Performance.getMetrics", {}, sid)).metrics.find((x) => x.name === "ScriptDuration").value, c0 = await cost(); await sleep(2000);
      console.log(`  水：平时 ${calm.toFixed(0)} 帧，划的时候 ${busy.toFixed(0)} 帧，20 秒没碰 ${idle.toFixed(1)} 帧（脚本占 ${((await cost()) - c0) * 50 | 0}%），按下 ${seen.toFixed(0)} 毫秒有反应`);
    });
  },
  async 静止() {
    await page("&asks=0", async ({ js, fps, tap, touch }) => {
      await sleep(600);
      const n = await js(`__puts["pad-water"] ?? 0`);
      assert.ok(n >= 1, "不动也得画出来一帧");
      await touch("touchStart", [195, 500]); await sleep(40); await touch("touchEnd");
      assert.equal(await fps("pad-water", 800), 0, "减少动态效果时水是静止的");
      await tap("#btn-progress"); await sleep(400);
      assert.ok(await js(`!${layer}.hidden && ${top} > 200`));
      await tap("#btn-progress-close"); await sleep(400);
      assert.ok(await js(`${layer}.hidden`));
    }, { reduce: true });
  },
  async 键盘和常亮() {
    const before = `window.__lock = { asked: 0, held: 0 }; Object.defineProperty(navigator, "wakeLock", { value: { request: () => { __lock.asked++; return new Promise((ok) => setTimeout(() => { __lock.held++; const w = new EventTarget(); w.release = async () => { __lock.held--; w.dispatchEvent(new Event("release")); }; ok(w); }, 2000)); } } });`;
    await page("", async ({ js, tap, size }) => {
      const open = `document.getElementById("app").dataset.kb`;
      await sleep(500);
      await tap("#btn-kb"); await sleep(300);
      assert.equal(await js(open), "true");
      assert.ok(await js(`document.getElementById("ask-peek").getBoundingClientRect().height >= 48 && !document.querySelector(".ask-card").offsetParent`), "键盘开着，卡片缩成一条");
      await js(`document.activeElement.blur()`); await sleep(300);
      assert.equal(await js(open), "false", "点「完成」收了键盘，快捷键条也收");
      // 键盘把窗口压得比宽还矮：不是转屏
      await tap("#btn-kb"); await sleep(200); await size(390, 330); await sleep(300);
      assert.deepEqual(await js(`[document.getElementById("app").dataset.side, document.getElementById("app").dataset.mode, ${open}]`), ["false", "trackpad", "true"]);
      assert.ok(await js(`(() => { const s = document.getElementById("stage").getBoundingClientRect(), k = document.getElementById("keybar").getBoundingClientRect(); return s.height > 100 && s.bottom <= k.top && k.bottom <= 331; })()`), "画面和快捷键条都看得见");
      await size(390, 844); await sleep(400);
      assert.equal(await js(open), "false", "返回键收了键盘，快捷键条也收");
      // 横着打字：画面放大到占满宽度，收起就还原
      await size(844, 390); await sleep(400); await tap("#btn-kb"); await sleep(200); await size(844, 200); await sleep(400);
      assert.ok(await js(`document.getElementById("surface").getBoundingClientRect().width > 840`), "放大到占满宽度");
      await size(844, 390); await sleep(500);
      assert.ok(await js(`document.getElementById("btn-zoom").hidden && ${open} === "false"`), "收起就还原");
      await sleep(400);
      assert.equal(await js("__lock.asked"), 1, "常亮只申请一次");
      await js(`document.getElementById("btn-disconnect").click()`); await sleep(400);
      assert.equal(await js("__lock.held"), 0, "断开以后不再常亮");
    }, { before });
  },
};

const only = process.argv.slice(2), names = Object.keys(groups).filter((n) => !only.length || only.includes(n));
// 甩面板要看松手时多快，几个 Chrome 抢着跑时事件会晚到：它单独先跑，别的再一起
const alone = names.filter((n) => n === "面板"), rest = names.filter((n) => n !== "面板");
names.splice(0, names.length, ...alone, ...rest);
const done = [...(await Promise.allSettled(alone.map((n) => groups[n]()))), ...(await Promise.allSettled(rest.map((n) => groups[n]())))];
done.forEach((r, i) => console.log(r.status === "fulfilled" ? `PASS ${names[i]}` : `FAIL ${names[i]}：${r.reason?.stack ?? r.reason}`));
server.close();
process.exit(done.some((r) => r.status === "rejected") ? 1 : 0);
