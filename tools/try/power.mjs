// 界面连绘图进程一起占多少处理器。idle.mjs 只量页面里的脚本，动画让整个窗口重画的那一半它看不见。
// nice -n 5 node tools/try/power.mjs [名字=源码目录 …]，不写就量眼下这份；给两份可以比新旧，旧的那份要是完整源码。
// STATES=home,chat,work 量哪几页，IDLE=30 先放半分钟不动，SECS=6 每页量几秒，DPR=2 几倍屏，SHOT=前缀 存图。每份约 40 秒。
import { build } from "esbuild";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { CdpClient, evalIn, launchChrome, sleep, waitFor } from "../../phone/test/chrome.mjs";

const repo = resolve(import.meta.dirname, "../.."), env = process.env, secs = Number(env.SECS || 6), states = (env.STATES || "home,chat,work").split(",");
const given = process.argv.slice(2).filter((x) => x.includes("=")).map((x) => [x.slice(0, x.indexOf("=")), resolve(x.slice(x.indexOf("=") + 1))]), list = given.length ? given : [["眼下", repo]];
// 系统的 ps 在有的沙箱里不让用，直接问内核每个进程累计用了多少毫秒
const CLOCK = `
import ctypes, sys
lib = ctypes.CDLL("/usr/lib/libproc.dylib")
class Use(ctypes.Structure): _fields_ = [("id", ctypes.c_uint8 * 16)] + [("n%d" % i, ctypes.c_uint64) for i in range(18)]
class Base(ctypes.Structure): _fields_ = [("n", ctypes.c_uint32), ("d", ctypes.c_uint32)]
base = Base(); ctypes.CDLL("/usr/lib/libSystem.dylib").mach_timebase_info(ctypes.byref(base))
for pid in sys.argv[1:]:
    use = Use(); ok = lib.proc_pid_rusage(int(pid), 2, ctypes.byref(use)) == 0
    print(pid, (use.n0 + use.n1) * base.n / base.d / 1e6 if ok else -1, use.n7 / 1e6 if ok else 0)
`;
const run = (cmd, ...args) => { try { return execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 26 }).trim().split("\n").filter(Boolean); } catch { return []; } };
const family = (pid) => [pid, ...run("pgrep", "-P", String(pid)).flatMap((x) => family(Number(x)))];
const kinds = () => new Map(run("pgrep", "-fl", "type=").map((x) => [Number(x.split(" ")[0]), /type=([\w-]+)/.exec(x)?.[1]]));
const clock = (pids) => new Map(run("python3", "-I", "-c", CLOCK, ...pids.map(String)).map((x) => x.split(" ").map(Number)).map(([pid, ms, mb]) => [pid, { ms, mb }]));
const PICK = { home: ['.pname[title*="geo"]'], chat: ['.pname[title*="geo"]', '.talk[title*="本周三篇选题"]'], work: ['.pname[title*="weather"]', '.talk[title*="排查首页首屏加载慢"]'] };

for (const [name, root] of list) {
  const tmp = mkdtempSync(join(tmpdir(), "shoal-power-")); let hub, chrome, cdp;
  try {
    for (const part of ["tools", "app", "hub", "shared", "product", "shell", "phone", "native/clip", "package.json", "tsconfig.json"]) cpSync(join(root, part), join(tmp, part), { recursive: true, filter: (p) => ![".git", "dist", "node_modules"].includes(basename(p)) });
    symlinkSync(join(repo, "node_modules"), join(tmp, "node_modules"));
    execFileSync(process.execPath, ["tools/build.mjs", "--app"], { cwd: tmp, stdio: "ignore" });
    await build({ absWorkingDir: tmp, entryPoints: ["tools/try/stage.ts"], outfile: "tools/try/stage.mjs", bundle: true, packages: "external", platform: "node", format: "esm", target: "node22", logLevel: "silent" });
    const port = 21000 + Math.floor(Math.random() * 20000);
    hub = spawn(process.execPath, ["tools/try/stage.mjs", String(port)], { cwd: tmp, env: { ...env, HOME: tmp, SHARK_HOME: join(tmp, "data"), SHARK_REAL: "0" }, stdio: ["ignore", "pipe", "ignore"] });
    let ready = false; hub.stdout.on("data", (c) => { if (c.includes("#key=")) ready = true; });
    await waitFor("演示后台", () => ready, 20000);
    chrome = await launchChrome(join(tmp, "browser"), ["--disable-background-networking", "--use-angle=metal", "--enable-gpu-rasterization", "--ignore-gpu-blocklist"]);
    cdp = new CdpClient(chrome.wsUrl); await cdp.connect();
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const send = (m, p = {}) => cdp.send(m, p, sessionId), js = (x) => evalIn(cdp, sessionId, x);
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: Number(env.DPR || 2), mobile: false });
    await send("Page.navigate", { url: `http://127.0.0.1:${port}/?demo#key=${"s".repeat(40)}` });
    const gpu = (await cdp.send("SystemInfo.getInfo").catch(() => undefined))?.gpu?.featureStatus?.gpu_compositing;
    console.log(`${name}${gpu === "enabled" ? "" : "（没用上显卡，绘图那列偏高）"}`);
    for (const state of states) {
      for (const q of PICK[state]) { const el = `document.querySelector('${q}')`; await waitFor(q, () => js(`!!${el}`), 8000); await js(`${el}.click()`); await sleep(300); }
      // 等过切换后的满帧那两秒半
      await sleep(3200 + Number(env.IDLE || 0) * 1000);
      const pids = family(chrome.proc.pid), kind = kinds(), a = clock(pids), from = performance.now();
      await sleep(secs * 1000);
      const b = clock(pids), took = performance.now() - from, sum = { renderer: 0, "gpu-process": 0, rest: 0 }; let mb = 0;
      for (const pid of pids) { const x = a.get(pid), y = b.get(pid), k = kind.get(pid) in sum ? kind.get(pid) : "rest"; if (x?.ms >= 0 && y?.ms >= 0) { sum[k] += (y.ms - x.ms) / took * 100; mb += y.mb; } }
      console.log(`  ${state.padEnd(5)}页面 ${sum.renderer.toFixed(1)}%  绘图 ${sum["gpu-process"].toFixed(1)}%  其余 ${sum.rest.toFixed(1)}%  内存 ${mb.toFixed(0)} MB`);
      if (env.SHOT) writeFileSync(`${env.SHOT}-${name}-${state}.jpg`, Buffer.from((await send("Page.captureScreenshot", { format: "jpeg", quality: 60 })).data, "base64"));
    }
  } finally {
    cdp?.close();
    for (const p of [chrome?.proc, hub]) if (p && p.exitCode === null && p.signalCode === null) { const over = once(p, "exit"), late = setTimeout(() => p.kill("SIGKILL"), 2500); p.kill(); await over; clearTimeout(late); }
    rmSync(tmp, { recursive: true, force: true });
  }
}
