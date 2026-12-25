import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { Revive, busyStatus, forceKillAllowed, restartAllowed, safeSend, saveName, shouldPromptForBusy, trayFile, copyOut } from "./main-reliability";

test("busy 回复能区分没有任务和没有回复", () => {
  expect(busyStatus({ t: "busy", n: 0 })).toEqual({ known: true, count: 0 });
  expect(busyStatus({ t: "busy", n: 2 })).toEqual({ known: true, count: 2 });
  expect(busyStatus(undefined)).toEqual({ known: false });
  expect(busyStatus({ t: "busy" })).toEqual({ known: false });
  expect(busyStatus({ t: "busy", n: -1 })).toEqual({ known: false });
});

test("只有未知或有任务时才需要退出确认", () => {
  expect(shouldPromptForBusy({ known: false })).toBe(true);
  expect(shouldPromptForBusy({ known: true, count: 0 })).toBe(false);
  expect(shouldPromptForBusy({ known: true, count: 1 })).toBe(true);
});

test("退出后不允许重启后台", () => {
  expect(restartAllowed(false)).toBe(true);
  expect(restartAllowed(true)).toBe(false);
});

test("只有仍确认是自己的后台才允许强杀", () => {
  expect(forceKillAllowed(true, true)).toBe(true);
  expect(forceKillAllowed(true, false)).toBe(false);
  expect(forceKillAllowed(false, true)).toBe(false);
});

test("IPC 同步抛错和异步回调错误都被安全收集", () => {
  const errors: string[] = [];
  expect(safeSend((_m, callback) => callback(new Error("断开")), {}, (e) => errors.push(e.message))).toBe(true);
  expect(safeSend(() => { throw new Error("已关闭"); }, {}, (e) => errors.push(e.message))).toBe(false);
  expect(errors).toEqual(["断开", "已关闭"]);
});

afterEach(() => { vi.useRealTimers(); });

test("采集窗口撑过一分钟以后从头隔起，一次没了只重建一个", () => {
  vi.useFakeTimers();
  const build = vi.fn(), revive = new Revive(build);
  revive.lost();
  vi.advanceTimersByTime(20_000);
  expect(build).not.toHaveBeenCalled();
  revive.want(true); revive.want(true);
  expect(build).toHaveBeenCalledTimes(1);
  // 崩溃和关闭会各报一次
  revive.lost(); revive.lost();
  vi.advanceTimersByTime(20_000);
  expect(build).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(60_001);
  revive.lost();
  vi.advanceTimersByTime(999);
  expect(build).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1);
  expect(build).toHaveBeenCalledTimes(3);
});

test("等着重建时断开了就不建，再连上立刻建", () => {
  vi.useFakeTimers();
  const build = vi.fn(), revive = new Revive(build);
  revive.want(true); revive.lost(); revive.want(false);
  vi.advanceTimersByTime(20_000);
  expect(build).toHaveBeenCalledTimes(1);
  revive.want(true);
  expect(build).toHaveBeenCalledTimes(2);
});

test("一开就崩也不会死循环", () => {
  vi.useFakeTimers();
  let revive!: Revive;
  const build = vi.fn(() => revive.lost());
  revive = new Revive(build);
  revive.want(true);
  vi.advanceTimersByTime(60_000);
  expect(build.mock.calls.length).toBeLessThanOrEqual(9);
});

test("只拖得出中转站里真有的普通文件", async () => {
  const home = mkdtempSync(path.join(tmpdir(), "tray-"));
  try {
    const at = (...p: string[]) => path.join(home, ...p);
    mkdirSync(at("tray", "a"), { recursive: true }); mkdirSync(at("tray-other"));
    for (const f of [at("tray", "a", "图.png"), at("tray-other", "x"), at("key")]) writeFileSync(f, "");
    symlinkSync(at("key"), at("tray", "link")); symlinkSync(at("tray-other"), at("tray", "dir"));
    expect(await trayFile(home, at("tray", "a", "图.png"))).toMatch(/tray\/a\/图\.png$/);
    for (const bad of [at("tray"), at("tray", "a"), at("tray", "没有"), at("tray", "link"), at("tray", "dir", "x"), at("tray-other", "x"), at("key"),
      `${home}/tray/../key`, "tray/a/图.png", "", undefined, 7, { toString: () => at("tray", "a", "图.png") }])
      expect(await trayFile(home, bad), String(bad)).toBeUndefined();
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("「存到…」预填的名字只有一段，扩展名跟着文件走", () => {
  const f = "/x/tray/a/图.png";
  expect(["海边.png", "../../etc/海边.PNG", "a\\b", "..", "", undefined, "去机场\n要买的", "x".repeat(300)].map(n => saveName(n, f)))
    .toEqual(["海边.png", "海边.png", "b.png", "图.png", "图.png", "图.png", "去机场 要买的.png", "x".repeat(80) + ".png"]);
});

test("存到别处是复制一份，盖得掉旧的，出错时旧的还在", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "save-"));
  try {
    const at = (n: string) => path.join(dir, n);
    writeFileSync(at("in"), "新的", { mode: 0o600 }); writeFileSync(at("out"), "旧的");
    await expect(copyOut(at("没有"), at("out"))).rejects.toThrow();
    expect(readFileSync(at("out"), "utf8")).toBe("旧的");
    await copyOut(at("in"), at("out"));
    expect(readFileSync(at("out"), "utf8")).toBe("新的");
    expect(readFileSync(at("in"), "utf8")).toBe("新的");
    expect(readdirSync(dir).sort()).toEqual(["in", "out"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
