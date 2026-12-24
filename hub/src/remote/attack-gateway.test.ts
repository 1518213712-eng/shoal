// 动手攻一遍：谁能连进来（hub/src/remote/gateway.ts + validate.ts）。
// 用真的加密和协议代码起一个隔离网关，随机端口，只听 127.0.0.1，外部程序全不涉及。
// 跑：vitest run hub/src/remote/attack-gateway.test.ts
import { afterEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import WebSocket from "ws";
import { gateway, type Peer } from "./gateway";
import { b64, Channel, ephemeral, openHello, sealHello, text, unb64, utf8 } from "../../../shared/secure";
import { FRAME } from "../../../shared/remote";

const ORIGIN = "https://fixed.example.com";
const HOST = new URL(ORIGIN).host;
const dir = fs.mkdtempSync(join(os.tmpdir(), "atk-gw-"));
const open: WebSocket[] = [];
const gates: { close(): void }[] = [];
afterEach(() => { for (const w of open.splice(0)) try { w.terminate(); } catch {} for (const g of gates.splice(0)) g.close(); });

interface Spy { connects: { info: any; dev?: string }[]; received: any[]; stopped: number; }
async function start(opts: { near?: boolean; devices?: Record<string, Uint8Array>; allowed?: boolean } = {}) {
  const spy: Spy = { connects: [], received: [], stopped: 0 };
  const g = gateway(dir, "127.0.0.1", {
    nearPort: opts.near ? 0 : undefined,
    now: () => Date.now(),
    point: () => false,
    connect: (_peer: Peer, info, dev) => spy.connects.push({ info, dev }),
    device: id => opts.devices?.[id],
    previous: id => opts.devices?.[id],
    home: () => false,
    allowed: () => opts.allowed ?? true,
    receive: msg => spy.received.push(msg),
    disconnect: () => {},
    stop: () => { spy.stopped++; },
  });
  gates.push(g);
  const port = await g.port;
  if (!port) throw new Error("no port");
  const base = `ws://127.0.0.1:${port}`;
  g.listen(ORIGIN);
  const url = opts.near ? undefined : g.offer();
  const secret = url ? unb64(url.split("#")[1]!)! : undefined;
  return { g, base, secret, spy, port };
}

/** 一个走真协议的假手机。使用自己内部的临时钥匙 mine，保证首帧能被网关解开。 */
async function dial(base: string, o: { psk: Uint8Array; id?: string; body?: any; origin?: string; host?: string; first?: any; was?: string; previousKey?: Uint8Array }) {
  const headers: Record<string, string> = { Host: o.host ?? HOST };
  const ws = new WebSocket(base + "/p", { origin: o.origin ?? ORIGIN, headers });
  open.push(ws);
  const events: any[] = [];
  const mine = ephemeral();
  let channel: Channel | undefined;
  const got = new Promise<void>(res => {
    ws.on("message", (data: Buffer, binary) => {
      if (!binary) {
        const j = JSON.parse(data.toString());
        if (j && (j.no || j.v === undefined)) { events.push(j); res(); return; }
        const opened = openHello(o.psk, "mac", j);
        if (!opened) { events.push({ undecryptable: true }); res(); return; }
        channel = new Channel("phone", o.psk, mine, opened.key);
        events.push({ macHello: true });
        res();
        return;
      }
      if (channel) { const f = channel.open(data); if (f) events.push(JSON.parse(text(f.body))); }
    });
  });
  const errored = new Promise<string>(res => { ws.on("unexpected-response", () => res("4xx")); ws.on("error", () => res("error")); ws.on("close", () => res("close")); });
  const opened = await Promise.race([once(ws, "open").then(() => "open"), errored]);
  if (opened !== "open") return { ws, events, opened, send: () => {} };
  const body = { ...(o.body ?? { name: "iPhone" }), ...(o.was ? { was: o.was } : {}) };
  const hello: any = o.body === null ? {} : sealHello(o.psk, "phone", mine, body);
  // previous 必须用本次握手的同一把临时钥匙封，证明的公钥才会等于 opened.key
  if (o.was && o.previousKey) hello.previous = sealHello(o.previousKey, "phone", mine, o.was);
  ws.send(JSON.stringify(o.id !== undefined ? { ...hello, d: o.id } : hello));
  // 给网关回信一点时间
  await Promise.race([got, new Promise(r => setTimeout(r, 400))]);
  const send = (m: object) => channel && ws.send(channel.seal(FRAME.json, utf8(JSON.stringify(m))));
  if (o.first !== undefined && channel) { send(o.first); await new Promise(r => setTimeout(r, 150)); }
  return { ws, events, opened, send, channel: () => channel };
}

it("G1 别的来源的网页（Origin 伪造）→ 升级被 404 挡下", async () => {
  const { base, secret } = await start();
  const r = await dial(base, { psk: secret!, origin: "https://evil.example.com" });
  expect(r.opened).not.toBe("open");
});

it("G2 Host 伪造（Origin 对但 Host 不符）→ 挡下", async () => {
  const { base, secret } = await start();
  const r = await dial(base, { psk: secret!, host: "evil.example.com" });
  expect(r.opened).not.toBe("open");
});

it("G3 非 /p 路径、缺 Origin → 挡下", async () => {
  const { port } = await start();
  const w1 = new WebSocket(`ws://127.0.0.1:${port}/x`, { origin: ORIGIN, headers: { Host: HOST } });
  open.push(w1);
  const r1 = await Promise.race([once(w1, "open").then(() => "open"), new Promise(res => w1.on("error", () => res("err")))]);
  expect(r1).not.toBe("open");
  const w2 = new WebSocket(`ws://127.0.0.1:${port}/p`, { headers: { Host: HOST } }); // 无 Origin
  open.push(w2);
  const r2 = await Promise.race([once(w2, "open").then(() => "open"), new Promise(res => w2.on("error", () => res("err")))]);
  expect(r2).not.toBe("open");
});

it("G4 正确口令握手 + 首帧 ping → connect 触发", async () => {
  const { base, secret, spy } = await start();
  await dial(base, { psk: secret!, first: { t: "ping", at: Date.now() } });
  expect(spy.connects).toHaveLength(1);
  expect(spy.connects[0].dev).toBeUndefined();
});

it("G5 重放整段 Hello（同一临时公钥）→ seen 命中，connect 不再触发", async () => {
  const { base, secret, spy } = await start();
  const mine = ephemeral();
  const hello = JSON.stringify(sealHello(secret!, "phone", mine, { name: "iPhone" }));
  // 第一次
  const a = new WebSocket(base + "/p", { origin: ORIGIN, headers: { Host: HOST } }); open.push(a);
  await once(a, "open"); a.send(hello); await new Promise(r => setTimeout(r, 200));
  // 用同一段 Hello 重放
  const b = new WebSocket(base + "/p", { origin: ORIGIN, headers: { Host: HOST } }); open.push(b);
  const events: any[] = [];
  b.on("message", (d: Buffer, bin) => { if (bin) events.push("enc"); });
  await once(b, "open"); b.send(hello); await new Promise(r => setTimeout(r, 200));
  // 两条都只是握手、都没发首帧 → connect 一次都不该有
  expect(spy.connects).toHaveLength(0);
  // 重放那条收到了（加密的）used 提示并被关
  expect([WebSocket.CLOSING, WebSocket.CLOSED]).toContain(b.readyState);
});

it("G6 过期/作废的口令：revoke 后旧口令握手解不开", async () => {
  const { base, secret, g, spy } = await start();
  g.revoke();
  const r = await dial(base, { psk: secret!, first: { t: "ping", at: 1 } });
  expect(spy.connects).toHaveLength(0);
  expect(r.events.some(e => e.macHello)).toBe(false);
});

it("G7 换二维码后用旧口令握手 → 首帧时发现 secret 变了，连不上", async () => {
  const { base, secret, g, spy } = await start();
  // 先握手拿到信道，但在发首帧前换码
  const r = await dial(base, { psk: secret!, body: { name: "iPhone" } });
  expect(r.events.some(e => e.macHello)).toBe(true);
  g.offer(); // 新码，旧 scan !== secret
  r.send({ t: "ping", at: 1 });
  await new Promise(res => setTimeout(res, 150));
  expect(spy.connects).toHaveLength(0);
});

it("G8 猜口令：同一分钟 21 次解不开 → quiet 生效、stop 被调用、之后合法设备也被挡", async () => {
  const key = randomBytes(32);
  const { base, spy } = await start({ devices: { aaaaaaaaaaa: key } });
  for (let i = 0; i < 21; i++) {
    const w = new WebSocket(base + "/p", { origin: ORIGIN, headers: { Host: HOST } }); open.push(w);
    try { await once(w, "open"); w.send(JSON.stringify(sealHello(randomBytes(16), "phone", ephemeral(), { name: "x" }))); } catch {}
    await new Promise(r => setTimeout(r, 10));
  }
  await vi.waitFor(() => expect(spy.stopped).toBeGreaterThan(0), { timeout: 2000, interval: 20 });
  // quiet 期间，持有正确钥匙的设备也连不上（可用性影响）
  const r = await dial(base, { psk: unb64(b64(key))!, id: "aaaaaaaaaaa", first: { t: "ping", at: 1 } });
  expect(r.opened).not.toBe("open");
});

it("G9 拿 A 设备编号配错钥匙 → openHello 失败，connect 不触发", async () => {
  const keyA = randomBytes(32);
  const { base, spy } = await start({ devices: { aaaaaaaaaaa: keyA } });
  await dial(base, { psk: randomBytes(16), id: "aaaaaaaaaaa", first: { t: "ping", at: 1 } });
  expect(spy.connects).toHaveLength(0);
});

it("G10 不认识的设备号（无口令）→ 明文 forgotten，不泄露电脑信息", async () => {
  const { base } = await start();
  const r = await dial(base, { psk: randomBytes(16), id: "zzzzzzzzzzz", body: { name: "x" } });
  expect(r.events.some(e => e.no === "forgotten")).toBe(true);
});

it("G11 局域网入口：不带 kind 的握手被拒（网页不得走重连入口）", async () => {
  const key = randomBytes(32);
  const near = await start({ near: true, devices: { aaaaaaaaaaa: key } });
  await dial(near.base, { psk: key, id: "aaaaaaaaaaa", body: { name: "x" }, first: { t: "ping", at: 1 } });
  expect(near.spy.connects).toHaveLength(0);
  // 带 kind 的原生客户端可以
  await dial(near.base, { psk: key, id: "aaaaaaaaaaa", body: { name: "x", kind: "app" }, first: { t: "ping", at: 1 } });
  await new Promise(r => setTimeout(r, 100));
  expect(near.spy.connects).toHaveLength(1);
  expect(near.spy.connects[0].info.kind).toBe("app");
});

it("G12 单凭设备号不能移除别人的记录：was 没有有效 previous 证明就被剥掉", async () => {
  const keyVictim = randomBytes(32);
  const { base, secret, spy } = await start({ devices: { victimdevice: keyVictim } });
  // 攻击者用二维码口令握手，谎称要替换 victim 的记录，但不持有 victim 的钥匙
  await dial(base, { psk: secret!, body: { name: "x" }, was: "victimdevice", previousKey: randomBytes(32), first: { t: "ping", at: 1 } });
  await new Promise(r => setTimeout(r, 120));
  expect(spy.connects).toHaveLength(1);
  // was 被剥掉：上层据此才不会删 victim
  expect(spy.connects[0].info.was).toBeUndefined();
});

it("G12b 持真钥匙 + 本次临时钥匙封证明 → was 保留（正对照）", async () => {
  const keyVictim = randomBytes(32);
  const { base, secret, spy } = await start({ devices: { victimdevice: keyVictim } });
  await dial(base, { psk: secret!, body: { name: "x" }, was: "victimdevice", previousKey: keyVictim, first: { t: "ping", at: 1 } });
  await new Promise(r => setTimeout(r, 120));
  expect(spy.connects).toHaveLength(1);
  expect(spy.connects[0].info.was).toBe("victimdevice");
});

it("G13 握手前超过 8KB → 被 maxPayload 关掉", async () => {
  const { base } = await start();
  const w = new WebSocket(base + "/p", { origin: ORIGIN, headers: { Host: HOST } }); open.push(w);
  await once(w, "open");
  const closed = new Promise<number>(res => w.on("close", code => res(code)));
  w.send("x".repeat(9000));
  const code = await Promise.race([closed, new Promise<number>(r => setTimeout(() => r(-1), 1000))]);
  expect(code).not.toBe(-1);
});

it("G14 顶格并发连接：第 17 条升级被拒", async () => {
  const { base, port } = await start();
  for (let i = 0; i < 16; i++) { const w = new WebSocket(base + "/p", { origin: ORIGIN, headers: { Host: HOST } }); open.push(w); await once(w, "open"); }
  const w17 = new WebSocket(`ws://127.0.0.1:${port}/p`, { origin: ORIGIN, headers: { Host: HOST } }); open.push(w17);
  const r = await Promise.race([once(w17, "open").then(() => "open"), new Promise(res => w17.on("error", () => res("err")))]);
  expect(r).not.toBe("open");
});

it("G15 首帧形状校验：多余字段的首帧 → terminate，connect 不触发", async () => {
  const { base, secret, spy } = await start();
  const r = await dial(base, { psk: secret!, first: { t: "ping", at: 1, junk: 1 } });
  await new Promise(res => setTimeout(res, 150));
  expect(spy.connects).toHaveLength(0);
  expect([WebSocket.CLOSING, WebSocket.CLOSED]).toContain(r.ws.readyState);
});

it("G15b 握手后非法形状被 phone() 丢弃，不转发给 receive（不终止，符合设计）", async () => {
  const { base, secret, spy } = await start();
  const r = await dial(base, { psk: secret!, first: { t: "ping", at: 1 } });
  expect(spy.connects).toHaveLength(1);
  const before = spy.received.length;
  r.send({ t: "ping", at: 2, junk: 1 });      // only() 拒绝
  r.send({ t: "call", n: 1, do: "x".repeat(200), arg: {} }); // do 超 64
  await new Promise(res => setTimeout(res, 120));
  expect(spy.received.length).toBe(before);     // 没有任何非法消息抵达 receive
});
