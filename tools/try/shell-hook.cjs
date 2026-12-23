// shell.mjs 挂到外壳上的钩子：窗口全透明、不接鼠标，从能显示的那一刻起连续截图，记下时间。
const { app, session } = require("electron"), fs = require("node:fs"), path = require("node:path");
const out = process.env.TRY_OUT, late = Number(process.env.TRY_LATE || 0), shots = Number(process.env.TRY_SHOTS || 24), born = performance.now();
const log = (s) => console.log(`TRY ${String(Math.round(performance.now() - born)).padStart(5)} ms  ${s}`), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
void app.whenReady().then(() => {
  app.dock?.hide();
  if (late) session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://127.0.0.1:*/main.js"] }, (_q, go) => setTimeout(() => go({}), late));
});
app.on("browser-window-created", (_e, w) => {
  w.setOpacity(0); w.setIgnoreMouseEvents(true); log("建窗口");
  w.webContents.on("console-message", (e) => log(`页面 ${String(e.message ?? "").slice(0, 200)}`));
  w.webContents.on("render-process-gone", (_x, d) => { log(`页面进程没了 ${d.reason}`); app.exit(1); });
  w.once("ready-to-show", async () => {
    log("可以显示");
    for (let i = 0; i < shots; i++) {
      const at = Math.round(performance.now() - born), image = await w.webContents.capturePage();
      fs.writeFileSync(path.join(out, `${String(i).padStart(2, "0")}-${at}ms.jpg`), image.resize({ width: 960 }).toJPEG(82)); await sleep(40);
    }
    log(`首次绘制 ${await w.webContents.executeJavaScript("JSON.stringify(Object.fromEntries(performance.getEntriesByType('paint').map(p=>[p.name,Math.round(p.startTime)])))")}`);
    app.exit(0);
  });
});
setTimeout(() => { log("超过 30 秒"); app.exit(1); }, 30_000);
