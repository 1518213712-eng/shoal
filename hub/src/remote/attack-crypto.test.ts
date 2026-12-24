// 动手攻一遍：握手与加密（shared/secure.ts）。
// 跑：vitest run hub/src/remote/attack-crypto.test.ts
import { expect, it } from "vitest";
import nacl from "tweetnacl";
import { b64, Channel, ephemeral, newSecret, openHello, sealHello, text, unb64, utf8 } from "../../../shared/secure";

const body = { name: "iPhone" };

function pair() {
  const psk = newSecret();
  const pe = ephemeral(), me = ephemeral();
  const phone = new Channel("phone", psk, pe, me.publicKey);
  const mac = new Channel("mac", psk, me, pe.publicKey);
  return { psk, pe, me, phone, mac };
}

it("A1 重放整段握手：同一段密文换一把 mac 临时钥匙就解不出会话密钥", () => {
  const psk = newSecret(), pe = ephemeral();
  const hello = sealHello(psk, "phone", pe, body);
  // 网关每次用新的 me 建信道；攻击者没有 pe.secretKey，算不出 dh。
  const opened = openHello<typeof body>(psk, "phone", hello)!;
  expect(opened.body).toEqual(body);
  const me1 = ephemeral(), me2 = ephemeral();
  const mac1 = new Channel("mac", psk, me1, opened.key);
  const mac2 = new Channel("mac", psk, me2, opened.key);
  // 两次握手得到的下行密钥不同：录下的首帧无法在新信道里复用。
  const probe = mac1.seal(0, utf8("x"));
  expect(mac2.open(probe)).toBeUndefined();
});

it("A2 翻转 Hello 密文任一位 → 认证失败，解不开", () => {
  const psk = newSecret(), pe = ephemeral();
  const h = sealHello(psk, "phone", pe, body);
  const raw = unb64(h.b)!;
  for (const i of [0, 1, raw.length - 1]) {
    const bad = raw.slice(); bad[i] ^= 1;
    expect(openHello(psk, "phone", { ...h, b: b64(bad) })).toBeUndefined();
  }
});

it("A3 截断 Hello 密文 → 解不开", () => {
  const psk = newSecret(), pe = ephemeral();
  const h = sealHello(psk, "phone", pe, body);
  const raw = unb64(h.b)!;
  expect(openHello(psk, "phone", { ...h, b: b64(raw.subarray(0, raw.length - 1)) })).toBeUndefined();
  expect(openHello(psk, "phone", { ...h, b: "" })).toBeUndefined();
});

it("A4 换掉公钥 e → 会话密钥随之改变，解不开（文档所述）", () => {
  const psk = newSecret(), pe = ephemeral();
  const h = sealHello(psk, "phone", pe, body);
  const other = ephemeral();
  expect(openHello(psk, "phone", { ...h, e: b64(other.publicKey) })).toBeUndefined();
});

it("A5 降级到老格式 / 改版本号 → 只认 v:1", () => {
  const psk = newSecret(), pe = ephemeral();
  const h = sealHello(psk, "phone", pe, body);
  for (const v of [0, 2, undefined, "1"]) expect(openHello(psk, "phone", { ...h, v })).toBeUndefined();
});

it("A6 猜口令：换一把 psk 一律解不开", () => {
  const psk = newSecret(), pe = ephemeral();
  const h = sealHello(psk, "phone", pe, body);
  for (let i = 0; i < 50; i++) expect(openHello(newSecret(), "phone", h)).toBeUndefined();
});

it("A7 side 混淆：mac 封的用 mac 标签才解得开，phone 标签解不开", () => {
  const psk = newSecret(), me = ephemeral();
  const h = sealHello(psk, "mac", me, { can: [] });
  expect(openHello(psk, "mac", h)).toBeTruthy();
  expect(openHello(psk, "phone", h)).toBeUndefined();
});

it("A8 重放单帧：同一帧第二次 open 返回 undefined", () => {
  const { phone, mac } = pair();
  const f = phone.seal(0, utf8("hello"));
  expect(text(mac.open(f)!.body)).toBe("hello");
  expect(mac.open(f)).toBeUndefined();
});

it("A9 乱序：序号回退的帧被丢弃", () => {
  const { phone, mac } = pair();
  const f1 = phone.seal(0, utf8("1"));
  const f2 = phone.seal(0, utf8("2"));
  expect(mac.open(f2)).toBeTruthy();         // 先收 2，got=2
  expect(mac.open(f1)).toBeUndefined();        // 再收 1（seq=1 <= 2）被拒
});

it("A10 翻转帧内任一位 / 截断 → 认证失败", () => {
  const { phone, mac } = pair();
  const f = phone.seal(0, utf8("payload"));
  for (const i of [7, 8, f.length - 1]) {       // 头部之后的密文/标签
    const bad = f.slice(); bad[i] ^= 1;
    expect(mac.open(bad)).toBeUndefined();
  }
  expect(mac.open(f.subarray(0, f.length - 1))).toBeUndefined();
  expect(mac.open(f.subarray(0, 6))).toBeUndefined();
});

it("A11 翻转类型字节（kind 在 nonce 里）→ 解不开", () => {
  const { phone, mac } = pair();
  const f = phone.seal(0, utf8("x"));
  const bad = f.slice(); bad[0] = 1;            // 改 kind
  expect(mac.open(bad)).toBeUndefined();
});

it("A12 翻转序号字节 → nonce 改变，解不开", () => {
  const { phone, mac } = pair();
  const f = phone.seal(0, utf8("x"));
  const bad = f.slice(); bad[6] ^= 0x80;        // 改序号低位
  expect(mac.open(bad)).toBeUndefined();
});

it("A13 两个方向钥匙不同：拿下行帧喂给下行解码器打不开（无 nonce 复用隐患）", () => {
  const { phone, mac } = pair();
  // mac 发的（下行）不能被 mac 自己的入向钥匙解；phone 的出向=mac 的入向。
  const down = mac.seal(0, utf8("down"));
  expect(mac.open(down)).toBeUndefined();        // 同一端自发自收：钥匙不对
  expect(text(phone.open(down)!.body)).toBe("down");
});

it("A14 主动中间人换掉 mac 临时公钥 → 双方 dh 不一致，phone 解不开 mac 的帧", () => {
  const psk = newSecret();
  const pe = ephemeral(), me = ephemeral(), evil = ephemeral();
  // 攻击者把 mac 真正的公钥换成自己的 evil.publicKey 发给 phone。
  const phone = new Channel("phone", psk, pe, evil.publicKey);
  const mac = new Channel("mac", psk, me, pe.publicKey);
  const f = mac.seal(0, utf8("secret"));
  expect(phone.open(f)).toBeUndefined();
});

it("A15 unb64 拒绝非法长度与非法字符，16 字节口令长度固定", () => {
  expect(unb64("A")).toBeUndefined();            // len%4===1
  expect(unb64("*/+=")).toBeUndefined();          // 非 base64url 字符
  expect(newSecret().length).toBe(16);
  expect(unb64(b64(newSecret()))!.length).toBe(16);
});

it("A16 nacl 原语在位：secretbox 篡改必失败（基线自检）", () => {
  const key = nacl.randomBytes(32), n = nacl.randomBytes(24);
  const c = nacl.secretbox(utf8("hi"), n, key);
  c[0] ^= 1;
  expect(nacl.secretbox.open(c, n, key)).toBeNull();
});
