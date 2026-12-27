import { fontCache, fontFiles, fontType, readFont } from "./fonts";
import { timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import WebSocket, { WebSocketServer } from "ws";
import { FRAME_MAX } from "../../../product/desk";
import { FRAME } from "../../../shared/remote";
import { b64, Channel, ephemeral, newSecret, openHello, sealHello, text, utf8 } from "../../../shared/secure";
import type { Hello, ToPhone as MacMsg, FromPhone as PhoneMsg } from "../../../product/phone";
import type { PairDown } from "../../../product/pair";
import type { Pairing, Slot } from "./pair";
import { Parcels } from "./parcels";
import { hello, object, parse, phone } from "./validate";

const assets = new Map<string, string[]>([
  ["/", ["index.html", "text/html"]],
  ["/index.html", ["index.html", "text/html"]],
  ["/sw.js", ["sw.js", "text/javascript"]],
  ["/phone.js", ["phone.js", "text/javascript"]],
  ["/phone.css", ["phone.css", "text/css"]],
  ["/manifest.webmanifest", ["manifest.webmanifest", "application/manifest+json"]],
  ["/icon-180.png", ["icon-180.png", "image/png"]],
  ["/icon-192.png", ["icon-192.png", "image/png"]],
  ["/icon-512.png", ["icon-512.png", "image/png"]],
]);
const headers = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self' wss: ws:; manifest-src 'self'; img-src 'self' blob: data:; media-src blob:",
  "Referrer-Policy": "no-referrer",
  // no-transform：走用户自己的域名时，Cloudflare 可能往网页里塞统计脚本。不让它动我们的网页
  "Cache-Control": "no-store, no-transform",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
};

export interface Peer {
  point?: boolean;
  /** 一来一回最少多少毫秒，心跳时顺带量的。 */
  lag?: number;
  send(msg: MacMsg): void;
  flush(msg: MacMsg): Promise<void>;
  /** n 是这次连接里的第几张。切块送时，停着没送完的那张会被它顶掉，返回被顶掉的编号。 */
  jpeg(data: Buffer, n: number): number | undefined;
  /** 手机收得下小块才有。 */
  parcels?: Parcels;
  split(): void;
  /** 在后台等提醒的那台心跳放慢，省手机的电。 */
  calm(on: boolean): void;
  end(): void;
}
/** 怎么进来的：scan 眼下这张二维码，held 只连这一次的那台又回来，Slot 是刚在电脑上输对的配对码。 */
export type How = "scan" | "held" | Slot;

export function gateway(
  dir: string,
  address: string,
  hooks: {
    nearPort?: number;
    point?(): boolean;
    /** dev：用记住的那把钥匙握的手，是哪台。 */
    connect(peer: Peer, info: Hello, dev?: string, how?: How): void;
    /** 记住的手机的钥匙。不认识返回 undefined。 */
    previous?(id: string): Uint8Array | undefined;
    device?(id: string): Uint8Array | undefined;
    /** 收不收配对码。native：只收 App 和 Mac，局域网里的网页是明文送的，显示的码可以被人换掉。 */
    pairing?: { list: Pairing; open(): boolean; native: boolean };
    allowed(peer: Peer): boolean;
    receive(msg: PhoneMsg): void;
    disconnect(peer: Peer): void;
    stop(): void;
    now(): number;
  },
) {
  /** 这张二维码的口令。没在配新手机时没有：这时只有记住的手机进得来。 */
  let secret: Uint8Array | undefined;
  /** 只连这一次的那台用的口令：二维码换了、收了，它断线以后还能接回来。 */
  let held: Uint8Array | undefined;
  /** 猜错太多次以后，先谁都不接一会儿。 */
  let quiet = 0;
  const near = hooks.nearPort !== undefined;
  const files = new Map(assets);
  if (!near) for (const name of fontFiles(dir)) files.set("/" + name, [name, fontType]);
  const server = createServer(async (req, res) => {
    const file = !near && req.method === "GET" && files.get(req.url ?? "");
    if (file) {
      try {
        const [name, type] = file, font = type === fontType;
        const body = font ? await readFont(dir, name) : await readFile(join(dir, name));
        res.writeHead(200, { ...headers, ...(font && { "Cache-Control": fontCache }),
          "Content-Type": font || type === "image/png" ? type : type + "; charset=utf-8" }).end(body);
        return;
      } catch {
        /* 统一返回 404 */
      }
    }
    res.writeHead(404, headers).end();
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 8192, perMessageDeflate: false });
  let origin = "";
  server.on("upgrade", (req, socket, head) => {
    const host = req.headers.host;
    // 只连不说话的也占地方；一台手机用不了这么多
    if ((near && (req.headersDistinct.host?.length !== 1 || req.headersDistinct.origin?.length !== 1)) || hooks.now() < quiet || sockets.clients.size - waiting.size >= 16 || req.url !== "/p" || !origin || req.headers.origin !== origin || host !== new URL(origin).host) {
      socket.on("error", () => socket.destroy());
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(req, socket, head, accept);
  });
  let misses: number[] = [];
  /** 显示着配对码在等的套接字，一等就是几分钟，不算进下面的名额，免得挡住记住的设备。最多 PAIR.max 条。 */
  const waiting = new Set<WebSocket>();
  const seen = new Set<string>();
  function accept(ws: WebSocket) {
    let channel: Channel | undefined;
    /** 握过手、还没收到它第一帧密文的：这时还不算连上。别人把录下的 Hello 重放一遍，到不了下一步。 */
    let pending: { info: Hello; scan?: Uint8Array; slot?: Slot; device?: { id: string; key: Uint8Array } } | undefined;
    let slot: Slot | undefined;
    let deadline = 0, timer: NodeJS.Timeout | undefined;
    const hurry = () => {
      clearTimeout(timer);
      deadline = hooks.now() + 10000;
      timer = setTimeout(() => ws.terminate(), 10000);
    };
    hurry();
    let alive = true, heartbeat: NodeJS.Timeout | undefined;
    let pinged = 0;
    const ping = () => { if (ws.readyState === WebSocket.OPEN) { pinged = performance.now(); ws.ping(); } };
    const beat = (ms: number) => {
      clearInterval(heartbeat);
      heartbeat = setInterval(() => {
        if (!alive) return ws.terminate();
        alive = false;
        ping();
      }, ms);
    };
    beat(15000);
    ws.on("pong", () => {
      alive = true;
      if (pinged) peer.lag = Math.min(peer.lag ?? Infinity, performance.now() - pinged);
      pinged = 0;
    });
    const peer: Peer = {
      send(msg) {
        if (channel && ws.readyState === WebSocket.OPEN) ws.send(channel.seal(FRAME.json, utf8(JSON.stringify(msg))));
      },
      flush(msg) {
        return new Promise((resolve, reject) => {
          if (!channel || ws.readyState !== WebSocket.OPEN) return reject(new Error("offline"));
          const timer = setTimeout(() => reject(new Error("timeout")), 4000);
          ws.send(channel.seal(FRAME.json, utf8(JSON.stringify(msg))), error => {
            clearTimeout(timer);
            if (error) reject(error); else resolve();
          });
        });
      },
      jpeg(data, n) {
        if (!channel || ws.readyState !== WebSocket.OPEN) return;
        if (peer.parcels) return peer.parcels.put(n, data);
        ws.send(channel.seal(FRAME.jpeg, data));
      },
      split() {
        peer.parcels ??= new Parcels((kind, body) => { if (channel && ws.readyState === WebSocket.OPEN) ws.send(channel.seal(kind, body)); });
      },
      calm(on) { beat(on ? 60000 : 15000); },
      end() {
        ws.close();
        const force = setTimeout(() => ws.terminate(), 500);
        ws.once("close", () => clearTimeout(force));
      },
    };
    /** 配对码的几步，都是明文。返回 false 就断开，不说为什么。 */
    function pair(raw: Record<string, unknown>) {
      const p = hooks.pairing;
      if (!p || raw.pair !== 1) return false;
      if (slot) {
        if (Object.keys(raw).length !== 3) return false;
        const got = p.list.reveal(slot, raw);
        if (got === "ok") {
          clearTimeout(timer);
          deadline = slot.until;
          waiting.add(ws);
        }
        return got !== "bad";
      }
      // 先亮出自己那一半的不收：没有承诺，中间的人就能照着电脑这一半去凑数字
      if (Object.keys(raw).length !== 2 || typeof raw.c !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(raw.c)) return false;
      const say = (m: PairDown) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        ws.send(JSON.stringify(m));
        if ("no" in m) peer.end();
      };
      if (!p.open()) say({ pair: 1, no: "off" });
      else slot = p.list.open(raw.c, say, hurry);
      return true;
    }
    ws.on("error", () => ws.terminate());
    ws.on("close", () => {
      clearTimeout(timer);
      clearInterval(heartbeat);
      waiting.delete(ws);
      peer.parcels?.clear();
      if (slot) hooks.pairing?.list.drop(slot);
      hooks.disconnect(peer);
    });
    ws.on("message", (data: Buffer, binary) => {
      if (!origin || ws.readyState !== WebSocket.OPEN) return;
      if (!channel) {
        const now = hooks.now();
        // 别人猜口令把门猜关了，不连累正在输配对码的这台
        if (now >= deadline || (now < quiet && !slot) || data.length > 8192) return ws.terminate();
        const raw = binary ? undefined : parse(data.toString());
        if (object(raw) && "pair" in raw) {
          if (!pair(raw)) ws.terminate();
          return;
        }
        const dev = object(raw) ? raw.d : undefined;
        if (dev !== undefined && typeof dev !== "string") return ws.terminate();
        // 电脑上还没输对就来握手，或者中途改口说自己是记住的设备
        if (slot && (slot.state !== "matched" || dev !== undefined)) return ws.terminate();
        let psk = slot ? slot.key : secret && openHello(secret, "phone", raw) ? secret : held;
        if (dev !== undefined) {
          psk = /^[A-Za-z0-9_-]{8,24}$/.test(dev) ? hooks.device?.(dev) : undefined;
          // 不认识这台：明说，手机好把存着的钥匙丢掉，不然它会一直白连
          if (!near && !psk) { ws.send(JSON.stringify({ no: "forgotten" })); return peer.end(); }
        }
        const opened = psk && raw !== undefined && openHello(psk, "phone", raw);
        if (!psk || !opened || !hello(opened.body) || (near && !dev && !slot) || ((near || (slot && hooks.pairing!.native)) && !opened.body.kind)) {
          ws.terminate();
          // 配对的另有次数限制，算进来会让人故意把门弄关
          if (slot) return;
          misses = misses.filter((t) => now - t < 60000);
          if (misses.push(now) > 20) { quiet = now + 60000; misses = []; hooks.stop(); }
          return;
        }
        // 设备号随记住的手机握手公开。只凭编号不能在配对时删除别人的记录。
        if (opened.body.was) {
          const old = !dev && (hooks.previous ?? hooks.device)?.(opened.body.was);
          const proof = old && object(raw) && openHello(old, "phone", raw.previous);
          if (!proof || proof.body !== opened.body.was || !timingSafeEqual(proof.key, opened.key)) delete opened.body.was;
        }
        // ws 只在建连接时公开 maxPayload，握手后才放宽分片累计上限。
        const receiver = (ws as WebSocket & { _receiver: { _maxPayload: number } })._receiver;
        if (receiver?._maxPayload !== 8192) return ws.terminate();
        receiver._maxPayload = FRAME_MAX + 23;
        const mine = ephemeral();
        channel = new Channel("mac", psk, mine, opened.key);
        const point = hooks.point?.() ?? false;
        peer.point = point;
        ws.send(JSON.stringify(sealHello(psk, "mac", mine, { can: point ? ["point"] : [] })));
        // Hello 本身没有时效，旧的重连包不能再换一次会话。
        const key = b64(opened.key);
        if (seen.has(key)) {
          peer.send({ t: "no", why: "used" });
          return peer.end();
        }
        if (seen.size > 4096) seen.clear();
        seen.add(key);
        pending = { info: opened.body, ...(dev !== undefined ? { device: { id: dev, key: psk } } : slot ? { slot } : { scan: psk }) };
        return;
      }
      const frame = binary && data.length <= FRAME_MAX + 23 && channel.open(data);
      if (!frame || frame.kind !== FRAME.json || frame.body.byteLength > FRAME_MAX) return ws.terminate();
      const msg = parse(text(frame.body));
      if (pending) {
        if (!phone(msg)) return ws.terminate();
        // 等首帧期间可能已经关了配对或换了二维码。
        if (hooks.now() >= deadline || (pending.scan && pending.scan !== secret && pending.scan !== held) || (slot && slot.state !== "matched")) return peer.end();
        const { info, device, scan } = pending;
        pending = undefined;
        clearTimeout(timer);
        // 两个 Hello 可能同时用同一个码握手，收到首帧时再确认钥匙没被换掉或过期。
        if (device) {
          const current = hooks.device?.(device.id);
          if (!current || !timingSafeEqual(current, device.key)) return peer.end();
        }
        peer.point = peer.point && msg.t === "ping" && msg.point === true;
        waiting.delete(ws);
        // 这时线路还空着，量得最准
        ping();
        hooks.connect(peer, info, device?.id, device ? undefined : slot ?? (scan === secret ? "scan" : "held"));
      }
      if (!hooks.allowed(peer)) return;
      if (phone(msg)) hooks.receive(msg);
    });
  }
  let closed = false;
  const port = new Promise<number | undefined>((resolve) => {
    server.once("close", () => resolve(undefined));
    let preferred = hooks.nearPort ?? 0;
    server.on("error", (err: NodeJS.ErrnoException) => {
      if (!closed && preferred && err.code === "EADDRINUSE") {
        preferred = 0;
        server.listen(0, address);
      } else resolve(undefined);
    });
    const listening = () => {
      if (closed) return server.close();
      const addr = server.address();
      resolve(addr && typeof addr !== "string" ? addr.port : undefined);
    };
    server.listen(preferred, address, listening);
  });
  return {
    port,
    /** 从这个网址进来的才认。 */
    listen(base: string) {
      origin = base;
    },
    /** 出一张新的二维码；上一张作废。 */
    offer() {
      if (near) throw new Error("near");
      secret?.fill(0);
      secret = newSecret();
      return origin + "/#" + b64(secret);
    },
    /** 不配新手机了：二维码作废，记住的手机照样进得来。 */
    revoke() {
      secret?.fill(0);
      secret = undefined;
    },
    /** 允许了只连这一次的：它这份口令另外留着。不给 key 就是眼下这张二维码的。 */
    hold(key?: Uint8Array) {
      held?.fill(0);
      held = key ? key.slice() : secret;
      if (!key) secret = undefined;
    },
    release() {
      held?.fill(0);
      held = undefined;
    },
    close() {
      closed = true;
      origin = "";
      secret?.fill(0);
      held?.fill(0);
      secret = held = undefined;
      for (const ws of sockets.clients) if (ws.readyState === WebSocket.OPEN) ws.terminate();
      sockets.close();
      server.close();
      server.closeAllConnections();
    },
  };
}
