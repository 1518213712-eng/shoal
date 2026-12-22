import { EventEmitter } from "node:events";
import { expect, test, vi } from "vitest";

test("谷歌登录页的请求换成 Firefox 标识；Stitch 改走系统 WebKit，不开 Electron 窗口；小程序起不来不把外壳带崩", async () => {
  let headers: ((d: object, done: (r: object) => void) => void) | undefined;
  const loadURL = vi.fn(async () => {});
  const send = vi.fn();
  class Window extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      getURL: () => "https://accounts.google.com/", isDestroyed: () => false, setWindowOpenHandler() {}, mainFrame: { framesInSubtree: [] },
    });
    loadURL = loadURL;
    isDestroyed() { return false; }
    once() { return this; }
    destroy() { this.emit("closed"); }
  }
  vi.stubGlobal("process", { ...process, versions: { ...process.versions, chrome: "123.0" }, env: { ...process.env, SHARK_WEBKIT_BIN: "/nonexistent/sp-web" } });
  vi.doMock("electron", () => ({
    app: { isPackaged: true }, BrowserWindow: Window,
    session: { fromPartition: () => ({
      setUserAgent() {}, setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, setDevicePermissionHandler() {}, on() {},
      webRequest: { onBeforeSendHeaders: (_f: unknown, fn: (d: object, done: (r: object) => void) => void) => { headers = fn; } },
    }) },
  }));
  try {
    const { setupWeb, openWeb } = await import("./web");
    setupWeb({ send, log: vi.fn() });
    // 别的站点仍走 Electron：在里面点「用谷歌登录」时，谷歌登录页的请求换成 Firefox 标识，去掉 Sec-CH-UA*
    openWeb("anthropic");
    expect(loadURL).toHaveBeenCalledWith("https://platform.claude.com/login");
    let out: { requestHeaders?: Record<string, string> } = {};
    headers!({ url: "https://accounts.google.com/v3/signin", requestHeaders: { "User-Agent": "Chrome", "sec-ch-ua": "x", "Sec-CH-UA-Mobile": "?0", Accept: "*/*" } }, (r) => { out = r; });
    expect(out.requestHeaders).toEqual({ Accept: "*/*", "User-Agent": expect.stringMatching(/Firefox\/\d+\.0$/) });
    loadURL.mockClear();
    openWeb("stitch");
    expect(loadURL).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ t: "web", site: "stitch", state: "out" })));
  } finally {
    vi.doUnmock("electron");
    vi.unstubAllGlobals();
  }
});
