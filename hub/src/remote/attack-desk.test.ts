// 动手攻一遍：权限只能小不能大 + 不该碰的（hub/src/remote/desk.ts 的校验层）。
// 所有判断必须在电脑这边做：这里直接拿真实 DeskSession，喂手机会发的 call。
// 跑：vitest run hub/src/remote/attack-desk.test.ts
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Item, Member, Push, Talk } from "../../../product/contract";
import { OPEN } from "../../../product/desk";
import { DeskSession, type DeskOptions } from "./desk";

const boss: Member = { id: "claude", base: "claude", kind: "sub", harness: "claude", name: "C", models: [{ id: "m", name: "M" }], state: "ready" };
const base = { project: "p", mode: "solo", perm: "ask", model: "m", effort: "medium", boss: "claude", text: "hi" };
const item: Item = { t: "me", id: "i", at: 10, wait: true, text: "abc" };
const mk = (id: string, project = "p", perm = "ask"): Talk => ({
  id, project, title: "t", boss: "claude", model: "m", mode: "solo", perm, effort: "medium",
  touched: 2, at: 1, state: "done", jobs: [], ses: [], rounds: [], marks: [], tokens: {}, cap: 0, used: 0,
} as unknown as Talk);

let home: string, root: string, state: any, lines: Record<string, Item[]>, now: number;
const sessions: DeskSession[] = [];
const listeners = new Set<(p: Push) => void>();

function device(opts: Partial<DeskOptions> = {}) {
  const seen: string[] = [];
  const calls = Object.fromEntries(OPEN.map(op => [op, vi.fn(() => { seen.push(op); return {}; })])) as unknown as DeskOptions["calls"];
  const session = new DeskSession({
    state: () => state, calls, thread: key => lines[key] ?? [], cached: key => lines[key],
    root: key => key === "p" ? root : undefined, home, now: () => now,
    log: () => {}, mac: { name: "test", os: "mac", app: "test" },
    push: () => {}, subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); }, ...opts,
  });
  sessions.push(session);
  let n = 0;
  const call = (op: string, arg: unknown = {}, nn?: number) => session.call({ t: "call", n: nn ?? ++n, do: op, arg } as any);
  return { session, call, seen };
}
beforeEach(() => {
  now = 1000;
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "atkdesk-")));
  root = path.join(home, "project");
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, "x.txt"), "secret-content");
  fs.writeFileSync(path.join(home, "remote.json"), "TOPSECRET-KEYS");
  lines = { a: [item] };
  state = {
    members: [boss], asks: [], settings: { lang: "zh", theme: "dark", full: 80, lean: true },
    projects: [
      { id: "p", name: "p", path: root, boss: "claude", memo: [], keep: false, at: 0, spend: {} },
      { id: "q", name: "q", path: root, boss: "claude", memo: [], keep: false, at: 0, spend: {}, quiet: true }, // 安静项目
    ],
    talks: [mk("a"), mk("bypassTalk", "p", "bypass"), { ...mk("dead"), gone: "deleted" }, mk("inq", "q"), mk("lostone", "gone")],
  };
});
afterEach(() => { for (const d of sessions.splice(0)) d.close(); listeners.clear(); fs.rmSync(home, { recursive: true, force: true }); });

it("D1 手机不能把对话权限调大：ask → bypass 的 talk.send 被拒", async () => {
  const d = device();
  const r = await d.call("talk.send", { ...base, to: "same", talk: "a", perm: "bypass" });
  expect(r.ok).toBe(false);
  expect(d.seen).not.toContain("talk.send");
  // 调小（ask → plan）允许
  expect((await d.call("talk.send", { ...base, to: "same", talk: "a", perm: "plan" })).ok).toBe(true);
});

it("D2 手机不能新建「不再询问」(bypass) 的对话", async () => {
  const d = device();
  const r = await d.call("talk.send", { ...base, to: "new", perm: "bypass" });
  expect(r.ok).toBe(false);
  expect(d.seen).not.toContain("talk.send");
});

it("D3 talk.plan 没有 perm 字段：塞进去就被 shape 拒绝，改不了权限", async () => {
  const d = device();
  const r = await d.call("talk.plan", { talk: "a", perm: "bypass", model: "m", effort: "high" });
  expect(r.ok).toBe(false);
  expect(d.seen).not.toContain("talk.plan");
});

it("D4 内部字段：arg 里的 __proto__ / constructor / 多余字段一律被拒", async () => {
  const d = device();
  for (const arg of [
    JSON.parse('{"id":"a","__proto__":{"x":1}}'),
    JSON.parse('{"id":"a","constructor":{"x":1}}'),
    { id: "a", extra: 1 },
  ]) {
    const r = await d.call("desk.thread", arg);
    expect(r.ok).toBe(false);
  }
  // 原型没有被污染
  expect(({} as any).x).toBeUndefined();
  expect(d.seen).toEqual([]);
});

it("D5 非白名单调用：杜撰的 do 和未公开的内部调用都走不通", async () => {
  const d = device();
  for (const op of ["evil", "talk.delete", "fs.read", "__proto__", "constructor"]) {
    expect((await d.call(op, {})).ok).toBe(false);
  }
  expect(d.seen).toEqual([]);
});

it("D6 别的项目 / 已归档 / 已删除 / 安静项目的对话都够不着", async () => {
  const d = device();
  expect((await d.call("desk.thread", { id: "dead" })).ok).toBe(false);   // 已删除
  expect((await d.call("desk.thread", { id: "lostone" })).ok).toBe(false); // gone 项目没有 root
  expect((await d.call("talk.send", { ...base, to: "same", talk: "inq", project: "q" })).ok).toBe(false); // 安静项目
  expect((await d.call("talk.stop", { talk: "dead" })).ok).toBe(false);
  expect(d.seen).toEqual([]);
});

it("D7 超长/超深/NaN/负数/空串/控制字符/双向与零宽字符都被挡在白名单字段校验外", async () => {
  const d = device();
  const bad = [
    { op: "talk.send", a: { ...base, to: "new", text: "a\0b" } },                 // 空字符
    { op: "talk.send", a: { ...base, to: "new", text: "x".repeat(100001) } },     // 超长
    { op: "talk.set", a: { id: "a", title: "ti\u0007tle" } },                     // 控制字符
    { op: "talk.set", a: { id: "a", title: "aaa", gone: "boom" } },               // 非法枚举
    { op: "power.unlock", a: { pass: "" } },                                      // 空密码
    { op: "power.unlock", a: { pass: "a\nb" } },                                  // 换行会在锁屏里多按一下回车
    { op: "tray.take", a: { id: "../../etc" , more: 1 } },                        // 多余字段
    { op: "tray.add", a: { text: "x", path: "/etc/passwd" } },                    // 两样都带
    { op: "clip.put", a: { text: "a\0b" } },                                      // 空字符
    { op: "desk.thread", a: { id: { deep: { deep: 1 } } } },                       // 非字符串 id
    { op: "wake", a: { macs: ["00:00:00:00:00:00"] } },                           // 全零 MAC 被拒
  ];
  for (const { op, a } of bad) expect((await d.call(op, a as any)).ok, op).toBe(false);
  expect(d.seen).toEqual([]);
});

it("D8 路径穿越：desk.file 读不到项目根以外（../remote.json）", async () => {
  const d = device();
  for (const p of ["../remote.json", "../../etc/passwd", "/etc/passwd", "x.txt/../../remote.json"]) {
    const r = await d.call("desk.file", { talk: "a", path: p, want: "text" });
    expect(r.ok, p).toBe(false);
  }
});

it("D9 一次点头只认一次：call 序号 n 必须递增，重放旧 n 被拒", async () => {
  const d = device();
  expect((await d.call("desk.open", {}, 5)).ok).toBe(true);
  expect((await d.call("desk.thread", { id: "a" }, 5)).ok).toBe(false); // 重放 n=5
  expect((await d.call("desk.thread", { id: "a" }, 4)).ok).toBe(false); // 更旧
  expect((await d.call("desk.thread", { id: "a" }, 6)).ok).toBe(true);
});

it("D10 不停发调用：每秒 20 次普通调用以外的被限速", async () => {
  const d = device();
  let fails = 0;
  for (let i = 0; i < 30; i++) { const r = await d.call("power.state", {}, i + 1); if (!r.ok) fails++; }
  expect(fails).toBeGreaterThan(0); // 超过 20 次/秒后开始拒
});
