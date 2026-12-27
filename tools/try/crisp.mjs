// 手机上看到的画面有多清楚、多快、多费电：假助手出 3024×1964 的密排小字，真网关、真采集页、真收流端。
// nice -n 10 node --import tsx tools/try/crisp.mjs [direct relay 20m 5m blink] [--size=4096x2304] [--px=3024] [--json]
// heal、heal-old：直连断了能不能自己回来，前一个用真网页的客户端，后一个照 0.3.1 的 App 那样断了就拆。只报来回多久。
// compat --client-root=目录：另一版客户端接这版电脑。--root=目录 时换电脑，客户端仍用当前版。
// --old：收流端装成 0.3.1 的手机，不收小块。
// --root=目录 --feed=程序：换一份旧代码和旧助手来量，给改前改后对照用。
// 不录屏、不联网、不碰正在用的后台：都在临时目录里，端口随机，跑完自己收。
import { spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { createSocket } from "node:dgram";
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
  // 只数交给假助手的操作，不记按了什么。
  const write = remote.write.bind(remote), hits = { click: 0, text: 0 };
  remote.write = m => {
    if (process.argv.includes("--count") && (m.k === "click" || m.k === "text")) {
      hits[m.k]++;
      writeFileSync(dir + "/hits", JSON.stringify(hits));
    }
    return write(m);
  };
  // 光标走助手的矩形补丁格式，和点击反馈分居两角，不能互相冒充。
  let base, blink;
  const feed = remote.feed.bind(remote);
  remote.feed = (epoch, data) => {
    if (data.readUInt32BE(4) & 0x40000000 && data.readUInt16BE(14)) base = Buffer.from(data.subarray(0, 20));
    feed(epoch, data);
  };
  process.on("message", async code => {
    if (code?.cursor) {
      clearInterval(blink);
      let n = 0;
      const tick = () => {
        const jpeg = Buffer.from(code.cursor[n++ % code.cursor.length], "base64");
        const data = Buffer.concat([base, Buffer.alloc(12), jpeg]);
        data.writeUInt32BE(0x40000000 + data.length - 8, 4);
        data.writeUInt16BE(1, 12); data.writeUInt16BE(0, 14);
        data.writeUInt16BE(96, 24); data.writeUInt16BE(32, 26);
        data.writeUInt32BE(jpeg.length, 28);
        feed(data.readUInt32BE(), data);
        if (n === code.count) clearInterval(blink);
      };
      blink = setInterval(tick, 500);
      tick();
    }
    if (typeof code === "string" && /^\d{6}$/.test(code)) process.send?.("name" in await remote.pair(code));
  });
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  wss.on("connection", ws => remote.attachHost(ws));
  wss.on("listening", () => { writeFileSync(dir + "/hub", String(wss.address().port)); remote.boot(); });
  // 沙箱里不让跑 ps，自己报用了多少处理器
  setInterval(() => { const c = process.cpuUsage(); writeFileSync(dir + "/hub.cpu", String((c.user + c.system) / 1000)); if (remote.state().stage === "standby") writeFileSync(dir + "/open", "1"); }, 100);
  process.on("disconnect", () => process.exit());
  process.on("SIGTERM", () => { remote.close?.(); process.exit(); });
} else await main();

/** 直连走这里过：手机报的地址换成本机一个转发口，要断就断。hole 期间全丢；broken 记下的口永远不通，像换了网络。 */
function udp() {
  const all = [], u = { hole: false, async map(ip, port) {
    const make = () => new Promise((ok, no) => { const s = createSocket("udp4"); s.on("error", no); s.bind(0, ip, () => ok(s)); });
    const [mac, phone] = [await make(), await make()], pair = { dead: false, mac, phone };
    let from;
    mac.on("message", (d, r) => { from = r; if (!u.hole && !pair.dead) phone.send(d, port, ip); });
    phone.on("message", d => { if (from && !u.hole && !pair.dead) mac.send(d, from.port, from.address); });
    all.push(pair);
    return mac.address().port;
  }, broke() { for (const p of all) p.dead = true; }, close() { for (const p of all) { p.mac.close(); p.phone.close(); } } };
  return u;
}
/** 装在手机页上：只让电脑看见转发口，电脑的地址不告诉手机，来回就都从转发口过。 */
function detour() {
  const Real = RTCPeerConnection;
  window.RTCPeerConnection = class extends Real {
    set onicecandidate(fn) {
      this.addEventListener("icecandidate", async e => {
        const c = e.candidate?.toJSON(), p = c?.candidate.split(" ");
        if (!c || p[2].toLowerCase() !== "udp" || p[7] !== "host" || !/^[\d.]+$/.test(p[4])) return;
        p[5] = await (await fetch(`/udp?ip=${p[4]}&port=${p[5]}`)).text();
        const json = { ...c, candidate: p.join(" ") };
        fn({ candidate: { ...json, toJSON: () => json } });
      });
    }
    setRemoteDescription(d) { return super.setRemoteDescription({ type: d.type, sdp: d.sdp.replace(/a=candidate:.*\r\n/g, "") }); }
    addIceCandidate() { return Promise.resolve(); }
  };
}
/** 真网页的客户端：记下每次换路和卡住。 */
function web() {
  const video = document.createElement("video");
  video.muted = true;
  const s = window.s = { log: [], jpegs: 0, swaps: 0 };
  const c = s.c = new window.client.RemoteClient({
    onState: n => { const at = Date.now(); s.why = n.route?.why; if (n.link !== s.link || n.phase !== s.phase) { s.link = n.link; s.phase = n.phase; s.log.push([at, n.phase, n.link]); } },
    onSwap: () => s.swaps++,
    onStream: (stream, ready) => { video.srcObject = stream; if (!stream) return; void video.play().catch(() => {}); if (ready) video.requestVideoFrameCallback(ready); },
    onJpeg: (_b, ack) => { s.jpegs++; ack(); },
  });
  c.start();
}

/** 收流端：照协议握手、应答直连、确认中转，记下每一帧。 */
function receiver() {
  const { b64, Channel, ephemeral, openHello, sealHello, text, unb64, utf8 } = window.secure;
  const video = document.createElement("video"), probe = new OffscreenCanvas(512, 512).getContext("2d", { willReadFrequently: true });
  const dot = new OffscreenCanvas(8, 8).getContext("2d", { willReadFrequently: true });
  video.muted = true;
  const s = window.s = { frames: [], bytes: 0, epoch: 0, seq: 0, ok: null, dark: null, flips: [], first: null, last: null, want: 0, ready: false };
  let channel, pc, input, relayN = 0, part, W, H, gray, prefer;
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
    if (window.blink) {
      dot.drawImage(img, 0, 0, iw * 96 / W, iw * 32 / W, 0, 0, 6, 1);
      const row = dot.getImageData(0, 0, 6, 1).data;
      f.cursor = 0;
      for (let i = 0; i < 6; i++) if (row[i * 4] < 128) f.cursor |= 1 << i;
    }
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
    const show = async (n, body) => {
      const img = await createImageBitmap(new Blob([body], { type: "image/jpeg" }));
      seen(img, img.width, img.height, body.length);
      s.last?.close?.(); s.last = img;
      send({ t: "ack", n });
    };
    if (f.kind) s.bytes += ev.data.byteLength;
    if (f.kind === 1) return show(++relayN, f.body);
    if (f.kind === 2) {
      const v = new DataView(f.body.buffer, f.body.byteOffset), n = v.getUint32(0), at = v.getUint32(4), size = v.getUint32(8), piece = f.body.subarray(12);
      if (!at) part = { n, data: new Uint8Array(size) };
      part.data.set(piece, at);
      send({ t: "got", n, at: at + piece.length });
      if (at + piece.length === size) { relayN = n; return show(n, part.data); }
      return;
    }
    const m = JSON.parse(text(f.body));
    if (m.t === "no") s.no = m.why;
    if (m.t === "ok") {
      s.ok = m;
      if (!window.old) send({ t: "able", parts: true });
      if (m.can.includes("crisp") && window.px) send({ t: "fit", px: window.px, ...(window.quality && { quality: window.quality }) });
      else if (window.quality) send({ t: "look", quality: window.quality });
    }
    if (m.t === "look") { if (s.link !== m.link) (s.log ??= []).push([Date.now(), "live", m.link]); s.link = m.link; s.epoch = m.epoch; s.look = m; s.looks = (s.looks ?? 0) + 1; }
    if (m.t !== "rtc") return;
    if (window.relayOnly) {
      // 后台每隔一阵会再试直连。已经在中转时重复请求会变成主动索要整图。
      if (m.sdp && s.link !== "relay") send({ t: "relay" });
      return;
    }
    if (m.sdp) {
      pc?.close();
      s.ready = false;
      const mine = pc = new RTCPeerConnection();
      // 0.3.1：断开就当没了，拆掉要中转，从此等电脑发起
      if (window.quits) pc.onconnectionstatechange = () => { if (pc === mine && ["disconnected", "failed"].includes(mine.connectionState)) { mine.close(); pc = input = undefined; send({ t: "relay" }); } };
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
    const clientRoot = path.resolve(flag("client-root", here));
    const pages = {
      "/capture": `<video id="preview" playsinline autoplay muted></video><script src="/capture.js"></script>`,
      "/capture.js": await bundle({ entryPoints: [root + "shell/capture/capture.ts"] }),
      "/web": `<body><script src="/client.js"></script>`,
      "/phone": `<body><script src="/secure.js"></script>`,
      ...(runs.some(x => x === "heal" || x === "compat") && { "/client.js": await bundle({ stdin: { contents: `export * from "./phone/src/client"`, resolveDir: clientRoot } }, { globalName: "client" }) }),
      "/secure.js": await bundle({ stdin: { contents: `export * from "./shared/secure"`, resolveDir: root } }, { globalName: "secure" }),
    };
    const chrome = await launchChrome(path.join(dir, "chrome"), ["--disable-background-networking", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", ...(process.argv.includes("--plain") ? [] : ["--force-fieldtrials=" + ASAP])]);
    kids.push(chrome.proc);
    const cdp = new CdpClient(chrome.wsUrl);
    await cdp.connect();
    for (const id of runs) {
      if (id === "blink") {
        for (const key of ["relay", "20m", "5m"]) await scene(key, true);
        continue;
      }
      const r = await (id.startsWith("heal") || id === "compat" ? heal(id) : scene(id));
      if (r) results.push(r);
    }
    if (process.argv.includes("--json")) console.log(JSON.stringify(results));
    if (results.length) console.log(table(results));
    await cdp.send("Browser.close").catch(() => {});
    cdp.close();

    async function open(url, before) {
      const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", newWindow: true });
      const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
      await cdp.send("Page.enable", {}, sessionId);
      await cdp.send("Performance.enable", {}, sessionId);
      // 外壳里采集窗口不降速，这里也不能被当成后台页
      await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId);
      // 测试只用本机候选，分段计时不依赖采集代码。
      const trace = `{
        const Peer = RTCPeerConnection;
        window.RTCPeerConnection = class extends Peer { constructor(){super()} };
      }` + (process.argv.includes("--trace") ? `{
        const send = WebSocket.prototype.send, blob = HTMLCanvasElement.prototype.toBlob;
        window.trace = [];
        const stamp = k => trace.push([k, performance.timeOrigin + performance.now()]);
        WebSocket.prototype.send = function(d) { if (d instanceof ArrayBuffer) stamp("出图"); return send.call(this,d) };
        HTMLCanvasElement.prototype.toBlob = function(...a) { stamp("编码"); return blob.apply(this,a) };
        const WS = WebSocket;
        window.WebSocket = class extends WS { constructor(...a){ super(...a); this.addEventListener("message",e=>{
          if (e.data instanceof ArrayBuffer) stamp("收图");
          else if (e.data.includes('"hot"')) stamp("操作");
        }) } };
      }` : "");
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: trace + (before ?? "") }, sessionId);
      await cdp.send("Page.navigate", { url }, sessionId);
      return { sid: sessionId, js: x => evalIn(cdp, sessionId, x), close: () => cdp.send("Target.closeTarget", { targetId }).catch(() => {}),
        cpu: async () => 1000 * (await cdp.send("Performance.getMetrics", {}, sessionId)).metrics.find(m => m.name === "ProcessTime").value };
    }

    async function heal(id) {
      const wire = udp(), { hub, server, eye, phone, js, read } = await stage(id, { name: id }, wire);
      const link = want => waitFor("换到 " + want, () => js(`s.link===${JSON.stringify(want)}`), 45000, 20).catch(async e => { throw new Error(e.message + JSON.stringify(await js("s.log"))); });
      const past = async () => (await js("s.log")).map(l => l[2]).join("→");
      try {
        if (id === "compat") {
          const code = await waitFor("出码", () => js("s.c.snapshot().pair?.code"), 10000);
          let paired;
          hub.once("message", ok => { paired = ok; });
          hub.send(code);
          await waitFor("电脑确认配对", () => paired !== undefined, 10000);
          if (!paired) throw Error("配对没完成");
          say("新设备配对完成");
        }
        await link("direct");
        const act = () => js('s.c.sendInput({k:"click",b:"left"});s.c.sendInput({k:"text",s:"a"})');
        const checked = async () => {
          await waitFor("操作到达", () => { const h = JSON.parse(read("hits") || "{}"); return h.click && h.text; }, 3000);
          await sleep(200);
          const h = JSON.parse(read("hits"));
          if (h.click !== 1 || h.text !== 1) throw Error("操作次数不对");
          say("点击和文字各一次");
        };
        await sleep(1500);
        if (id === "compat") { await act(); await checked(); return; }
        const n = (await js("s.log")).length;
        wire.hole = true; await sleep(1000); wire.hole = false;
        await sleep(6000);
        if (id === "heal" && (await js("s.log")).length !== n) process.exitCode = 1;
        say(`${id} 抖 1 秒：之后走过 ${(await js("s.log")).slice(n).map(l => l[2]).join("→") || "一直直连"}，现在 ${await js("s.link")}`);
        await link("direct");
        const at = Date.now(), swaps = await js("s.swaps");
        wire.broke();
        if (id === "heal") await act();
        await link("relay");
        const relay = Date.now();
        await link("direct");
        if (id === "heal" && (relay - at > 1500 || Date.now() - relay > 5000)) process.exitCode = 1;
        const healed = Date.now() - relay;
        if (id === "heal") await checked();
        say(`${id} 直连断死：${relay - at} ms 后走中转，再过 ${healed} ms 自己回到直连（${await past()}），画面被留住 ${await js("s.swaps") - swaps || 0} 次`);
      } finally { await phone.close(); await eye.close(); hub.kill("SIGTERM"); server.close(); wire.close(); }
    }

    async function stage(id, net, wire) {
      const home = path.join(dir, id);
      mkdirSync(home);
      const exe = (name, body) => writeFileSync(path.join(home, name), body, { mode: 0o700 });
      exe("helper", `#!/bin/sh\nexec "${feed}" "${home}" ${W} ${H}\n`);
      exe("cf", `#!/bin/sh\necho "$9" > "${home}/base"\necho "Registered tunnel connection" >&2\nexec sleep 300\n`);
      const device = { id: "crispcrisp01", key: randomBytes(32).toString("base64url") };
      writeFileSync(home + "/remote.json", JSON.stringify({ devices: [{ ...device, name: "crisp", added: 1, kind: "app" }], always: true, fixed: { tunnel: "11111111-2222-3333-4444-555555555555", cred: home + "/fake", host: new URL(ORIGIN).host } }));
      const read = f => existsSync(home + "/" + f) ? readFileSync(home + "/" + f, "utf8").trim() : "";
      const hub = spawn(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url), "--hub", "--root=" + root, "--dir=" + home, ...(wire ? ["--count"] : [])], { cwd: here, env: { ...process.env, HOME: home, SHARK_HOME: home }, stdio: ["ignore", "ignore", "inherit", "ipc"] });
      kids.push(hub);
      const base = await waitFor("网关", () => read("open") && read("base"), 40000, 30);
      const host = `ws://127.0.0.1:${read("hub")}`;
      const server = serve(base, net, pages, home, wire);
      closers.push(server);
      const port = await server.port;
      const eye = await open(`http://127.0.0.1:${port}/capture`, `window.sharkCapture={url:${JSON.stringify(host)},sources:async()=>[{id:"1",name:"Test",w:${W},h:${H}}],stream:()=>Promise.reject(new Error("none"))};
        // 不拿一次摄像头（假的），浏览器不肯说编码器是谁
        window.gum=navigator.mediaDevices.getUserMedia({video:true}).catch(()=>{});
        const Peer=RTCPeerConnection; window.RTCPeerConnection=class extends Peer{constructor(...a){super(...a);window.pc=this}};`);
      // 换个主机名，两页才落在两个进程里
      const phone = await open(`http://localhost:${port}/${id === "heal" || id === "compat" ? "web" : "phone"}`, `${wire ? `(${detour})();localStorage.setItem("sp_remote_device",${JSON.stringify(JSON.stringify(device))});window.quits=${id === "heal-old"};` : ""}window.device=${JSON.stringify(device)};window.px=${px};window.relayOnly=${id !== "direct" && !wire};window.old=${id === "heal-old" || process.argv.includes("--old")};window.quality=${JSON.stringify(flag("quality", ""))}||undefined;window.gum=navigator.mediaDevices.getUserMedia({video:true}).catch(()=>{});`);
      const js = phone.js;
      const encoder = () => eye.js(`(async()=>{const o={};if(window.pc)(await pc.getStats()).forEach(r=>{if(r.type==="outbound-rtp")Object.assign(o,{encoder:r.encoderImplementation,hardware:r.powerEfficientEncoder,w:r.frameWidth,h:r.frameHeight,key:r.keyFramesEncoded,limit:r.qualityLimitationReason,encoded:r.framesEncoded,sent:r.framesSent,encodeMs:r.totalEncodeTime*1000,qp:r.qpSum});if(r.type==="media-source")o.drawn=r.frames;if(r.type==="candidate-pair"&&r.nominated)o.room=r.availableOutgoingBitrate});return o})()`);
      await waitFor("收流页", () => js("!!(window.secure||window.client)"));
      if (id === "compat") await js("localStorage.clear()");
      await js(`(${id === "heal" || id === "compat" ? web : receiver})()`);
      return { home, hub, server, eye, phone, js, encoder, read };
    }

    async function scene(id, blink = false) {
      const net = blink && id === "5m" ? { ...NETS[id], delay: 40, name: "中转 5 Mbps+40 ms" } : NETS[id];
      const { home, hub, server, eye, phone, js, encoder, read } = await stage(blink ? "blink-" + id : id, net);
      // 改前的直连要画面动了才出第一帧，先滚着等它连上
      if (id === "direct") writeFileSync(home + "/want", "scroll");
      await waitFor("画面", () => js(`s.link===${JSON.stringify(id === "direct" ? "direct" : "relay")}&&s.frames.length>0`), 30000, 50).catch(async e => { throw new Error(`${e.message} ${JSON.stringify(await js("({link:s.link,ok:!!s.ok,look:s.look,n:s.frames.length,ready:s.ready,closed:s.closed,no:s.no})"))} ${JSON.stringify(await encoder())} 助手 ${read("log").replace(/\n/g, "，")}`); });
      const loaded = js(`s.load(${W},${H})`);
      writeFileSync(home + "/want", "still");
      await sleep(900);
      await loaded;

      const tap = async (n, rest) => {
        const waits = [];
        for (let i = 0; i < n; i++) {
          const n = await js("s.flips.length"), at = await js("s.click()");
          await waitFor("看见变化", () => js(`s.flips.length>${n}`), 4000, 12).catch(() => {});
          const flip = await js(`s.flips[${n}]`);
          if (process.argv.includes("--trace") && id !== "direct") {
            const stamps = (await eye.js("trace")).filter(([,t]) => t >= at && t <= flip);
            say(!flip ? "4 秒内未见变化" : stamps.map(([k,t]) => k + Math.round(t-at)).join(" ") + " 看到" + Math.round(flip-at));
          }
          waits.push(flip ? flip - at : 4000);
          if (process.env.CRISP_LOG) console.error(i, Math.round(flip - at), (await js("s.frames")).filter(f => f.at > at).map(f => `${Math.round(f.at - at)}:${f.w}/${f.bytes >> 10}K`).join(" "));
          await sleep(rest(i));
        }
        return waits.sort((a, b) => a - b);
      };
      if (blink) {
        // 最低位每半秒翻转，其余位标明这是第几次。隔秒采样看起来同色，也能验出新旧。
        const cursor = await js(`(() => {
          window.blink = true;
          const c = document.createElement("canvas"), ctx = c.getContext("2d");
          c.width = 96; c.height = 32;
          return Array.from({ length: 16 }, (_, i) => {
            for (let k = 0; k < 6; k++) {
              ctx.fillStyle = (i + 1) & (1 << k) ? "black" : "white";
              ctx.fillRect(k * 16, 0, 16, 32);
            }
            return c.toDataURL("image/jpeg").split(",")[1];
          });
        })()`);
        await sleep(id === "5m" ? 3600 : 1000);
        const start = await js("({size:Math.max(s.frames.at(-1).w,s.frames.at(-1).h), n:s.frames.length, bytes:s.bytes})");
        const at = Date.now();
        hub.send({ cursor, count: 16 });
        await sleep(8000);
        const { frames, bytes } = await js(`({frames:s.frames.slice(${start.n}),bytes:s.bytes})`);
        const min = Math.min(...frames.map(f => Math.max(f.w, f.h)));
        let next = at, lag = 0;
        for (const f of frames) {
          if (!f.cursor || f.cursor > 16) continue;
          lag = Math.max(lag, f.at - next);
          next = Math.max(next, at + f.cursor * 500);
        }
        lag = Math.round(Math.max(lag, at + 8000 - next));
        const rate = ((bytes - start.bytes) / 8e6).toFixed(3);
        // 测点击时另开一轮闪动，操作触发的快帧不计入静止清晰度。
        const plain = (await tap(5, () => 420))[2];
        hub.send({ cursor, count: 16 });
        await sleep(220);
        const active = (await tap(5, () => 420))[2];
        const ok = frames.length && min >= start.size && lag <= (id === "5m" ? 6000 : 3000) && active < 4000 && plain < 4000 && active <= plain + 15;
        if (!ok) process.exitCode = 1;
        say(`${net.name} ${ok ? "通过" : "未过"} 长边 ${start.size}→最小 ${min}，${frames.length} 帧，最长更新 ${lag} ms，${rate} MB/s，点击中位 不闪/闪 ${Math.round(plain)}/${Math.round(active)} ms，负载 ${os.loadavg()[0].toFixed(1)}`);
        await phone.close(); await eye.close(); hub.kill("SIGTERM"); server.close();
        return;
      }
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
      if (r.lag > ({ direct:30, relay:40, "20m":130 }[id] ?? Infinity)) process.exitCode = 1;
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
  process.exit(results.some(r => r.closed) ? 1 : process.exitCode ?? 0);
}

/** 页面和 /p。/p 接到真网关，下行按带宽和延迟放行：堵在这里的字节和真的慢网一样，后来的只能排队。 */
function serve(base, net, pages, home, wire) {
  const server = createServer((q, r) => {
    if (wire && q.url.startsWith("/udp?")) { const u = new URL(q.url, "http://x").searchParams; return void wire.map(u.get("ip"), Number(u.get("port"))).then(p => r.end(String(p)), () => r.writeHead(500).end()); }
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
