// 会 fit 的假电脑那块屏幕：3024×1964 的测试图（1 像素细线、小字、棋盘格），直连是无头 Chrome 里真的 WebRTC，中转是真的 JPEG。
// far-gateway.ts --crisp 时用它顶掉那张固定的图。
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { CdpClient, launchChrome } from "../../phone/test/chrome.mjs";

type Msg = Record<string, any>;
const W = 3024, H = 1964;

/** 在 Chrome 里跑，不能用外面的东西。 */
function page(W: number, H: number) {
  const g = window as any, src = document.createElement("canvas"); src.width = W; src.height = H;
  const c = src.getContext("2d")!; c.fillStyle = "#fff"; c.fillRect(0, 0, W, H); c.fillStyle = "#000";
  const words = "群游 Shoal 1234567890 the quick brown fox 清晰度测试";
  // 左上竖线、右上横线、左下小字、右下斜线和棋盘格
  for (let x = 40; x < 1480; x += 8) c.fillRect(x, 40, 1, 420);
  for (let y = 40; y < 460; y += 8) c.fillRect(1544, y, 1440, 1);
  [16, 20, 24, 28, 32, 40, 52].reduce((y, s) => { c.font = `${s}px -apple-system, "PingFang SC"`; for (let k = 0; k < 3; k++) { y += s * 1.5; c.fillText(s + "px " + words, 40, y); } return y; }, 500);
  // 放大到正中时也看得见最小的字
  for (let k = 0; k < 6; k++) { c.font = `${k % 2 ? 18 : 16}px -apple-system, "PingFang SC"`; c.fillText(words.slice(0, 40), 1040, 580 + k * 34); }
  for (let i = 0; i < 40; i++) { c.beginPath(); c.lineWidth = 1; c.moveTo(1560, 560 + i * 16); c.lineTo(2960, 760 + i * 16); c.stroke(); }
  for (let y = 0; y < 200; y++) for (let x = y % 2; x < 200; x += 2) c.fillRect(1560 + x, 1500 + y, 1, 1);
  for (const [i, k] of ["#d33", "#2a5", "#25d"].entries()) { c.fillStyle = k; c.fillRect(1800 + i * 120, 1500, 100, 100); c.font = "28px -apple-system"; c.fillText("彩色小字 color", 1800, 1660 + i * 44); }
  c.strokeStyle = "#000"; c.lineWidth = 1; c.strokeRect(0.5, 0.5, W - 1, H - 1);

  // Chrome 自己缩（drawImage、createImageBitmap）细线忽深忽浅，会让人以为是手机贴坏了。这里按面积平均，横竖各一遍
  const small = new Map<number, HTMLCanvasElement>();
  const ready = async (long: number) => {
    const w = Math.min(W, long), h = Math.round(w * H / W / 2) * 2; if (w === W || small.has(w)) return;
    const pass = (a: Float32Array, from: number, to: number, lines: number) => {
      const b = new Float32Array(to * lines * 3), k = from / to;
      for (let t = 0; t < to; t++) { const x0 = t * k, x1 = x0 + k; for (let f = Math.floor(x0); f < Math.min(from, Math.ceil(x1)); f++) { const p = (Math.min(x1, f + 1) - Math.max(x0, f)) / k; for (let l = 0; l < lines; l++) for (let c = 0; c < 3; c++) b[(t * lines + l) * 3 + c]! += a[(l * from + f) * 3 + c]! * p; } }
      return b;
    };
    const d = c.getImageData(0, 0, W, H).data, a = new Float32Array(W * H * 3);
    for (let i = 0, o = 0; i < d.length; i += 4) { a[o++] = d[i]!; a[o++] = d[i + 1]!; a[o++] = d[i + 2]!; }
    // 每遍输出都转了置，两遍正好转回来
    const b = pass(pass(a, W, w, H), H, h, w), to = document.createElement("canvas"); to.width = w; to.height = h;
    const g2 = to.getContext("2d")!, out = g2.createImageData(w, h);
    for (let i = 0, o = 0; i < out.data.length; i += 4) { out.data[i] = b[o++]!; out.data[i + 1] = b[o++]!; out.data[i + 2] = b[o++]!; out.data[i + 3] = 255; }
    g2.putImageData(out, 0, 0); small.set(w, to);
  };
  const draw = (to: HTMLCanvasElement, long: number) => {
    const w = Math.min(W, long), h = Math.round(w * H / W / 2) * 2;
    if (to.width !== w || to.height !== h) { to.width = w; to.height = h; }
    const d = to.getContext("2d")!; d.drawImage(small.get(w) ?? src, 0, 0, w, h); return d;
  };
  const still = document.createElement("canvas"), out = document.createElement("canvas");
  g.jpeg = async (long: number, q: number) => { await ready(long); draw(still, long); const b = await new Promise<Blob>(r => still.toBlob(r as BlobCallback, "image/jpeg", q)); const u = await new Promise<string>(r => { const f = new FileReader(); f.onload = () => r(f.result as string); f.readAsDataURL(b); }); return u.split(",")[1]; };
  g.noise = async () => { const n = document.createElement("canvas"); n.width = 4096; n.height = 2304; const d = n.getContext("2d")!, i = d.createImageData(4096, 2304), a = new Uint32Array(i.data.buffer); let x = 7; for (let k = 0; k < a.length; k++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; a[k] = x | 0xff000000; } d.putImageData(i, 0, 0); const b = await new Promise<Blob>(r => n.toBlob(r as BlobCallback, "image/jpeg", 0.75)); const u = await new Promise<string>(r => { const f = new FileReader(); f.onload = () => r(f.result as string); f.readAsDataURL(b); }); return u.split(",")[1]; };
  let pc: RTCPeerConnection | undefined, tick: any, long = 1206, n = 0;
  const say = (m: unknown) => g.tell(JSON.stringify(m));
  g.size = async (px: number) => { await ready(px); long = px; };
  g.stop = () => { clearInterval(tick); pc?.close(); pc = undefined; };
  g.offer = async (px: number) => {
    g.stop(); await ready(px); long = px; draw(out, long);
    const stream = (out as any).captureStream(0), track = stream.getVideoTracks()[0]; track.contentHint = "detail";
    const me = pc = new RTCPeerConnection(), sender = me.addTrack(track, stream);
    const dc = me.createDataChannel("input", { ordered: true }); me.createDataChannel("motion", { ordered: false, maxRetransmits: 0 });
    dc.onmessage = e => { if (e.data === "shoal:frame-ready") say({ ready: true }); else say({ input: JSON.parse(e.data) }); };
    me.onicecandidate = e => { if (e.candidate && pc === me) say({ rtc: { ice: e.candidate.toJSON() } }); };
    const p = sender.getParameters(); p.encodings[0]!.maxBitrate = 60_000_000; (p as any).degradationPreference = "maintain-resolution"; await sender.setParameters(p);
    await me.setLocalDescription(await me.createOffer());
    // 起步码率给高些，静止的图几帧就清楚了
    say({ rtc: { sdp: { type: "offer", sdp: me.localDescription!.sdp } } });
    // 角上换一个点，编码器才肯再编一帧
    tick = setInterval(() => { const d = draw(out, long); d.fillStyle = n++ % 2 ? "#fff" : "#eee"; d.fillRect(2, 2, 2, 2); track.requestFrame(); }, 120);
  };
  g.answer = async (m: any) => { if (!pc) return; if (m.sdp) await pc.setRemoteDescription({ type: "answer", sdp: m.sdp.sdp.replace(/(a=mid:0\r\n)/, "b=AS:60000\r\n$1") }); else if (m.ice) await pc.addIceCandidate(m.ice).catch(() => {}); };
}

/** say 发一句给手机，image 发一张图给手机。 */
export async function screen(say: (m: Msg) => void, image: (b: Buffer) => void) {
  const dir = mkdtempSync(path.join(tmpdir(), "shoal-crisp-")), chrome = await launchChrome(dir), cdp = new CdpClient(chrome.wsUrl);
  await cdp.connect();
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const run = async (js: string) => { const r = await cdp.send("Runtime.evaluate", { expression: js, awaitPromise: true, returnByValue: true }, sessionId); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? "页面出错"); return r.result.value; };
  const s = { block: false, px: 1206, quality: "auto", link: "", epoch: 0, size: 0, fits: [] as Msg[], relays: 0, starts: 0, inputs: [] as Msg[], sent: 0, acked: 0, big: 0 };
  // 流畅是小图，清晰是原来的像素，自动够这块屏幕用就行
  const long = () => Math.min(W, s.quality === "smooth" ? 1280 : s.quality === "sharp" ? W : s.px);
  const look = (link: string) => { s.link = link; say({ t: "look", display: "1", w: W / 2, h: H / 2, link, epoch: s.epoch, local: true }); };
  let shots: NodeJS.Timeout | undefined, busy = false;
  const one = async () => {
    if (busy || s.link !== "relay") return;
    busy = true;
    try { s.size = long(); const b = Buffer.from(await run(`jpeg(${s.size}, 0.92)`), "base64"); if (s.link === "relay") { s.sent++; image(b); } } finally { busy = false; }
  };
  cdp.on(sessionId, "Runtime.bindingCalled", (e: Msg) => {
    const m = JSON.parse(e.payload) as Msg;
    if (m.rtc) say({ t: "rtc", ...m.rtc }); else if (m.input) s.inputs.push({ via: "rtc", ...m.input }); else if (m.ready) { clearInterval(shots); s.size = long(); look("direct"); }
  });
  await cdp.send("Runtime.addBinding", { name: "tell" }, sessionId);
  // tsx 会给函数套一个 __name，页面里没有
  await run(`globalThis.__name = f => f; (${page.toString()})(${W}, ${H})`);
  const stop = () => { clearInterval(shots); s.link = ""; void run("stop()"); };
  return {
    s, stop,
    start() { stop(); s.epoch++; s.starts++; if (!s.block) void run(`offer(${long()})`); },
    relay() { if (s.link === "relay") return; s.relays++; clearInterval(shots); look("relay"); void one(); shots = setInterval(() => void one(), 1000); },
    rtc(m: Msg) { void run(`answer(${JSON.stringify(m)})`); },
    fit(m: Msg) { s.fits.push(m); if (m.px) s.px = m.px; if (m.quality) s.quality = m.quality; s.size = long(); if (s.link === "relay") void one(); else void run(`size(${long()})`); },
    /** 4096 宽、几 MB 一张，上一张确认了再发下一张。 */
    async big(n: number) {
      clearInterval(shots); while (busy) await new Promise(r => setTimeout(r, 50));
      const b = Buffer.from(await run("noise()"), "base64"); s.big = b.length;
      for (let i = 0; i < n; i++) { const to = ++s.sent; image(b); for (let k = 0; k < 600 && s.acked < to; k++) await new Promise(r => setTimeout(r, 50)); }
    },
    async quit() { chrome.proc.kill("SIGKILL"); await new Promise(r => setTimeout(r, 200)); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); },
  };
}
