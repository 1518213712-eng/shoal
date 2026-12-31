import { EventEmitter } from "node:events";
import { randomInt } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, vi } from "vitest";
import type { RemoteNotice } from "../../product/shell";

test.each([false, true])("主窗口核验、电源重连和采集窗口重建，接管=%s", async adopted => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "far-main-"));
  const port = randomInt(49152, 65534);
  const peer = () => Object.assign(new EventEmitter(), { connected: true, send: vi.fn(), kill: vi.fn(), stdout: new EventEmitter(), stderr: new EventEmitter() });
  const parent = peer(), first = peer(), second = peer();
  const notify = (source: typeof first, m: RemoteNotice) => source.emit("message", { t: "remote", ...m });
  const third = peer(), prompt = vi.fn(async () => ({ response: 0 }));
  second.send.mockImplementation(m => { if (m.t === "ping") second.emit("message", { t: "pong" }); });
  const fork = vi.fn().mockReturnValueOnce(adopted ? second : first).mockReturnValue(second);
  const monitor = Object.assign(new EventEmitter(), { isOnBatteryPower: () => false, getSystemIdleState: () => "active", getSystemIdleTime: () => 21 });
  const powerSaveBlocker = { start: vi.fn(() => 7), stop: vi.fn() };
  const made: FakeWindow[] = [];
  // 主窗口和每一代采集窗口各有自己的发送者、页面地址和节流记录。
  class FakeWindow extends EventEmitter {
    readonly webContents = Object.assign(new EventEmitter(), {
      setBackgroundThrottling: vi.fn(), mainFrame: { url: "" }, getURL: () => this.webContents.mainFrame.url,
      setWindowOpenHandler() {}, session: { setPermissionRequestHandler() {}, setDisplayMediaRequestHandler() {} },
    });
    constructor(readonly options: Electron.BrowserWindowConstructorOptions) { super(); made.push(this); }
    loadURL(url: string) { this.webContents.mainFrame.url = url; }
    destroy = vi.fn(() => this.emit("closed"));
  }
  const captureWindow = (count: number, at: number) => {
    expect(made).toHaveLength(1 + count);
    const eye = made.at(-1)!;
    expect(eye.webContents.getURL()).toBe(`http://127.0.0.1:${at}/capture/index.html`);
    expect(eye.options.webPreferences?.backgroundThrottling).toBe(false);
    return eye;
  };
  const handlers = new Map<string, (event: unknown) => unknown>();
  const app = Object.assign(new EventEmitter(), {
    setName() {}, setPath() {}, getPath: () => home, requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(), getPreferredSystemLanguages: () => ["zh"], commandLine: { appendSwitch() {} },
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  // 不让测试的接管消息进入 Vitest 自己的进程通道。
  vi.stubGlobal("process", { ...process, env: { ...process.env, HOME: home, SHARK_HOME: home, SHARK_ADOPT: adopted ? "1" : "" },
    connected: true, send: parent.send, on: parent.on.bind(parent), off: parent.off.bind(parent) });
  vi.doMock("node:child_process", () => ({
    fork, execFile: (_p: string, _args: unknown, _opts: unknown, done: (err: null, out: string) => void) => { done(null, ""); return {}; },
  }));
  vi.doMock("./web", () => ({ setupWeb() {}, closeWeb() {} }));
  vi.doMock("electron", () => ({
    app, dialog: { showMessageBox: prompt }, powerSaveBlocker, powerMonitor: monitor, protocol: { registerSchemesAsPrivileged() {} }, safeStorage: {},
    session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
    screen: Object.assign(new EventEmitter(), { getPrimaryDisplay: () => ({ workAreaSize: { width: 1400, height: 900 } }) }),
    Menu: { setApplicationMenu() {}, buildFromTemplate() {} },
    ipcMain: { on() {}, handle: (name: string, fn: (event: unknown) => unknown) => handlers.set(name, fn) },
    BrowserWindow: FakeWindow,
  }));
  try {
    vi.resetModules();
    await import("./main");
    await vi.advanceTimersByTimeAsync(0);
    const hub = adopted ? parent : first;
    hub.emit("message", { t: adopted ? "adopt" : "ready", port, key: "test" });
    const start = { t: "power", why: "start", locked: false, ac: true };
    expect(hub.send.mock.calls.at(-1)?.[0]).toEqual(start);
    expect(made).toHaveLength(1);
    const contents = made[0]!.webContents, frame = contents.mainFrame;
    const list = handlers.get("far:list")!;
    expect(await list({ sender: contents, senderFrame: frame })).toEqual([]);
    expect(() => list({ sender: new EventEmitter(), senderFrame: frame })).toThrow();
    expect(() => list({ sender: contents, senderFrame: { ...frame } })).toThrow();

    // 旧后台没有说明要看屏，单凭前台连接只能保活。
    hub.emit("message", { t: "remote", stage: "live" });
    expect(made).toHaveLength(1);
    expect(powerSaveBlocker.start).toHaveBeenCalledWith("prevent-app-suspension");
    const chat: RemoteNotice = { stage: "live", idle: false, capture: false };
    const watching = { ...chat, capture: true };
    notify(hub, chat);
    expect(made).toHaveLength(1);
    notify(hub, watching);
    const firstEye = captureWindow(1, port);
    expect(() => list({ sender: firstEye.webContents, senderFrame: firstEye.webContents.mainFrame })).toThrow();
    notify(hub, chat);
    await vi.advanceTimersByTimeAsync(4999);
    firstEye.webContents.setBackgroundThrottling.mockClear();
    notify(hub, watching);
    await vi.advanceTimersByTimeAsync(1);
    expect(captureWindow(1, port)).toBe(firstEye);
    expect(firstEye.destroy).not.toHaveBeenCalled();
    expect(firstEye.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false);
    expect(powerSaveBlocker.start).toHaveBeenCalledTimes(1);
    expect(powerSaveBlocker.stop).not.toHaveBeenCalled();

    notify(hub, { ...chat, idle: true });
    expect(powerSaveBlocker.stop).toHaveBeenCalledWith(7);
    expect(firstEye.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true);
    expect(firstEye.destroy).toHaveBeenCalledOnce();
    notify(hub, chat);
    expect(made).toHaveLength(2);
    notify(hub, watching);
    const resumed = captureWindow(2, port);
    expect(resumed).not.toBe(firstEye);
    expect(powerSaveBlocker.start).toHaveBeenCalledTimes(2);
    hub.emit(adopted ? "disconnect" : "exit");
    expect(resumed.destroy).toHaveBeenCalledOnce();
    expect(powerSaveBlocker.stop).toHaveBeenCalledTimes(2);
    expect(monitor.listenerCount("resume")).toBe(0);
    await vi.advanceTimersByTimeAsync(501);
    second.emit("message", { t: "ready", port: port + 1 });
    expect(second.send.mock.calls[0][0]).toEqual(start);
    expect(monitor.listenerCount("resume")).toBe(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(second.send).toHaveBeenCalledWith({ t: "idle", secs: 21 }, expect.any(Function));
    expect(second.send).toHaveBeenCalledWith({ t: "ping" }, expect.any(Function));

    // 只有看屏时才按退避间隔重建。断开后即使再等，也不应复活。
    notify(second, chat);
    expect(made).toHaveLength(3);
    notify(second, watching);
    let eye = captureWindow(3, port + 1);
    const waits = [1000, 2000, 5000, 10_000, 10_000];
    const beforeCrashes = made.length;
    for (const [i, wait] of waits.entries()) {
      eye.emit("closed");
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(made).toHaveLength(beforeCrashes + i);
      await vi.advanceTimersByTimeAsync(1);
      eye = captureWindow(3 + i + 1, port + 1);
    }
    notify(second, { stage: "standby", idle: false, capture: false });
    expect(eye.destroy).toHaveBeenCalledOnce();
    expect(powerSaveBlocker.start).toHaveBeenCalledTimes(3);
    expect(powerSaveBlocker.stop).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(made).toHaveLength(beforeCrashes + waits.length);
    // 不给旧进程发 exit，仍须重开。旧的 ready 不能抢回刚换的端口。
    expect(prompt).not.toHaveBeenCalled();
    second.send.mockReset();
    fork.mockReturnValue(third);
    second.emit("message", { t: "pong" });
    await vi.advanceTimersByTimeAsync(14999);
    expect(prompt).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1001);
    expect(prompt).toHaveBeenCalledOnce();
    expect(second.kill).toHaveBeenCalledWith("SIGKILL");
    expect(fork.mock.calls.at(-1)?.[2]?.env.SHARK_PORT).toBe("0");
    third.emit("message", { t: "ready", port: port + 2 });
    second.emit("message", { t: "ready", port: port + 1 });
    expect(frame.url).toBe(`http://127.0.0.1:${port + 2}/`);
    monitor.emit("shutdown");
    expect(monitor.listenerCount("resume")).toBe(0);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.doUnmock("electron");
    vi.doUnmock("./web");
    vi.doUnmock("node:child_process");
    fs.rmSync(home, { recursive: true });
  }
});
