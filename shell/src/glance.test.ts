import { EventEmitter } from "node:events";
import { randomInt } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { glanceMenu } from "./glance";

let dir: string;
const style = { lang: "zh", dark: true } as const;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "glance-menu-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function setup() {
  const send = vi.fn(), focus = vi.fn(), warn = vi.fn();
  const menu = glanceMenu(dir, vi.fn(), focus, warn);
  menu.attach(send, style);
  const seq = () => send.mock.calls.at(-1)![0].seq;
  return { menu, send, seq, focus, warn };
}

it("默认关闭，首次显示后才打勾并保存。重新打开记得选择，原生移除清掉选择", () => {
  const { menu, send, seq } = setup();
  expect(menu.checked).toBe(false);
  expect(send).not.toHaveBeenCalled();
  menu.toggle();
  expect(menu.checked).toBe(false);
  expect(setup().send).not.toHaveBeenCalled();
  menu.receive({ t: "glance", seq: seq(), enabled: true });
  expect(menu.checked).toBe(true);
  menu.detach();
  expect(send).toHaveBeenLastCalledWith({ ...style, seq: seq(), t: "glance", enabled: false });
  const next = setup();
  expect(next.send).toHaveBeenCalledWith({ ...style, seq: next.seq(), t: "glance", enabled: true });
  expect(next.menu.checked).toBe(false);
  next.menu.receive({ t: "glance", seq: next.seq(), enabled: true });
  next.menu.receive({ t: "glance", seq: next.seq(), enabled: false, action: "remove" });
  expect(next.menu.checked).toBe(false);
  expect(next.focus).not.toHaveBeenCalled();
  expect(setup().send).not.toHaveBeenCalled();
});

it("只有独立的开启回执能勾选，早到的点击、移除和异常消息不改变选择", () => {
  const { menu, focus, seq } = setup();
  menu.toggle();
  const on = { t: "glance", seq: seq(), enabled: true } as const;
  for (const action of ["pending", "new", "open", "remove"] as const) menu.receive({ ...on, action });
  menu.receive({ ...on, enabled: "true" } as unknown as typeof on);
  menu.receive({ ...on, extra: true } as typeof on);
  expect(menu.checked).toBe(false);
  expect(menu.take()).toBeUndefined();
  expect(focus).not.toHaveBeenCalled();
  expect(setup().send).not.toHaveBeenCalled();
  menu.receive(on);
  menu.receive(on);
  expect(menu.checked).toBe(true);
  expect(focus).not.toHaveBeenCalled();
  menu.receive({ ...on, action: "pending" });
  menu.receive({ ...on, enabled: false });
  menu.receive(on);
  expect(menu.take()).toBeUndefined();
  expect(menu.checked).toBe(false);
  expect(setup().send).not.toHaveBeenCalled();
});

it("重复连接、迟到的启动和移除、主题语言变更不会多开或恢复旧选择", () => {
  const { menu, focus, send, seq } = setup();
  menu.toggle();
  const first = seq();
  menu.toggle();
  menu.receive({ t: "glance", seq: first, enabled: true, action: "new" });
  expect(menu.checked).toBe(false);
  expect(focus).not.toHaveBeenCalled();
  menu.toggle();
  menu.receive({ t: "glance", seq: seq(), enabled: true });
  menu.receive({ t: "glance", seq: first, enabled: false, action: "remove" });
  expect(menu.checked).toBe(true);
  menu.attach(send, style);
  menu.style(style);
  expect(send).toHaveBeenCalledTimes(3);
  menu.style({ dark: false, lang: "en" });
  expect(send).toHaveBeenCalledTimes(4);
  const old = seq();
  menu.detach();
  expect(menu.available).toBe(false);
  menu.attach(send, style);
  expect(seq()).toBeGreaterThan(old);
  menu.receive({ t: "glance", seq: old, enabled: true, action: "pending" });
  menu.receive({ t: "glance", seq: old, enabled: true });
  expect(menu.checked).toBe(false);
  menu.receive({ t: "glance", seq: seq(), enabled: false });
  menu.style({ dark: false, lang: "en" });
  expect(menu.checked).toBe(false);
  expect(focus).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(6);
  expect(setup().send).not.toHaveBeenCalled();
});

it("唤起只排队最后一次动作，读一次就清空，关闭后不重放", () => {
  const { menu, focus, seq } = setup();
  menu.toggle();
  const on = { t: "glance", seq: seq(), enabled: true } as const;
  menu.receive(on);
  menu.receive({ ...on, action: "pending" });
  menu.receive({ ...on, action: "new" });
  expect(focus).toHaveBeenCalledTimes(2);
  expect(menu.take()).toBe("new");
  expect(menu.take()).toBeUndefined();
  menu.receive({ ...on, action: "open" });
  menu.toggle();
  expect(menu.take()).toBeUndefined();
  expect(setup().send).not.toHaveBeenCalled();
});

it("假外壳菜单只唤醒本地窗口，远程窗口和子帧不能拿走点击", async () => {
  const peer = new EventEmitter(), send = vi.fn(), focus = vi.fn(), disconnect = vi.fn();
  const frame = { url: "" };
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: frame, getURL: () => frame.url, setWindowOpenHandler() {}, send: vi.fn(),
  });
  const ipc = Object.assign(new EventEmitter(), { handle() {} });
  const monitor = Object.assign(new EventEmitter(), {
    isOnBatteryPower: () => false, getSystemIdleState: () => "active", getSystemIdleTime: () => 0,
  });
  const app = Object.assign(new EventEmitter(), {
    setName() {}, setPath() {}, getPath: () => dir, requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(), commandLine: { appendSwitch() {} },
  });
  let toggle!: { checked: boolean; click(): void };
  vi.useFakeTimers();
  vi.stubGlobal("process", { ...process, platform: "darwin", env: { HOME: dir, SHARK_HOME: dir, SHARK_ADOPT: "1" },
    connected: true, send, on: peer.on.bind(peer), off: peer.off.bind(peer) });
  vi.doMock("./far", () => ({ registerFar() {}, setupFar: () => ({ api: {}, disconnect, close() {}, look() {} }) }));
  vi.doMock("./web", () => ({ setupWeb() {}, closeWeb() {} }));
  vi.doMock("node:child_process", () => ({ fork: vi.fn(), execFile: vi.fn() }));
  vi.doMock("electron", () => ({
    app, ipcMain: ipc, powerMonitor: monitor, nativeTheme: {},
    session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
    screen: Object.assign(new EventEmitter(), { getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 800 } }) }),
    Menu: { setApplicationMenu() {}, buildFromTemplate(list: { label: string; submenu: (typeof toggle & { type: string })[] }[]) {
      toggle = list.find(x => x.label === "显示")!.submenu.find(x => x.type === "checkbox")!;
    } },
    BrowserWindow: class extends EventEmitter {
      webContents = contents;
      loadURL(url: string) { frame.url = url; }
      isMinimized() { return false; }
      show() {}
      focus = focus;
    },
  }));
  try {
    vi.resetModules();
    await import("./main");
    await vi.advanceTimersByTimeAsync(0);
    peer.emit("message", { t: "adopt", port: randomInt(50000, 60000), key: "fixture" });
    expect(toggle.checked).toBe(false);
    toggle.click();
    const m = send.mock.calls.at(-1)![0];
    expect(m).toMatchObject({ t: "glance", enabled: true });
    peer.emit("message", { t: "glance", seq: m.seq, enabled: true, action: "new" });
    expect(toggle.checked).toBe(false);
    expect(focus).not.toHaveBeenCalled();
    peer.emit("message", { t: "glance", seq: m.seq, enabled: true });
    expect(toggle.checked).toBe(true);
    expect(focus).not.toHaveBeenCalled();
    peer.emit("message", { t: "glance", seq: m.seq, enabled: true, action: "new" });
    expect(focus).toHaveBeenCalledOnce();
    expect(contents.send).toHaveBeenCalledWith("glance:change");
    expect(disconnect).not.toHaveBeenCalled();
    const take = (sender: unknown, senderFrame: unknown) => {
      const e = { sender, senderFrame, returnValue: undefined };
      ipc.emit("glance:take", e);
      return e.returnValue;
    };
    expect(take({}, frame)).toBeNull();
    expect(take(contents, { ...frame })).toBeNull();
    expect(take(contents, frame)).toBe("new");
    expect(take(contents, frame)).toBeNull();
    monitor.emit("shutdown");
    expect(send.mock.calls.at(-1)![0]).toMatchObject({ t: "glance", enabled: false });
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.doUnmock("./far");
    vi.doUnmock("./web");
    vi.doUnmock("node:child_process");
    vi.doUnmock("electron");
    vi.resetModules();
  }
});
