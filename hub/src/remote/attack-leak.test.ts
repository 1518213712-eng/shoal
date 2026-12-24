// 动手攻一遍：泄露面 + 拖垮面的硬上限（gateway.ts 的 HTTP/帧层）。
// 跑：vitest run hub/src/remote/attack-leak.test.ts
import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import WebSocket from "ws";
import { gateway } from "./gateway";
import { b64, Channel, ephemeral, openHello, sealHello, unb64, utf8 } from "../../../shared/secure";
import { FRAME } from "../../../shared/remote";
import { FRAME_MAX } from "../../../product/desk";

const ORIGIN = "https://fixed.example.com", HOST = new URL(ORIGIN).host;
const dir = fs.mkdtempSync(join(os.tmpdir(), "atk-leak-"));
fs.writeFileSync(join(dir, "index.html"), "<!doctype html><title>Shoal</title>");
fs.writeFileSync(join(dir, "phone.js"), "void 0");
fs.writeFileSync(join(dir, "phone.css"), "body{}");
fs.writeFileSync(join(dir, "sw.js"), "void 0");
const open: WebSocket[] = [];
const gates: { close(): void }[] = [];
const logs: string[] = [];
afterEach(() => { for (const w of open.splice(0)) try { w.terminate(); } catch {} for (const g of gates.splice(0)) g.close(); logs.length = 0; });

async function start(near = false) {
  const g = gateway(dir, "127.0.0.1", {
    nearPort: near ? 0 : undefined, now: () => Date.now(), point: () => false,
    connect: () => {}, device: () => undefined, previous: () => undefined, home: () => false,
    allowed: () => true, receive: () => {}, disconnect: () => {}, stop: () => {},
  });
  gates.push(g);
  const port = await g.port; g.listen(ORIGIN);
  const url = near ? undefined : g.offer();
  return { g, port, secret: url ? unb64(url.split("#")[1]!)! : undefined, url };
}

it("L1 对外响应头齐全，CSP 收紧，不缓存，无嗅探", async () => {
  const { port } = await start();
  const res = await fetch(`http://127.0.0.1:${port}/`, { headers: { Host: HOST } });
  const h = res.headers;
  expect(res.status).toBe(200);
  expect(h.get("content-security-policy")).toContain("default-src 'none'");
  expect(h.get("content-security-policy")).toContain("script-src 'self'");
  expect(h.get("cache-control")).toContain("no-store");
  expect(h.get("referrer-policy")).toBe("no-referrer");
  expect(h.get("x-frame-options")).toBe("DENY");
  expect(h.get("x-content-type-options")).toBe("nosniff");
  // 不泄露电脑名、用户名、路径、服务器软件版本
  const dump = [...h.entries()].map(([k, v]) => k + ":" + v).join("\n") + "\n" + (await res.text());
  expect(dump).not.toMatch(/trycloudflare|\/Users\/|cloudflared|express|node/i);
});

it("L2 白名单以外的路径一律 404，且带安全头", async () => {
  const { port } = await start();
  for (const p of ["/remote.json", "/secret", "/p", "/phone.ts", "/icon.png"]) {
    const res = await fetch(`http://127.0.0.1:${port}${p}`, { headers: { Host: HOST } });
    expect(res.status, p).toBe(404);
    expect(res.headers.get("x-frame-options")).toBe("DENY");
  }
});

it("L2b 原始字面量路径穿越（不经客户端规范化）→ 404：文件名只来自白名单映射", async () => {
  const { port } = await start();
  const net = await import("node:net");
  const raw = (path: string) => new Promise<string>((res, rej) => {
    const s = net.connect(port!, "127.0.0.1", () => s.write(`GET ${path} HTTP/1.1\r\nHost: ${HOST}\r\nConnection: close\r\n\r\n`));
    let buf = ""; s.setEncoding("utf8"); s.on("data", d => buf += d); s.on("end", () => res(buf)); s.on("error", rej);
  });
  // 路径只作白名单 Map 的键；非键一律 404，读的文件名来自映射而非 URL，无法穿越。
  for (const p of ["/../remote.json", "/index.html/../../etc/passwd", "/%2e%2e/index.html", "/..%2f..%2findex.html"]) {
    const r = await raw(p);
    expect(r.startsWith("HTTP/1.1 404"), p).toBe(true);
  }
});

it("L3 局域网重连入口不提供任何网页：GET / → 404", async () => {
  const { port } = await start(true);
  const res = await fetch(`http://127.0.0.1:${port}/`, { headers: { Host: HOST } });
  expect(res.status).toBe(404);
});

it("L4 二维码口令不会出现在任何对外响应里（地址栏 # 之后不发给服务器）", async () => {
  const { port, secret } = await start();
  const sfrag = b64(secret!);
  for (const p of ["/", "/index.html", "/phone.js", "/manifest.webmanifest", "/nope"]) {
    const res = await fetch(`http://127.0.0.1:${port}${p}`, { headers: { Host: HOST } });
    expect((await res.text()).includes(sfrag)).toBe(false);
  }
});

it("L5 握手后超大二进制帧（> FRAME_MAX+23）直接 terminate，不解压不缓冲", async () => {
  const { port, secret } = await start();
  const mine = ephemeral();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/p`, { origin: ORIGIN, headers: { Host: HOST } });
  open.push(ws);
  let channel: Channel | undefined;
  const closed = new Promise<boolean>(res => ws.on("close", () => res(true)));
  ws.on("message", (d: Buffer, bin) => {
    if (!bin) { const o = openHello(secret!, "mac", JSON.parse(d.toString()))!; channel = new Channel("phone", secret!, mine, o.key);
      ws.send(channel.seal(FRAME.json, utf8(JSON.stringify({ t: "ping", at: 1 })))); }
  });
  await once(ws, "open");
  ws.send(JSON.stringify(sealHello(secret!, "phone", mine, { name: "x" })));
  await new Promise(r => setTimeout(r, 200));
  // 送一帧超过 FRAME_MAX+23 的二进制（内容无需合法，长度触发上限）
  ws.send(randomBytes(FRAME_MAX + 23 + 10));
  const done = await Promise.race([closed, new Promise<boolean>(r => setTimeout(() => r(false), 1500))]);
  expect(done).toBe(true);
});

it("L6 不启用 permessage-deflate（无解压炸弹面）", async () => {
  const { port } = await start();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/p`, { origin: ORIGIN, headers: { Host: HOST }, perMessageDeflate: true });
  open.push(ws);
  await once(ws, "open");
  // ws 客户端请求压缩，但服务端 perMessageDeflate:false，不会协商开启
  expect((ws as any).extensions).toBe("");
});
