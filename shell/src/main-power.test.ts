import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, vi } from "vitest";

test.each([false, true])("主窗口核验、电源重连和采集窗口重建，接管=%s", async adopted => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "far-main-"));
  const peer = () => Object.assign(new EventEmitter(), { connected: true, send: vi.fn(), stdout: new EventEmitter(), stderr: new EventEmitter() });
  const parent = peer(), first = peer(), second = peer();
  const fork = vi.fn().mockReturnValueOnce(adopted ? second : first).mockReturnValue(second);
  const monitor = Object.assign(new EventEmitter(), { isOnBatteryPower: () => false, getSystemIdleState: () => "active", getSystemIdleTime: () => 21 });
  const frame = { url: "" };
  const contents = Object.assign(new EventEmitter(), { mainFrame: frame, getURL: () => frame.url, setWindowOpenHandler() {}, session: { setPermissionRequestHandler() {}, setDisplayMediaRequestHandler() {} } });
  const made: EventEmitter[] = [];
  const handlers = new Map<string, (event: unknown) => unknown>();
  const app = Object.assign(new EventEmitter(), {
    setName() {}, setPath() {}, getPath: () => home, requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(), getPreferredSystemLanguages: () => ["zh"], commandLine: { appendSwitch() {} },
  });
  vi.useFakeTimers();
  // 不让测试的接管消息进入 Vitest 自己的进程通道。
  vi.stubGlobal("process", { ...process, env: { ...process.env, SHARK_HOME: home, SHARK_ADOPT: adopted ? "1" : "" },
    connected: true, send: parent.send, on: parent.on.bind(parent), off: parent.off.bind(parent) });
  vi.doMock("node:child_process", () => ({
    fork, execFile: (_p: string, _args: unknown, _opts: unknown, done: (err: null, out: string) => void) => { done(null, ""); return {}; },
  }));
  vi.doMock("./web", () => ({ setupWeb() {}, closeWeb() {} }));
  vi.doMock("electron", () => ({
    app, powerMonitor: monitor, protocol: { registerSchemesAsPrivileged() {} }, safeStorage: {},
    session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
    screen: Object.assign(new EventEmitter(), { getPrimaryDisplay: () => ({ workAreaSize: { width: 1400, height: 900 } }) }),
    Menu: { setApplicationMenu() {}, buildFromTemplate() {} },
    ipcMain: { on() {}, handle: (name: string, fn: (event: unknown) => unknown) => handlers.set(name, fn) },
    BrowserWindow: class extends EventEmitter {
      webContents = contents;
      constructor() { super(); made.push(this); }
      loadURL(url: string) { frame.url = url; }
      destroy() { this.emit("closed"); }
    },
  }));
  try {
    vi.resetModules();
    await import("./main");
    await vi.advanceTimersByTimeAsync(0);
    const hub = adopted ? parent : first;
    hub.emit("message", { t: adopted ? "adopt" : "ready", port: 52611, key: "test" });
    const start = { t: "power", why: "start", locked: false, ac: true };
    expect(hub.send.mock.calls.at(-1)?.[0]).toEqual(start);
    const list = handlers.get("far:list")!;
    expect(await list({ sender: contents, senderFrame: frame })).toEqual([]);
    expect(() => list({ sender: new EventEmitter(), senderFrame: frame })).toThrow();
    expect(() => list({ sender: contents, senderFrame: { ...frame } })).toThrow();
    hub.emit(adopted ? "disconnect" : "exit");
    expect(monitor.listenerCount("resume")).toBe(0);
    await vi.advanceTimersByTimeAsync(501);
    second.emit("message", { t: "ready", port: 52612 });
    expect(second.send.mock.calls[0][0]).toEqual(start);
    expect(monitor.listenerCount("resume")).toBe(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(second.send.mock.calls[1][0]).toEqual({ t: "idle", secs: 21 });

    // 连着时采集窗口崩了就重建，隔得越来越久；断开后不再管它。
    const before = made.length;
    second.emit("message", { t: "remote", stage: "live" });
    expect(made.length).toBe(before + 1);
    for (const [i, wait] of [1000, 2000, 5000, 10_000, 10_000].entries()) {
      made.at(-1)!.emit("closed");
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(made.length).toBe(before + 1 + i);
      await vi.advanceTimersByTimeAsync(1);
      expect(made.length).toBe(before + 2 + i);
    }
    second.emit("message", { t: "remote", stage: "standby" });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(made.length).toBe(before + 6);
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
