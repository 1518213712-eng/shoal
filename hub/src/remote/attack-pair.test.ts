// 动手攻一遍：配对码（product/pair.ts、pair.ts、gateway.ts）。真的 Remote 和网关，假的隧道和局域网，只听 127.0.0.1。
// 跑：vitest run hub/src/remote/attack-pair.test.ts
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import WebSocket from "ws";
import { commit, half, settle, type Half, type PairDown } from "../../../product/pair";
import { b64, Channel, ephemeral, openHello, sealHello, text, unb64, utf8, type Ephemeral } from "../../../shared/secure";
import { FRAME } from "../../../shared/remote";
import { gateway } from "./gateway";
import { Remote } from "./remote";

const HOST = "shark.example.com", LAN = "192.168.72.3";
let dir: string, remote: Remote, now: number, port = 0;
const sockets: WebSocket[] = [], logs: string[] = [], secrets: string[] = [];
const until = (ok: () => boolean) => vi.waitFor(() => expect(ok()).toBe(true), { timeout: 8000, interval: 5 });
const known = [{ id: "devaaaaaaaa", name: "Known", added: 1, kind: "app", key: b64(randomBytes(32)) }];

beforeEach(async () => {
  dir = fs.mkdtempSync(join(os.tmpdir(), "atk-pair-"));
  now = Date.now();
  logs.length = secrets.length = 0;
  const cf = join(dir, "cf");
  fs.writeFileSync(cf, `#!/bin/sh
case "$5" in
  --url) echo "$6" > "${dir}/temp"; echo https://test.trycloudflare.com;;
  *) echo "$9" > "${dir}/base"; echo "Registered tunnel connection";;
esac
exec sleep 60
`, { mode: 0o755 });
  fs.writeFileSync(join(dir, "remote.json"), JSON.stringify({ always: true, devices: known,
    fixed: { host: HOST, tunnel: "11111111-2222-3333-4444-555555555555", cred: join(dir, "cred.json") } }));
  remote = new Remote({
    phoneDir: dir, helper: "", lang: () => "zh", log: s => logs.push(s), dir, home: dir, now: () => now, cloudflared: () => cf, reach: async () => true,
    addresses: () => [LAN], network: async () => ({ address: LAN, mac: "02:00:00:00:00:01" }),
    listen: (d, _address, hooks) => gateway(d, "127.0.0.1", hooks), register: (_id, p) => { port = p; return () => {}; },
  });
  remote.boot();
  await until(() => remote.state().stage === "standby");
});
afterEach(async () => {
  // 每条都查：码、口令不进状态和日志，也不落盘
  const said = JSON.stringify(remote.state()) + logs.join("") + fs.readFileSync(join(dir, "remote.json"), "utf8");
  for (const s of secrets) expect(said.includes(s)).toBe(false);
  for (const w of sockets.splice(0)) w.terminate();
  await remote.shutdown();
  fs.rmSync(dir, { recursive: true, force: true });
});

const read = (s: string) => fs.readFileSync(join(dir, s), "utf8").trim();
type Door = { url: string; origin: string };
const fixed = (): Door => ({ url: read("base"), origin: "https://" + HOST });
const near = (): Door => ({ url: "http://127.0.0.1:" + port, origin: `http://${LAN}:${port}` });

/** 一条套接字，每一步都能单独做、做错。 */
async function dial(door: Door = fixed(), name = "iPhone") {
  const ws = new WebSocket(door.url + "/p", { origin: door.origin, headers: { Host: new URL(door.origin).host } });
  sockets.push(ws);
  const plain: (PairDown & { v?: number; e?: string; n?: string; no?: string })[] = [], msgs: any[] = [];
  let channel: Channel | undefined, open: { key: Uint8Array; mine: Ephemeral } | undefined;
  ws.on("message", (data: Buffer, binary) => {
    if (binary) return void msgs.push(JSON.parse(text(channel!.open(data)!.body)));
    const raw = JSON.parse(data.toString());
    if (raw.v !== 1) return void plain.push(raw);
    const mac = open && openHello(open.key, "mac", raw);
    if (!mac) return;
    channel = new Channel("phone", open!.key, open!.mine, mac.key);
    send({ t: "ping", at: 1 });
  });
  ws.on("error", () => {});
  await once(ws, "open");
  const send = (m: object) => ws.send(channel!.seal(FRAME.json, utf8(JSON.stringify(m))));
  const say = (m: object) => ws.send(JSON.stringify(m));
  const p = {
    ws, plain, msgs, send, say, me: half(),
    closed: () => until(() => ws.readyState === WebSocket.CLOSED),
    ok: () => msgs.find(m => m.t === "ok"),
    raw: (h: Half) => ({ pair: 1, e: b64(h.e.publicKey), n: b64(h.n) }),
    commit: async () => { say({ pair: 1, c: commit(p.me.e.publicKey, p.me.n) }); await until(() => plain.length > 0); return plain[0]!; },
    /** 走到显示码。 */
    show: async () => {
      const mac = await p.commit();
      const count = remote.state().codes ?? 0;
      say(p.raw(p.me));
      await until(() => remote.state().codes === count + 1);
      const made = settle("phone", p.me, { e: unb64(mac.e!)!, n: unb64(mac.n!)! });
      secrets.push(b64(made.key));
      return made;
    },
    hello: (key: Uint8Array, body: object = {}, extra: object = {}) => {
      open = { key, mine: ephemeral() };
      const h = { ...sealHello(key, "phone", open.mine, { name, ...body }), ...extra };
      say(h);
      return h;
    },
  };
  return p;
}
const wrong = (code: string) => code === "000000" ? "000001" : "000000";
const back = (door: Door, key: string, id?: string, body: object = {}) => dial(door).then(p => { p.hello(unb64(key)!, body, id ? { d: id } : {}); return p; });
async function refused(p: Awaited<ReturnType<typeof dial>>) {
  await p.closed();
  expect(p.ok()).toBeUndefined();
  expect(p.msgs).toEqual([]);
}
/** 从头走通。 */
async function pair(door = fixed(), body: object = {}, name?: string) {
  const p = await dial(door, name), { code, key } = await p.show();
  const done = remote.pair(code.slice(0, 3) + " " + code.slice(3));
  await until(() => p.plain.some(m => "ok" in m));
  p.hello(key, body);
  await until(() => !!p.ok());
  return { p, key, done: await done };
}

it("C1 固定地址：输对直接连上、记住，不出「允许」；下次用钥匙回来", async () => {
  const { p, done } = await pair();
  expect(done).toEqual({ name: "iPhone" });
  expect(p.msgs.some(m => m.t === "wait")).toBe(false);
  expect(remote.state()).toMatchObject({ stage: "live", via: "fixed", phone: { name: "iPhone" } });
  expect(remote.state().codes).toBeUndefined();
  const { keep, home } = p.ok();
  expect(home).toBe(true);
  secrets.length = 0;
  p.send({ t: "ping", at: 7 });
  await until(() => p.msgs.some(m => m.t === "pong" && m.at === 7));
  p.ws.close();
  await until(() => remote.state().stage === "standby");
  const again = await back(fixed(), keep.key, keep.id);
  await until(() => !!again.ok());
  expect(again.ok().keep).toBeUndefined();
});

it("C2 临时网址：只连这一次，断线凭口令和 token 回来；光有口令不行", async () => {
  await remote.start("tunnel");
  const door = { url: read("temp"), origin: "https://test.trycloudflare.com" };
  const { p, key } = await pair(door);
  expect(p.ok().keep).toBeUndefined();
  expect(remote.state().url).toBeUndefined();
  p.ws.terminate();
  await until(() => remote.state().stage === "ready");
  const thief = await back(door, b64(key));
  await until(() => thief.msgs.some(m => m.t === "no" && m.why === "used"));
  const again = await back(door, b64(key), undefined, { token: p.ok().token });
  await until(() => !!again.ok());
});

it("C3 正有别的设备连着：新配的接手，原来那台收 moved；在后台等提醒的那台悄悄断开", async () => {
  const old = await back(fixed(), known[0]!.key, known[0]!.id);
  await until(() => !!old.ok());
  const { p } = await pair();
  await old.closed();
  expect(old.msgs.filter(m => m.t === "no")).toEqual([{ t: "no", why: "moved" }]);
  p.send({ t: "rest", tell: true });
  await until(() => !!remote.state().phone?.idle);
  const next = await pair(fixed(), {}, "iPad");
  await p.closed();
  expect(p.msgs.some(m => m.t === "no")).toBe(false);
  expect(next.done).toEqual({ name: "iPad" });
});

it("C4 同一个 Wi‑Fi 的门只收 App 和 Mac，网页就算码输对了也进不来", async () => {
  await remote.setNear(true);
  await until(() => !!remote.state().near?.open);
  const web = await dial(near()), a = await web.show();
  const typed = remote.pair(a.code);
  await until(() => web.plain.some(m => "ok" in m));
  web.hello(a.key);
  await refused(web);
  expect(await typed).toEqual({ no: "none" });
  const { p } = await pair(near(), { kind: "mac" }, "MacBook");
  expect(remote.state()).toMatchObject({ via: "lan", phone: { name: "MacBook", kind: "mac" } });
  const { keep } = p.ok();
  secrets.length = 0;
  p.ws.close();
  await until(() => !remote.connected);
  const again = await back(near(), keep.key, keep.id, { kind: "mac" });
  await until(() => !!again.ok());
  // 出着局域网二维码的那扇门也一样
  await remote.start("lan");
  const url = new URL(remote.state().url!), door = { url: "http://127.0.0.1:" + url.port, origin: url.origin };
  const page = await dial(door), b = await page.show();
  void remote.pair(b.code);
  await until(() => page.plain.some(m => "ok" in m));
  page.hello(b.key);
  await refused(page);
});

it("X1 中间的人换掉公钥：两边的码对不上，输手机上的码谁也连不上", async () => {
  // 手机 ⇄ 坏人 ⇄ 电脑：坏人两头各用自己的一半
  const evil = await dial();
  const mac = await evil.commit(), forged = half(), phone = half();
  evil.say(evil.raw(evil.me));
  await until(() => remote.state().codes === 1);
  const shown = settle("phone", phone, { e: forged.e.publicKey, n: forged.n });
  const theirs = settle("phone", evil.me, { e: unb64(mac.e!)!, n: unb64(mac.n!)! });
  expect(await remote.pair(shown.code === theirs.code ? wrong(theirs.code) : shown.code)).toEqual({ no: "none" });
  evil.hello(theirs.key);
  await refused(evil);
  // 只换电脑那一半的公钥、别的照传：电脑上输对了，手机拿到的口令也对不上
  const p = await dial(), { code } = await p.show();
  const done = remote.pair(code);
  await until(() => p.plain.some(m => "ok" in m));
  p.hello(settle("phone", p.me, { e: forged.e.publicKey, n: unb64(p.plain[0]!.n!)! }).key);
  await refused(p);
  expect(await done).toEqual({ no: "none" });
});

it("X2 重放：录下整段再放一遍，码和口令都变了", async () => {
  const { p: a, key } = await pair();
  const hello = sealHello(key, "phone", ephemeral(), { name: "iPhone" });
  a.ws.close();
  await until(() => remote.state().stage === "standby");
  const b = await dial();
  b.me = a.me;
  const { code, key: fresh } = await b.show();
  expect(b64(fresh)).not.toBe(b64(key));
  const done = remote.pair(code);
  await until(() => b.plain.some(m => "ok" in m));
  b.say(hello);
  await refused(b);
  expect(await done).toEqual({ no: "none" });
  // 不走前几步，直接拿旧口令握手
  await refused(await back(fixed(), b64(key)));
});

it("X3 承诺对不上、抢在承诺前亮出、亮两遍、承诺交两遍、夹带字段：都直接断开", async () => {
  const swap = await dial();
  await swap.commit();
  swap.say(swap.raw(half()));
  await refused(swap);
  const early = await dial();
  early.say(early.raw(early.me));
  await refused(early);
  expect(early.plain).toEqual([]);
  const twice = await dial();
  await twice.show();
  twice.say(twice.raw(twice.me));
  await refused(twice);
  const again = await dial();
  await again.commit();
  again.say({ pair: 1, c: commit(again.me.e.publicKey, again.me.n) });
  await refused(again);
  for (const bad of [{ pair: 2, c: "A".repeat(43) }, { pair: 1, c: "short" }, { pair: 1, c: "A".repeat(43), x: 1 }, { pair: 1 }]) {
    const p = await dial();
    p.say(bad);
    await refused(p);
    expect(p.plain).toEqual([]);
  }
  await until(() => !remote.state().codes);
});

it("X4 电脑上还没输、输错了：拿着正确的口令也握不了手；中途改口说自己是记住的设备也不行", async () => {
  const p = await dial(), { code, key } = await p.show();
  expect(await remote.pair(wrong(code))).toEqual({ no: "none" });
  expect(p.ws.readyState).toBe(WebSocket.OPEN);
  p.hello(key);
  await refused(p);
  expect(await remote.pair(code)).toEqual({ no: "none" });
  const q = await dial();
  await q.show();
  q.hello(unb64(known[0]!.key)!, {}, { d: known[0]!.id });
  await refused(q);
});

it("X5 过期以后再来：码作废，那条连接也断了", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const p = await dial(), { code, key } = await p.show();
    now += 5 * 60_000;
    // 计时器还没跑到，也不能作数
    expect(await remote.pair(code)).toEqual({ no: "none" });
    p.hello(key);
    await refused(p);
    const q = await dial();
    await q.show();
    vi.advanceTimersByTime(5 * 60_000);
    await until(() => q.plain.some(m => m.no === "expired"));
  } finally { vi.useRealTimers(); }
});

it("X6 输对以后换人接着握手：口令只认显示码的那一条连接", async () => {
  const p = await dial(), { code, key } = await p.show();
  const done = remote.pair(code);
  await until(() => p.plain.some(m => "ok" in m));
  // 就算口令漏给了别人
  await refused(await back(fixed(), b64(key)));
  const other = await dial();
  await other.show();
  other.hello(key);
  await refused(other);
  // 同一个码也不能再输一次
  expect(await remote.pair(code)).toEqual({ no: "none" });
  p.ws.terminate();
  expect(await done).toEqual({ no: "none" });
  expect(remote.connected).toBe(false);
  expect(remote.state().devices).toHaveLength(1);
});

it("X7 占满名额也挡不住记住的设备；第四台回 busy，多出来的不断地来也一样", async () => {
  const three = [];
  for (let i = 0; i < 3; i++) { const p = await dial(); await p.show(); three.push(p); }
  expect(remote.state().codes).toBe(3);
  const fourth = await dial();
  expect(await fourth.commit()).toEqual({ pair: 1, no: "busy" });
  await fourth.closed();
  // 等着的三条不算在 16 条里面：另外 15 条不说话的占着，记住的设备还进得来
  for (let i = 0; i < 15; i++) await dial();
  const mine = await back(fixed(), known[0]!.key, known[0]!.id);
  await until(() => !!mine.ok());
  expect(three.every(p => p.ws.readyState === WebSocket.OPEN)).toBe(true);
});

it("X8 拿配对的套接字乱握手，不会把门弄关", async () => {
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 9; i++) {
      const p = await dial();
      await p.commit();
      p.hello(randomBytes(32));
      await p.closed();
    }
    now += 61_000 / 3;
  }
  const mine = await back(fixed(), known[0]!.key, known[0]!.id);
  await until(() => !!mine.ok());
});

it("X9 门没开就说没开", async () => {
  remote.setAlways(false);
  await until(() => remote.state().stage === "off");
  expect(await remote.pair("123456")).toEqual({ no: "off" });
});
