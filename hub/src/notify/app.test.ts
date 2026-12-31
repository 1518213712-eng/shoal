// App 那条路：在后台连着就当场给，没连着就留着，回到前台、过期、处理掉了都不补。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DeskPush } from "../../../product/desk";
import type { Pool } from "../pool/pool";
import { reminders } from "./events";
import { message } from "./message";
import { Notify, type Notice } from "./index";

type Note = Extract<DeskPush, { t: "note" }>;
const base = 1_000_000;
const done = (id: string, more: Partial<Notice> = {}): Notice => ({ kind: "done", id, talk: "t", title: "七天天气", at: Date.now(), expires: Date.now() + 60_000, ...more });
let dir: string, hub: Notify, got: Note[], link: "front" | "back" | "gone", active: boolean, home: { locked?: boolean; lastInput?: number };
const make = () => new Notify({
  dir, subject: "mailto:a@example.org", devices: () => ["a", "b"],
  current: () => ({ foreground: link === "front" ? ["a"] : [], active, ...home }),
  note: async (device, note) => { if (device !== "a" || link !== "back") return false; got.push(note); return true; },
});
const go = async (state: typeof link) => { link = state; hub.peer({ device: "a", state }); await vi.advanceTimersByTimeAsync(0); };
const emit = async (n: Notice) => { hub.emit(n); await vi.advanceTimersByTimeAsync(0); };
beforeEach(async () => {
  vi.useFakeTimers({ now: base });
  dir = mkdtempSync(join(tmpdir(), "note-"));
  got = []; link = "gone"; active = true; home = {};
  hub = make();
  await hub.call("a", "notify.app", {});
});
afterEach(() => { hub.close(); expect(vi.getTimerCount()).toBe(0); vi.useRealTimers(); rmSync(dir, { recursive: true }); });

it("在后台连着就当场给，带标题、正文、点开落在哪段，按设备的语言说", async () => {
  await go("back");
  await emit(done("x"));
  expect(got).toEqual([{ t: "note", id: expect.stringMatching(/^[\w-]{22}$/), kind: "done", title: "七天天气", body: "已完成", talk: "t" }]);
  hub.language("a", "en");
  await emit(done("y"));
  expect(got[1]!.body).toBe("Finished");
  expect(got[1]!.id).not.toBe(got[0]!.id);
  await emit(done("x"));
  expect(got).toHaveLength(2);
});

it("没连着就留着，再在后台连上时按先后补，只补一次", async () => {
  await emit(done("1"));
  await emit(done("2", { kind: "cut" }));
  expect(got).toHaveLength(0);
  await go("back");
  expect(got.map(n => n.kind)).toEqual(["done", "cut"]);
  await go("gone"); await go("back");
  expect(got).toHaveLength(2);
});

it("补到一半又断了，剩下的下回接着补", async () => {
  for (const id of ["1", "2", "3"]) await emit(done(id));
  const push = got.push.bind(got);
  got.push = (...n) => { const size = push(...n); if (size === 1) link = "gone"; return size; };
  await go("back");
  expect(got).toHaveLength(1);
  await go("back");
  expect(got).toHaveLength(3);
  expect(new Set(got.map(n => n.id)).size).toBe(3);
});

it("过期的、已经处理掉的、关掉了那一种的都不补", async () => {
  await emit(done("late", { expires: Date.now() + 1000 }));
  await vi.advanceTimersByTimeAsync(1001);
  await go("back");
  expect(got).toHaveLength(0);
  await go("gone");
  await emit(done("answered"));
  active = false;
  await go("back");
  active = true;
  await go("gone"); await go("back");
  expect(got).toHaveLength(0);
  await go("gone");
  await emit(done("off"));
  await hub.call("a", "notify.set", { on: ["ask"] });
  await go("back");
  expect(got).toHaveLength(0);
});

it("在前台时不发，在前台看过的不补", async () => {
  await go("front");
  await emit(done("1"));
  await go("back");
  expect(got).toHaveLength(0);
  await go("gone");
  await emit(done("2"));
  await go("front");
  await go("back");
  expect(got).toHaveLength(0);
});

it("人在电脑前不响，等你点头先等 20 秒", async () => {
  await go("back");
  home = { locked: false, lastInput: Date.now() };
  await emit(done("1"));
  expect(got).toHaveLength(0);
  home = {};
  await emit({ ...done("2"), kind: "ask" });
  await vi.advanceTimersByTimeAsync(19_999);
  expect(got).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(got.map(n => n.kind)).toEqual(["ask"]);
});

it("试一条：10 秒后发，这时还开着就等切到后台再发，过一分钟作废；没打开提醒不给试", async () => {
  await go("front");
  await hub.call("a", "notify.test", {});
  await hub.call("a", "notify.test", {});
  await vi.advanceTimersByTimeAsync(9_999);
  await go("back");
  expect(got).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(got).toMatchObject([{ kind: "test", title: "群游", body: "这是一条测试提醒" }]);
  await go("front");
  await hub.call("a", "notify.test", {});
  await vi.advanceTimersByTimeAsync(10_000);
  await go("front");
  expect(got).toHaveLength(1);
  await go("back");
  expect(got).toHaveLength(2);
  await go("front");
  await hub.call("a", "notify.test", {});
  await vi.advanceTimersByTimeAsync(70_000);
  await go("back");
  expect(got).toHaveLength(2);
  await expect(hub.call("b", "notify.test", {})).rejects.toThrow("请先打开提醒");
});

it("关掉、忘掉设备以后，攒着的一起丢", async () => {
  await emit(done("1"));
  await hub.call("a", "notify.off", {});
  await hub.call("a", "notify.app", {});
  await go("back");
  expect(got).toHaveLength(0);
  expect((await hub.call("a", "notify.state", {})).way).toBe("app");
  await go("gone");
  await emit(done("2"));
  await hub.call("a", "notify.app", {}); // 重连时照例再登记一遍，不能把攒着的冲掉
  await go("back");
  expect(got).toHaveLength(1);
});

it("旧的 Bark 登记升级时清掉，选过的种类和语言留着；坏文件不拦着后台启动", async () => {
  hub.close();
  const file = join(dir, "notify.json");
  writeFileSync(file, JSON.stringify({ devices: [["a", { on: ["done", "x"], lang: "en", channel: { way: "bark", key: "OLDKEY", server: "https://x.example", encryptionKey: "SECRETSECRET1234" } }], ["b", { on: ["ask"], channel: { way: "app" } }]], seen: [] }));
  hub = make();
  expect(await hub.call("a", "notify.state", {})).toEqual({ key: expect.any(String), on: ["done"], way: undefined });
  expect((await hub.call("b", "notify.state", {})).way).toBe("app");
  expect(readFileSync(file, "utf8")).not.toMatch(/OLDKEY|SECRET|bark/);
  for (const bad of ["{", "null", "{}", '{"devices":[1,["a",null]],"seen":[["x"]]}']) {
    hub.close();
    writeFileSync(file, bad);
    hub = make();
    expect((await hub.call("a", "notify.state", {})).way).toBeUndefined();
  }
});

it("接到远程核心上：谁在前台看 peer，来去听 onPeer", async () => {
  hub.close();
  let tell!: (w: { device?: string; name: string; kind: "phone"; state: typeof link }) => void;
  const note = vi.fn(async () => link === "back");
  const pool = { busy: () => 0, asks: [], store: { talks: new Map([["t", { talk: { title: "标题" } }]]) } } as unknown as Pool;
  const wired = reminders(dir, pool, {
    devices: () => ["a"], note, onPeer: fn => { tell = fn; },
    peer: () => link === "gone" ? undefined : { device: "a", name: "p", kind: "phone", state: link },
  }, () => undefined);
  const end = (id: string) => wired.push({ t: "item", thread: "t", item: { t: "end", id, at: Date.now() } } as never);
  await wired.notify.call("a", "notify.app", {});
  link = "front";
  end("1");
  await vi.advanceTimersByTimeAsync(0);
  expect(note).not.toHaveBeenCalled();
  link = "gone";
  end("2");
  await vi.advanceTimersByTimeAsync(0);
  link = "back";
  tell({ device: "a", name: "p", kind: "phone", state: "back" });
  await vi.advanceTimersByTimeAsync(0);
  expect(note).toHaveBeenLastCalledWith("a", expect.objectContaining({ t: "note", title: "标题", talk: "t" }));
  wired.notify.close();
});

it("每条提醒区分等你回答和等你确认", () => {
  const note = done("a", {kind:"ask"});
  expect(message(note).body).toBe("1 条等你确认");
  expect(message({...note,question:true}).body).toBe("1 条等你回答");
});
