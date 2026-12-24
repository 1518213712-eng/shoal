import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PowerDo } from "../../../product/desk";
import { execute, perform, type Run } from "./actions";
import { Awake } from "./awake";
import { plan, manageTimer } from "./plan";
import { battery, interfaces, powerState } from "./state";
import { broadcast, createWake, magicPacket } from "./wake";

const helper = "/test/sp-power";
const runFake = () => vi.fn<Run>().mockResolvedValue("");
const timer = "/private/etc/shoal-power/timer";

describe("系统动作", () => {
  it.each([
    ["dark", "/usr/bin/pmset", ["displaysleepnow"]],
    ["sleep", "/usr/bin/pmset", ["sleepnow"]],
    ["restart", "/usr/bin/osascript", ["-e", 'tell application "System Events" to restart']],
    ["off", "/usr/bin/osascript", ["-e", 'tell application "System Events" to shut down']]
  ] as const)("%s 等到通知送达才请求系统", async (action, bin, args) => {
    const order: string[] = [], wait = vi.fn(async () => {});
    const run = vi.fn<Run>(async () => { order.push("run"); return ""; });
    const promise = perform(action, { helper, run, before: async a => { await Promise.resolve(); order.push(a); }, wait });
    if (action === "off" || action === "restart") {
      await expect(promise).rejects.toThrow("电脑还在线");
      expect(wait).toHaveBeenCalledWith(60000);
    } else await promise;
    expect(order).toEqual([action, "run"]);
    expect(run.mock.calls).toEqual([[bin, args]]);
  });

  it("已锁不按键，否则等输入助手按完再核实，失败不冒充已锁", async () => {
    const calls: string[] = [];
    const options = { helper, before: async () => { calls.push("before"); },
      pressLock: async () => { calls.push("press"); },
      run: vi.fn<Run>(async (_, args) => { calls.push(args[0]); return "unknown"; }) };
    await perform("lock", options);
    expect(calls.splice(0)).toEqual(["before", "locked", "press", "verify-lock"]);
    options.run.mockResolvedValueOnce("yes\n");
    await perform("lock", options);
    expect(calls.splice(0)).toEqual(["before"]);
    await expect(perform("lock", { ...options, pressLock: undefined })).rejects.toThrow("未能确认");
    options.run.mockResolvedValueOnce("unknown").mockRejectedValueOnce(new Error());
    await expect(perform("lock", options)).rejects.toThrow("未能确认");
  });
  it("非法动作、通知中断、系统拒绝", async () => {
    const run = runFake(), before = vi.fn(async () => {});
    for (const value of ["lock ", "off;id", "sleep\n", "__proto__", null, ["lock"]])
      await expect(perform(value as PowerDo, { helper, run, before })).rejects.toThrow(TypeError);
    expect(before).not.toHaveBeenCalled();
    before.mockRejectedValueOnce(new Error("offline"));
    await expect(perform("off", { helper, run, before })).rejects.toThrow("offline");
    expect(run).not.toHaveBeenCalled();
    run.mockRejectedValueOnce(new Error("cancelled"));
    await expect(perform("restart", { helper, run, before })).rejects.toThrow("保存");
  });
  it("默认执行器、后台防睡和网络发送在测试中封闭", async () => {
    expect(() => execute("/test/inert", [])).toThrow("power disabled");
    await expect(createWake(async () => [])(["aa:bb:cc:dd:ee:ff"])).rejects.toThrow("power disabled");
    const home = mkdtempSync(join(tmpdir(), "awake-"));
    try {
      const awake = new Awake(home);
      awake.set(true);
      expect(() => awake.power(true)).toThrow("power disabled");
    } finally { rmSync(home, { recursive: true }); }
  });
  it("接电才防空闲睡眠，断电和退出释放，重开沿用偏好", () => {
    const home = mkdtempSync(join(tmpdir(), "awake-"));
    try {
      const stop = vi.fn(), hold = vi.fn(() => stop);
      const awake = new Awake(home, hold);
      expect(() => awake.set(1 as never)).toThrow();
      awake.set(true);
      awake.power(false);
      expect(hold).not.toHaveBeenCalled();
      awake.power(true); awake.power(true);
      expect(hold).toHaveBeenCalledTimes(1);
      expect(hold).toHaveBeenCalledWith("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], expect.any(Function));
      awake.power(undefined);
      expect(stop).toHaveBeenCalledTimes(1);
      awake.power(true); awake.close();
      expect(stop).toHaveBeenCalledTimes(2);
      const next = new Awake(home, hold);
      expect(next.on).toBe(true);
      next.power(true); next.set(false);
      expect(stop).toHaveBeenCalledTimes(3);
      expect(new Awake(home, hold).on).toBe(false);
    } finally { rmSync(home, { recursive: true }); }
  });
});

describe("定时", () => {
  const at = new Date(2035, 2, 4, 5, 6).getTime();
  it("只传本地年月日时分，用无交互 sudo", async () => {
    const run = runFake();
    for (const kind of ["wake", "on"] as const) await plan({ do: kind, at }, run, () => 0);
    await plan({ do: "wake", at: null }, run);
    expect(run.mock.calls).toEqual([
      ["/usr/bin/sudo", ["-n", timer, "wake", "203503040506"]],
      ["/usr/bin/sudo", ["-n", timer, "on", "203503040506"]],
      ["/usr/bin/sudo", ["-n", timer, "cancel"]]
    ]);
  });
  it("只允许本机安装和卸载的固定命令", async () => {
    const run = runFake();
    for (const action of ["install", "uninstall"] as const) await manageTimer(action, run);
    expect(run.mock.calls).toEqual(["install", "uninstall"].map(action => ["/usr/bin/osascript",
      ["-e", 'do shell script "/bin/sh -p /Applications/群游.app/Contents/Resources/power/manage.sh ' + action + '" with administrator privileges']]));
  });
  it("拒绝不合法请求，不执行命令", async () => {
    const run = runFake();
    for (const value of [at + 1, 0, at - 60_000, Infinity, NaN, "203503040506", new Date(2070, 1, 1).getTime()])
      await expect(plan({ at: value as number, do: "on" }, run, () => at - 60_000)).rejects.toThrow();
    await expect(plan({ at: null, do: "cancel" as never }, run)).rejects.toThrow();
    await expect(manageTimer("install;" as never, run)).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
  });
});

const wifi = "ae:12:34:56:78:9a";
const block = (name: string, mac = wifi, status = "active") =>
  name + ": flags=8863<UP,BROADCAST,RUNNING> mtu 1500\n ether " + mac +
  "\n inet 192.168.7.42 netmask 0xfffffe00 broadcast 192.168.7.255\n status: " + status;
const net = { address: "192.168.7.42", mask: "255.255.254.0" };
describe("网卡与唤醒", () => {
  it("过滤虚拟口、断线和系统占位值，保留私有地址", () => {
    const text = [block("en0"), block("en3", wifi, "inactive"), block("bridge0"), block("en7"),
      block("en9", "02:00:00:00:00:00")].join("\n");
    expect(interfaces(text, { en0: false, en3: true, en9: true })).toEqual({
      nets: [{ name: "en0", mac: wifi, wired: false }], routes: [net, net]
    });
  });
  it("逐个核对 102 字节", () => {
    const packet = magicPacket("AE-12-34-56-78-9A");
    expect(packet.length).toBe(102);
    for (let i = 0; i < packet.length; i++)
      expect(packet[i]).toBe(i < 6 ? 255 : [174, 18, 52, 86, 120, 154][i % 6]);
  });
  it("掩码跨八位、子网和非法掩码", () => {
    expect(broadcast({ ...net, address: "192.168.6.42" })).toBe("192.168.7.255");
    expect(broadcast({ ...net, mask: "255.255.255.224" })).toBe("192.168.7.63");
    for (const mask of ["255.255.255.254", "255.0.255.0", "0.0.0.0", "bad"]) expect(() => broadcast({ ...net, mask })).toThrow();
  });
  it("每块卡三次，按实际发出的计数", async () => {
    const send = vi.fn(async () => {}).mockRejectedValueOnce(new Error());
    const wake = createWake(async () => [net, { address: "10.0.1.2", mask: "255.0.0.0" }], send);
    expect(await wake([wifi, wifi.toUpperCase()])).toEqual({ sent: 5 });
    expect(send.mock.calls).toEqual([net.address, "10.0.1.2"].flatMap((source, i) =>
      Array(3).fill([magicPacket(wifi), source, i ? "10.255.255.255" : "192.168.7.255", 9])));
  });
  it("全组校验，换分隔符也共用一分钟限额", async () => {
    let now = 0;
    const networks = vi.fn(async () => [net]), send = vi.fn(async () => {});
    const wake = createWake(networks, send, () => now);
    for (const bad of ["ff:ff:ff:ff:ff:ff", "00:00:00:00:00:00", "01:02:03:04:05:06", "ae:12-34:56:78:9a", wifi + "\n", "bad", 2])
      await expect(wake([wifi, bad as string])).rejects.toThrow();
    await expect(wake(Array(17).fill(wifi))).rejects.toThrow();
    expect(networks).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    await Promise.all([wake([wifi]), wake([wifi]), wake([wifi])]);
    now = 59999;
    await expect(wake([wifi.replaceAll(":", "-")])).rejects.toThrow("稍后");
    now++;
    expect(await wake([wifi])).toEqual({ sent: 3 });
  });
});

describe("状态", () => {
  it("电池读数与未知字段", () => {
    expect(battery("Now drawing from 'AC Power'\n -InternalBattery-0 80%; AC attached; not charging present: true"))
      .toEqual({ laptop: true, ac: true, battery: { left: 80, charging: false } });
    expect(battery("-InternalBattery-1 23%; charging;")).toEqual({ laptop: true, battery: { left: 23, charging: true } });
    expect(battery("")).toEqual({});
  });
  it("并发合并、过期刷新、电源和锁屏事件刷新", async () => {
    let now = 0;
    const run = vi.fn<Run>(async (bin, args) => {
      if (bin === helper) return JSON.stringify({ ports: { en0: false }, dark: true, plan: { at: 60000, do: "on" } });
      if (bin === "/sbin/ifconfig") return block("en0");
      if (bin === "/usr/bin/fdesetup") return "FileVault is Off.";
      if (bin === "/usr/sbin/sysctl") return args[1] === "hw.model" ? "Mac15,5" : "{ sec = 23, usec = 10 }";
      return args[1] === "batt" ? "Now drawing from 'AC Power'" : "AC Power:";
    });
    const state = powerState({ helper, awake: () => true, timer: () => true, now: () => now, run });
    const [data] = await Promise.all([state.state(), state.state(), state.networks()]);
    expect(data).toEqual({ dark: true, laptop: false, ac: true, up: 23000, vault: false, awake: true, timer: true,
      plan: { at: 60000, do: "on" }, nets: [{ name: "en0", mac: wifi, wired: false }] });
    expect(run).toHaveBeenCalledTimes(7);
    now = 3999;
    await state.state();
    expect(run).toHaveBeenCalledTimes(7);
    now++;
    await state.state();
    expect(run).toHaveBeenCalledTimes(14);
    state.lockChanged(true);
    expect((await state.state()).locked).toBe(true);
    expect(run).toHaveBeenCalledTimes(21);
  });
  it("未知值不转为假或零", async () => {
    const state = powerState({ helper, awake: () => false, timer: () => false, run: async () => { throw new Error(); } });
    expect(await state.snapshot()).toEqual({ awake: false, timer: false, nets: [] });
    await expect(state.state()).rejects.toThrow("laptop, ac, up, vault");
  });
});
