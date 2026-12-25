// 配对、断线、熄屏锁屏、中转站，对着假电脑从头走一遍。
// nice -n 10 node --import tsx phone/test/link.mjs [pair drop mac reload shelf far] ；SHOTS=目录 顺便存 Mac 窗口的图
import { strict as assert } from "node:assert";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CdpClient, evalIn, launchChrome, sleep, waitFor } from "./chrome.mjs";
import { fakeMac } from "./mac.mjs";

const parts = process.argv.length > 2 ? process.argv.slice(2) : ["pair", "drop", "mac", "reload", "shelf", "far"];
const dir = await mkdtemp(path.join(os.tmpdir(), "shoal-link-")), chrome = await launchChrome(dir), cdp = new CdpClient(chrome.wsUrl);
await cdp.connect();
const mac = await fakeMac();
await mac.serve(cdp);
let sid;
const js = (x) => evalIn(cdp, sid, x), send = (m, p = {}) => cdp.send(m, p, sid);
const until = (label, x, ms = 8000) => waitFor(label, () => js(x), ms, 60);
/** 记下出现过的整页：配对页、状态页各露面几次。 */
const watch = `(() => { window.seen = []; const look = () => { for (const id of ["pair-layer", "status-layer"]) { const el = document.getElementById(id); if (!el) continue; const on = !el.hidden && getComputedStyle(el).display !== "none" && getComputedStyle(el).visibility !== "hidden" && +getComputedStyle(el).opacity > 0; if (on && window.seen.at(-1) !== id) window.seen.push(id), (window.told ??= []).push([Math.round(performance.now()), document.getElementById("app").dataset.phase, el.innerText.slice(0, 20)].join()); if (!on && window.seen.at(-1) === id) window.seen.push(""); } }; addEventListener("DOMContentLoaded", () => { new MutationObserver(look).observe(document.body, { subtree: true, attributes: true, childList: true }); look(); }); })()`;
async function open({ w = 390, h = 844, before = "", mobile = true, theme = "dark", context } = {}) {
  if (sid) await cdp.send("Target.closeTarget", { targetId: open.id }).catch(() => {});
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", ...(context && { browserContextId: context }) });
  open.id = targetId; ({ sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true }));
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 2, mobile });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
  if (mobile) await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: watch + before });
  // 不然无头浏览器当它在后台，手机端本来就不在后台重连
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Page.navigate", { url: mac.base + "/" });
}
const fresh = async () => (await cdp.send("Target.createBrowserContext")).browserContextId;
const code = () => until("6 位码", `document.getElementById("pair-code")?.dataset.code`);
const chat = `!!document.querySelector("#chat .messages")?.children.length && !document.getElementById("app").matches("[data-phase=pair]") && document.getElementById("status-layer").hidden`;
async function enter(context, more = {}) {
  await open({ context, ...more });
  await code(); mac.accept();
  await until("进到对话", chat); await until("内容铺好", `document.querySelectorAll("#chat .history [data-item]").length > 2`); await sleep(500);
}
const shot = async (name) => { if (!process.env.SHOTS) return; await mkdir(process.env.SHOTS, { recursive: true }); const { data } = await send("Page.captureScreenshot", { format: "jpeg", quality: 88 }); await writeFile(path.join(process.env.SHOTS, name + ".jpg"), Buffer.from(data, "base64")); };
const tests = {
  async pair() {
    mac.door = "off"; await open({ context: await fresh() });
    await until("没开门的说法", `document.getElementById("pair-title").textContent === "电脑上还没打开连接"`);
    mac.door = ""; const was = mac.opens;
    const shown = await waitFor("自己再试", () => js(`document.getElementById("pair-code").dataset.code`), 9000, 60);
    assert.equal(shown, mac.code); assert(mac.opens > was);
    assert.equal(await js(`[...document.querySelectorAll("#pair-code span")].map(x => x.textContent).join("|")`), [...shown].join("|"));
    await js(`document.getElementById("btn-pair").click()`);
    const next = await until("换一个码", `(c => c && c !== "${shown}" && c)(document.getElementById("pair-code").dataset.code)`);
    assert.equal(next, mac.code);
    const opens = mac.opens; mac.accept();
    await until("进到对话", chat);
    assert.equal(mac.opens, opens, "配上以后还是同一条连接");
    assert.equal(await js(`document.getElementById("pair-code").dataset.code`), "", "进去以后不留着码");
    mac.drop(); await waitFor("用记住的钥匙回来", () => mac.shakes > 1 && mac.ws, 5000);
    // 电脑不认了：这时才换整页
    mac.forget(); mac.drop();
    await until("不认了", `document.getElementById("pair-how").textContent.startsWith("电脑不认这台设备了") && document.getElementById("pair-code").dataset.code`);
    assert.equal(await js(`getComputedStyle(document.getElementById("chat")).visibility`), "hidden");
    return "没开门 → 自己再试 → 出码 → 换码 → 同一条连接进到对话；不认了才回到配对码";
  },
  async drop() {
    await enter(await fresh());
    await js(`(() => { const t = document.querySelector("#chat textarea"); t.value = "写到一半的话"; t.dispatchEvent(new Event("input", { bubbles: true })); window.seen = []; const m = document.querySelector("#chat .messages"); m.scrollTop = Math.round((m.scrollHeight - m.clientHeight) / 2); window.box = m; })()`);
    await sleep(300);
    const look = `JSON.stringify([document.querySelector("#chat textarea").value, Math.round(document.querySelector("#chat .messages").scrollTop), document.querySelector("#chat h1").textContent, document.querySelector("#chat .messages") === window.box])`;
    const before = await js(look), times = [];
    assert(JSON.parse(before)[1] > 0, "这段对话要能滚");
    for (let i = 0; i < 20; i++) {
      const n = mac.shakes, at = Date.now();
      mac.drop();
      await waitFor(`第 ${i + 1} 次接回来`, () => mac.shakes > n && mac.ws, 9000, 20);
      times.push(Date.now() - at);
      await sleep(120);
      assert.equal(await js(look), before, `第 ${i + 1} 次`);
      if (i % 5 === 4) console.log("  断开", i + 1, "次都接回来了");
    }
    assert.deepEqual(await js(`window.seen`), [], "没换过整页");
    // 断久一点：3 秒内不出声，3 秒后顶上一行，内容还在，写字还能写
    mac.down = true; mac.drop(); await sleep(2200);
    assert.equal(await js(`!!document.querySelector(".catching:not([hidden])")`), false, "3 秒内不说");
    await until("正在接上", `document.querySelector(".catching:not([hidden])")?.textContent.includes("正在接上")`, 2500);
    assert.equal(await js(look), before); assert.deepEqual(await js(`window.seen`), []);
    mac.down = false;
    await until("那一行收走", `!document.querySelector(".catching:not([hidden])")`, 14000);
    assert.equal(await js(look), before);
    times.sort((a, b) => a - b);
    return `断 20 次全自己接回，中位 ${times[10]} 毫秒，最慢 ${times[19]} 毫秒；页面没换过，草稿和滚动位置没动`;
  },
  async mac() {
    await enter(await fresh());
    await js(`document.querySelector("#chat .thumb-btn, #chat [aria-label*='画面'], #chat canvas").closest("button").click()`);
    const veil = `(v => v.hidden ? "" : v.innerText.replace(/\\s+/g, " ").trim())(document.getElementById("veil"))`, is = (text) => until("画面上写 " + (text || "什么都不写"), `${veil} === ${JSON.stringify(text)}`);
    await until("画面出来", `document.getElementById("relay-canvas").width > 300 && !document.getElementById("relay-canvas").hidden`);
    await is(""); await sleep(700); await js(`window.seen = [], window.told = []`);
    mac.show({ dark: true }); await is("屏幕熄着 点亮");
    await js(`document.querySelector("#veil button").click()`);
    assert.equal(await js(`document.querySelector("#veil button").getAttribute("aria-busy")`), "true", "按下马上有反应");
    await is("");
    mac.show({ locked: true }); await is("已锁屏 解锁");
    const items = `document.getElementById("btn-more").click(), [...document.querySelectorAll("#menu-power button")].map(x => x.textContent.trim()).join()`;
    assert.equal(await js(items), "解锁,熄屏"); await sleep(300);
    await js(`document.querySelector("#menu-power button").click()`);
    const form = await until("解锁框", `(f => f && { user: f.querySelector("[autocomplete=username]").value, pass: f.querySelector("[type=password]").autocomplete, tag: f.tagName })(document.querySelector("form.unlock"))`);
    assert.deepEqual(form, { user: "MacBook Pro", pass: "current-password", tag: "FORM" });
    const type = (v) => js(`(() => { const i = document.querySelector("form.unlock [type=password]"); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event("input", { bubbles: true })); i.form.requestSubmit(); })()`);
    await type("nope"); await until("照着说原因", `document.querySelector("form.unlock .why")?.textContent === "密码不对"`);
    await type("demo"); await is(""); await until("解锁框收起", `!document.querySelector("dialog[open] form.unlock")`);
    assert.equal(await js(`JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes("demo")`), false, "密码不留下");
    const frame = `(c => c.getContext("2d").getImageData(c.width / 2, c.height / 2, 1, 1).data.join())(document.getElementById("relay-canvas"))`, last = await js(frame);
    mac.push({ t: "mac", ...mac.screen, picture: "lost" }); await is("画面断了，正在接");
    assert.equal(await js(frame), last, "最后一帧还在"); mac.show({}); await is("");
    mac.can = mac.can.filter((x) => x !== "unlock" && x !== "tray"); mac.drop(); await sleep(1500);
    mac.show({ dark: true, locked: true }); await is("屏幕熄着");
    mac.can.push("unlock", "tray"); mac.show({ dark: false, locked: false });
    if (process.env.DBG) console.log("露面", await js(`window.told.join(" / ")`));
    assert.deepEqual(await js(`window.seen.filter(x => x === "status-layer")`), []);
    return "熄着、锁着、断了、都好，四样都对；按下马上变，密码错照着说；老版本不出按钮";
  },
  async reload() {
    await enter(await fresh());
    await js(`(() => { const t = document.querySelector("#chat textarea"); t.value = "关掉前写的"; t.dispatchEvent(new Event("input", { bubbles: true })); const m = document.querySelector("#chat .messages"); m.scrollTop = 120; })()`);
    await sleep(400); mac.heard.length = 0; mac.down = true;
    if (process.env.DBG) console.log(await js(`window.dispatchEvent(new Event("pagehide")), (k => JSON.stringify(k.talks.at(-1)[1].anchor) + " max " + document.querySelector("#chat .messages").scrollHeight + " " + [...document.querySelectorAll(".history [data-item]")].map(n => n.dataset.item + ":" + Math.round(n.getBoundingClientRect().height)))(JSON.parse(localStorage["shoal.last"]))`));
    await send("Page.reload"); await sleep(1200);
    if (process.env.DBG) console.log(await js(`"后来 " + document.querySelector("#chat .messages").scrollTop + " max " + document.querySelector("#chat .messages").scrollHeight + " " + [...document.querySelectorAll(".history [data-item]")].map(n => n.dataset.item + ":" + Math.round(n.getBoundingClientRect().height))`));
    assert.equal(await js(chat), true, "连不上也先画出来");
    assert.deepEqual(await js(`[document.querySelector("#chat textarea").value, Math.round(document.querySelector("#chat .messages").scrollTop)]`), ["关掉前写的", 120]);
    assert(!mac.heard.includes("bye"), "页面关掉不说再见");
    mac.down = false; const n = mac.shakes;
    await waitFor("后面接上", () => mac.shakes > n && mac.ws, 9000);
    assert.deepEqual(await js(`window.seen`), []);
    // 只有点了断开才说再见、才换整页
    await sleep(300);
    await js(`document.getElementById("btn-disconnect").click()`); await sleep(200);
    await js(`(b => b?.click())([...document.querySelectorAll("dialog[open] button")].find(x => x.textContent.trim() === "断开连接" || x.textContent.trim() === "断开"))`);
    await waitFor("说再见", () => mac.heard.includes("bye"), 4000);
    await until("整页说已断开", `!document.getElementById("status-layer").hidden`);
    return "重新打开先画存着的内容、草稿和位置都在，后面接上；点了断开才说再见";
  },
  async shelf() {
    await enter(await fresh());
    await js(`[...document.querySelectorAll("#sidebar button")].find(x => x.textContent.includes("中转站")).click()`);
    await until("中转站", `document.querySelectorAll(".shelf-item").length === 4`);
    mac.slow = 90; mac.puts = [];
    await js(`(() => { const d = new DataTransfer(), a = new Uint8Array(1500000); for (let i = 0; i < a.length; i++) a[i] = i * 7; d.items.add(new File([a], "big.bin")); document.querySelector(".paste").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`);
    if (process.env.DBG) setTimeout(async () => console.log("opens", mac.opens, mac.down, await js(`JSON.stringify([document.getElementById("app").dataset.phase, document.body.dataset.cover, document.querySelector(".sending")?.innerText])`), mac.shakes, !!mac.ws, mac.puts, mac.calls.slice(-14)), 6000);
    await waitFor("传了几块", () => mac.puts.length >= 4, 5000, 20);
    mac.drop(); await waitFor("接着传完", () => mac.calls.includes("tray.add"), 12000);
    const again = mac.puts.filter((x) => x === 0).length;
    assert.equal(again, 1, "没有从头传");
    await until("多出一件", `document.querySelectorAll(".shelf-item").length === 5 && !document.querySelector(".sending")`);
    mac.slow = 0;
    await js(`(() => { const d = new DataTransfer(); d.setData("text/plain", "粘进来的一句"); document.querySelector(".paste").focus(); document.querySelector(".paste").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`);
    await until("粘完就放进去", `document.querySelector(".shelf-item b").textContent === "粘进来的一句" && document.querySelector(".paste").textContent === ""`);
    await js(`document.querySelector(".shelf-item").click()`);
    await until("点开", `!!document.querySelector(".shown .clipText")`);
    await js(`[...document.querySelectorAll("dialog[open] .choice")].find(x => x.textContent.includes("删掉")).click()`);
    await until("删掉", `document.querySelectorAll(".shelf-item").length === 5`);
    // 关上以后别的设备放了新的：入口出数字，点开就没了
    await js(`document.querySelector("dialog[open] :is(.done,.shut)").click()`);
    mac.push({ t: "tray", item: { id: "far1", kind: "text", name: "平板放的", text: "平板放的", size: 12, at: Date.now() + 1000, from: { name: "iPad", kind: "app" } } });
    await until("出数字", `(b => b && !b.hidden && b.textContent === "1")(document.querySelector("#sidebar .shelf-badge"))`);
    await js(`[...document.querySelectorAll("#sidebar button")].find(x => x.textContent.includes("中转站")).click()`);
    await until("看过就没", `document.querySelector("#sidebar .shelf-badge").hidden || !document.querySelector("#sidebar .shelf-badge").textContent`);
    return `1.5 MB 传到一半断开，从断的地方接着传（共 ${mac.puts.length} 块，只有一块从 0 开始）；粘贴、点开、删掉、数字都对`;
  },
  async far() {
    const stub = (theme) => `;window.log = []; window.wrote = []; window.kept = []; window.shoalFar = { id: "f", name: "Mac mini", quality: "smooth", keepQuality: x => kept.push(x), base: "${mac.base}", look: { lang: "zh", night: ${theme === "dark"} }, onLook() {}, keep() { log.push("keep"); }, keys() {}, full() {}, nets() {}, lost() { log.push("lost"); }, stage: x => log.push(x), wake: async () => ({ sent: 1 }), clip: { onCopy: fn => window.copy = fn, write: async c => { wrote.push(c); return true; } } };`;
    const fits = [], can = mac.can; mac.can = [...can, "crisp"]; mac.got = (m) => { if (m.t === "fit") fits.push(m); };
    await open({ context: await fresh(), w: 1180, h: 760, mobile: false, before: stub("dark") });
    await code(); await sleep(500); await shot("Mac窗口-配对码"); mac.accept();
    await until("进到对话", chat); await sleep(800);
    assert.equal(fits.at(-1)?.quality, "smooth", "外壳记着的清晰度一连上就用");
    await js(`document.getElementById("btn-more").click(), document.getElementById("btn-quality").click()`);
    await until("面板选着流畅", `document.querySelector("#pocket-layer .choice[aria-pressed=true]")?.getAttribute("aria-label") === "流畅"`);
    await js(`document.querySelectorAll("#pocket-layer .choice")[2].click()`); await waitFor("换到清晰", () => fits.at(-1).quality === "sharp", 3000);
    assert.deepEqual(await js(`window.kept`), ["sharp"], "换了就告诉外壳"); mac.can = can; mac.got = undefined;
    await js(`window.copy({ text: "这边复制的" })`); await waitFor("送过去", () => mac.put, 3000);
    assert.equal(mac.put.text, "这边复制的");
    const puts = mac.calls.filter((x) => x === "clip.put").length;
    mac.push({ t: "clip", clip: { stamp: "c9", text: "那边复制的" } });
    await until("写进这边", `window.wrote.length === 1 && window.wrote[0].text === "那边复制的"`); await sleep(400);
    assert.equal(mac.calls.filter((x) => x === "clip.put").length, puts, "写进来的不倒回去");
    await js(`(() => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array(2000)], "拖进来.bin")); window.d = d; document.body.dispatchEvent(new DragEvent("dragenter", { dataTransfer: d, bubbles: true, cancelable: true })); document.body.dispatchEvent(new DragEvent("dragover", { dataTransfer: d, bubbles: true, cancelable: true })); })()`);
    await until("松手的提示", `!!document.querySelector(".drop-veil")`); await shot("Mac窗口-拖文件");
    const adds = mac.calls.filter((x) => x === "tray.add").length;
    await js(`document.body.dispatchEvent(new DragEvent("drop", { dataTransfer: window.d, bubbles: true, cancelable: true }))`);
    await waitFor("放进中转站", () => mac.calls.filter((x) => x === "tray.add").length > adds, 5000);
    if (process.env.SHOTS) await far_shots();
    return "配对码、记住的清晰度、两边剪贴板、拖文件都对；写进来的没有倒回去";
  },
};
async function far_shots() {
  const go = (name) => js(`[...document.querySelectorAll("#sidebar button")].find(x => x.textContent.includes(${JSON.stringify(name)})).click()`), shut = () => js(`document.querySelector("dialog[open] :is(.done,.shut)")?.click()`);
  await go("中转站"); await sleep(700); await shot("Mac窗口-中转站"); await js(`document.querySelectorAll(".shelf-item")[2].click()`); await sleep(900); await shot("Mac窗口-中转站-点开"); await shut(); await sleep(300);
  await go("电脑"); await sleep(600); await shot("Mac窗口-电脑面板"); await shut(); await sleep(300);
  await js(`document.querySelector("#chat canvas").closest("button")?.click()`); await sleep(900); await shot("Mac窗口-画面");
  mac.show({ dark: true }); await sleep(400); await shot("Mac窗口-熄屏");
  mac.show({ dark: false, locked: true }); await sleep(400); await shot("Mac窗口-锁屏");
  await js(`document.querySelector("#veil button").click()`); await sleep(500); await shot("Mac窗口-解锁框"); await js(`document.querySelector("dialog[open] :is(.done,.shut)")?.click()`); await sleep(300);
  mac.show({ locked: false }); mac.push({ t: "mac", ...mac.screen, picture: "lost" }); await sleep(400); await shot("Mac窗口-画面断了"); mac.show({});
  await js(`document.getElementById("btn-more").click()`); await sleep(500); await shot("Mac窗口-菜单");
}
let bad = 0;
for (const name of parts) {
  const at = Date.now();
  try { console.log(`过 ${name}：${await tests[name]()}（${((Date.now() - at) / 1000).toFixed(1)} 秒）`); }
  catch (e) { bad++; console.log(`没过 ${name}：${String(e.stack ?? e).slice(0, 600)}`); if (process.env.FAIL) { const { data } = await send("Page.captureScreenshot", { format: "jpeg" }); await writeFile(`${process.env.FAIL}/${name}.jpg`, Buffer.from(data, "base64")); } }
  mac.door = ""; mac.down = false; mac.slow = 0; Object.assign(mac.screen, { dark: false, locked: false });
}
await mac.close(); cdp.close(); chrome.proc.kill("SIGTERM"); await sleep(200); await rm(dir, { recursive: true, force: true }).catch(() => {});
process.exit(bad ? 1 : 0);
