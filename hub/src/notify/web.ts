import { createCipheriv, createECDH, createPrivateKey, ECDH, generateKeyPairSync, hkdfSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { NotifyCalls } from "../../../product/extras";
import { writePrivate } from "./private";

export type WebKeys = Pick<NotifyCalls["notify.web"][0], "p256dh" | "auth">;

export function webKeys({ p256dh, auth }: WebKeys) {
  const ua = Buffer.from(p256dh, "base64url"), secret = Buffer.from(auth, "base64url");
  if (ua.length !== 65 || ua[0] !== 4 || ua.toString("base64url") !== p256dh ||
      secret.length !== 16 || secret.toString("base64url") !== auth) throw Error("invalid subscription");
  ECDH.convertKey(ua, "prime256v1");
  return { ua, secret };
}

// RFC 8291：每条消息换临时密钥，不能复用签名密钥。
export function encryptWeb(keys: WebKeys, plain: Buffer, salt = randomBytes(16), privateKey?: Buffer) {
  if (plain.length > 3993 || salt.length !== 16) throw Error("invalid record");
  const { ua, secret } = webKeys(keys);
  const sender = createECDH("prime256v1");
  if (privateKey) sender.setPrivateKey(privateKey);
  else sender.generateKeys();
  const pub = sender.getPublicKey();
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), ua, pub]);
  const ikm = Buffer.from(hkdfSync("sha256", sender.computeSecret(ua), secret, info, 32));
  const derive = (name: string, length: number) =>
    Buffer.from(hkdfSync("sha256", ikm, salt, "Content-Encoding: " + name + "\0", length));
  const cipher = createCipheriv("aes-128-gcm", derive("aes128gcm", 16), derive("nonce", 12));
  const header = Buffer.alloc(5);
  header.writeUInt32BE(4096);
  header[4] = pub.length;
  return Buffer.concat([salt, header, pub, cipher.update(plain), cipher.update(Buffer.of(2)), cipher.final(), cipher.getAuthTag()]);
}

export function signingKey(file: string) {
  if (existsSync(file)) return createPrivateKey(readFileSync(file));
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  writePrivate(file, privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  return privateKey;
}

export function publicKey(key: KeyObject) {
  const { x, y } = key.export({ format: "jwk" });
  return Buffer.concat([Buffer.of(4), Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]).toString("base64url");
}

export function jwtInput(endpoint: URL, exp: number, sub: string) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return encode({ typ: "JWT", alg: "ES256" }) + "." + encode({ aud: endpoint.origin, exp, sub });
}

export function vapid(key: KeyObject, endpoint: URL, now: number, subject: string) {
  const input = jwtInput(endpoint, Math.floor(now / 1000) + 43200, subject);
  const signature = sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" });
  return "vapid t=" + input + "." + signature.toString("base64url") + ", k=" + publicKey(key);
}
