import { createDecipheriv, createECDH, createHmac, createPublicKey, generateKeyPairSync, randomBytes, verify } from "node:crypto";
import { expect, it } from "vitest";
import { encryptWeb, jwtInput, publicKey, vapid } from "./web";

const bytes = (s: string) => Buffer.from(s, "base64url");

it("RFC 8291 §5 / Appendix A: all 145 bytes", () => {
  const ciphertext = encryptWeb({
    p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    auth: "BTBZMqHH6r4Tts7J_aSIgg",
  }, Buffer.from("When I grow up, I want to be a watermelon"),
  bytes("DGv6ra1nlYgDCS1FRnbzlw"), bytes("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"));
  expect(ciphertext).toEqual(bytes("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
    "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
    "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"));
});

it("RFC 8292 §2.4: exact JWT input, raw key and published signature", () => {
  const input = jwtInput(new URL("https://push.example.net/anything"), 1453523768, "mailto:push@example.com");
  expect(input).toBe("eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL3" +
    "B1c2guZXhhbXBsZS5uZXQiLCJleHAiOjE0NTM1MjM3NjgsInN1YiI6Im1haWx0bzpwdXNoQGV4YW1wbGUuY29tIn0");
  const key = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256",
    x: "DUfHPKLVFQzVvnCPGyfucbECzPDa7rWbXriLcysAjEc", y: "F6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs" } });
  expect(publicKey(key)).toBe("BA1Hxzyi1RUM1b5wjxsn7nGxAszw2u61m164i3MrAIxHF6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs");
  const sig = bytes("i3CYb7t4xfxCDquptFOepC9GAu_HLGkMlMuCGSK2rpiUfnK9ojFwDXb1JrErtmysazNjjvW2L9OkSSHzvoD1oA");
  expect(verify("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" }, sig)).toBe(true);
});

it("signs ES256 including only the endpoint origin, with matching public key", () => {
  const { privateKey, publicKey: key } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const header = vapid(privateKey, new URL("https://example.org/sub"), 1000, "mailto:a@example.org");
  const [, input, signature, pub] = /^vapid t=(.+)\.([\w-]+), k=(.+)$/.exec(header)!;
  expect(pub).toBe(publicKey(key));
  expect(JSON.parse(bytes(input.split(".")[1]).toString())).toEqual({ aud: "https://example.org", exp: 43201, sub: "mailto:a@example.org" });
  expect(verify("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" }, bytes(signature))).toBe(true);
});

it("independent receiver derives keys via HMAC and authenticates the record", () => {
  const ua = createECDH("prime256v1"), pub = ua.generateKeys(), auth = randomBytes(16);
  const keys = { p256dh: pub.toString("base64url"), auth: auth.toString("base64url") };
  const plain = Buffer.from("🍉".repeat(998) + "!");
  const record = encryptWeb(keys, plain);
  expect(record.length).toBe(4096);
  expect(() => encryptWeb(keys, Buffer.alloc(3994))).toThrow();
  const hmac = (key: Buffer, ...chunks: Buffer[]) => createHmac("sha256", key).update(Buffer.concat(chunks)).digest();
  const sender = record.subarray(21, 21 + record[20]);
  const ikm = hmac(hmac(auth, ua.computeSecret(sender)), Buffer.from("WebPush: info\0"), pub, sender, Buffer.of(1));
  const prk = hmac(record.subarray(0, 16), ikm);
  const key = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const decrypt = createDecipheriv("aes-128-gcm", key, nonce);
  decrypt.setAuthTag(record.subarray(-16));
  expect(Buffer.concat([decrypt.update(record.subarray(86, -16)), decrypt.final()])).toEqual(Buffer.concat([plain, Buffer.of(2)]));
});
