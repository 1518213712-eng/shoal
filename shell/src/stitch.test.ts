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
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ t: "web", site: "stitch", state: "fail", reason: "helper" })));
  } finally {
    vi.doUnmock("electron");
    vi.unstubAllGlobals();
  }
});

test("退出时取消静默读，Cookie 和 WebKit 进程的旧回话都不能越过退出代号", async () => {
  vi.resetModules();
  const send = vi.fn();
  let cookies!: (value: object[]) => void, text!: (value: object) => void, exit!: () => void;
  const stop = vi.fn();
  const clearStorageData = vi.fn(async () => {});
  const get = vi.fn(() => new Promise<object[]>(resolve => { cookies = resolve; }));
  vi.stubGlobal("process", { ...process, versions: { ...process.versions, chrome: "123.0" } });
  vi.doMock("electron", () => ({ app: { isPackaged: true }, session: { fromPartition: () => ({ cookies: { get }, clearStorageData }) } }));
  vi.doMock("./webkit", () => ({
    storeId: String, countCookies: async () => 2, clearStore: async () => {}, killAllWebKit() {},
    openWebKit: () => ({ stop, on: (listener: typeof text) => { text = listener; }, onExit(fn: () => void) { exit = fn; } }),
  }));
  try {
    const web = await import("./web");
    web.setupWeb({ send, log: vi.fn() });
    web.askWeb(["openai"], "first");
    web.askWeb(["google"], "second");
    await vi.waitFor(() => expect(text).toBeTypeOf("function"));
    web.forgetWeb("openai");
    web.forgetWeb("google");
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(stop).toHaveBeenCalled();
    expect(clearStorageData).toHaveBeenCalled();
    for (const [message] of send.mock.calls) expect(message).toMatchObject({ state: "out", generation: expect.any(Number) });
    cookies([]);
    text({ t: "text", text: "Prepay balance US$12.34" });
    exit();
    await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(2);
    const version = send.mock.calls.find(([m]) => m.site === "openai")![0].generation;
    web.askWeb(["openai"], "third");
    cookies([]);
    await vi.waitFor(() => expect(send).toHaveBeenLastCalledWith(expect.objectContaining({
      state: "fail", site: "openai", request: "third", generation: version,
    })));
    web.closeWeb();
  } finally {
    vi.doUnmock("./webkit");
    vi.doUnmock("electron");
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});
