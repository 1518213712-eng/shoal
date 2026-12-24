import { createDecipheriv, createECDH, randomBytes } from "node:crypto";
import type { LookupAddress } from "node:dns";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import type { RequestOptions } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Notify, type Bark } from "./index";
import { target } from "./network";

const ip = "93.184.216.34";
let port: number, server: http.Server, dir: string, hub: Notify, devices: string[], active: boolean;
let replies: number[], received: { path: string; headers: http.IncomingHttpHeaders; body: Buffer }[];
const web = {
  endpoint: "https://web.push.apple.com/secret-id",
  auth: randomBytes(16).toString("base64url"),
  p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
};
const bark: Bark = { key: "private_device_key", server: "https://bark.example.org:8443/custom/" };
const options = () => ({ dir, devices: () => devices, current: () => ({ foreground: [], active }), subject: "mailto:a@example.org" });
const notice = () => ({ kind: "done" as const, title: "private title", talk: "t", id: "a:1", at: Date.now(), expires: Date.now() + 60000 });

const lookup = vi.hoisted(() => vi.fn<() => Promise<LookupAddress[]>>());
vi.mock("node:dns/promises", () => ({ default: { lookup } }));
vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn() }));
// 只替换 TLS 出口。即使校验出错，测试也只能到本机随机端口。
vi.mock("node:https", () => ({ default: {
  request: (url: URL, options: RequestOptions, handler: (res: http.IncomingMessage) => void) => {
    options.lookup!(url.hostname, {}, (_err, address) => expect(address).toBe(ip));
    return http.request({ host: "127.0.0.1", port, path: url.pathname, method: options.method, signal: options.signal,
      headers: options.headers, agent: false }, handler);
  },
} }));

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "notify-"));
  devices = ["a", "b"];
  active = true;
  received = [];
  replies = [];
  lookup.mockResolvedValue([{ address: ip, family: 4 }]);
  server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ path: req.url!, headers: req.headers, body: Buffer.concat(chunks) });
    const status = replies.shift() ?? 200;
    if (!status) return;
    if (status === 429) res.setHeader("Retry-After", "3");
    if (status === 302) res.setHeader("Location", "https://127.0.0.1/private");
    res.writeHead(status < 0 ? 200 : status);
    res.end(JSON.stringify({ code: Math.abs(status) }));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as { port: number }).port;
  hub = new Notify(options());
});
afterEach(async () => {
  hub.close();
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  vi.restoreAllMocks();
  vi.resetAllMocks();
  rmSync(dir, { recursive: true });
});

it("accepts only the documented Web Push hosts with HTTPS", () => {
  for (const host of ["web.push.apple.com", "fcm.googleapis.com", "updates.push.services.mozilla.com", "wns2-db5p.notify.windows.com"]) {
    expect(target("https://" + host + "/send/x", "web").hostname).toBe(host);
  }
  for (const raw of [
    "https://push.apple.com.evil.org/x", "https://notpush.apple.com/x", "https://badnotify.windows.com/x",
    "https://fake.fcm.googleapis.com/x", "https://example.com/send", "https://fcm.googleapis.com:8443/send",
    "https://updates.push.services.mozilla.com.evil.org/x", "https://fcm.googleapis.com/",
    "https://fcm.googleapis.com@evil.org/x", "https://fcm.googleapis.com./x", "https://.push.apple.com/x",
  ]) expect(() => target(raw, "web")).toThrow();
});

it("rejects invalid, reserved, private, abbreviated and mapped addresses on both paths", () => {
  for (const raw of [
    "", "x", "https://", "http://fcm.googleapis.com/x", "file:///x", "https://@web.push.apple.com/x",
    "https://x:y@fcm.googleapis.com/x", "https://fcm.googleapis.com/x#fragment", "https://web.push.apple.com\\x",
    "https://web.push.apple.com/\nx", "https://localhost", "https://box.local", "https://x.internal",
    ...["127.1", "0x7f000001", "2130706433", "0", "10.1.2.3", "172.31.2.3", "192.168.1.1", "100.64.0.1",
      "169.254.169.254", "198.18.0.1", "224.1.2.3", "255.255.255.255", "[::]", "[::1]", "[::ffff:127.0.0.1]",
      "[fc00::1]", "[fe80::1]", "[64:ff9b::a00:1]", "[2002:7f00:1::]", "[2001:db8::1]"].map(host => "https://" + host + "/x"),
  ]) for (const way of ["web", "bark"] as const) expect(() => target(raw, way)).toThrow();
});

it("rejects mixed DNS at registration and a changed address at delivery", async () => {
  lookup.mockResolvedValueOnce([{ address: ip, family: 4 }, { address: "::1", family: 6 }]);
  await expect(hub.call("a", "notify.bark", bark)).rejects.toThrow("invalid notification target");
  await hub.call("a", "notify.web", web);
  lookup.mockResolvedValue([{ address: "10.0.0.4", family: 4 }]);
  await expect(hub.call("a", "notify.test", {})).rejects.toThrow("notification failed");
  expect(received).toHaveLength(0);
  expect(sleep).not.toHaveBeenCalled();
});

it("keeps private state, restores subscriptions and removes forgotten devices even after restart", async () => {
  const pem = join(dir, "notify.pem"), file = join(dir, "notify.json");
  expect(existsSync(pem)).toBe(false);
  const { key } = await hub.call("a", "notify.state", {});
  await hub.call("a", "notify.web", web);
  await hub.call("b", "notify.bark", bark);
  for (const path of [pem, file]) expect(statSync(path).mode & 0o777).toBe(0o600);
  hub.close();
  devices = ["a"];
  hub = new Notify(options());
  expect(readFileSync(file, "utf8")).not.toContain(bark.key);
  await expect(hub.call("b", "notify.state", {})).rejects.toThrow("unknown device");
  expect(await hub.call("a", "notify.state", {})).toMatchObject({ key, way: "web" });
  await hub.call("a", "notify.test", {});
  await hub.call("a", "notify.test", {});
  const { headers, body } = received[0];
  expect(headers.authorization).toContain("k=" + key);
  expect(headers.authorization).toBe(received[1].headers.authorization);
  expect(headers["content-encoding"]).toBe("aes128gcm");
  expect(headers.ttl).toMatch(/^\d+$/);
  expect(body).not.toEqual(received[1].body);
  hub.forget("a");
  expect(readFileSync(file, "utf8")).not.toContain(web.endpoint);
});

it("malformed credentials and invalid filters cannot replace a working subscription", async () => {
  await hub.call("a", "notify.bark", bark);
  for (const bad of [{ ...web, auth: "bad" }, { ...web, p256dh: "A".repeat(87) }]) {
    await expect(hub.call("a", "notify.web", bad)).rejects.toThrow("invalid notification target");
  }
  await expect(hub.call("a", "notify.bark", { ...bark, encryptionKey: "bad" } as Bark)).rejects.toThrow();
  await expect(hub.call("a", "notify.set", { on: ["other" as never] })).rejects.toThrow();
  expect((await hub.call("a", "notify.state", {})).way).toBe("bark");
});

it.each([404, 410])("deletes an expired web subscription (%i)", async status => {
  replies = [status];
  await hub.call("a", "notify.web", web);
  await expect(hub.call("a", "notify.test", {})).rejects.toThrow();
  expect((await hub.call("a", "notify.state", {})).way).toBeUndefined();
  expect(readFileSync(join(dir, "notify.json"), "utf8")).not.toContain(web.auth);
  expect(received).toHaveLength(1);
});

it("never follows redirects; handles Bark errors in HTTP 200", async () => {
  replies = [302, -400];
  await hub.call("a", "notify.bark", bark);
  for (let i = 0; i < 2; i++) await expect(hub.call("a", "notify.test", {})).rejects.toThrow();
  expect(received.map(r => r.path)).toEqual(["/custom/push", "/custom/push"]);
  expect(sleep).not.toHaveBeenCalled();
});

it("honors Retry-After and stops after three retries", async () => {
  replies = [429, 503, 503, 503];
  await hub.call("a", "notify.web", web);
  await expect(hub.call("a", "notify.test", {})).rejects.toThrow();
  expect(received).toHaveLength(4);
  expect(received[0].headers.topic).toMatch(/^[\w-]{22}$/);
  expect(new Set(received.map(r => r.headers.topic)).size).toBe(1);
  expect(vi.mocked(sleep).mock.calls.map(c => c[0])).toEqual([3000, 2000, 4000]);
});

it("aborts a stalled request and recovers with backoff", async () => {
  replies = [0, 200];
  await hub.call("a", "notify.web", web);
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementationOnce(() => timeout(150));
  await hub.call("a", "notify.test", {});
  expect(received).toHaveLength(2);
  expect(vi.mocked(sleep).mock.calls[0][0]).toBe(1000);
});

it("stops retrying when the event changes, including during DNS", async () => {
  replies = [503];
  await hub.call("a", "notify.web", web);
  vi.mocked(sleep).mockImplementationOnce(async () => { active = false; });
  hub.emit(notice());
  await vi.waitFor(() => expect(sleep).toHaveBeenCalledTimes(1));
  active = true;
  hub.emit({ ...notice(), id: "b" });
  active = false;
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(received).toHaveLength(1);
});

it("Bark sends only generic text unless encrypted, and preserves the deep link", async () => {
  const event = notice();
  await hub.call("a", "notify.bark", { key: bark.key });
  hub.emit(event);
  await vi.waitFor(() => expect(received).toHaveLength(1));
  const generic = JSON.parse(received[0].body.toString());
  expect(received[0].path).toBe("/push");
  expect(generic).toEqual({ device_key: bark.key, id: expect.any(String), title: "群游", body: "已完成", url: "shoal://notify?kind=done&id=a%3A1&talk=t" });
  const encryptionKey = "0123456789abcdef";
  await hub.call("a", "notify.bark", { ...bark, encryptionKey } as Bark);
  hub.emit({ ...event, id: "a:2" });
  await vi.waitFor(() => expect(received).toHaveLength(2));
  const { iv, ciphertext, ...rest } = JSON.parse(received[1].body.toString());
  expect(rest).toEqual({ device_key: bark.key, id: expect.any(String) });
  const decipher = createDecipheriv("aes-128-cbc", encryptionKey, iv);
  const decrypted = decipher.update(ciphertext, "base64", "utf8") + decipher.final("utf8");
  expect(JSON.parse(decrypted)).toMatchObject({ title: event.title, url: "shoal://notify?kind=done&id=a%3A2&talk=t" });
  expect(readFileSync(join(dir, "notify.json"), "utf8")).not.toContain(event.title);
});

it("forgets evicted devices and pending registrations without disturbing other phones", async () => {
  await hub.call("a", "notify.web", web);
  await hub.call("b", "notify.bark", bark);
  const pending = hub.call("a", "notify.bark", bark);
  devices = ["b"];
  hub.syncDevices();
  devices.push("a");
  await expect(pending).rejects.toThrow("invalid notification target");
  expect((await hub.call("a", "notify.state", {})).way).toBeUndefined();
  expect((await hub.call("b", "notify.state", {})).way).toBe("bark");
  expect(readFileSync(join(dir, "notify.json"), "utf8")).not.toContain(web.endpoint);
});

it("rechecks time after a rate limit and skips retries that would outlive the event", async () => {
  await hub.call("a", "notify.web", web);
  replies = [429];
  hub.emit({ ...notice(), expires: Date.now() + 2000 });
  await vi.waitFor(() => expect(received).toHaveLength(1));
  expect(sleep).not.toHaveBeenCalled();
});

it("identical browser renewal preserves retries while turning off cancels them", async () => {
  await hub.call("a", "notify.web", web);
  replies = [503, 200, 503];
  vi.mocked(sleep).mockImplementationOnce(async () => { await hub.call("a", "notify.web", web); });
  await hub.call("a", "notify.test", {});
  vi.mocked(sleep).mockImplementationOnce(async () => { await hub.call("a", "notify.off", {}); });
  await expect(hub.call("a", "notify.test", {})).rejects.toThrow();
  expect(received).toHaveLength(3);
  expect((await hub.call("a", "notify.state", {})).way).toBeUndefined();
});
