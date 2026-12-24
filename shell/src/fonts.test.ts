import { expect, it, vi } from "vitest";
import fs from "node:fs";
import { get } from "node:http";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gateway } from "../../hub/src/remote/gateway";
import { isolate } from "./far";

vi.mock("electron", () => ({}));

it("网页与 Mac 窗口只取启动时登记的普通字体分片，附近设备端口不发文件", async () => {
  const dir = fs.mkdtempSync(join(tmpdir(), "shoal-fonts-"));
  const folder = join(dir, "f"), good = "shoalserif-400-01-a.woff2", bold = "shoalserif-600-abc.woff2";
  fs.mkdirSync(folder);
  const bad = ["shoalserif-500-a.woff2", "shoalserif-400-ABC.woff2", "shoalserif-600-.woff2", "shoalserif-400-a.woff2.js"];
  for (const file of [good, bold, ...bad]) fs.writeFileSync(join(folder, file), "font");
  const link = "shoalserif-400-link.woff2", sub = "shoalserif-400-dir.woff2";
  fs.symlinkSync(good, join(folder, link));
  fs.mkdirSync(join(folder, sub));
  const hooks = { now: Date.now, connect() {}, receive() {}, allowed: () => false, disconnect() {}, stop() {} };
  const web = gateway(dir, "127.0.0.1", hooks), near = gateway(dir, "127.0.0.1", { ...hooks, nearPort: 0 });
  let handle!: (r: { url: string; method: string }) => Promise<Response>;
  let allow!: (request: { url: string }, done: (result: { cancel: boolean }) => void) => void;
  const dispose = isolate({
    closeAllConnections() {},
    protocol: { handle: (_: string, fn: typeof handle) => { handle = fn; }, unhandle() {} },
    webRequest: { onBeforeRequest: (fn: typeof allow) => { allow = fn; }, onBeforeSendHeaders() {} },
    setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, setDevicePermissionHandler() {}, setDisplayMediaRequestHandler() {},
  } as unknown as Electron.Session, dir, () => "");
  // 用原始 path，避免测试客户端先把编码的上级目录折叠。
  const request = (port: number, path: string) => new Promise<Response>((resolve, reject) => {
    get({ hostname: "127.0.0.1", port, path }, res => {
      let body = "";
      res.on("data", b => body += b);
      res.on("end", () => resolve(new Response(body, { status: res.statusCode, headers: res.headers as HeadersInit })));
    }).on("error", reject);
  });
  try {
    const port = (await web.port)!, local = (await near.port)!;
    const late = "shoalserif-400-late.woff2";
    fs.writeFileSync(join(folder, late), "late");
    for (const name of [good, bold, ...bad, link, sub, late, "../f/" + good, "%2e%2e/f/" + good,
      "%252e%252e%252ff%252f" + good, "..\\f\\" + good, good + "?x", "shoalserif-400-" + "a".repeat(1024) + ".woff2"]) {
      const path = "/f/" + name, url = "shoal-far://phone" + path, valid = name === good || name === bold;
      const done = vi.fn();
      allow({ url }, done);
      expect(done).toHaveBeenCalledWith({ cancel: !valid });
      expect((await request(local, path)).status).toBe(404);
      for (const r of [await request(port, path), await handle({ url, method: "GET" })]) {
        expect(r.status, name).toBe(valid ? 200 : 404);
        if (!valid) continue;
        expect(r.headers.get("content-type")).toBe("font/woff2");
        expect(r.headers.get("cache-control")).toContain("immutable");
        expect(r.headers.get("content-security-policy")).toContain("font-src 'self'");
        expect(await r.text()).toBe("font");
      }
    }
    fs.unlinkSync(join(folder, good));
    fs.symlinkSync(bold, join(folder, good));
    expect((await request(port, "/f/" + good)).status).toBe(404);
    expect((await handle({ url: "shoal-far://phone/f/" + good, method: "GET" })).status).toBe(404);
  } finally {
    dispose();
    web.close();
    near.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
