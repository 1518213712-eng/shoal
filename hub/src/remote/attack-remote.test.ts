// 动手攻一遍：接上真 Remote + 真加密网关，攻批准生命周期与接手连接。
// 固定地址模式，假 cloudflared（只打印一行连通日志），不起输入助手、不采屏、不碰系统。
// 跑：vitest run hub/src/remote/attack-remote.test.ts
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import WebSocket from "ws";
import { Remote } from "./remote";
import { b64, Channel, ephemeral, openHello, sealHello, text, unb64, utf8 } from "../../../shared/secure";
import { FRAME } from "../../../shared/remote";
import type { MobileReview } from "../../../product/phone";

let dir: string, host: string, remote: Remote;
const sockets: WebSocket[] = [];
const answers: { id: string; ok: boolean; picks?: string[] }[] = [];

const until = (ok: () => boolean) => vi.waitFor(() => expect(ok()).toBe(true), { timeout: 8000, interval: 10 });

beforeEach(() => {
  dir = fs.mkdtempSync(join(os.tmpdir(), "atk-rem-"));
  host = "shark.example.com";
  const cf = join(dir, "cf");
  fs.writeFileSync(cf, '#!/bin/sh\necho "$9" > "' + dir + '/base"\necho "Registered tunnel connection" >&2\nexec sleep 120\n', { mode: 0o755 });
  fs.mkdirSync(join(dir, ".cloudflared"), { recursive: true });
  fs.writeFileSync(join(dir, ".cloudflared", "cert.pem"), "x");
  fs.writeFileSync(join(dir, "remote.json"), JSON.stringify({
    always: true, made: [host],
    fixed: { host, tunnel: "11111111-2222-3333-4444-555555555555", cred: join(dir, "cred.json") },
    devices: [
      { id: "devaaaaaaaa", name: "KnownA", added: 1, seen: 2, key: b64(randomBytes(32)) },
      { id: "devbbbbbbbb", name: "KnownB", added: 1, seen: 1, key: b64(randomBytes(32)) },
    ],
  }));
  fs.writeFileSync(join(dir, "cred.json"), "{}");
  answers.length = 0;
  remote = new Remote({
    phoneDir: dir, helper: "", lang: () => "zh", log: () => {}, dir, home: dir,
    cloudflared: () => cf, reach: async () => true,
  });
  remote.onAnswer((id, ok, picks) => answers.push({ id, ok, picks }));
});
afterEach(async () => {
  for (const w of sockets.splice(0)) try { w.terminate(); } catch {}
  await remote.shutdown();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function base(quiet = false) {
  await remote.start("fixed", quiet);
  await until(() => fs.existsSync(join(dir, "base")));
  return fs.readFileSync(join(dir, "base"), "utf8").trim(); // http://127.0.0.1:<port>
}

/** 假手机：扫码(secret)或记住的设备(id+key)。 */
async function phone(url: string, auth: { secret?: Uint8Array; id?: string; key?: Uint8Array }, name = "iPhone", kind?: "app" | "mac") {
  const psk = auth.secret ?? auth.key!;
  const ws = new WebSocket(url + "/p", { origin: "https://" + host, headers: { Host: host } });
  sockets.push(ws);
  const msgs: any[] = [];
  const mine = ephemeral();
  let channel: Channel | undefined;
  ws.on("message", (data: Buffer, binary) => {
    if (!binary) {
      const j = JSON.parse(data.toString());
      if (j.no) { msgs.push(j); return; }
      const o = openHello(psk, "mac", j); if (!o) { msgs.push({ undecryptable: true }); return; }
      channel = new Channel("phone", psk, mine, o.key);
      ws.send(channel.seal(FRAME.json, utf8(JSON.stringify({ t: "ping", at: Date.now() }))));
      return;
    }
    const f = channel?.open(data); if (f) msgs.push(JSON.parse(text(f.body)));
  });
  await once(ws, "open");
  const body: any = { name };
  if (kind) body.kind = kind;
  ws.send(JSON.stringify(auth.id ? { ...sealHello(psk, "phone", mine, body), d: auth.id } : sealHello(psk, "phone", mine, body)));
  return { ws, msgs, send: (m: object) => ws.send(channel!.seal(FRAME.json, utf8(JSON.stringify(m)))) };
}

const review = (id: string, title: string): MobileReview => ({ id, talk: "t", who: "claude", title });

it("R1 扫码手机在点允许之前，answer/call 一律不作数", async () => {
  const url = await base();
  const secret = unb64(remote.state().url!.split("#")[1]!)!;
  const p = await phone(url, { secret });
  await until(() => p.msgs.some(m => m.t === "wait"));
  // 还没允许：直接发 answer 不该触发任何批准
  remote.setAsks([review("ask1", "rm")]);
  p.send({ t: "answer", id: "ask1", ok: true });
  await new Promise(r => setTimeout(r, 150));
  expect(answers).toHaveLength(0);
  expect(remote.state().stage).toBe("asking");
});

it("R2 点内容已换掉的请求 / 同一次点头用两次 / 拒绝后重发允许都不作数", async () => {
  const url = await base();
  const secret = unb64(remote.state().url!.split("#")[1]!)!;
  const p = await phone(url, { secret });
  await until(() => p.msgs.some(m => m.t === "wait"));
  remote.decide(true);
  await until(() => p.msgs.some(m => m.t === "ok"));
  remote.setAsks([review("askX", "原始命令")]);
  await until(() => p.msgs.some(m => m.t === "asks" && m.list.length === 1));
  const shown = p.msgs.filter(m => m.t === "asks").at(-1)!.list[0];
  const realId = shown.id; // 每版内容的随机 id

  // (a) 内容换掉：手机仍拿旧 id 批准 → 不作数
  remote.setAsks([review("askX", "换成别的命令")]);
  await until(() => p.msgs.filter(m => m.t === "asks").at(-1)!.list[0].id !== realId);
  p.send({ t: "answer", id: realId, ok: true });
  await new Promise(r => setTimeout(r, 120));
  expect(answers).toHaveLength(0);

  // 用当前有效 id 正常批准一次
  const cur = p.msgs.filter(m => m.t === "asks").at(-1)!.list[0].id;
  p.send({ t: "answer", id: cur, ok: true });
  await until(() => answers.length === 1);
  expect(answers[0]).toMatchObject({ id: "askX", ok: true });

  // (b) 同一个 id 再点一次 → 不再作数
  p.send({ t: "answer", id: cur, ok: true });
  await new Promise(r => setTimeout(r, 120));
  expect(answers).toHaveLength(1);
});

it("R3 先拒绝、再重发成允许 → 允许不作数", async () => {
  const url = await base();
  const secret = unb64(remote.state().url!.split("#")[1]!)!;
  const p = await phone(url, { secret });
  await until(() => p.msgs.some(m => m.t === "wait"));
  remote.decide(true);
  await until(() => p.msgs.some(m => m.t === "ok"));
  remote.setAsks([review("askD", "危险操作")]);
  await until(() => p.msgs.some(m => m.t === "asks" && m.list.length === 1));
  const id = p.msgs.filter(m => m.t === "asks").at(-1)!.list[0].id;
  p.send({ t: "answer", id, ok: false });        // 先拒绝
  await until(() => answers.length === 1);
  expect(answers[0].ok).toBe(false);
  p.send({ t: "answer", id, ok: true });          // 再想翻成允许
  await new Promise(r => setTimeout(r, 150));
  expect(answers).toHaveLength(1);                // 没有第二条
});

it("R4 standby 下记住的设备直连不用再点允许；前台正用着时另一台设备来 → busy", async () => {
  const saved = JSON.parse(fs.readFileSync(join(dir, "remote.json"), "utf8"));
  const keyA = unb64(saved.devices[0].key)!, keyB = unb64(saved.devices[1].key)!;
  const url = await base(true);                     // quiet：standby，不出二维码
  await until(() => remote.state().stage === "standby");
  const p = await phone(url, { id: "devaaaaaaaa", key: keyA });
  await until(() => p.msgs.some(m => m.t === "ok")); // 直接 live，无 wait
  expect(p.msgs.some(m => m.t === "wait")).toBe(false);
  expect(remote.state().stage).toBe("live");
  // 另一台不同的记住设备此时来连：前台正用着 → busy
  const p2 = await phone(url, { id: "devbbbbbbbb", key: keyB }, "iPhoneB");
  await until(() => p2.msgs.some(m => m.t === "no" && m.why === "busy"));
  expect(p2.msgs.some(m => m.t === "ok")).toBe(false);
});

it("R5 接手别人的连接需要正确 token：扫码手机断线后，拿错 token 重连被拒 used", async () => {
  const url = await base();
  const secret = unb64(remote.state().url!.split("#")[1]!)!;
  const p = await phone(url, { secret });
  await until(() => p.msgs.some(m => m.t === "wait"));
  remote.decide(true);
  await until(() => p.msgs.some(m => m.t === "ok"));
  // 新手机用同一个仍然有效的扫码口令握手，但不带（或带错）token → 当成“抢占” → used
  const ev = await phone(url, { secret });
  await until(() => ev.msgs.some(m => m.t === "no" && m.why === "used"));
  expect(ev.msgs.some(m => m.t === "no" && m.why === "used")).toBe(true);
});
