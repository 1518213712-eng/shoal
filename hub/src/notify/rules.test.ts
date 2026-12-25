import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createECDH, randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Notify, type Notice, type Situation } from "./index";
import { post } from "./network";
import { kinds, shouldSend } from "./rules";

vi.mock("./network", async importOriginal => ({
  ...await importOriginal<typeof import("./network")>(),
  resolveTarget: vi.fn(),
  post: vi.fn(async (_url, _signal, prepare) => { prepare(); return { status: 200 }; }),
}));

const sub = (host: string) => ({
  endpoint: "https://" + host + "/x", auth: randomBytes(16).toString("base64url"),
  p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
});
const phoneA = sub("a.push.apple.com"), phoneB = sub("b.push.apple.com");
const base = 1_000_000;
const notice: Notice = { kind: "ask", id: "a", talk: "t", at: base, expires: base + 50000 };
let now: number, current: Situation, dir: string, hub: Notify;
const options = () => ({ dir, now: () => now, devices: () => ["a", "b"], current: () => current, subject: "mailto:a@example.org", note: async () => false });
beforeEach(async () => {
  vi.useFakeTimers();
  now = base;
  current = { foreground: [], active: true };
  dir = mkdtempSync(join(tmpdir(), "rules-"));
  hub = new Notify(options());
  await hub.call("a", "notify.web", phoneA);
});
afterEach(() => {
  hub.close();
  vi.clearAllMocks();
  vi.useRealTimers();
  rmSync(dir, { recursive: true });
});

it("defaults and independence of selections", async () => {
  expect((await hub.call("a", "notify.state", {})).on).toEqual(["ask", "done", "cut"]);
  await hub.call("b", "notify.web", phoneB);
  await hub.call("b", "notify.set", { on: ["quota", "battery"] });
  current = { ...current, working: true, lowBattery: true, plugged: false };
  for (const kind of kinds) hub.emit({ ...notice, kind, at: base - 20000 });
  expect(vi.mocked(post).mock.calls.map(([url]) => url.hostname)).toEqual([
    "a.push.apple.com", "a.push.apple.com", "a.push.apple.com", "b.push.apple.com", "b.push.apple.com",
  ]);
});

it("only suppresses the connected foreground phone", async () => {
  await hub.call("b", "notify.web", phoneB);
  current.foreground = ["a"];
  hub.emit({ ...notice, kind: "done" });
  expect(post).toHaveBeenCalledTimes(1);
  expect(vi.mocked(post).mock.calls[0][0].hostname).toBe("b.push.apple.com");
});

it.each([
  [false, 59999, false], [false, 60000, true], [true, 0, true], [undefined, 0, true],
] as const)("lock %s, last input %i ms ago", (locked, ago, result) => {
  expect(shouldSend({ ...notice, kind: "done" }, "a", kinds, now, { ...current, locked, lastInput: now - ago })).toBe(result);
});

it.each([{ working: false }, { lowBattery: false }, { plugged: true }, { plugged: undefined }])("battery suppressed %j", change => {
  expect(shouldSend({ ...notice, kind: "battery" }, "a", kinds, now,
    { ...current, working: true, lowBattery: true, plugged: false, ...change })).toBe(false);
});

it("waits 20 seconds and deduplicates before and after restart", () => {
  hub.emit(notice);
  hub.emit(notice);
  now += 19999;
  vi.advanceTimersByTime(19999);
  expect(post).not.toHaveBeenCalled();
  now++;
  vi.advanceTimersByTime(1);
  hub.emit(notice);
  expect(post).toHaveBeenCalledTimes(1);
  hub.close();
  hub = new Notify(options());
  hub.emit(notice);
  expect(post).toHaveBeenCalledTimes(1);
});

it.each([
  ["answered on desktop", { active: false }],
  ["phone returned", { foreground: ["a"] }],
  ["desktop active again", { locked: false, lastInput: base + 10000 }],
] as const)("rechecks delayed ask: %s", (_, change) => {
  hub.emit(notice);
  now += 19000;
  Object.assign(current, change);
  now += 1000;
  vi.advanceTimersByTime(20000);
  expect(post).not.toHaveBeenCalled();
});

it("waking past expiry, already expired and shorter than the grace period", () => {
  hub.emit({ ...notice, id: "short", expires: base + 20000 });
  expect(vi.getTimerCount()).toBe(0);
  hub.emit(notice);
  now = notice.expires;
  vi.advanceTimersByTime(20000);
  hub.emit({ ...notice, kind: "cut" });
  expect(post).not.toHaveBeenCalled();
});

it("rechecks disabled reminders, off and removal while waiting", async () => {
  for (const action of ["set", "off", "remove"]) {
    hub.emit({ ...notice, id: action, at: now, expires: now + 30000 });
    if (action === "set") await hub.call("a", "notify.set", { on: [] });
    if (action === "off") await hub.call("a", "notify.off", {});
    if (action === "remove") hub.forget("a");
    now += 20000;
    vi.advanceTimersByTime(20000);
    expect(post).not.toHaveBeenCalled();
    await hub.call("a", "notify.web", phoneA);
    await hub.call("a", "notify.set", { on: ["ask"] });
  }
});

it("bounds pending timers and discards them on shutdown", () => {
  for (let i = 0; i < 1000; ++i) hub.emit({ ...notice, id: String(i) });
  expect(vi.getTimerCount()).toBe(128);
  hub.close();
  expect(vi.getTimerCount()).toBe(0);
});
