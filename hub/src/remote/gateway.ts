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
  send(msg: MacMsg): void;
  flush(msg: MacMsg): Promise<void>;
  jpeg(data: Buffer): void;
  end(): void;
}

export function gateway(
  dir: string,
  address: string,
  hooks: {
    nearPort?: number;
    point?(): boolean;
    /** dev：用记住的那把钥匙握的手，是哪台。 */
    connect(peer: Peer, info: Hello, dev?: string): void;
    /** 记住的手机的钥匙。不认识返回 undefined。 */
    previous?(id: string): Uint8Array | undefined;
    device?(id: string): Uint8Array | undefined;
    home?(id: string): boolean;
    allowed(peer: Peer): boolean;
    receive(msg: PhoneMsg): void;
    disconnect(peer: Peer): void;
    stop(): void;
    now(): number;
  },
) {
  /** 这张二维码的口令。没在配新手机时没有：这时只有记住的手机进得来。 */
  let secret: Uint8Array | undefined;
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
    if ((near && (req.headersDistinct.host?.length !== 1 || req.headersDistinct.origin?.length !== 1)) || hooks.now() < quiet || sockets.clients.size >= 16 || req.url !== "/p" || !origin || req.headers.origin !== origin || host !== new URL(origin).host) {
      socket.on("error", () => socket.destroy());
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(req, socket, head, accept);
  });
  let misses: number[] = [];
  const seen = new Set<string>();
  function accept(ws: WebSocket) {
    let channel: Channel | undefined;
    /** 握过手、还没收到它第一帧密文的：这时还不算连上。别人把录下的 Hello 重放一遍，到不了下一步。 */
    let pending: { info: Hello; scan?: Uint8Array; device?: { id: string; key: Uint8Array } } | undefined;
    const deadline = hooks.now() + 10000;
    const timer = setTimeout(() => ws.terminate(), 10000);
    let alive = true;
    const heartbeat = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, 15000);
    ws.on("pong", () => {
      alive = true;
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
      jpeg(data) {
        if (channel && ws.readyState === WebSocket.OPEN) ws.send(channel.seal(FRAME.jpeg, data));
      },
      end() {
        ws.close();
        const force = setTimeout(() => ws.terminate(), 500);
        ws.once("close", () => clearTimeout(force));
      },
    };
    ws.on("error", () => ws.terminate());
    ws.on("close", () => {
      clearTimeout(timer);
      clearInterval(heartbeat);
      hooks.disconnect(peer);
    });
    ws.on("message", (data: Buffer, binary) => {
      if (!origin || ws.readyState !== WebSocket.OPEN) return;
      if (!channel) {
        const now = hooks.now();
        if (now >= deadline || now < quiet || data.length > 8192) return ws.terminate();
        const raw = binary ? undefined : parse(data.toString());
        const dev = object(raw) ? raw.d : undefined;
        if (dev !== undefined && typeof dev !== "string") return ws.terminate();
        let psk = secret;
        if (dev !== undefined) {
          psk = /^[A-Za-z0-9_-]{8,24}$/.test(dev) ? hooks.device?.(dev) : undefined;
          // 不认识这台：明说，手机好把存着的钥匙丢掉，不然它会一直白连
          if (!near && !psk) { ws.send(JSON.stringify({ no: "forgotten" })); return peer.end(); }
        }
        const opened = psk && raw !== undefined && openHello(psk, "phone", raw);
        if (!psk || !opened || !hello(opened.body) || (near && (!dev || !opened.body.kind))) {
          // 主屏幕的旧配对码与新钥匙共用设备号。明说已作废，猜错仍照常计数。
          if (!near && dev && !opened && hooks.home?.(dev)) {
            ws.send(JSON.stringify({ no: "forgotten" }));
            peer.end();
          } else ws.terminate();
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
        pending = { info: opened.body, ...(dev !== undefined ? { device: { id: dev, key: psk } } : { scan: psk }) };
        return;
      }
      const frame = binary && data.length <= FRAME_MAX + 23 && channel.open(data);
      if (!frame || frame.kind !== FRAME.json || frame.body.byteLength > FRAME_MAX) return ws.terminate();
      const msg = parse(text(frame.body));
      if (pending) {
        if (!phone(msg)) return ws.terminate();
        // 等首帧期间可能已经关了配对或换了二维码。
        if (hooks.now() >= deadline || (pending.scan && pending.scan !== secret)) return peer.end();
        const { info, device } = pending;
        pending = undefined;
        clearTimeout(timer);
        // 两个 Hello 可能同时用同一个码握手，收到首帧时再确认钥匙没被换掉或过期。
        if (device) {
          const current = hooks.device?.(device.id);
          if (!current || !timingSafeEqual(current, device.key)) return peer.end();
        }
        peer.point = peer.point && msg.t === "ping" && msg.point === true;
        hooks.connect(peer, info, device?.id);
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
    close() {
      closed = true;
      origin = "";
      secret?.fill(0);
      secret = undefined;
      for (const ws of sockets.clients) if (ws.readyState === WebSocket.OPEN) ws.terminate();
      sockets.close();
      server.close();
      server.closeAllConnections();
    },
  };
}
