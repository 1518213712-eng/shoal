import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Refresh, type Exec } from "./refresh";

let home = "", calls: string[][] = [], trusted = true, pressed = true, running = true, idle = 60, front = "com.apple.finder", reloads = true;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = () => path.join(home, "Library/Logs/Claude/main.log");
const exec: Exec = async (file, args) => {
  calls.push([file, ...args.filter((a) => !a.includes("ObjC"))]);
  if (file === "/usr/bin/lsappinfo" && args[0] === "find") return running ? "ASN:0x0-0xca0ca-\"Claude\":" : "";
  if (file === "/usr/bin/lsappinfo" && args[0] === "info" && args[2] === "pid") return "    pid = 2824 !cgsConnection";
  if (file === "/usr/bin/lsappinfo" && args[0] === "front") return "ASN:0x0-0x1:";
  if (file === "/usr/bin/lsappinfo" && args[0] === "info") return `    bundleID="${front}"`;
  if (file === "/usr/sbin/ioreg") return `"HIDIdleTime" = ${idle * 1e9}`;
  if (file === "/usr/bin/osascript") {
    if (args.at(-2) === "press" && pressed && reloads) { fs.appendFileSync(log(), "Reloading current URL\n"); front = "com.anthropic.claudefordesktop"; }
    return JSON.stringify(args.at(-2) === "press" ? { trusted, pressed: trusted && pressed } : { trusted });
  }
  return "";
};
const instances: Refresh[] = [];
const make = () => {
  const r = new Refresh({ home, exec, tick: 5, verify: 30, idle: 3000, idleInClaude: 10000 });
  instances.push(r);
  return r;
};
const until = (check: () => void) => vi.waitFor(check, { interval: 10, timeout: 5000 });
const presses = () => calls.filter((c) => c[0] === "/usr/bin/osascript" && c.includes("press")).length;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "refresh-"));
  fs.mkdirSync(path.dirname(log()), { recursive: true }); fs.writeFileSync(log(), "old\n");
  calls = []; trusted = true; pressed = true; running = true; idle = 60; front = "com.apple.finder"; reloads = true;
});
afterEach(() => {
  for (const r of instances.splice(0)) r.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("说完一轮刷新 Claude 桌面端", () => {
  it("用户停手了：点一次「重新加载」，几次合成一次，点完把原来的应用放回前面", async () => {
    const r = make(); r.want(); r.want(); r.want();
    await until(() => expect(calls).toContainEqual(["/usr/bin/open", "-b", "com.apple.finder"]));
    expect(presses()).toBe(1);
    expect(calls.find((c) => c[0] === "/usr/bin/osascript")).toContain("2824");
    expect(calls).toContainEqual(["/usr/bin/open", "-b", "com.apple.finder"]);
    expect(r.trusted).toBe(true);
  });
  it("用户还在打字就先不点，停手了再点；正看着 Claude 时等更久", async () => {
    idle = 1; const r = make(); r.want(); await wait(40); expect(presses()).toBe(0);
    front = "com.anthropic.claudefordesktop"; idle = 5; await wait(40); expect(presses()).toBe(0);
    idle = 11; await until(() => expect(presses()).toBe(1));
    expect(calls.some((c) => c[0] === "/usr/bin/open")).toBe(false);
  });
  it("桌面端没开：不点，也不替用户打开", async () => {
    running = false; const r = make(); r.want(); await wait(40);
    expect(presses()).toBe(0); expect(calls.some((c) => c[0] === "/usr/bin/open")).toBe(false);
  });
  it("没有辅助功能权限：记下来给设置页看，不重来", async () => {
    trusted = false; const r = make(); r.want(); await until(() => expect(r.trusted).toBe(false));
    expect(r.trusted).toBe(false); expect(presses()).toBe(1);
    await wait(40); expect(presses()).toBe(1);
  });
  it("点了没重新加载（可能在问要不要丢掉没存的字）：不再点第二次", async () => {
    reloads = false; const r = make(); r.want(); await until(() => expect(presses()).toBe(1));
    expect(presses()).toBe(1); await wait(40); expect(presses()).toBe(1);
  });
  it("关掉以后排着的不再点", async () => {
    idle = 1; const r = make(); r.want(); await wait(20); r.stop(); idle = 60; await wait(40);
    expect(presses()).toBe(0);
  });
});

it("权限检查并发只问一次，下次主动查能看到变化", async () => {
  const r = make();
  expect(await Promise.all([r.check(), r.check()])).toEqual([true, true]);
  expect(calls).toHaveLength(1);
  trusted = false;
  expect(await r.check()).toBe(false);
});
it("停止后迟到的日志检查不能再触发桌面操作", async () => {
  vi.useFakeTimers();
  const r = make();
  const stat = vi.spyOn(fs.promises, "stat").mockImplementationOnce(async () => {
    r.stop();
    throw new Error("stopped");
  });
  try {
    r.want();
    await vi.advanceTimersByTimeAsync(10);
    expect(stat).toHaveBeenCalled();
    expect(presses()).toBe(0);
  } finally { stat.mockRestore(); vi.useRealTimers(); }
});
