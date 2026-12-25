import dns from "node:dns/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";
import { InvalidTarget, post, resolveTarget, target } from "./network";

vi.mock("node:dns/promises", () => ({
  default: { lookup: vi.fn(async () => [{ address: "127.0.0.1", family: 4 }]) },
}));

it.each([
  "http://web.push.apple.com/x",
  "https://127.0.0.1/x",
  "https://127.0.0.1:8080/x",
  "https://[::1]/x",
  "https://169.254.169.254/latest",
  "https://[fd00::1]/x",
  "https://10.0.0.1/x",
  "https://192.168.1.1/x",
  "https://172.16.0.1/x",
  "https://100.64.0.1/x",
  "https://2130706433/x",
  "https://0x7f000001/x",
  "https://foo.local/x",
  "https://foo.localhost/x",
  "https://foo.internal/x",
  "https://foo.lan/x",
  "https://user:pass@web.push.apple.com/x",
  "https://[::ffff:127.0.0.1]/x",
  "https://[::ffff:a9fe:a9fe]/x",
  "https://web.push.apple.com\t/x",
])("拒绝内网、伪装和非 HTTPS %s", raw => {
  expect(() => target(raw)).toThrow(InvalidTarget);
});

it.each([
  "https://example.org/x",
  "https://evil.com/x",
  "https://fcm.googleapis.com.evil.com/x",
  "https://127.0.0.1/x",
  "https://fcm.googleapis.com:8443/x",
])("Web Push 拒绝 %s", raw => {
  expect(() => target(raw)).toThrow(InvalidTarget);
});

it.each(["https://fcm.googleapis.com/send/x", "https://sub.push.apple.com/3/device/x"])("放行 %s", raw => {
  expect(target(raw).href).toBe(raw);
});

it.each(["127.0.0.1", "169.254.169.254", "10.1.2.3", "::1", "fd00::1"])("解析阶段拒绝非公网 IP %s", async host => {
  const url = new URL("https://" + (host.includes(":") ? "[" + host + "]" : host) + "/x");
  await expect(resolveTarget(url, new AbortController().signal)).rejects.toThrow(InvalidTarget);
});

it("DNS 把推送服务指向环回时拒绝", async () => {
  const url = target("https://web.push.apple.com/x");
  await expect(resolveTarget(url, new AbortController().signal)).rejects.toThrow(InvalidTarget);
  expect(dns.lookup).toHaveBeenCalledWith("web.push.apple.com", { all: true });
});

it("直接调用 post 也要在组包和连接本机前拒绝", async () => {
  const server = http.createServer();
  const connected = vi.fn();
  server.on("connection", connected);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const url = new URL("https://127.0.0.1:" + (server.address() as AddressInfo).port + "/push");
    const prepare = vi.fn(() => ({ headers: {}, body: Buffer.from("x") }));
    await expect(post(url, AbortSignal.timeout(3000), prepare)).rejects.toThrow(InvalidTarget);
    expect(prepare).not.toHaveBeenCalled();
    expect(connected).not.toHaveBeenCalled();
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
