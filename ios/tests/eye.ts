// 真后台缺的那只眼睛：native/input/tests/feeder.mjs 出 3024×1964 的测试画面（发送走真的 Frames），
// 无头 Chrome 里跑现在这份 shell/capture 源码，和外壳一样连进后台的 /capture。不录屏。
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { detour } from "./detour";
import { build } from "esbuild";
import { feeder } from "../../native/input/tests/feeder.mjs";
import { CdpClient, launchChrome } from "../../phone/test/chrome.mjs";

const repo = process.env.SHOAL_HUB_ROOT || path.resolve(import.meta.dirname, "../.."), W = 3024, H = 1964;
// 和 shell/src/main.ts 里那句开关一样，不然浏览器每帧要多攒一会儿
const ASAP = "--force-fieldtrials=WebRTC-ForceSendPlayoutDelay/min_ms:0,max_ms:0/";
const APP = "io.github.1518213712-eng.shoal";

/** hub 是后台自己的端口，data 是它的数据目录，box 是放临时东西的地方。 */
export async function eye(hub: number, key: string, data: string, box: string) {
  const dir = path.join(box, "eye"), sim = process.env.SHOAL_SIM!, helper = path.join(data, "stage-root/native/input/dist/sp-input");
  mkdirSync(dir, { recursive: true });
  // 同组用例共用临时目录，不能把上一次联调的输入也算进来。
  rmSync(path.join(dir, "hits"), { force: true });
  // 套一层：光标闪是外面放一个 blink 文件，每半秒替它换一次角上那一小块
  writeFileSync(helper + ".new", `#!${process.execPath}
const { spawn } = require("node:child_process"), fs = require("node:fs"), dir = ${JSON.stringify(dir)};
const c = spawn(${JSON.stringify(feeder())}, [dir, "${W}", "${H}"], { stdio: ["pipe", "inherit", "inherit", 3] }), quit = () => { c.kill(); process.exit(0); };
c.on("exit", () => process.exit(0)); c.stdin.on("error", () => {});
// 只记录动作种类和固定测试串的匹配结果，不记输入内容。
let buf = "";
process.stdin.setEncoding("utf8").on("data", d => {
  c.stdin.write(d);
  const lines = (buf + d).split("\\n"); buf = lines.pop();
  for (const line of lines) {
    const m = JSON.parse(line);
    if (m.k === "raw" && m.code === "ShiftLeft") {
      fs.appendFileSync(dir + "/hits", m.down ? "D\\n" : "U\\n");
    }
    if (m.k === "click" || m.k === "text") {
      const hit = m.k === "click" ? "click" : /^[abc]+$/.test(m.s) ? m.s : "?";
      fs.appendFileSync(dir + "/hits", hit + "\\n");
    }
  }
}).on("end", quit); process.on("SIGTERM", quit);
setInterval(() => { if (fs.existsSync(dir + "/blink")) c.stdin.write('{"k":"click"}\\n'); }, 500);
`, { mode: 0o700 });
  // 换掉之前留一份原来的，测完放回去
  if (!existsSync(helper + ".old")) renameSync(helper, helper + ".old");
  renameSync(helper + ".new", helper);

  const js = (await build({ entryPoints: [path.join(repo, "shell/capture/capture.ts")], bundle: true, write: false, format: "iife", platform: "browser" })).outputFiles[0]!.text;
  const wire = detour();
  const site = http.createServer(async (q, r) => {
    if (q.url?.startsWith("/udp?")) {
      const query = new URL(q.url, "http://x").searchParams;
      const port = await wire.map(query.get("ip") ?? "", Number(query.get("port"))).catch(() => undefined);
      return void r.end(String(port ?? 0));
    }
    const code = q.url === "/capture.js"; r.writeHead(200, { "Content-Type": code ? "text/javascript" : "text/html" }).end(code ? js : `<video id="preview" playsinline autoplay muted></video><script src="/capture.js"></script>`); });
  const at = await new Promise<number>(r => site.listen(0, "127.0.0.1", () => r((site.address() as { port: number }).port)));
  const chrome = await launchChrome(path.join(dir, "chrome"), ["--disable-background-networking", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", ASAP]), cdp = new CdpClient(chrome.wsUrl);
  await cdp.connect();
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", newWindow: true }), { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId);
  const run = async (what: string) => (await cdp.send("Runtime.evaluate", { expression: what, awaitPromise: true, returnByValue: true }, sessionId)).result.value;
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.sharkCapture = { url: "ws://127.0.0.1:${hub}/capture", protocols: ["shark", "key.${key}"], sources: async () => [{ id: "1", name: "Test", w: ${W / 2}, h: ${H / 2} }], stream: () => Promise.reject(new Error("none")) };
    // 不去外面问地址；cut 是直连打不通：两头的地址谁也收不到
    const Peer = RTCPeerConnection;
    window.RTCPeerConnection = class extends Peer {
      constructor() { super({ iceServers: [] }); this.dead = window.cut; this.route = window.detour; window.pc = this; }
      createDataChannel(name, options) {
        const channel = super.createDataChannel(name, options);
        if (this.route && name === "input") {
          // 模拟第一次通知比 App 主线程装好接收回调更早到达。
          const send = channel.send.bind(channel);
          let first = true;
          channel.send = data => {
            if (first && data === "shoal:pulse") { first = false; return; }
            send(data);
          };
        }
        return channel;
      }
      set onicecandidate(f) { super.onicecandidate = this.dead || this.route ? null : f; }
      setRemoteDescription(d) {
        return super.setRemoteDescription(this.route ? { type:d.type, sdp:d.sdp.replace(/a=candidate:.*\\r\\n/g, "") } : d);
      }
      async addIceCandidate(c) {
        if (this.dead) return;
        if (!this.route) return super.addIceCandidate(c);
        const p = c.candidate.split(" ");
        if (p[2].toLowerCase() !== "udp" || p[7] !== "host" || p[4].includes(":")) return;
        const port = await (await fetch("/udp?ip=" + p[4] + "&port=" + p[5])).text();
        if (+port) {
          p[5] = port;
          await super.addIceCandidate({candidate:p.join(" "),sdpMid:c.sdpMid,sdpMLineIndex:c.sdpMLineIndex});
        }
      }
    };` }, sessionId);
  await cdp.send("Page.navigate", { url: `http://127.0.0.1:${at}/` }, sessionId);

  const read = (f: string) => existsSync(f) ? readFileSync(f, "utf8").trim().split("\n") : [];
  let cache: string | undefined;
  const seen = () => cache ??= path.join(execFileSync("xcrun", ["simctl", "get_app_container", sim, APP, "data"], { encoding: "utf8" }).trim(), "Library/Caches/trace.txt");
  let film: ChildProcess | undefined;
  const reel = path.join(dir, "film.mp4");
  return {
    detour: () => run("window.detour = true"),
    breakLink(short: boolean) {
      const signal = path.join(path.dirname(seen()), "test-input");
      const result = wire.breakLink(short);
      writeFileSync(signal, "");
      return result;
    },
    dropped: wire.dropped,
    hits: () => read(path.join(dir, "hits")).join(""),
    cut: (on: boolean) => run(`window.cut = ${on}`),
    want: (v: string) => writeFileSync(path.join(dir, "want"), v),
    blink: (on: boolean) => on ? writeFileSync(path.join(dir, "blink"), "") : rmSync(path.join(dir, "blink"), { force: true }),
    /** 测试画面那头：start 是开了一次采集，still 是停下的那一刻。 */
    feed: () => read(path.join(dir, "log")).map(l => { const [what, t] = l.split(" "); return { what, t: Math.round(Number(t)) }; }),
    /** 手机那头：收到的每一张、发出去的每一句、画面摆在哪儿。 */
    trace: (from: number) => read(seen()).map(l => { const [t, what, ...a] = l.split(" "); return { t: Number(t), what, a }; }).filter(x => x.t >= from),
    encoder: () => run(`(async()=>{const o={};if(window.pc)(await pc.getStats()).forEach(r=>{if(r.type==="outbound-rtp")Object.assign(o,{encoder:r.encoderImplementation,w:r.frameWidth,h:r.frameHeight})});return o})()`),
    shot: (name: string) => { const f = path.join(process.env.SHOAL_SHOTS || dir, name + ".png"); execFileSync("xcrun", ["simctl", "io", sim, "screenshot", "--type=png", f], { stdio: "ignore" }); return f; },
    async roll() {
      rmSync(reel, { force: true });
      const p = film = spawn("xcrun", ["simctl", "io", sim, "recordVideo", "--codec=h264", "--force", reel], { stdio: ["ignore", "ignore", "pipe"] });
      await new Promise<void>((r, no) => { let s = ""; p.stderr!.on("data", d => { s += d; if (/Recording started/.test(s)) r(); }); p.on("exit", () => no(Error("录不了模拟器：" + s.slice(-200)))); });
    },
    /** 停下来，量那一块最暗的一帧。area 是 ffmpeg 的 宽:高:左:上。 */
    async dark(area: string) {
      const p = film!; film = undefined;
      await new Promise<void>(r => { p.on("exit", () => r()); p.kill("SIGINT"); });
      const out = execFileSync("ffmpeg", ["-v", "error", "-i", reel, "-vf", `crop=${area},signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-`, "-f", "null", "-"], { encoding: "utf8", maxBuffer: 1 << 26 });
      const y = [...out.matchAll(/YAVG=([\d.]+)/g)].map(m => Number(m[1]));
      return { frames: y.length, darkest: Math.min(...y), brightest: Math.max(...y) };
    },
    async quit() {
      wire.close(); film?.kill("SIGINT"); site.close(); site.closeAllConnections(); cdp.close();
      const gone = new Promise<void>(r => chrome.proc.once("exit", () => r())); chrome.proc.kill("SIGKILL"); await gone;
      if (existsSync(helper + ".old")) renameSync(helper + ".old", helper);
    },
  };
}
