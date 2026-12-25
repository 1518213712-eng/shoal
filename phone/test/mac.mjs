// 一台假电脑：真的 WebSocket、真的配对和握手，对话和中转站的内容由演示数据回答（在同一个浏览器的另一个标签里跑）。
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { WebSocketServer } from "ws";
import { half, commit, other, settle } from "../../product/pair.ts";
import { Channel, b64, ephemeral, newSecret, openHello, sealHello, text, utf8 } from "../../shared/secure.ts";
import { evalIn, sleep } from "./chrome.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), dist = path.resolve(here, "..", "dist");
const types = { ".woff2": "font/woff2", ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

export async function fakeMac() {
  const mac = {
    /** 测试随时改：off、busy 是开门的回话；down 时一连就断；can 是这台电脑会的。 */
    door: "", down: false, can: ["desk", "files", "point", "power", "unlock", "tray", "notify", "clip"], screen: { dark: false, locked: false }, keep: true, lang: "zh",
    code: "", opens: 0, shakes: 0, heard: [], calls: [], bytes: 0, slow: 0, ws: undefined, peer: undefined, waiting: undefined, keys: new Map(), desk: undefined,
    send(m) { if (mac.peer) mac.ws?.send(mac.peer.seal(0, utf8(JSON.stringify(m)))); },
    push(p) { mac.send({ t: "push", p }); },
    show(patch) { Object.assign(mac.screen, patch); mac.push({ t: "mac", ...mac.screen }); },
    /** 走中转送一张图过去。 */
    picture() { if (!mac.peer || !mac.wall) return; const [w, h, jpeg] = mac.wall; mac.send({ t: "look", display: "1", w, h, link: "relay", local: true, epoch: ++mac.epoch }); mac.ws?.send(mac.peer.seal(1, jpeg)); mac.sent = (mac.sent ?? 0) + 1; },
    epoch: 0, displays: [{ id: "1", name: "MacBook Pro", w: 1440, h: 900 }],
    /** 电脑上输对了码。 */
    accept() { const w = mac.waiting; mac.waiting = undefined; mac.keys.set("", w.key); w.ws.send(JSON.stringify({ pair: 1, ok: true })); },
    drop() { mac.ws?.terminate(); },
    forget() { mac.keys.clear(); },
  };
  const server = http.createServer(async (req, res) => {
    const name = path.basename(new URL(req.url, "http://x").pathname) || "index.html";
    if (name === "desk.js") { res.writeHead(200, { "Content-Type": types[".js"] }); return res.end(script); }
    try { const body = await readFile(path.join(dist, name.endsWith(".woff2") ? "f" : "", name)); res.writeHead(200, { "Content-Type": types[path.extname(name)] ?? "application/octet-stream" }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  const script = (await build({ stdin: { contents: `import { simulator } from "../src/simulator"; import { drawDemoDesktop } from "../src/demo"; window.wall = () => { const box = document.createElement("div"); drawDemoDesktop(box); const c = box.querySelector("canvas"); return [c.width, c.height, c.toDataURL("image/jpeg", .8).split(",")[1]]; }; window.pushes = []; window.mac = { dark: false, locked: false }; window.desk = simulator(p => window.pushes.push(p), () => window.mac);`, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "iife", loader: { ".png": "dataurl", ".svg": "dataurl" }, plugins: [{ name: "raw", setup(b) { b.onResolve({ filter: /\?raw$/ }, (a) => ({ path: path.resolve(a.resolveDir, a.path.slice(0, -4)), namespace: "raw" })); b.onLoad({ filter: /.*/, namespace: "raw" }, async (a) => ({ contents: await readFile(a.path, "utf8"), loader: "text" })); } }] })).outputFiles[0].text;
  const wss = new WebSocketServer({ server, path: "/p" });
  wss.on("connection", (ws) => {
    mac.opens++;
    ws.on("error", () => {});
    if (mac.down) return ws.terminate();
    let mine, pledge, peer, body;
    ws.on("message", async (raw, binary) => {
      if (peer) {
        const f = peer.open(new Uint8Array(raw)), m = f && JSON.parse(text(f.body));
        if (!m) return ws.terminate();
        if (m.t === "ping") return mac.ws === ws && ws.send(peer.seal(0, utf8(JSON.stringify({ t: "pong", at: m.at }))));
        mac.heard.push(m.t);
        // 测试自己接管这一句：返回真就不走下面的老样子
        if (mac.got?.(m)) return;
        if (m.t === "bye") return ws.close();
        if (m.t === "eyes" && m.on || m.t === "relay" || m.t === "look") return mac.picture();
        if (m.t !== "call") return;
        const { n, ...call } = m;
        mac.calls.push(call.do);
        if (call.do === "clip.put") mac.put = call.arg;
        if (call.do === "desk.put") { mac.bytes += call.arg.data.length; (mac.puts ??= []).push(call.arg.from); if (mac.slow) await sleep(mac.slow); }
        const back = call.do === "clip.now" ? { ok: true, data: { stamp: "" } } : call.do === "clip.put" ? { ok: true, data: { stamp: "p" + mac.calls.length } } : await mac.desk(call);
        if (mac.ws === ws && ws.readyState === 1) ws.send(peer.seal(0, utf8(JSON.stringify({ t: "back", n, ...back }))));
        return;
      }
      const m = JSON.parse(String(raw));
      if (m.pair === 1) {
        if (mac.door) return ws.send(JSON.stringify({ pair: 1, no: mac.door }));
        if (m.c) { pledge = m.c; mine = half(); return ws.send(JSON.stringify({ pair: 1, e: b64(mine.e.publicKey), n: b64(mine.n) })); }
        const theirs = other(m);
        if (!theirs || commit(theirs.e, theirs.n) !== pledge) return ws.terminate();
        const made = settle("mac", mine, theirs);
        mac.code = made.code; mac.waiting = { ws, key: made.key };
        return;
      }
      const psk = mac.keys.get(m.d ?? ""), hello = psk && openHello(psk, "phone", m);
      if (!hello) { if (m.d) ws.send(JSON.stringify({ no: "forgotten" })); return ws.close(); }
      mac.shakes++;
      const e = ephemeral();
      ws.send(JSON.stringify(sealHello(psk, "mac", e, { can: mac.can })));
      peer = new Channel("mac", psk, e, hello.key);
      mac.ws = ws; mac.peer = peer;
      let kept;
      if (mac.keep && !m.d) { kept = { id: "dev" + mac.shakes, key: b64(new Uint8Array([...newSecret(), ...newSecret()])) }; mac.keys.set(kept.id, Buffer.from(kept.key, "base64url")); }
      mac.send({ t: "ok", token: "t", mac: "MacBook Pro", lang: mac.lang, displays: mac.displays, display: "1", ice: [], can: mac.can, water: "reef", ...(kept && { keep: kept }) });
      mac.send({ t: "perms", screen: true, input: true });
      mac.send({ t: "asks", list: [] });
      mac.show({});
    });
    ws.on("close", () => { if (mac.ws === ws) mac.ws = mac.peer = undefined; if (mac.waiting?.ws === ws) mac.waiting = undefined; });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  mac.port = server.address().port; mac.base = `http://127.0.0.1:${mac.port}`;
  /** 演示数据住在另一个标签里。一次一件，推送跟着回话一起取走。 */
  mac.serve = async (cdp, lang = "zh", q = "") => {
    mac.lang = lang;
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Page.navigate", { url: `${mac.base}/?demo&asks=0&lang=${lang}${q}` }, sessionId);
    await sleep(900);
    await evalIn(cdp, sessionId, `new Promise(ok => { const s = document.createElement("script"); s.src = "/desk.js"; s.onload = ok; document.head.append(s); })`);
    mac.wall = await evalIn(cdp, sessionId, `window.wall()`);
    mac.wall[2] = new Uint8Array(Buffer.from(mac.wall[2], "base64"));
    const drain = async () => { for (const p of await evalIn(cdp, sessionId, `window.pushes.splice(0)`)) { if (p.t === "mac") mac.show({ dark: p.dark, locked: p.locked }); else mac.push(p); } };
    mac.desk = async (call) => {
      const back = await evalIn(cdp, sessionId, `(async () => { window.mac = ${JSON.stringify(mac.screen)}; try { return { ok: true, data: await window.desk(${JSON.stringify(call.do)}, ${JSON.stringify(call.arg)}) }; } catch (e) { return { ok: false, error: e.message }; } })()`);
      await drain();
      return back;
    };
    let off = false;
    const beat = setInterval(() => void (off || drain().catch(() => {})), 200);
    mac.close = async () => { off = true; clearInterval(beat); await sleep(300); for (const ws of wss.clients) ws.terminate(); server.close(); };
  };
  return mac;
}
