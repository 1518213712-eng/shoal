// 不用扫码的配对：手机上显示 6 位数字，在电脑上输进去就连上。
// 数字由双方的临时公钥和随机数算出来，不是口令：中间转发的人换掉任何一边的公钥，两边算出的数字就对不上。
// 手机先交一份承诺，拿到电脑的公钥以后才亮出自己的：少了这一步，中间的人可以一直换公钥，凑出一样的 6 位数。
// 数字对上以后，key 当口令用，照 shared/secure.ts 原来的握手走一遍，后面都不变。
import nacl from "tweetnacl";
import { b64, ephemeral, unb64, utf8, type Ephemeral, type Side } from "../shared/secure";

/** ms：一个码能用多久，到点手机自己换一个。max：同时最多几台在等。 */
export const PAIR = { ms: 5 * 60_000, max: 3 } as const;

/** 手机 → 电脑：加密通道建好以前的明文，还走网关的 /p。先交承诺 c，收到电脑那一半再亮 e、n。 */
export type PairUp = { pair: 1; c: string } | { pair: 1; e: string; n: string };
/** 电脑 → 手机：先回自己那一半；电脑上输对了回 ok，手机接着用算出来的 key 发平常的 Hello。 */
export type PairDown = { pair: 1; e: string; n: string } | { pair: 1; ok: true } | { pair: 1; no: "busy" | "expired" | "off" };

export interface Half { e: Ephemeral; n: Uint8Array }
export const half = (): Half => ({ e: ephemeral(), n: nacl.randomBytes(16) });

function hash(label: string, ...parts: Uint8Array[]) {
  const all = [utf8(label), ...parts], out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return nacl.hash(out).subarray(0, 32);
}
/** 手机先交的那份承诺。 */
export const commit = (e: Uint8Array, n: Uint8Array) => b64(hash("sp1 pair commit", e, n));

/** 对方那一半。格式不对就是 undefined。 */
export function other(raw: { e?: unknown; n?: unknown }): { e: Uint8Array; n: Uint8Array } | undefined {
  if (typeof raw.e !== "string" || typeof raw.n !== "string") return;
  const e = unb64(raw.e), n = unb64(raw.n);
  return e?.length === 32 && n?.length === 16 ? { e, n } : undefined;
}
/** 两边各算一遍。code 是给人看的 6 位数字，key 是之后握手用的口令。 */
export function settle(side: Side, mine: Half, theirs: { e: Uint8Array; n: Uint8Array }): { code: string; key: Uint8Array } {
  const me = { e: mine.e.publicKey, n: mine.n }, [phone, mac] = side === "phone" ? [me, theirs] : [theirs, me];
  const all = [phone.e, mac.e, phone.n, mac.n], h = hash("sp1 pair code", ...all);
  let n = 0;
  for (let i = 0; i < 6; i++) n = n * 256 + h[i]!;
  return { code: String(n % 1_000_000).padStart(6, "0"), key: hash("sp1 pair key", nacl.box.before(theirs.e, mine.e.secretKey), ...all) };
}
