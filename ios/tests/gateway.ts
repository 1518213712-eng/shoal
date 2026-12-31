// 联调用的假电脑：真的握手加密、真的采集窗口（无头 Chrome 开 ?fake），规矩照 hub/src/remote/gateway.ts：
// 查来源、查消息形状、一张码只认第一次。界面测试从 /ctl 指挥它、问它收到了什么。只听本机随机端口。
import { build } from "esbuild";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { CdpClient, launchChrome } from "../../phone/test/chrome.mjs";
import { Channel, b64, ephemeral, newSecret, openHello, sealHello, text, utf8 } from "../../shared/secure";
import * as valid from "../../hub/src/remote/validate";

if (process.argv.includes("--more")) {
  await (await import("./more-gateway")).moreGateway();
  await new Promise<void>(() => {});
}
const root = path.resolve(import.meta.dirname, "../.."), capture = path.join(root, "shell/capture");
// 单独跑联调时仓库里的 dist 可能还是上次打包的版本。
const script = (await build({ entryPoints: [path.join(capture, "capture.ts")], bundle: true, write: false, platform: "browser" })).outputFiles[0]!.contents;
type Msg = Record<string, any>;
interface Conn { ws: WebSocket; ch: Channel }

let host: WebSocket | undefined, phone: Conn | undefined;
/** 采集窗口的假屏幕叫 fake-1，真电脑给的是数字，手机发来的也按数字查。 */
const real = new Map<string, string>(), alias = (id: string) => [...real].find(([, v]) => v === id)?.[0] ?? id;
const s = {
  psk: newSecret(), token: "", stage: "code" as "code" | "asking" | "allowed", void: false, block: false, late: [] as [boolean, Msg][],
  keep: undefined as { id: string; key: string } | undefined, refuse: false, displays: [] as Msg[], display: "", quality: "sharp",
  connections: 0, hellos: [] as Msg[], inputs: [] as Msg[], answers: [] as Msg[], looks: [] as Msg[], watches: [] as unknown[], types: [] as string[],
  jpegs: 0, acks: 0, relays: 0, rests: 0, byes: 0, link: "", wrong: [] as string[], serial: 0, offset: 0, asks: [] as Msg[], talks: [] as Msg[],
};
const toHost = (m: Msg) => host?.readyState === WebSocket.OPEN && host.send(JSON.stringify(m));
const toPhone = (m: Msg) => phone?.ws.readyState === WebSocket.OPEN && phone.ws.send(phone.ch.seal(0, utf8(JSON.stringify(m))));
const start = () => toHost({ t: "start", display: alias(s.display), quality: s.quality, ice: [] });

function live(keep: boolean): void {
  s.stage = "allowed"; s.token ||= b64(newSecret()); s.serial = s.offset = 0; s.late = [];
  if (keep) s.keep = { id: b64(randomBytes(8)), key: b64(randomBytes(32)) };
  toPhone({ t: "ok", token: s.token, mac: "测试的 Mac", lang: "zh", displays: s.displays, display: s.display, ice: [], water: "ember", ...(keep ? { keep: s.keep } : {}) });
  if (s.talks.length) toPhone({ t: "board", talks: s.talks });
  if (s.asks.length) toPhone({ t: "asks", list: s.asks });
  start();
}

function onPhone(ws: WebSocket): void {
  s.connections++;
  let ch: Channel | undefined, confirmed = false, device = false, body: Msg = {};
  ws.on("close", () => {
    if (phone?.ws === ws) { phone = undefined; toHost({ t: "stop" }); if (s.stage === "asking") s.void = true; }
  });
  ws.on("message", (data, binary) => {
    const raw = new Uint8Array(data as Buffer);
    if (!ch) {
      const h = JSON.parse(text(raw)) as Msg;
      device = typeof h.d === "string";
      const psk = device ? (h.d === s.keep?.id ? Buffer.from(s.keep!.key, "base64url") : undefined) : s.psk;
      if (!psk) { ws.send(JSON.stringify({ no: "forgotten" })); return ws.close(); }
      const got = openHello<Msg>(new Uint8Array(psk), "phone", h);
      if (!got) return ws.terminate();
      if (!valid.hello(got.body)) s.wrong.push("hello");
      body = got.body; s.hellos.push({ device, token: body.token === s.token && !!s.token });
      const mine = ephemeral();
      ws.send(JSON.stringify(sealHello(new Uint8Array(psk), "mac", mine, {})));
      ch = new Channel("mac", new Uint8Array(psk), mine, got.key);
      return;
    }
    const f = binary ? ch.open(raw) : undefined;
    if (!f || f.kind !== 0) { s.wrong.push("解不开的帧"); return ws.terminate(); }
    const m = JSON.parse(text(f.body)) as Msg;
    if (!valid.phone(m)) s.wrong.push("invalid frame");
    if (!confirmed) {
      confirmed = true;
      const old = phone; phone = { ws, ch };
      old?.ws.close();
      if (device || (body.token && body.token === s.token)) live(false);
      else if (s.stage !== "code" || s.void) { toPhone({ t: "no", why: "used" }); return ws.close(); }
      else { s.stage = "asking"; toPhone({ t: "wait" }); }
    }
    s.types.push(m.t); if (s.types.length > 400) s.types.shift();
    if (m.t === "ping") toPhone({ t: "pong", at: m.at });
    else if (m.t === "rtc") { if (s.block) s.late.push([true, m]); else toHost(m); }
    else if (m.t === "relay") { s.relays++; toHost({ t: "relay" }); }
    else if (m.t === "ack") { s.acks = m.n; if (m.n > s.offset) toHost({ t: "ack", n: m.n - s.offset }); }
    else if (m.t === "input") s.inputs.push({ via: "ws", ...m.e });
    else if (m.t === "rest") { s.rests++; toHost({ t: "stop" }); }
    else if (m.t === "bye") { s.byes++; toHost({ t: "stop" }); }
    else if (m.t === "watch") { s.watches.push(m.talk); const t = s.talks.find((x) => x.id === m.talk); if (t) toPhone({ t: "detail", talk: { ...t, steps: [{ verb: "read", what: "src/home.tsx", ok: true }], all: t.jobs, last: "排好了" } }); }
    else if (m.t === "look") {
      if (s.asks.length) toPhone({t:"asks",list:s.asks});
      s.looks.push(m); s.offset = s.serial; if (m.display) s.display = m.display; if (m.quality) s.quality = m.quality; start();
    }
    else if (m.t === "answer") {
      s.answers.push({ id: m.id, ok: m.ok, picks: m.picks, keep: m.keep });
      if (m.id === "lost") return;
      if (m.id.startsWith("saving-")) {
        s.asks = s.asks.map(a => a.id === m.id ? {...a,busy:true} : a);
        return toPhone({t:"asks",list:s.asks});
      }
      s.asks = s.asks.filter((a) => a.id !== m.id); toPhone({ t: "asks", list: s.asks });
    }
  });
}
function onHost(ws: WebSocket): void {
  host = ws;
  ws.on("message", (data, binary) => {
    if (binary) { if (phone?.ws.readyState === WebSocket.OPEN) { s.jpegs++; s.serial++; phone.ws.send(phone.ch.seal(1, new Uint8Array(data as Buffer))); } return; }
    const m = JSON.parse(data.toString()) as Msg;
    if (m.t === "ready") { m.displays.forEach((d: Msg, i: number) => { real.set(d.id, String(i + 1)); d.id = String(i + 1); }); s.displays = m.displays; s.display = m.displays[0].id; }
    else if (m.t === "rtc") { if (s.block) s.late.push([false, m]); else toPhone(m); }
    else if (m.t === "look") { m.display = real.get(m.display) ?? m.display; s.link = m.link; toPhone(m); }
    else if (m.t === "input") s.inputs.push({ via: "rtc", ...m.e });
  });
}

let origin = "";
const control: Record<string, (q: Msg) => unknown> = {
  // 换一张新码，从头来
  fresh: (q) => { phone?.ws.terminate(); phone = undefined; Object.assign(s, { psk: newSecret(), token: "", stage: "code", void: false, block: !!q.block, late: [], keep: undefined, quality: "sharp", display: "1", connections: 0, hellos: [], inputs: [], answers: [], looks: [], watches: [], types: [], jpegs: 0, acks: 0, relays: 0, rests: 0, byes: 0, link: "", wrong: [], asks: [], talks: [] }); return { link: `${origin}/#${b64(s.psk)}` }; },
  state: () => { const { psk, token, keep, late, ...rest } = s; return { ...rest, hasPhone: !!phone, late: late.length }; },
  allow: (q) => { live(!!q.keep); return {}; },
  unblock: () => { s.block = false; for (const [up, m] of s.late.splice(0)) up ? toHost(m) : toPhone(m); return {}; },
  asks: (q) => { s.asks = q.list; toPhone({ t: "asks", list: q.list }); return {}; },
  talks: (q) => { s.talks = q.list; toPhone({ t: "board", talks: q.list }); return {}; },
  drop: () => { phone?.ws.terminate(); return {}; },
};
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (url.pathname === "/ctl") {
    const parts: Buffer[] = []; for await (const p of req) parts.push(p as Buffer);
    const q = JSON.parse(Buffer.concat(parts).toString()) as Msg;
    return void res.end(JSON.stringify(control[q.op]!(q)));
  }
  const file = { "/capture/index.html": "index.html", "/capture/dist/capture.js": "dist/capture.js" }[url.pathname];
  if (!file) return void res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": file.endsWith("js") ? "text/javascript" : "text/html" }).end(file.endsWith("js") ? script : await readFile(path.join(capture, file)));
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
server.on("upgrade", (req, socket, head) => {
  const p = new URL(req.url ?? "/", "http://x").pathname;
  if (p === "/p" && (req.headers.origin !== origin || `http://${req.headers.host}` !== origin)) { s.wrong.push(`来源不对 ${req.headers.origin}`); return socket.destroy(); }
  if (p !== "/p" && p !== "/remote/host") return socket.destroy();
  wss.handleUpgrade(req, socket, head, p === "/p" ? onPhone : onHost);
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

const dir = await mkdtemp(path.join(os.tmpdir(), "shoal-ios-e2e-"));
const chrome = await launchChrome(dir), cdp = new CdpClient(chrome.wsUrl);
const quit = async () => { chrome.proc.kill("SIGKILL"); await new Promise((r) => setTimeout(r, 300)); await rm(dir, { recursive: true, force: true }).catch(() => {}); process.exit(0); };
process.stdin.resume().on("end", quit); process.on("SIGTERM", quit); process.on("SIGINT", quit);
await cdp.connect();
await cdp.send("Target.createTarget", { url: `${origin}/capture/index.html?fake&ws=${encodeURIComponent(origin.replace("http", "ws") + "/remote/host")}` });
for (let i = 0; i < 100 && !s.displays.length; i++) await new Promise((r) => setTimeout(r, 100));
console.log(s.displays.length ? origin : "采集窗口没起来");
