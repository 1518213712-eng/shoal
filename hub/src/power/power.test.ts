import { describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PowerDo } from "../../../product/desk";
import { execute, perform, type Run } from "./actions";
import { Awake } from "./awake";
import { removeTimer } from "./old";
import { battery, interfaces, powerState } from "./state";
import { broadcast, createWake, magicPacket } from "./wake";

const helper = "/test/sp-power";
const runFake = () => vi.fn<Run>().mockResolvedValue("");

const options = (run: Run) => ({ helper, run, before: vi.fn(async () => {}), light: vi.fn(async () => true), lock: vi.fn(async () => {}), wait: vi.fn(async () => {}) });

describe("系统动作", () => {
  it("熄屏只跑一条命令，不说要断线", async () => {
    const run = runFake(), o = options(run);
    await perform("dark", o);
    expect(run.mock.calls).toEqual([["/usr/bin/pmset", ["displaysleepnow"]]]);
    expect(o.before).not.toHaveBeenCalled();
    run.mockRejectedValueOnce(new Error());
    await expect(perform("dark", o)).rejects.toThrow("未能让屏幕熄灭");
  });
  it("关机等通知送达才请求系统，一分钟后还在就说清楚", async () => {
    const order: string[] = [];
    const o = options(vi.fn<Run>(async (bin, args) => { order.push(bin, ...args); return ""; }));
    o.before.mockImplementation(async () => { await Promise.resolve(); order.push("before"); });
    await expect(perform("off", o)).rejects.toThrow("电脑还在线");
    expect(o.wait).toHaveBeenCalledWith(60000);
    expect(order).toEqual(["before", "/usr/bin/osascript", "-e", 'tell application "System Events" to shut down']);
  });
  it("点亮只认真亮了", async () => {
    const run = runFake(), o = options(run);
    await perform("light", o);
    o.light.mockResolvedValueOnce(false);
    await expect(perform("light", o)).rejects.toThrow("屏幕没有亮，请再试一次");
    o.light.mockRejectedValueOnce(new Error("offline"));
    await expect(perform("light", o)).rejects.toThrow("屏幕没有亮，请再试一次");
    expect(run).not.toHaveBeenCalled();
  });
  it("已锁不按键，否则等输入助手锁完再核实，失败不冒充已锁", async () => {
    const calls: string[] = [];
    const run = vi.fn<Run>(async (_, args) => { calls.push(args[0]!); return "unknown"; }), o = options(run);
    o.lock.mockImplementation(async () => { calls.push("press"); });
    await perform("lock", o);
    expect(calls.splice(0)).toEqual(["locked", "press", "verify-lock"]);
    run.mockResolvedValueOnce("yes\n");
    await perform("lock", o);
    expect(calls.splice(0)).toEqual([]);
    o.lock.mockRejectedValueOnce(new Error("offline"));
    await expect(perform("lock", o)).rejects.toThrow("未能确认");
    run.mockResolvedValueOnce("unknown").mockRejectedValueOnce(new Error());
    await expect(perform("lock", o)).rejects.toThrow("未能确认");
  });
  it("没有的动作、通知中断、系统拒绝", async () => {
    const run = runFake(), o = options(run);
    for (const value of ["sleep", "restart", "lock ", "off;id", "__proto__", null, ["lock"]])
      await expect(perform(value as PowerDo, o)).rejects.toThrow(TypeError);
    expect(o.before).not.toHaveBeenCalled();
    o.before.mockRejectedValueOnce(new Error("offline"));
    await expect(perform("off", o)).rejects.toThrow("offline");
    expect(run).not.toHaveBeenCalled();
    run.mockRejectedValueOnce(new Error("cancelled"));
    await expect(perform("off", o)).rejects.toThrow("保存");
  });
  it("默认执行器、后台防睡和网络发送在测试中封闭", async () => {
    expect(() => execute("/test/inert", [])).toThrow("power disabled");
    await expect(createWake(async () => [])(["aa:bb:cc:dd:ee:ff"])).rejects.toThrow("power disabled");
    const home = mkdtempSync(join(tmpdir(), "awake-"));
    try {
      expect(() => new Awake(home).update({ want: true })).toThrow("power disabled");
    } finally { rmSync(home, { recursive: true }); }
  });
});

describe("不让电脑睡", () => {
  const each = (fn: (home: string) => void) => () => {
    const home = mkdtempSync(join(tmpdir(), "awake-"));
    try { fn(home); } finally { rmSync(home, { recursive: true }); }
  };
  it("理由、电源、电量、开关的每种组合", each(home => {
    for (const on of [true, false]) for (const want of [true, false]) for (const ac of [true, false, undefined])
      for (const left of [undefined, 0, 19, 20, 100]) {
        const awake = new Awake(home, () => () => {});
        awake.set(on);
        awake.update({ want, ac, left });
        expect(awake.active, JSON.stringify({ on, want, ac, left })).toBe(on && want && (ac === true || left === undefined || left >= 20));
        awake.close();
        expect(awake.active).toBe(false);
      }
  }));
  it("默认开，关掉才写偏好，旧的空文件算开", each(home => {
    const file = join(home, "power-awake"), make = () => new Awake(home, () => () => {});
    expect(make().on).toBe(true);
    expect(existsSync(file)).toBe(false);
    make().set(false);
    expect(readFileSync(file, "utf8")).toBe("off");
    expect(make().on).toBe(false);
    make().set(true);
    expect(existsSync(file)).toBe(false);
    writeFileSync(file, "");
    expect(make().on).toBe(true);
    expect(() => make().set(1 as never)).toThrow();
  }));
  it("只防电脑睡、只起一个，自己没了会补上，退出时放开", each(home => {
    const stops: (() => void)[] = [], stop = vi.fn();
    const hold = vi.fn((_bin: string, _args: string[], stopped: () => void) => { stops.push(stopped); return stop; });
    const awake = new Awake(home, hold);
    awake.update({ want: true }); awake.update({ want: true, ac: true });
    expect(hold.mock.calls.map(c => c.slice(0, 2))).toEqual([["/usr/bin/caffeinate", ["-i", "-w", String(process.pid)]]]);
    stops[0]!();
    expect(awake.active).toBe(false);
    awake.update({ want: true });
    expect(hold).toHaveBeenCalledTimes(2);
    awake.close();
    expect(stop).toHaveBeenCalledOnce();
    awake.update({ want: true });
    expect(hold).toHaveBeenCalledTimes(2);
  }));
});

it("拆旧助手只有一条固定命令，失败说人话", async () => {
  const run = runFake();
  await removeTimer(run);
  expect(run.mock.calls).toEqual([["/usr/bin/osascript",
    ["-e", 'do shell script "/bin/sh -p /Applications/群游.app/Contents/Resources/power/manage.sh uninstall" with administrator privileges']]]);
  run.mockRejectedValueOnce(new Error("User canceled"));
  await expect(removeTimer(run)).rejects.toThrow("没有拆掉旧的定时助手");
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
      if (bin === helper) return JSON.stringify({ ports: { en0: false }, dark: true });
      if (bin === "/sbin/ifconfig") return block("en0");
      if (bin === "/usr/bin/fdesetup") return "FileVault is Off.";
      if (bin === "/usr/sbin/sysctl") return args[1] === "hw.model" ? "Mac15,5" : "{ sec = 23, usec = 10 }";
      return args[1] === "batt" ? "Now drawing from 'AC Power'" : "AC Power:";
    });
    const state = powerState({ helper, awake: () => true, now: () => now, run });
    const [data] = await Promise.all([state.state(), state.state(), state.networks()]);
    expect(data).toEqual({ dark: true, laptop: false, ac: true, up: 23000, vault: false, awake: true,
      nets: [{ name: "en0", mac: wifi, wired: false }] });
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
  it("只看电池时只跑一条命令", async () => {
    const run = vi.fn<Run>(async () => "Now drawing from 'Battery Power'\n-InternalBattery-0 18%; discharging");
    const state = powerState({ helper, awake: () => true, run });
    expect(await state.battery()).toEqual({ ac: false, laptop: true, battery: { left: 18, charging: false } });
    expect(run.mock.calls).toEqual([["/usr/bin/pmset", ["-g", "batt"]]]);
  });
  it("未知值不转为假或零", async () => {
    const state = powerState({ helper, awake: () => false, run: async () => { throw new Error(); } });
    expect(await state.snapshot()).toEqual({ awake: false, nets: [] });
    await expect(state.state()).rejects.toThrow("laptop, ac, up, vault");
  });
});

it("读数耗时不扣缓存寿命，电池查询共用，省电模式只回本机", async () => {
  let now = 0, ready!: (s: string) => void;
  const run = vi.fn<Run>(async bin => bin === helper ? '{"lowPower":true}' : "");
  run.mockImplementationOnce(() => new Promise(resolve => { ready = resolve; }));
  const state = powerState({ helper, run, awake: () => true, now: () => now });
  const one = state.snapshot(true);
  now = 3100;
  const cell = state.battery();
  ready("Now drawing from 'AC Power'");
  expect(await cell).toMatchObject({ ac: true });
  expect(await one).toMatchObject({ lowPower: true });
  now = 6000;
  expect(await state.snapshot()).not.toHaveProperty("lowPower");
  expect(run.mock.calls.filter(([, args]) => args.includes("batt"))).toHaveLength(1);
});
