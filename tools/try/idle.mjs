// nice -n 10 node tools/try/idle.mjs。后台只算演示进程，页面三列互有包含，不能相加。
import { build } from "esbuild";
import { fork } from "node:child_process";
import { cpSync, mkdtempSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, basename } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { CdpClient, evalIn, launchChrome, sleep, waitFor } from "../../phone/test/chrome.mjs";

const root = resolve(import.meta.dirname, "../.."), tmp = mkdtempSync(join(tmpdir(), "shoal-idle-"));
Object.assign(process.env, { HOME: tmp, SHARK_HOME: join(tmp, "data"), SHARK_REAL: "0" });
async function free(port) {
  const server = createServer().listen(port, "127.0.0.1");
  try { await once(server, "listening"); return true; } catch { return false; } finally { server.close(); }
}
const started = performance.now(), elapsed = () => Math.round((performance.now() - started) / 100) / 10;
let hub, chrome, cdp, bundle;
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const over = once(child, "exit"), timer = setTimeout(() => child.kill("SIGKILL"), 2000);
  child.kill();
  await over;
  clearTimeout(timer);
}
try {
  for (const dir of ["tools", "app", "hub", "shared", "product", "shell", "phone", "native/clip", "package.json", "tsconfig.json"]) {
    cpSync(join(root, dir), join(tmp, dir), { recursive: true, filter: p => ![".git", "dist", "node_modules"].includes(basename(p)) });
  }
  symlinkSync(join(root, "node_modules"), join(tmp, "node_modules"));
  // 在副本里打包演示后台，避免每个 TS 模块都走运行时转译。
  bundle = fork("tools/build.mjs", ["--app"], { cwd: tmp, silent: true });
  bundle.stdout.resume();
  bundle.stderr.resume();
  const built = once(bundle, "exit");
  await build({ absWorkingDir: tmp, entryPoints: ["tools/try/stage.ts"], outfile: "tools/try/stage.mjs",
    bundle: true, packages: "external", platform: "node", format: "esm", target: "node22", logLevel: "silent" });
  console.log("演示后台已编译", elapsed());
  let port;
  do port = 21000 + Math.floor(Math.random() * 20000); while (!await free(port) || !await free(port + 1));
  const probe = 'process.on("message",()=>process.send({...process.cpuUsage(),at:performance.now()}))';
  hub = fork("tools/try/stage.mjs", [String(port)], {
    cwd: tmp, silent: true, execArgv: ["--import", "data:text/javascript," + encodeURIComponent(probe)],
  });
  hub.stderr.resume();
  let ready = false;
  hub.stdout.on("data", chunk => { if (chunk.includes("#key=")) ready = true; });
  await waitFor("演示后台", () => ready, 10000);
  if ((await built)[0]) throw new Error("界面编译失败");
  chrome = await launchChrome(join(tmp, "browser"), ["--disable-background-networking"]).catch(e => {
    const why = /Chrome 提前退出 \([^)]*\)|Chrome 启动超时/.exec(e.message)?.[0];
    throw new Error(why ?? "浏览器未启动");
  });
  console.log("后台和浏览器已就绪", elapsed());
  cdp = new CdpClient(chrome.wsUrl);
  await cdp.connect();
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const js = code => evalIn(cdp, sessionId, code);
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
  await send("Performance.enable", { timeDomain: "threadTicks" });
  await send("Page.navigate", { url: `http://127.0.0.1:${port}/?demo#key=${"s".repeat(40)}` });
  const select = async selector => {
    const el = `document.querySelector('${selector}')`;
    await waitFor("演示入口", () => js(`!!${el}`), 5000);
    await js(`${el}.click()`);
    await waitFor("选中", () => js(`${el}?.matches('.on,[aria-current="true"]')`), 4000);
  };
  async function sample(page) {
    const reply = once(hub, "message", { signal: AbortSignal.timeout(3000) });
    hub.send("cpu");
    const metrics = page ? (await send("Performance.getMetrics")).metrics : [];
    const [cpu] = await reply;
    return { ...cpu, ...Object.fromEntries(metrics.map(({ name, value }) => [name, value])) };
  }
  async function measure(label, page = true) {
    // 等过交互高帧率和切换后的排版，再按实际采样时间折算。
    await sleep(page ? 3200 : 600);
    const a = await sample(page);
    await sleep(5000);
    const b = await sample(page), rate = 60000 / (b.at - a.at);
    const ms = key => {
      const value = (b[key] - a[key]) * 60000 / (b.Timestamp - a.Timestamp);
      if (!Number.isFinite(value) || value < 0) throw new Error("页面计数器不可用");
      return Math.round(value);
    };
    console.log(label, Math.round((b.user + b.system - a.user - a.system) / 1000 * rate),
      ...(page ? ["TaskDuration", "ScriptDuration", "LayoutDuration"].map(ms) : ["—", "—", "—"]));
  }
  console.log("毫秒/分钟 Hub Task Script Layout");
  await select('.pname[title*="geo"]');
  await measure("首页");
  await select('.talk[title*="本周三篇选题"]');
  await measure("对话");
  await select('.pname[title*="weather"]');
  await select('.talk[title*="排查首页首屏加载慢"]');
  await measure("工作");
  await cdp.send("Target.createTarget", { url: "about:blank" });
  await waitFor("隐藏", () => js("document.hidden"), 2000);
  await measure("隐藏");
  await cdp.send("Target.closeTarget", { targetId });
  await measure("仅后台", false);
} finally {
  cdp?.close();
  await Promise.all([stop(chrome?.proc), stop(hub), stop(bundle)]);
  rmSync(tmp, { recursive: true, force: true });
  console.log("用时（秒）", elapsed());
}
