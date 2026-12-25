// 手机上看到的画面有多清楚、多快、多费电：假助手出 3024×1964 的密排小字，真网关、真采集页、真收流端。
// nice -n 10 node --import tsx tools/try/crisp.mjs [direct relay 20m 5m] [--size=4096x2304] [--px=3024] [--json]
// --root=目录 --feed=程序：换一份旧代码和旧助手来量，给改前改后对照用。
// 不录屏、不联网、不碰正在用的后台：都在临时目录里，端口随机，跑完自己收。
import { spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { WebSocketServer } from "ws";
import { feeder } from "../../native/input/tests/feeder.mjs";
import { CdpClient, evalIn, launchChrome, sleep, waitFor } from "../../phone/test/chrome.mjs";

const here = fileURLToPath(new URL("../../", import.meta.url));
const flag = (name, or) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? or;
const root = path.resolve(flag("root", here)) + "/", ORIGIN = "https://crisp.example.com";
const ASAP = "WebRTC-ForceSendPlayoutDelay/min_ms:0,max_ms:0/";
const NETS = { direct: { name: "直连" }, relay: { name: "中转 不限速" }, "20m": { name: "中转 20 Mbps+40 ms", rate: 2500, delay: 40 }, "5m": { name: "中转 5 Mbps+80 ms", rate: 625, delay: 80 } };

/** 网关单独一个进程，处理器占用才分得开。 */
if (process.argv.includes("--hub")) {
  const dir = flag("dir"), { Remote } = await import(pathToFileURL(root + "hub/src/remote/remote.ts").href);
  const remote = new Remote({ dir, home: dir, helper: dir + "/helper", phoneDir: dir, lang: () => "zh", log: l => process.env.CRISP_LOG && console.error(l), cloudflared: () => dir + "/cf", addresses: () => [], network: async () => undefined, reach: async () => true });
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  wss.on("connection", ws => remote.attachHost(ws));
  wss.on("listening", () => { writeFileSync(dir + "/hub", String(wss.address().port)); remote.boot(); });
  // 沙箱里不让跑 ps，自己报用了多少处理器
  setInterval(() => { const c = process.cpuUsage(); writeFileSync(dir + "/hub.cpu", String((c.user + c.system) / 1000)); if (remote.state().stage === "standby") writeFileSync(dir + "/open", "1"); }, 100);
  process.on("disconnect", () => process.exit());
  process.on("SIGTERM", () => { remote.close?.(); process.exit(); });
} else await main();

/** 收流端：照协议握手、应答直连、确认中转，记下每一帧。 */
function receiver() {
  const { b64, Channel, ephemeral, openHello, sealHello, text, unb64, utf8 } = window.secure;
  const video = document.createElement("video"), probe = new OffscreenCanvas(512, 512).getContext("2d", { willReadFrequently: true });
  const dot = new OffscreenCanvas(8, 8).getContext("2d", { willReadFrequently: true });
  video.muted = true;
  const s = window.s = { frames: [], bytes: 0, epoch: 0, seq: 0, ok: null, dark: null, flips: [], first: null, last: null, want: 0, ready: false };
  let channel, pc, input, relayN = 0, W, H, gray, prefer;
  s.load = async (w, h) => { W = w; H = h; gray = new Uint8Array(await (await fetch("/page.gray")).arrayBuffer()); };
  const luma = (d, i) => .299 * d[i] + .587 * d[i + 1] + .114 * d[i + 2];
  function psnr(img, x0, y0, w, h, ctx) {
    ctx.canvas.width = w; ctx.canvas.height = h;
    const iw = img.videoWidth || img.width, ih = img.videoHeight || img.height;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, x0 * iw / W, y0 * ih / H, w * iw / W, h * ih / H, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    let e = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) e += (luma(d, (y * w + x) * 4) - gray[(y0 + y) * W + x0 + x]) ** 2;
    return +(10 * Math.log10(255 * 255 / Math.max(1e-9, e / (w * h)))).toFixed(1);
  }
  s.full = async () => psnr(s.last ?? video, 0, 0, W, H, new OffscreenCanvas(8, 8).getContext("2d", { willReadFrequently: true }));
  function seen(img, w, h, bytes) {
    const at = performance.timeOrigin + performance.now(), f = { at, w, h, bytes };
    const iw = img.videoWidth || img.width;
    dot.drawImage(img, iw * (1 - 150 / W), 50 / H * (img.videoHeight || img.height), iw * 100 / W, iw * 100 / W, 0, 0, 8, 8);
    const dark = dot.getImageData(4, 4, 1, 1).data[0] < 128;
    if (dark !== s.dark) s.flips.push(at);
    s.dark = dark;
    if (s.want && at > s.want) f.db = psnr(img, 1200, 700, 512, 512, probe);
    s.frames.push(f);
  }
  const send = m => ws.send(channel.seal(0, utf8(JSON.stringify(m))));
  s.tell = send;
  s.click = () => {
    const e = { k: "click", seq: ++s.seq, epoch: s.epoch, b: "left", x: .5, y: .5 };
    if (input?.readyState === "open" && s.link === "direct") input.send(JSON.stringify(e)); else send({ t: "input", e });
    return performance.timeOrigin + performance.now();
  };
  s.stats = async () => {
    const o = {};
    if (pc) (await pc.getStats()).forEach(r => { if (r.type === "inbound-rtp") Object.assign(o, { bytes: r.bytesReceived, decoder: r.decoderImplementation, lost: r.packetsLost, got: r.framesReceived, decoded: r.framesDecoded, dropped: r.framesDropped, decodeMs: r.totalDecodeTime * 1000, heldMs: r.jitterBufferDelay * 1000, held: r.jitterBufferEmittedCount }); });
    return s.link === "direct" ? o : { bytes: s.bytes };
  };
  const mine = ephemeral(), key = unb64(window.device.key), ws = new WebSocket(`ws://${location.host}/p`);
  ws.binaryType = "arraybuffer";
  ws.onclose = e => { s.closed = "断了 " + e.code; };
  ws.onopen = () => ws.send(JSON.stringify({ ...sealHello(key, "phone", mine, { kind: "app", name: "crisp" }), d: window.device.id }));
  ws.onmessage = async ev => {
    if (typeof ev.data === "string") {
      channel = new Channel("phone", key, mine, openHello(key, "mac", JSON.parse(ev.data)).key);
      return send({ t: "ping", at: Date.now(), point: true });
    }
    const f = channel.open(new Uint8Array(ev.data));
    if (f.kind === 1) {
      s.bytes += ev.data.byteLength;
      const n = ++relayN, img = await createImageBitmap(new Blob([f.body], { type: "image/jpeg" }));
      seen(img, img.width, img.height, f.body.length);
      s.last?.close?.(); s.last = img;
      return send({ t: "ack", n });
    }
    const m = JSON.parse(text(f.body));
    if (m.t === "no") s.no = m.why;
    if (m.t === "ok") {
      s.ok = m;
      if (m.can.includes("crisp") && window.px) send({ t: "fit", px: window.px, ...(window.quality && { quality: window.quality }) });
      else if (window.quality) send({ t: "look", quality: window.quality });
    }
    if (m.t === "look") { s.link = m.link; s.epoch = m.epoch; s.look = m; s.looks = (s.looks ?? 0) + 1; }
    if (m.t !== "rtc" || window.relayOnly) { if (m.t === "rtc" && m.sdp) send({ t: "relay" }); return; }
    if (m.sdp) {
      pc = new RTCPeerConnection();
      pc.onicecandidate = e => e.candidate && send({ t: "rtc", ice: e.candidate.toJSON() });
      pc.ondatachannel = e => { if (e.channel.label === "input") input = e.channel; };
      pc.ontrack = e => {
        e.receiver.jitterBufferTarget = 0;
        video.srcObject = new MediaStream([e.track]);
        void video.play();
        const step = () => {
          video.requestVideoFrameCallback(step);
          seen(video, video.videoWidth, video.videoHeight);
          if (!s.ready && input?.readyState === "open") { s.ready = true; input.send("shoal:frame-ready"); }
        };
        video.requestVideoFrameCallback(step);
      };
      await pc.setRemoteDescription(m.sdp);
      await pc.setLocalDescription(await pc.createAnswer());
      send({ t: "rtc", sdp: { type: "answer", sdp: pc.localDescription.sdp } });
      for (const c of prefer ?? []) await pc.addIceCandidate(c);
      prefer = null;
    } else if (m.ice) { if (pc?.remoteDescription) await pc.addIceCandidate(m.ice); else (prefer ??= []).push(m.ice); }
  };
}

async function main() {
  const picks = process.argv.slice(2).filter(a => !a.startsWith("--")), runs = picks.length ? picks : Object.keys(NETS);
  const [W, H] = flag("size", "3024x1964").split("x").map(Number), px = Number(flag("px", String(W)));
  const dir = mkdtempSync(path.join(os.tmpdir(), "crisp-")), kids = [], closers = [], results = [];
  const load = os.loadavg()[0];
  if (load > 8) console.log(`一分钟负载 ${load.toFixed(1)}，高于 8，数字会偏差`);
  const began = Date.now(), say = s => console.log(`[${((Date.now() - began) / 1000).toFixed(0)}s] ${s}`);
  try {
    const feed = flag("feed") ?? feeder();
    const bundle = async (entry, o = {}) => (await build({ ...entry, bundle: true, write: false, format: "iife", platform: "browser", ...o })).outputFiles[0].text;
    const pages = {
      "/capture": `<video id="preview" playsinline autoplay muted></video><script src="/capture.js"></script>`,
      "/capture.js": await bundle({ entryPoints: [root + "shell/capture/capture.ts"] }),
      "/phone": `<body><script src="/secure.js"></script>`,
      "/secure.js": await bundle({ stdin: { contents: `export * from "./shared/secure"`, resolveDir: root } }, { globalName: "secure" }),
    };
    const chrome = await launchChrome(path.join(dir, "chrome"), ["--disable-background-networking", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", ...(process.argv.includes("--plain") ? [] : ["--force-fieldtrials=" + ASAP])]);
    kids.push(chrome.proc);
    const cdp = new CdpClient(chrome.wsUrl);
    await cdp.connect();
    for (const id of runs) results.push(await scene(id));
    if (process.argv.includes("--json")) console.log(JSON.stringify(results));
    console.log(table(results));
    await cdp.send("Browser.close").catch(() => {});
    cdp.close();

    async function open(url, before) {
      const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", newWindow: true });
      const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
      await cdp.send("Page.enable", {}, sessionId);
      await cdp.send("Performance.enable", {}, sessionId);
      // 外壳里采集窗口不降速，这里也不能被当成后台页
      await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId);
      if (before) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: before }, sessionId);
      await cdp.send("Page.navigate", { url }, sessionId);
      return { sid: sessionId, js: x => evalIn(cdp, sessionId, x), close: () => cdp.send("Target.closeTarget", { targetId }).catch(() => {}),
        cpu: async () => 1000 * (await cdp.send("Performance.getMetrics", {}, sessionId)).metrics.find(m => m.name === "ProcessTime").value };
    }

    async function scene(id) {
      const net = NETS[id], home = path.join(dir, id);
      mkdirSync(home);
      const exe = (name, body) => writeFileSync(path.join(home, name), body, { mode: 0o700 });
      exe("helper", `#!/bin/sh\nexec "${feed}" "${home}" ${W} ${H}\n`);
      exe("cf", `#!/bin/sh\necho "$9" > "${home}/base"\necho "Registered tunnel connection" >&2\nexec sleep 300\n`);
      const device = { id: "crispcrisp01", key: randomBytes(32).toString("base64url") };
      writeFileSync(home + "/remote.json", JSON.stringify({ devices: [{ ...device, name: "crisp", added: 1, kind: "app" }], always: true, fixed: { tunnel: "11111111-2222-3333-4444-555555555555", cred: home + "/fake", host: new URL(ORIGIN).host } }));
      const read = f => existsSync(home + "/" + f) ? readFileSync(home + "/" + f, "utf8").trim() : "";
      const hub = spawn(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url), "--hub", "--root=" + root, "--dir=" + home], { cwd: here, env: { ...process.env, HOME: home, SHARK_HOME: home }, stdio: ["ignore", "ignore", "inherit", "ipc"] });
      kids.push(hub);
      const base = await waitFor("网关", () => read("open") && read("base"), 12000, 30);
      const host = `ws://127.0.0.1:${read("hub")}`;
      const server = serve(base, net, pages, home);
      closers.push(server);
      const port = await server.port;
      const eye = await open(`http://127.0.0.1:${port}/capture`, `window.sharkCapture={url:${JSON.stringify(host)},sources:async()=>[{id:"1",name:"Test",w:${W},h:${H}}],stream:()=>Promise.reject(new Error("none"))};
        // 不拿一次摄像头（假的），浏览器不肯说编码器是谁
        window.gum=navigator.mediaDevices.getUserMedia({video:true}).catch(()=>{});
        const Peer=RTCPeerConnection; window.RTCPeerConnection=class extends Peer{constructor(...a){super(...a);window.pc=this}};`);
      // 换个主机名，两页才落在两个进程里
      const phone = await open(`http://localhost:${port}/phone`, `window.device=${JSON.stringify(device)};window.px=${px};window.relayOnly=${id !== "direct"};window.quality=${JSON.stringify(flag("quality", ""))}||undefined;window.gum=navigator.mediaDevices.getUserMedia({video:true}).catch(()=>{});`);
      const js = phone.js;
      const encoder = () => eye.js(`(async()=>{const o={};if(window.pc)(await pc.getStats()).forEach(r=>{if(r.type==="outbound-rtp")Object.assign(o,{encoder:r.encoderImplementation,hardware:r.powerEfficientEncoder,w:r.frameWidth,h:r.frameHeight,key:r.keyFramesEncoded,limit:r.qualityLimitationReason,encoded:r.framesEncoded,sent:r.framesSent,encodeMs:r.totalEncodeTime*1000,qp:r.qpSum});if(r.type==="media-source")o.drawn=r.frames;if(r.type==="candidate-pair"&&r.nominated)o.room=r.availableOutgoingBitrate});return o})()`);
      await waitFor("收流页", () => js("!!window.secure"));
      await js(`(${receiver})()`);
      // 改前的直连要画面动了才出第一帧，先滚着等它连上
      if (id === "direct") writeFileSync(home + "/want", "scroll");
      await waitFor("画面", () => js(`s.link===${JSON.stringify(id === "direct" ? "direct" : "relay")}&&s.frames.length>0`), 12000, 50).catch(async e => { throw new Error(`${e.message} ${JSON.stringify(await js("({link:s.link,ok:!!s.ok,look:s.look,n:s.frames.length,ready:s.ready,closed:s.closed,no:s.no})"))} ${JSON.stringify(await encoder())} 助手 ${read("log").replace(/\n/g, "，")}`); });
      const loaded = js(`s.load(${W},${H})`);
      writeFileSync(home + "/want", "still");
      await sleep(900);
      await loaded;

      // 动
      const usage = async () => { const info = (await cdp.send("SystemInfo.getProcessInfo")).processInfo; return { helper: Number(read("feed.cpu")), hub: Number(read("hub.cpu")), eye: await eye.cpu(), gpu: 1000 * info.filter(i => i.type === "GPU").reduce((n, i) => n + i.cpuTime, 0) }; };
      writeFileSync(home + "/want", "scroll");
      await sleep(600);
      const c0 = await usage(), e0 = await encoder(), d0 = await js("s.stats()"), b0 = d0.bytes, t0 = Date.now();
      await sleep(Number(flag("move", 2500)));
      const c1 = await usage(), d1 = await js("s.stats()"), b1 = d1.bytes, t1 = Date.now(), moving = await encoder();
      await js(`s.want=${Date.now()}`);
      const stops = () => read("log").split("\n").filter(x => x.startsWith("still ")), had = stops().length;
      writeFileSync(home + "/want", "still");
      const stopped = await waitFor("停下", () => { const l = stops()[had]; return l && Number(l.split(" ")[1]); }, 2000, 10);
      await sleep(id === "5m" ? 4000 : id === "direct" ? 1500 : 1800);
      const still = await encoder(), c2 = await usage(), t2 = Date.now();
      const all = await js("s.frames"), move = all.filter(f => f.at >= t0 && f.at <= t1), after = all.filter(f => f.at > stopped);
      const db = await js("s.full()"), last = after.at(-1) ?? all.at(-1), top = Math.max(0, ...after.map(f => f.w));
      const native = after.find(f => f.w >= W), clear = after.find(f => f.db >= 40), good = after.find(f => f.db >= 30);
      // 点一下，到手机上看见变化
      const j0 = await js("s.stats()"), k0 = await encoder();
      const tap = async (n, rest) => {
        const waits = [];
        for (let i = 0; i < n; i++) {
          const n = await js("s.flips.length"), at = await js("s.click()");
          await waitFor("看见变化", () => js(`s.flips.length>${n}`), 4000, 12).catch(() => {});
          const flip = await js(`s.flips[${n}]`);
          waits.push(flip ? flip - at : 4000);
          if (process.env.CRISP_LOG) console.error(i, Math.round(flip - at), (await js("s.frames")).filter(f => f.at > at).map(f => `${Math.round(f.at - at)}:${f.w}/${f.bytes >> 10}K`).join(" "));
          await sleep(rest(i));
        }
        return waits.sort((a, b) => a - b);
      };
      const waits = await tap(id === "direct" ? 7 : 5, i => id === "direct" ? 200 : 350 + (i % 4) * 330);
      // 滚一下停一下来回几次再点：手机端的缓冲会被忽大忽小的帧撑大，只滚一次看不出来
      let worn;
      if (id === "direct") {
        for (let i = 0; i < 4; i++) for (const w of ["scroll", "still"]) { writeFileSync(home + "/want", w); await sleep(500); }
        worn = Math.round((await tap(5, () => 200))[2]);
      }
      const j1 = await js("s.stats()"), k1 = await encoder(), held = (j1.heldMs - j0.heldMs) / (j1.held - j0.held), hard = (k1.encodeMs - k0.encodeMs) / (k1.encoded - k0.encoded);
      if (process.env.CRISP_LOG) console.error(`手机端缓冲 ${held.toFixed(1)} ms，编码 ${hard.toFixed(1)} ms，解码 ${((j1.decodeMs - j0.decodeMs) / (j1.decoded - j0.decoded)).toFixed(1)} ms`);
      // 滚起来以后第一帧到得多快，量的是原画还在路上时动手
      const n = all.length, resumed = Date.now();
      writeFileSync(home + "/want", "scroll");
      await sleep(id === "5m" ? 1500 : 700);
      const closed = await js("!!s.closed"), decoder = (await js("s.stats()")).decoder, paces = read("log").split("\n").filter(l => l.startsWith("pace")).map(l => l.split(" ")[0].slice(4));
      const gap = (await js("s.frames")).slice(n).find(f => f.at > resumed + 30)?.at - resumed;
      waits.sort((a, b) => a - b);
      const sizes = {};
      for (const f of move) sizes[f.w] = (sizes[f.w] ?? 0) + 1;
      const secs = (t1 - t0) / 1000, pct = k => Math.round((c1[k] - c0[k]) / (t1 - t0) * 100);
      const r = { id, name: net.name, native: native && Math.round(native.at - stopped), size: `${last.w}×${last.h}`, top, clear: clear && Math.round(clear.at - stopped), good: good && Math.round(good.at - stopped), firstDb: native?.db, db,
        fps: +((id === "direct" ? d1.decoded - d0.decoded : move.length) / secs).toFixed(1), sizes, rate: Math.round((b1 - b0) / secs / 1000), cpu: { helper: pct("helper"), hub: pct("hub"), eye: pct("eye"), gpu: pct("gpu") }, each: Object.fromEntries([...["drawn", "encoded", "sent", "encodeMs", "qp"].map(k => [k, Math.round(moving[k] - e0[k])]), ...["got", "decoded", "dropped", "decodeMs"].map(k => [k, Math.round(d1[k] - d0[k])])]), idle: Math.round((c2.helper + c2.hub + c2.eye - c1.helper - c1.hub - c1.eye) / (t2 - t1) * 100),
        lag: Math.round(waits[waits.length >> 1]), lagMost: Math.round(waits.at(-1)), worn, gap: Math.round(gap), moving, still, decoder, paces, closed, looks: await js("s.looks"), trail: after.slice(0, 14).map(f => `${Math.round(f.at - stopped)}:${f.w}/${f.db}${f.bytes ? "/" + Math.round(f.bytes / 1000) + "K" : ""}`) };
      say(`${r.name}：静止 ${r.native ?? "没到"} ms 到原生，${r.size}，${r.db} dB；动 ${r.fps} 帧`);
      await phone.close();
      await eye.close();
      hub.kill("SIGTERM");
      server.close();
      return r;
    }
  } finally {
    for (const c of closers) c.close();
    for (const k of kids) if (k.exitCode === null) k.kill("SIGTERM");
    await sleep(500);
    for (const k of kids) if (k.exitCode === null && !k.signalCode) k.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  process.exit(results.some(r => r.closed) ? 1 : 0);
}

/** 页面和 /p。/p 接到真网关，下行按带宽和延迟放行：堵在这里的字节和真的慢网一样，后来的只能排队。 */
function serve(base, net, pages, home) {
  const server = createServer((q, r) => {
    const page = pages[q.url];
    if (q.url === "/page.gray") return r.end(readFileSync(home + "/page.gray"));
    r.writeHead(page ? 200 : 404, { "Content-Type": q.url.endsWith(".js") ? "text/javascript" : "text/html" }).end(page);
  });
  const pairs = new Set();
  server.on("upgrade", (q, down, head) => {
    const up = request(base + "/p", { headers: { ...q.headers, host: new URL(ORIGIN).host, origin: ORIGIN } });
    up.on("upgrade", (r, back, first) => {
      pairs.add(down); pairs.add(back);
      for (const s of [down, back]) { s.setNoDelay(true); s.on("error", () => {}); s.on("close", () => { down.destroy(); back.destroy(); }); }
      down.write("HTTP/1.1 101 Switching Protocols\r\n" + Object.entries(r.headers).map(([k, v]) => `${k}: ${v}\r\n`).join("") + "\r\n");
      if (first.length) back.unshift(first);
      if (head.length) back.write(head);
      const lag = net.delay ?? 0;
      down.on("data", d => lag ? setTimeout(() => back.write(d), lag) : back.write(d));
      if (!net.rate) return void back.pipe(down);
      // 一条先进先出的队，一个定时器：每块各定各的时，到点会乱序
      const line = [];
      let free = 0, held = 0, timer;
      const pump = () => {
        timer = undefined;
        while (line.length && line[0][0] <= performance.now() + .5) { const [, part] = line.shift(); held -= part.length; down.write(part); }
        if (held < 65536) back.resume();
        if (line.length) timer = setTimeout(pump, Math.max(1, line[0][0] - performance.now()));
      };
      back.on("data", d => {
        for (let i = 0; i < d.length; i += 4096) {
          const part = d.subarray(i, i + 4096);
          free = Math.max(free, performance.now()) + part.length / net.rate;
          held += part.length;
          line.push([free + lag, part]);
        }
        if (held > 131072 + net.rate * lag) back.pause();
        timer ??= setTimeout(pump, 1);
      });
    });
    up.on("error", () => down.destroy());
    up.end();
  });
  return { port: new Promise(r => server.listen(0, "127.0.0.1", () => r(server.address().port))), close() { for (const s of pairs) s.destroy(); server.close(); server.closeAllConnections(); } };
}

function table(list) {
  const row = (name, f) => `| ${name} | ${list.map(r => f(r) ?? "—").join(" | ")} |`;
  const ms = v => v === undefined ? "没到" : v + " ms";
  return ["", row("", r => r.name), `|${"---|".repeat(list.length + 1)}`,
    row("静止到原生尺寸", r => ms(r.native)), row("静止到 40 dB（中间一块）", r => ms(r.clear)), row("到手尺寸", r => r.size), row("第一张原生 / 最后整张 PSNR", r => `${r.firstDb ?? "—"} / ${r.db} dB`),
    row("动的时候帧率", r => r.fps), row("动的时候长边（帧数）", r => Object.entries(r.sizes).map(([w, n]) => `${w}×${n}`).join("，")), row("动的时候每秒", r => (r.rate / 1000).toFixed(2) + " MB"),
    row("处理器 助手/网关/采集页/显卡进程", r => Object.values(r.cpu).join("/") + "%"), row("点一下到看见 中位/最慢", r => `${r.lag}/${r.lagMost} ms`), row("来回滚停四次后再点 中位", r => r.worn && r.worn + " ms"), row("静止后又动，第一帧", r => ms(r.gap)),
    row("编码器", r => r.still.encoder ? `${r.still.encoder}${r.still.hardware ? "（硬件）" : "（软件）"} ${r.still.w}×${r.still.h}` : undefined)].join("\n");
}
