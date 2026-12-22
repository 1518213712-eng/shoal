// 手机和电脑之间的加密。隧道那头（Cloudflare）只看得到密文。
//
// 口令（psk）只在二维码的 # 后面，浏览器不会把它发给任何服务器。双方各出一对临时公钥，
// 会话密钥 = 口令 + 临时密钥交换的结果 + 双方公钥，一起做哈希：
// 光拿到口令的人解不开以前录下的流量，光在中间转发的人没有口令算不出密钥。
// 用纯 JS 的 tweetnacl，不用浏览器自带的 WebCrypto：同一个 Wi‑Fi 直连走 http，那里 WebCrypto 不可用。
import nacl from "tweetnacl";

const enc = new TextEncoder(), dec = new TextDecoder();
export const utf8 = (s: string) => enc.encode(s);
export const text = (b: Uint8Array) => dec.decode(b);

const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/** base64url，不带等号：能直接放进网址。 */
export function b64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ABC[n >> 18]! + ABC[(n >> 12) & 63]! + (i + 1 < bytes.length ? ABC[(n >> 6) & 63]! : "") + (i + 2 < bytes.length ? ABC[n & 63]! : "");
  }
  return out;
}
export function unb64(s: string): Uint8Array | undefined {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return undefined;
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let n = 0, bits = 0, at = 0;
  for (const ch of s) {
    n = (n << 6) | ABC.indexOf(ch);
    bits += 6;
    if (bits >= 8) { bits -= 8; out[at++] = (n >> bits) & 255; }
  }
  return out;
}
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const derive = (label: string, ...parts: Uint8Array[]) => nacl.hash(join(utf8(label), ...parts)).subarray(0, 32);

/** 二维码里的口令：16 字节，一次连接一个。 */
export const newSecret = () => nacl.randomBytes(16);

export type Side = "phone" | "mac";
/** 握手的第一帧和回的那一帧：临时公钥 + 用口令封好的一小段 JSON。 */
export interface Hello { v: 1; e: string; n: string; b: string }
export interface Ephemeral { publicKey: Uint8Array; secretKey: Uint8Array }
export const ephemeral = (): Ephemeral => nacl.box.keyPair();

/** 封一段握手用的话：把自己的临时公钥也算进密钥里，换掉公钥就解不开。 */
export function sealHello(psk: Uint8Array, side: Side, e: Ephemeral, body: unknown): Hello {
  const n = nacl.randomBytes(24);
  return { v: 1, e: b64(e.publicKey), n: b64(n), b: b64(nacl.secretbox(utf8(JSON.stringify(body)), n, derive(`sp1 hello ${side}`, psk, e.publicKey))) };
}
export function openHello<T>(psk: Uint8Array, side: Side, raw: unknown): { key: Uint8Array; body: T } | undefined {
  const h = raw as Partial<Hello> | undefined;
  if (!h || h.v !== 1 || typeof h.e !== "string" || typeof h.n !== "string" || typeof h.b !== "string" || h.b.length > 4096) return undefined;
  const key = unb64(h.e), n = unb64(h.n), b = unb64(h.b);
  if (key?.length !== 32 || n?.length !== 24 || !b) return undefined;
  const plain = nacl.secretbox.open(b, n, derive(`sp1 hello ${side}`, psk, key));
  if (!plain) return undefined;
  try { return { key, body: JSON.parse(text(plain)) as T }; } catch { return undefined; }
}

/** 握手之后的加密通道：两个方向各一把钥匙，序号严格递增，重放、乱序、改过的都打不开。 */
export class Channel {
  private readonly out: Uint8Array; private readonly inn: Uint8Array;
  private sent = 0; private got = 0;
  constructor(side: Side, psk: Uint8Array, mine: Ephemeral, theirs: Uint8Array) {
    const dh = nacl.box.before(theirs, mine.secretKey), pub = side === "phone" ? [mine.publicKey, theirs] : [theirs, mine.publicKey];
    const up = derive("sp1 up", psk, dh, ...pub), down = derive("sp1 down", psk, dh, ...pub);
    [this.out, this.inn] = side === "phone" ? [up, down] : [down, up];
  }
  /** 帧 = 1 字节类型 + 6 字节序号 + 密文。类型也算进 nonce，改了就打不开。 */
  seal(kind: number, body: Uint8Array): Uint8Array {
    const n = ++this.sent, head = new Uint8Array(7);
    head[0] = kind;
    for (let i = 0, v = n; i < 6; i++, v = Math.floor(v / 256)) head[6 - i] = v % 256;
    return join(head, nacl.secretbox(body, this.nonce(head), this.out));
  }
  open(frame: Uint8Array): { kind: number; body: Uint8Array } | undefined {
    if (frame.length < 7 + nacl.secretbox.overheadLength) return undefined;
    const head = frame.subarray(0, 7);
    let n = 0;
    for (let i = 1; i < 7; i++) n = n * 256 + head[i]!;
    if (n <= this.got) return undefined;
    const body = nacl.secretbox.open(frame.subarray(7), this.nonce(head), this.inn);
    if (!body) return undefined;
    this.got = n;
    return { kind: head[0]!, body };
  }
  private nonce(head: Uint8Array) { const n = new Uint8Array(24); n.set(head); return n; }
}
