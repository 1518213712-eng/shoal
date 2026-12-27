import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Pool } from "../pool/pool";
import type { Remote } from "../remote/remote";
import type { UnlockWhy } from "../../../product/phone";
import { reminders } from "../notify/events";
import { powerService, type Link } from "./service";

const temp = () => {
  const home = mkdtempSync(join(tmpdir(), "wire-power-"));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  return home;
};
afterEach(() => { vi.useRealTimers(); });

function setup(home = temp()) {
  const world = { going: 0, batt: "Now drawing from 'Battery Power'\n-InternalBattery-0 20%; discharging", old: false };
  const talk: Record<string, unknown> = { id: "t", jobs: [] };
  const pool = { busy: () => 1, going: () => world.going, asks: [], store: { talks: new Map([["t", { talk }]]) } } as unknown as Pool;
  const remote = {
    standing: false, connected: false, devices: () => [], foreground: () => [], onPeer: () => {}, note: async () => false, peer: () => undefined,
    light: vi.fn(async () => true), lock: vi.fn(async () => {}), away: vi.fn<Link["away"]>(async () => {}),
    unlock: vi.fn<Link["unlock"]>(async () => ({ ok: true })),
  };
  const run = vi.fn(async (_bin: string, args: string[]) => args.includes("batt") ? world.batt : "");
  const release = vi.fn(), hold = vi.fn(() => release), report = vi.fn();
  const power = powerService({ home, helper: "/test/sp-power", pool, remote, report,
    battery: () => events.battery(), driver: { run, timer: () => world.old, hold, send: async () => {} } });
  const events = reminders(home, pool, remote as unknown as Remote, () => power as never);
  const emit = vi.spyOn(events.notify, "emit");
  const held = () => hold.mock.calls.length - release.mock.calls.length;
  const close = () => { power.close(); events.notify.close(); };
  onTestFinished(close);
  return { home, world, talk, power, remote, run, hold, release, held, report, events, emit, close };
}
const battery = (left: number) => `Now drawing from 'Battery Power'\n-InternalBattery-0 ${left}%; discharging`;
const says = (p: Promise<unknown>) => p.then(() => "ok", (e: Error) => e.message);

it("有设备要连、有活在做、有活等额度，占一样就不睡", () => {
  const h = setup(), quota = { until: 1 };
  const cases: [string, () => void, () => void][] = [
    ["设备", () => { h.remote.standing = true; }, () => { h.remote.standing = false; }],
    ["在做", () => { h.world.going = 1; }, () => { h.world.going = 0; }],
    ["总控等额度", () => { h.talk.quotaWait = quota; }, () => { delete h.talk.quotaWait; }],
    ["派出去的等额度", () => { h.talk.jobs = [{ id: "j", state: "work", hold: quota }]; }, () => { h.talk.jobs = []; }],
  ];
  h.power.sync();
  expect(h.held()).toBe(0);
  for (const [name, on, off] of cases) {
    on(); h.power.sync(); h.power.sync();
    expect(h.held(), name).toBe(1);
    off(); h.power.sync();
    expect(h.held(), name).toBe(0);
  }
  for (const job of [{ state: "done", hold: quota }, { state: "work", hold: quota, ext: true }, { state: "work", hold: quota, blocked: {} }, { state: "work" }]) {
    h.talk.jobs = [job]; h.power.sync();
    expect(h.held(), JSON.stringify(job)).toBe(0);
  }
  h.talk.quotaWait = quota; h.talk.gone = "deleted"; h.power.sync();
  expect(h.held()).toBe(0);
});

it("拔电后马上重读电量，低于 20% 放开，接回来又顶住", async () => {
  const h = setup();
  h.remote.standing = true;
  await h.power.shell({ t: "power", why: "start", ac: true });
  expect(h.held()).toBe(1);
  h.world.batt = battery(19);
  h.run.mockClear();
  const pulled = h.power.shell({ t: "power", why: "battery", ac: false });
  // 还没读到之前按能用算
  expect(h.held()).toBe(1);
  await pulled;
  expect(h.run).toHaveBeenCalledWith("/usr/bin/pmset", ["-g", "batt"]);
  expect(h.held()).toBe(0);
  await h.power.shell({ t: "power", why: "ac", ac: true });
  expect(h.held()).toBe(1);
  h.world.batt = battery(20);
  await h.power.shell({ t: "power", why: "battery", ac: false });
  expect(h.held()).toBe(1);
  h.power.close();
  expect(h.held()).toBe(0);
});

it("没有外壳报信，电量慢慢掉下去也看得见；没有理由时不去查", async () => {
  vi.useFakeTimers();
  const h = setup();
  // server 每分钟调用一次。
  const tick = async () => { await vi.advanceTimersByTimeAsync(60_000); await h.power.refresh(); };
  await tick(); await tick(); await tick();
  expect(h.run).not.toHaveBeenCalled();
  h.remote.standing = true;
  h.world.batt = battery(21);
  await tick();
  expect(h.held()).toBe(1);
  h.world.batt = battery(19);
  await tick();
  expect(h.held()).toBe(0);
  h.world.batt = "Now drawing from 'AC Power'\n-InternalBattery-0 19%; charging";
  await tick();
  expect(h.held()).toBe(1);
});

it("关掉开关就放开，重开后台仍记得", async () => {
  const h = setup();
  h.remote.standing = true; h.power.sync();
  await h.power.controls["power.awake"]({ on: false });
  expect(h.held()).toBe(0);
  h.close();
  const next = setup(h.home);
  next.remote.standing = true; next.power.sync();
  expect(next.held()).toBe(0);
  await next.power.calls["power.awake"]({ on: true });
  expect(next.held()).toBe(1);
});

it("防睡起不来只说一次", () => {
  const h = setup();
  h.hold.mockImplementation(() => { throw new Error("x"); });
  h.remote.standing = true;
  h.power.sync(); h.power.sync();
  expect(h.report.mock.calls.map(([e]) => e.message)).toEqual(["未能保持电脑唤醒"]);
});

it("要睡时先知会，通知卡住、报错都不拖着", async () => {
  const h = setup();
  for (const away of [() => new Promise<void>(() => {}), () => Promise.reject(new Error("offline")), () => { throw new Error("sync"); }]) {
    h.remote.away.mockReset().mockImplementationOnce(away);
    h.run.mockClear();
    let done = false;
    const slept = h.power.shell({ t: "power", why: "suspend", ac: true }).then(() => { done = true; });
    expect(h.remote.away.mock.calls).toEqual([["sleep", undefined]]);
    await Promise.resolve(); await Promise.resolve();
    expect(done).toBe(true);
    await slept;
    // 正要睡，不再起一串进程
    expect(h.run).not.toHaveBeenCalled();
  }
  h.remote.away.mockReset().mockResolvedValue();
  await h.power.shell({ t: "power", why: "resume", ac: true });
  expect(h.remote.away.mock.calls).toEqual([["sleep", true]]);
});

it("五种原因各说各的，除了这句话什么都不带", async () => {
  const h = setup(), pass = "Zq7-secret";
  const unlock = () => says(h.power.controls["power.unlock"]({ pass }));
  expect(await unlock()).toBe("ok");
  expect(h.remote.unlock).toHaveBeenCalledWith(pass);
  const seen: string[] = [];
  for (const why of ["wrong", "dark", "denied", "failed"] as UnlockWhy[]) {
    h.remote.unlock.mockResolvedValueOnce({ ok: false, why });
    seen.push(await unlock());
  }
  h.remote.unlock.mockResolvedValueOnce({ ok: false, why: "constructor" as UnlockWhy });
  seen.push(await unlock());
  h.remote.unlock.mockRejectedValueOnce(new Error("bad " + pass));
  seen.push(await unlock());
  expect(seen).toEqual(["密码不对", "屏幕没有亮，请再试一次", "请先在电脑上允许群游使用辅助功能", ...Array(3).fill("电脑没有接受，请在电脑前解锁")]);
  expect(JSON.stringify([seen, h.report.mock.calls, h.run.mock.calls])).not.toContain("secret");
});

it("连错 5 次停 10 分钟，没轮到核对密码的不算，解开就清零", async () => {
  vi.useFakeTimers();
  const h = setup();
  const unlock = async (why?: UnlockWhy) => {
    h.remote.unlock.mockResolvedValueOnce(why ? { ok: false, why } : { ok: true });
    return says(h.power.controls["power.unlock"]({ pass: "x" }));
  };
  for (let i = 0; i < 4; i++) await unlock("wrong");
  expect(await unlock()).toBe("ok");
  for (let i = 0; i < 4; i++) await unlock(i % 2 ? "failed" : "wrong");
  for (let i = 0; i < 6; i++) await unlock(i % 2 ? "dark" : "denied");
  expect(await unlock("wrong")).toBe("密码不对");
  h.remote.unlock.mockClear();
  const blocked = () => says(h.power.controls["power.unlock"]({ pass: "x" }));
  expect(await blocked()).toBe("试得太多了，10 分钟后再试");
  vi.advanceTimersByTime(9 * 60_000 + 1);
  expect(await blocked()).toBe("试得太多了，1 分钟后再试");
  expect(h.remote.unlock).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60_000);
  expect(await blocked()).toBe("ok");
});

it("同时来两次解锁只做一次，不能拿并发绕过次数", async () => {
  const h = setup();
  let done!: () => void;
  h.remote.unlock.mockImplementationOnce(() => new Promise(resolve => { done = () => resolve({ ok: true }); }));
  const first = says(h.power.controls["power.unlock"]({ pass: "a" }));
  expect(await says(h.power.controls["power.unlock"]({ pass: "b" }))).toBe("操作太快，请稍后再试");
  done();
  expect(await first).toBe("ok");
  for (const pass of ["", 7, undefined, "x".repeat(1025)]) expect(await says(h.power.controls["power.unlock"]({ pass: pass as string }))).toBe("密码不对");
  expect(h.remote.unlock).toHaveBeenCalledTimes(1);
});

it("远程能点亮、锁屏、熄屏、关机，没有别的", async () => {
  const h = setup(), act = (what: string) => says(h.power.controls["power.do"]({ do: what as "light" }));
  expect(Object.keys(h.power.controls).sort()).toEqual(["power.awake", "power.do", "power.state", "power.unlock", "wake"]);
  expect(Object.keys(h.power.calls).sort()).toEqual(["power.allow", "power.awake", "power.clean", "power.state"]);
  expect(await act("light")).toBe("ok");
  expect(await act("lock")).toBe("ok");
  expect(await act("dark")).toBe("ok");
  expect(h.remote.lock).toHaveBeenCalledOnce();
  for (const gone of ["sleep", "restart"]) expect(await act(gone)).toBe("PowerDo");
  expect(h.remote.away).not.toHaveBeenCalled();
});

it("关机要先在电脑上允许；没关成就撤回，等的时候仍能点亮", async () => {
  vi.useFakeTimers();
  const h = setup();
  expect(await says(h.power.controls["power.do"]({ do: "off" }))).toBe("请先在电脑上允许群游关机");
  expect(h.run).not.toHaveBeenCalled();
  expect(await h.power.calls["power.allow"]()).toEqual({ ok: true });
  const off = says(h.power.controls["power.do"]({ do: "off" }));
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.remote.away.mock.calls).toEqual([["off"]]);
  expect(await says(h.power.controls["power.do"]({ do: "light" }))).toBe("ok");
  expect(await says(h.power.controls["power.do"]({ do: "off" }))).toBe("操作太快，请稍后再试");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await off).toContain("电脑还在线");
  expect(h.remote.away.mock.calls).toEqual([["off"], ["off", true]]);
});

it("旧的定时助手只有本机看得到、拆得掉", async () => {
  const h = setup();
  h.run.mockImplementation(async (bin, args) => args.includes("batt") ? "Now drawing from 'AC Power'\n-InternalBattery-0 90%; charging"
    : bin.endsWith("fdesetup") ? "FileVault is On." : args.includes("kern.boottime") ? "{ sec = 23, usec = 1 }" : "");
  expect(await h.power.calls["power.state"]()).not.toHaveProperty("old");
  h.world.old = true;
  expect(await h.power.calls["power.state"]()).toMatchObject({ old: true, awake: true, allowed: false });
  expect(await h.power.controls["power.state"]()).not.toHaveProperty("old");
  expect(h.power.controls).not.toHaveProperty(["power.clean"]);
  h.run.mockClear();
  await h.power.calls["power.clean"]();
  expect(h.run.mock.calls).toEqual([["/usr/bin/osascript", ["-e", expect.stringContaining("manage.sh uninstall\" with administrator privileges")]]]);
  expect(existsSync(join(h.home, "power-allowed"))).toBe(false);
});

it("五种事件分别到期，远端注入不冒充人在电脑前，同一轮放电重开也只提醒一次", async () => {
  let h = setup();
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
  h = setup(h.home);
  await h.power.shell(discharge);
  expect(h.emit).not.toHaveBeenCalled();
  await h.power.shell({ t: "power", why: "ac", ac: true });
  await h.power.shell(discharge);
  expect(h.emit).toHaveBeenCalledOnce();
});

it("没有防睡需求时后台分钟检查和锁屏事件都不起进程", async () => {
  const h = setup();
  await h.power.refresh();
  await h.power.shell({ t: "power", why: "lock", locked: true });
  expect(h.power.info().locked).toBe(true);
  expect(h.run).not.toHaveBeenCalled();
});
it("手机查询超时有明确回话，下一次可以重试", async () => {
  vi.useFakeTimers();
  const h = setup();
  h.run.mockImplementationOnce(() => new Promise(() => {}));
  const result = says(h.power.controls["power.state"]());
  await vi.advanceTimersByTimeAsync(4000);
  expect(await result).toContain("超时");
  expect(await says(h.power.controls["power.state"]())).toContain("暂时读不到");
});
it("锁屏和睡眠期间不再采集空闲秒数，恢复后只留一份定时器", async () => {
  const { reportPower } = await import("../../../shell/src/power");
  const { EventEmitter } = await import("node:events");
  vi.useFakeTimers();
  const idle = vi.fn(() => 5);
  const monitor = Object.assign(new EventEmitter(), { isOnBatteryPower: () => false, getSystemIdleState: () => "active" as const, getSystemIdleTime: idle });
  const stop = reportPower(monitor, () => {});
  monitor.emit("lock-screen");
  monitor.emit("suspend");
  monitor.emit("resume");
  vi.advanceTimersByTime(60000);
  expect(idle).not.toHaveBeenCalled();
  monitor.emit("unlock-screen");
  vi.advanceTimersByTime(20000);
  expect(idle).toHaveBeenCalledTimes(1);
  stop();
  expect(vi.getTimerCount()).toBe(0);
});
