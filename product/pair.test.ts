import nacl from "tweetnacl";
import { expect, it } from "vitest";
import { b64, unb64 } from "../shared/secure";
import { commit, half, other, settle } from "./pair";

const side = (secret: string, n: string) => ({ e: nacl.box.keyPair.fromSecretKey(unb64(secret)!), n: unb64(n)! });
const seen = (h: ReturnType<typeof side>) => ({ e: h.e.publicKey, n: h.n });

// docs/pocket.md 第十四节 4 的那组数。网页、iPhone、电脑三端都要算出一样的
it("验算：承诺、配对码、口令和约定里写的一样，两边算出来也一样", () => {
  const phone = side("AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA", "QUJDREVGR0hJSktMTU5PUA");
  const mac = side("ZWZnaGlqa2xtbm9wcXJzdHV2d3h5ent8fX5_gIGCg4Q", "paanqKmqq6ytrq-wsbKztA");
  expect(b64(phone.e.publicKey)).toBe("B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9_AsrhtHHw");
  expect(b64(mac.e.publicKey)).toBe("VxR2nRFr92Q2rnS8eT0sMK0ZA8WaxSc4BcfiaYtBDDY");
  expect(commit(phone.e.publicKey, phone.n)).toBe("kxDmhrowdfGJ1ActM_h2I4Zpq5OlitFab3WY_ZZsA44");
  for (const made of [settle("phone", phone, seen(mac)), settle("mac", mac, seen(phone))]) {
    expect(made.code).toBe("122315");
    expect(b64(made.key)).toBe("sANPrI9c4OONI2peFbLctHHl23W5_WOpi_NwD2705Yk");
  }
});

it("换掉任何一边的公钥或随机数，两边算出的口令就对不上", () => {
  const phone = half(), mac = half(), evil = half();
  const a = settle("phone", phone, seen(evil)), b = settle("mac", mac, seen(evil));
  expect(b64(a.key)).not.toBe(b64(b.key));
  expect(b64(settle("phone", phone, { e: mac.e.publicKey, n: evil.n }).key)).not.toBe(b64(settle("mac", mac, seen(phone)).key));
  expect(settle("phone", phone, seen(mac)).code).toMatch(/^\d{6}$/);
});

it("格式不对的那一半不收", () => {
  const { e, n } = half(), good = { e: b64(e.publicKey), n: b64(n) };
  expect(other(good)?.e).toEqual(e.publicKey);
  for (const bad of [{ ...good, e: 1 }, { ...good, n: undefined }, { ...good, e: good.n }, { ...good, n: good.e }, { ...good, e: good.e + "=" }, {}]) expect(other(bad)).toBeUndefined();
});
