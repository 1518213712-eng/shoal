import { expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Pool } from "../pool/pool";
import type { Remote } from "../remote/remote";
import { reminders } from "../notify/events";
import { powerService } from "./service";

function setup(home: string) {
  const pool = { busy: () => 1, going: () => 1, asks: [], store: { talks: new Map([["t", { talk: { id: "t", jobs: [] } }]]) } } as unknown as Pool;
  const remote = { connected: false, devices: () => [], foreground: () => [], away: vi.fn(async () => {}) };
  const run = vi.fn(async (_bin: string, args: string[]) => {
    if (args.includes("batt")) return "Now drawing from 'Battery Power'\n-InternalBattery-0 20%; discharging";
    if (args.includes("sleepnow")) throw new Error();
    return "";
  });
  const release = vi.fn(), hold = vi.fn(() => release);
  const power = powerService({ home, helper: "", pool, remote: remote as unknown as Remote, report: vi.fn(),
    battery: () => events.battery(), driver: { run, timer: () => false, hold, send: async () => {} } });
  const events = reminders(home, pool, remote as unknown as Remote, () => power);
  const emit = vi.spyOn(events.notify, "emit");
  return { power, remote, run, hold, release, events, emit, close() { power.close(); events.notify.close(); } };
}

it("写出 away 之前不能睡，执行失败要撤回，换电源和关闭时释放防睡", async () => {
  const home = mkdtempSync(join(tmpdir(), "wire-power-"));
  const h = setup(home);
  try {
    let done!: () => void;
    h.remote.away.mockImplementationOnce(() => new Promise<void>(resolve => { done = resolve; }));
    const sleep = h.power.controls["power.do"]({ do: "sleep" });
    await new Promise(resolve => setImmediate(resolve));
    expect(h.run).not.toHaveBeenCalled();
    done();
    await expect(sleep).rejects.toThrow();
    expect(h.remote.away.mock.calls).toEqual([["sleep"], ["sleep", true]]);
    expect(h.run).toHaveBeenCalledWith("/usr/bin/pmset", ["sleepnow"]);
    await h.power.calls["power.awake"]({ on: true });
    await h.power.shell({ t: "power", why: "ac", ac: true });
    expect(h.hold).toHaveBeenCalledOnce();
    await h.power.shell({ t: "power", why: "battery", ac: false });
    expect(h.release).toHaveBeenCalledOnce();
    await h.power.shell({ t: "power", why: "ac", ac: true });
    h.power.close();
    expect(h.release).toHaveBeenCalledTimes(2);
  } finally { h.close(); rmSync(home, { recursive: true, force: true }); }
});

it("五种事件分别到期，远端注入不冒充人在电脑前，同一轮放电重开也只提醒一次", async () => {
  const home = mkdtempSync(join(tmpdir(), "wire-notice-"));
  let h = setup(home);
  try {
    const at = Date.now();
    const discharge = { t: "power", why: "battery", locked: false, ac: false } as const;
    h.events.push({ t: "set", asks: [{ id: "a", talk: "t", project: "p", at, kind: "run", title: "", who: "c" }] });
    h.events.push({ t: "item", thread: "t", item: { id: "e", t: "end", at, ms: 1, files: 0, jobs: 0 } });
    h.events.push({ t: "item", thread: "t", item: { id: "c", t: "cut", at, why: "net", text: "" } });
    h.events.quota("t");
    await h.power.shell(discharge);
    await h.power.refresh();
    expect(h.emit.mock.calls.map(([e]) => [e.kind, (e.expires - e.at) / 60000])).toEqual([
      ["ask", 120], ["done", 720], ["cut", 720], ["quota", 360], ["battery", 30],
    ]);
    h.power.activity(true);
    await h.power.shell({ t: "idle", secs: 1 });
    expect(h.power.info().lastInput).toBeUndefined();
    await h.power.shell({ t: "idle", secs: 5 });
    expect(h.power.info().lastInput).toBeGreaterThan(at - 6000);
    h.close();
    h = setup(home);
    await h.power.shell(discharge);
    expect(h.emit).not.toHaveBeenCalled();
    await h.power.shell({ t: "power", why: "ac", ac: true });
    await h.power.shell(discharge);
    expect(h.emit).toHaveBeenCalledOnce();
  } finally { h.close(); rmSync(home, { recursive: true, force: true }); }
});
