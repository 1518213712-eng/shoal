import { expect, test } from "vitest";
import { busyStatus, forceKillAllowed, restartAllowed, safeSend, shouldPromptForBusy } from "./main-reliability";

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
