import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Item, Step } from "../../../product/contract";
import { Store } from "./store";
import { CACHE_BYTES, threadBytes } from "./thread-cache";

let dir: string, store: Store;
const file = (id: string) => path.join(dir, "threads", id + ".json");
const say = (id: string, text = id): Item => ({ t: "say", id, at: 1, text });
const step = (id: string, out?: string): Step => ({ id, at: 1, verb: "run", what: "do", ok: true, out });

beforeEach(() => {
  vi.useFakeTimers();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "store-memory-"));
  store = new Store(dir, () => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  store.freeze();
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
});

it("短步骤按对象计费，浏览中的旧线优先于更久没看的线保留", async () => {
  const list = Array.from({ length: 10000 }, (_, i) => step("s" + i));
  const raw = JSON.stringify([{ t: "steps", id: "g", at: 1, list }]);
  expect(Buffer.byteLength(raw) * 7).toBeLessThan(CACHE_BYTES);
  for (let i = 0; i < 7; i++) fs.writeFileSync(file(String(i)), raw);
  const first = store.thread("0");
  for (let i = 1; i < 6; i++) store.thread(String(i));
  await store.tail("0");
  store.thread("6");
  expect(store.cachedThread("1")).toBeUndefined();
  expect(store.cachedThread("0")).toBe(first);
  const read = vi.spyOn(fs, "readFileSync");
  for (let i = 0; i < 50; i++) expect(store.thread("0")).toBe(first);
  expect(read).not.toHaveBeenCalled();
  expect(store.thread("1")).toEqual(JSON.parse(raw));
});

it("增删换行、流式追加和步骤替换的增量计费与重读一致，写满时保留未提交的正文", () => {
  const check = () => expect(store["resident"].get("t")).toBe(threadBytes(store.cachedThread("t")!));
  store.replace("t", [say("x"), { t: "steps", id: "g", at: 1, list: [] }]);
  store.step("t", "g", step("s", "字".repeat(100000)));
  store.add("t", "x", "补充🙂");
  check();
  store.step("t", "g", step("s", "短"));
  store.item("t", say("y", "a".repeat(1000)));
  store.item("t", say("x", "新"));
  check();
  store.unitem("t", "y");
  check();
  const write = vi.spyOn(fs, "writeFileSync").mockImplementation(() => { throw Error("ENOSPC"); });
  vi.advanceTimersByTime(15000);
  check();
  write.mockRestore();
  const expected = store.cachedThread("t")!;
  store.flush();
  expect(store.cachedThread("t")).toBeUndefined();
  expect(store.thread("t")).toEqual(expected);
  check();
});

it("超长单行只留游标，紧接着翻页不重开，转为整段读取时释放倒读器", async () => {
  const rows = [say("a"), say("b"), say("c"), say("d", "大".repeat(500000))];
  fs.writeFileSync(file("t"), JSON.stringify(rows));
  expect((await store.tail("t")).items).toEqual(rows.slice(-1));
  expect(store["readers"].get("t")?.page).toHaveLength(0);
  const stat = vi.spyOn(fs.promises, "stat");
  expect((await store.tail("t", { before: "d", limit: 1 })).items).toEqual([rows[2]]);
  expect(stat).not.toHaveBeenCalled();
  expect(store.thread("t")).toEqual(rows);
  expect(store["readers"].size).toBe(0);
});

it("预读行也占游标预算，冷分页独自空闲时回收，丢弃后仍可从页内接回", async () => {
  const rows = [say("a"), say("b", "x".repeat(3 << 20)), say("c"), say("d")];
  const raw = JSON.stringify(rows);
  for (const id of ["one", "two", "three"]) {
    fs.writeFileSync(file(id), raw);
    await store.tail(id, { limit: 2 });
  }
  expect([...store["readers"].keys()]).toEqual(["two", "three"]);
  expect((await store.tail("one", { before: "d", limit: 1 })).items).toEqual([rows[2]]);
  vi.advanceTimersByTime(11000);
  expect(store["readers"].size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  expect((await store.tail("one", { before: "c" })).items).toEqual([rows[1]]);
  expect(await store.tail("one", { before: "missing" })).toEqual({ items: [], lost: true });
});

it("小页按最近访问保留四个游标，只收到最新一条时仍能从待发队列接着翻", async () => {
  const rows = Array.from({ length: 30 }, (_, i) => say(String(i)));
  for (const id of ["a", "b", "c", "d", "e"]) {
    fs.writeFileSync(file(id), JSON.stringify(rows));
    await store.tail(id, { limit: 10 });
    if (id === "d") expect((await store.tail("a", { before: "29", limit: 2 })).items).toEqual(rows.slice(27, 29));
  }
  expect([...store["readers"].keys()]).toEqual(["c", "d", "a", "e"]);
  const stat = vi.spyOn(fs.promises, "stat");
  expect((await store.tail("a", { before: "28", limit: 12 })).items).toEqual(rows.slice(16, 28));
  expect(stat).not.toHaveBeenCalled();
});

it("旧底稿有缺字段的步骤时缓存计费不妨碍原样重读", () => {
  const rows = [{ t: "steps", id: "g", at: 1, list: [{ id: "s", at: 1, verb: "read" }] }, say("a")];
  fs.writeFileSync(file("t"), JSON.stringify(rows));
  expect(store.thread("t")).toEqual(rows);
  vi.advanceTimersByTime(11000);
  expect(store.cachedThread("t")).toBeUndefined();
  expect(store.thread("t")).toEqual(rows);
});
