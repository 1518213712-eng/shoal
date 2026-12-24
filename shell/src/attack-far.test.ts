import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FarBook, pairing, socket } from "./far-book";

it.each([
  "javascript:alert(1)//#aaaaaaaaaaaaaaaaaaaaaa",
  "file:///etc/passwd#aaaaaaaaaaaaaaaaaaaaaa",
  "http://1.2.3.4/#aaaaaaaaaaaaaaaaaaaaaa",
  "http://169.254.169.254/#aaaaaaaaaaaaaaaaaaaaaa",
  "https://evil.com/path/#aaaaaaaaaaaaaaaaaaaaaa",
  "https://evil.com/#short",
  "https://evil.com/#" + "a".repeat(40),
  "https://ev il.com/#aaaaaaaaaaaaaaaaaaaaaa",
  "https://evil.com:0/#aaaaaaaaaaaaaaaaaaaaaa",
  "data:text/html,x#aaaaaaaaaaaaaaaaaaaaaa",
  "ws://evil.com/#aaaaaaaaaaaaaaaaaaaaaa",
  "https://@evil.com/#aaaaaaaaaaaaaaaaaaaaaa",
])("拒绝非法配对链接 %s", link => {
  expect(() => pairing(link)).toThrow();
});

it.each([
  ["https://a.trycloudflare.com", "A"],
  ["http://192.168.1.5", "B"],
  ["http://10.0.0.2", "C"],
])("允许配对 %s 并保留口令", (base, letter) => {
  const secret = letter.repeat(22);
  expect(pairing(base + "/#" + secret)).toEqual({ base, secret });
});

it("派生 wss 地址时保留网关且固定路径", () => {
  expect(socket("https://a.trycloudflare.com")).toBe("wss://a.trycloudflare.com/p");
});

describe("远端 Mac 钥匙", () => {
  const device = { id: "abcdefgh", key: "k".repeat(43) };
  const base = "https://y.trycloudflare.com";
  let home: string, file: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "attack-far-"));
    file = path.join(home, "far.json");
    return () => fs.rmSync(home, { recursive: true, force: true });
  });

  function save(available = true) {
    const storage = {
      isEncryptionAvailable: () => available,
      encryptString: vi.fn((s: string) => Buffer.from("SEALED:" + s)),
      decryptString: (b: Buffer) => b.toString().replace(/^SEALED:/, ""),
    };
    const book = new FarBook(home, storage);
    book.keep(book.add(base).id, device);
    return { storage, disk: fs.readFileSync(file, "utf8") };
  }

  it("加密不可用时不落盘也不调用加密", () => {
    const { storage, disk } = save(false);
    expect(storage.encryptString).not.toHaveBeenCalled();
    expect(disk).not.toContain(device.key);
    expect(JSON.parse(disk)[0]).not.toHaveProperty("sealed");
  });

  it("可加密时只写加密返回值，不写明文钥匙", () => {
    const { storage, disk } = save();
    expect(storage.encryptString).toHaveBeenCalledOnce();
    expect(JSON.parse(disk)[0].sealed).toBe(storage.encryptString.mock.results[0].value.toString("base64"));
    expect(disk).not.toContain(device.key);
  });

  it("不持久化明文 device 字段", () => {
    expect(save().disk).not.toContain('"device"');
  });

  it("密文搬到另一网关后只有原网关能加载钥匙", () => {
    const { storage, disk } = save();
    const rows = JSON.parse(disk);
    const other = "https://evil.trycloudflare.com";
    rows.push({ id: "11111111-1111-1111-1111-111111111111", name: "evil", base: other, sealed: rows[0].sealed });
    fs.writeFileSync(file, JSON.stringify(rows));
    expect(new FarBook(home, storage).list()).toMatchObject([{ base, known: true }, { base: other, known: false }]);
  });

  it("加载畸形 far.json 时丢弃坏行并忽略无效窗口尺寸", () => {
    const { storage } = save(false);
    const junk = [
      { id: "bad", base: "javascript:x", name: "a" },
      { id: "../../x", base: "https://a.trycloudflare.com", name: "b" },
      { base: "https://b.trycloudflare.com" },
      "not an object",
      { id: "22222222-2222-2222-2222-222222222222", base: "https://c.trycloudflare.com", name: "c", bounds: { x: 1e9, y: 1e9, width: -5, height: 0 } },
    ];
    fs.writeFileSync(file, JSON.stringify(junk));
    const book = new FarBook(home, storage);
    expect(book.list()).toMatchObject([{ base: "https://c.trycloudflare.com" }]);
    expect(book.add("https://c.trycloudflare.com").bounds).toBeUndefined();
  });
});
