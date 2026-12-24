// 动手攻一遍：换到没允许过的 Wi‑Fi，局域网重连入口那扇门是不是真的关了（hub/src/remote/near.ts）。
// 跑：vitest run hub/src/remote/attack-near.test.ts
import { afterEach, beforeEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { Near } from "./near";

let dir: string, near: Near;
const tick = () => new Promise(r => setTimeout(r, 20));

beforeEach(() => { dir = fs.mkdtempSync(join(os.tmpdir(), "atk-near-")); });
afterEach(() => { near?.suspend(); fs.rmSync(dir, { recursive: true, force: true }); });

function build(net: () => Promise<{ address: string; mac: string } | undefined>, needed = () => true) {
  let opened = 0, closed = 0, registered = 0, unregistered = 0;
  const create = ((_address: string, _port: number) => {
    opened++;
    return { port: Promise.resolve(50123), listen() {}, offer() { return ""; }, revoke() {}, close() { closed++; } };
  }) as any;
  near = new Near(dir, { network: net, register: () => { registered++; return () => { unregistered++; }; } },
    needed, create, () => {});
  return { get opened() { return opened; }, get closed() { return closed; }, get registered() { return registered; }, get unregistered() { return unregistered; } };
}

it("N1 没允许当前网络时不开门；允许后才开；换到别的网络立刻关门", async () => {
  let mac = "aa:bb:cc:dd:ee:01";
  const s = build(async () => ({ address: "192.168.1.9", mac }));
  await near.boot();
  await tick();
  expect(s.opened).toBe(0);          // 未允许过这个网络 → 不监听、不广播

  near.set(true);                     // 用户在这台电脑上允许当前网络
  await tick();
  expect(s.opened).toBe(1);
  expect(s.registered).toBe(1);
  expect(near.here).toBe(true);

  mac = "99:88:77:66:55:44";          // 换到另一个网络（网关 MAC 变了）
  await near.refresh();
  await tick();
  expect(s.closed).toBe(1);           // 门关上
  expect(near.here).toBe(false);      // 新网络没被允许过
});

it("N2 关开关立即断开此入口", async () => {
  const s = build(async () => ({ address: "192.168.1.9", mac: "aa:bb:cc:dd:ee:02" }));
  await near.boot();
  near.set(true);
  await tick();
  expect(s.opened).toBe(1);
  near.set(false);
  await tick();
  expect(s.closed).toBe(1);
  expect(near.here).toBe(false);
});

it("N3 未知网络（断网/VPN/网关未解析）不开门", async () => {
  const s = build(async () => undefined);
  await near.boot();
  await tick();
  near.set(true);                     // current 为空：set 不生效
  await tick();
  expect(s.opened).toBe(0);
  expect(near.here).toBe(false);
});

it("N4 没有记住的原生设备（needed=false）时不监听", async () => {
  const s = build(async () => ({ address: "192.168.1.9", mac: "aa:bb:cc:dd:ee:03" }), () => false);
  await near.boot();
  near.set(true);
  await tick();
  expect(s.opened).toBe(0);
});

it("N5 suspend（睡眠/退出）清掉监听与登记", async () => {
  const s = build(async () => ({ address: "192.168.1.9", mac: "aa:bb:cc:dd:ee:04" }));
  await near.boot();
  near.set(true);
  await tick();
  expect(s.opened).toBe(1);
  near.suspend();
  await tick();
  expect(s.closed).toBe(1);
  expect(s.unregistered).toBe(1);
});
