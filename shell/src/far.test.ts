import { afterEach, expect, test, vi } from "vitest";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FarBook, fromFrame, page, pairing, socket, stageName } from "./far-book";
import { reportPower, Wake } from "./power";

const dirs: string[] = [];
const temp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "far-book-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true });
});
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (v: string) => Buffer.from(v).reverse(),
  decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
};
const secret = Buffer.alloc(16, 8).toString("base64url");
const device = { id: "test_12345", key: Buffer.alloc(32, 71).toString("base64url") };
const base = "https://desk.example";

test("配对链接去掉换行、统一端口和主机名，私网走 ws", () => {
  expect(pairing(" \nhttps://Desk.Example:443/#\n" + secret + " \r\n")).toEqual({ base, secret });
  expect(socket(base)).toBe("wss://desk.example/p");
  for (const ip of ["10.0.0.2", "172.16.1.2", "172.31.255.254", "192.168.2.7"]) {
    const link = pairing("http://" + ip + ":58483/#" + secret);
    expect(socket(link.base)).toBe("ws://" + ip + ":58483/p");
  }
});
test("拒绝公网明文、伪造主机、路径和坏口令", () => {
  for (const invalid of ["http://8.8.8.8", "http://127.0.0.1", "http://172.32.1.1", "http://10.1", "http://10.0.0.1.example", "http://010.0.0.1",
    "http://10.0.0.1@host", "http://desk.local", "file://a", "ws://10.0.0.1", "https://x:123@y", "https://x:0", "https://x?x", "https://x/..", "https://x\\host", "https://x:65536"]) {
    expect(() => pairing(invalid + "/#" + secret)).toThrow();
  }
  for (const invalid of [null, {}, base+"#"+secret, base+"/#", base+"/#bad", base+"/#"+secret+"?", base+"/#"+secret+"#"]) expect(() => pairing(invalid)).toThrow();
});
test("只有地址的也收：https 域名，局域网 http 要带端口", () => {
  for (const [link, at] of [[base, base], [" https://Desk.Example/\n", base], ["http://192.168.1.8:51234", "http://192.168.1.8:51234"], ["http://10.0.0.2:51234/", "http://10.0.0.2:51234"]])
    expect(pairing(link)).toEqual({ base: at });
  for (const bad of ["", "desk.example", "http://192.168.1.8", "http://desk.example:51234", "http://8.8.8.8:51234", "http://127.0.0.1:51234", "https://desk.example/x", "https://desk.example//",
    "https://a@desk.example", "https://desk.example?x", "https://desk.example/#", "http://192.168.1.8:0", "http://192.168.1.8:99999", "file:///etc", "javascript:alert(1)"]) expect(() => pairing(bad), bad).toThrow();
});
test("只认同一窗口、同一主框架和内置页面", () => {
  const frame = { url: page } as Electron.WebFrameMain;
  const sender = { mainFrame: frame, isDestroyed: () => false } as Electron.WebContents;
  expect(fromFrame({ sender, senderFrame: frame }, sender, page)).toBe(true);
  expect(fromFrame({ sender, senderFrame: null }, sender, page)).toBe(false);
  expect(fromFrame({ sender, senderFrame: { url: page } as Electron.WebFrameMain }, sender, page)).toBe(false);
  expect(fromFrame({ sender: { mainFrame: frame } as Electron.WebContents, senderFrame: frame }, sender, page)).toBe(false);
  expect(fromFrame({ sender, senderFrame: frame }, sender, page + "#x")).toBe(false);
});
test("重加不重复，改名、网卡、位置、设备跨重启，丢失后清掉钥匙", () => {
  const dir = temp(), file = path.join(dir, "far.json");
  const b = new FarBook(dir, storage), m = b.add(base);
  b.rename(m.id, "  Studio ");
  expect(() => b.rename(m.id, " ")).toThrow();
  expect(b.add(base)).toBe(m);
  m.bounds = { x: -700, y: 80, width: 650, height: 600 };
  b.keep(m.id, device);
  b.nets(m.id, [{ name: "Eth", mac: "00:01:02:03:04:05", wired: true }, { mac: "bad" }]);
  b.stage(m.id, "live");
  expect(b.list()).toHaveLength(1);
  expect(b.list()[0]).toMatchObject({ known: true, stage: "live", name: "Studio", seen: expect.any(Number) });
  expect(JSON.stringify(b.list())).not.toContain(device.key);
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  expect(fs.readdirSync(dir)).toEqual(["far.json"]);
  const disk = fs.readFileSync(file, "utf8");
  expect(disk).not.toContain(device.key);
  const next = new FarBook(dir, storage);
  expect(next.get(m.id)).toMatchObject({ name: "Studio", bounds: m.bounds, device });
  expect(next.list()[0].nets).toHaveLength(1);
  expect(next.list()[0].stage).toBeUndefined();
  next.stage(m.id, "lost");
  expect(stageName(next.list()[0].stage!)).toBeTruthy();
  expect(new FarBook(dir, storage).list()[0].known).toBe(false);
  next.forget(m.id);
  expect(new FarBook(dir, storage).list()).toEqual([]);
  fs.writeFileSync(file, disk.replace(base, "https://other.example"));
  expect(new FarBook(dir, storage).list()[0].known).toBe(false);
});
test("损坏文件、不可用的加密服务和损坏的密文不泄漏钥匙", () => {
  const dir = temp(), file = path.join(dir, "far.json");
  for (const bad of ["{", "null", "{}", "[{},null,1]"]) {
    fs.writeFileSync(file, bad);
    expect(new FarBook(dir, storage).list()).toEqual([]);
  }
  const book = new FarBook(dir, { ...storage, isEncryptionAvailable: () => false });
  const m = book.add(base);
  book.keep(m.id, device);
  expect(book.get(m.id).device).toEqual(device);
  const disk = fs.readFileSync(file, "utf8");
  expect(disk).not.toContain(device.key);
  expect(disk).not.toContain("sealed");
  fs.writeFileSync(file, disk.replace("[{", '[{"sealed":"broken",'));
  expect(new FarBook(dir, storage).get(m.id).device).toBeUndefined();
});
test("两次连接各报启动，六个电源事件、空闲周期和解绑", () => {
  vi.useFakeTimers();
  const monitor = Object.assign(new EventEmitter(), {
    isOnBatteryPower: () => false, getSystemIdleState: () => "unknown" as const, getSystemIdleTime: () => 17,
  });
  const send = vi.fn();
  const stop = reportPower(monitor, send);
  expect(send).toHaveBeenCalledWith({ t: "power", why: "start", ac: true });
  for (const e of ["on-ac", "on-battery", "lock-screen", "unlock-screen", "suspend", "resume"]) monitor.emit(e);
  expect(send.mock.calls.map(([m]) => m.why)).toEqual(["start", "ac", "battery", "lock", "unlock", "suspend", "resume"]);
  expect(send.mock.calls[2][0].ac).toBe(false);
  expect(send.mock.calls[3][0].locked).toBe(true);
  expect(send.mock.calls[4][0].locked).toBe(false);
  vi.advanceTimersByTime(40000);
  expect(send).toHaveBeenCalledTimes(9);
  expect(send).toHaveBeenLastCalledWith({ t: "idle", secs: 17 });
  stop();
  expect(monitor.eventNames()).toEqual([]);
  const next = vi.fn();
  reportPower(monitor, next)();
  expect(next).toHaveBeenCalledWith({ t: "power", why: "start", ac: true });
  expect(vi.getTimerCount()).toBe(0);
});
test("唤醒回包按编号匹配，五秒超时，关窗和后台重启清空等待", async () => {
  vi.useFakeTimers();
  const send = vi.fn(), wake = new Wake(send);
  const a = wake.request("a", ["aa"]), b = wake.request("b", ["bb"]);
  expect(send).toHaveBeenCalledWith({ t: "wake", macs: ["aa"], n: 1 });
  wake.reply({ t: "woke", n: 2, sent: 3 });
  expect(await b).toEqual({ sent: 3 });
  vi.advanceTimersByTime(5000);
  expect(await a).toEqual({ sent: 0 });
  const c = wake.request("c", ["cc"]), d = wake.request("d", ["dd"]);
  wake.cancel("c");
  expect(await c).toEqual({ sent: 0 });
  expect(vi.getTimerCount()).toBe(1);
  wake.cancel();
  expect(await d).toEqual({ sent: 0 });
  expect(vi.getTimerCount()).toBe(0);
});

test("编号和钥匙一起密封，重启可找，失效后不找", () => {
  const home = temp(), book = new FarBook(home, storage), id = book.add(base).id;
  const near = "b".repeat(32);
  book.keep(id, device, near);
  expect(fs.readFileSync(path.join(home, "far.json"), "utf8")).not.toContain(near);
  const restored = new FarBook(home, storage);
  expect(restored.locators()).toEqual([near]);
  expect(restored.list(k => k === near)[0].near).toBe(true);
  restored.stage(id, "lost");
  expect(new FarBook(home, storage).locators()).toEqual([]);
});
test("清晰度所有 Mac 共用一个，默认自动，只收三种，重启和忘掉电脑以后都还在", () => {
  const dir = temp(), file = path.join(dir, "far-view.json"), book = new FarBook(dir, storage);
  expect(book.quality).toBe("auto");
  for (const bad of ["", "4k", null, 1, {}, ["sharp"], "__proto__"]) book.keepQuality(bad);
  expect(book.quality).toBe("auto");
  expect(fs.existsSync(file)).toBe(false);
  book.keepQuality("sharp");
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  const next = new FarBook(dir, storage);
  expect(next.quality).toBe("sharp");
  next.forget(next.add(base).id);
  expect(new FarBook(dir, storage).quality).toBe("sharp");
  for (const bad of ["{", "null", "[]", '{"quality":"4k"}', '{"quality":["auto"]}']) {
    fs.writeFileSync(file, bad);
    expect(new FarBook(dir, storage).quality).toBe("auto");
  }
});
