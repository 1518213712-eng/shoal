import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item, Step } from "../../../product/contract";
import { Store } from "./store";

let dir: string;
const at = (f: string) => path.join(dir, "threads", f);
const open = () => new Store(dir, () => {});
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "shoal-seg-")); fs.mkdirSync(path.join(dir, "threads")); });
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

const dice = (seed: number) => (n: number) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n;
/** 引号、反斜杠、括号和换行都是倒着找边界时最容易认错的。 */
const NASTY = ['"', "\\", '\\"', '},{"id":"', "]}", "[{", "\n", "鲨鱼", "🦈", "\u2028", "a".repeat(700)];
const words = (r: (n: number) => number, n = 6) => Array.from({ length: 1 + r(n) }, () => NASTY[r(NASTY.length)]).join("");
const step = (r: (n: number) => number, id: string): Step => ({ id, at: 1, verb: "run", what: words(r), ...(r(2) ? { ok: true, out: words(r) } : {}) });
/** 随便做一下，返回做了什么。 */
function act(store: Store, r: (n: number) => number, n: number, hard = false) {
  const l = store.thread("t"), one = l[r(l.length || 1)], clock = 1000 + n;
  const fresh = () => store.item("t", r(3) ? { id: "i" + n, at: clock, t: "say", text: words(r) } : { id: "i" + n, at: clock, t: "steps", list: [step(r, "s0")] }, hard);
  const k = r(20);
  if (!one || k < 7) return fresh();
  if (k < 12) return store.add("t", l.findLast((x) => x.t === "say")?.id ?? "", words(r));
  if (k < 15) return store.step("t", l.findLast((x) => x.t === "steps")?.id ?? "", step(r, "s" + r(4)));
  if (k < 16) return store.item("t", { ...one, at: one.at, ...(one.t === "say" ? { text: words(r) } : {}) } as Item, hard);
  if (k < 17) return store.item("t", { ...one, at: clock }, hard);
  if (k < 18) return store.unitem("t", one.id);
  if (k < 19) return store.add("t", one.id, words(r));
  if (r(12) === 0) return store.replace("t", l.filter((_, i) => i % 3 !== 0).map((x) => ({ ...x })));
  return fresh();
}
/** 从末尾一页一页翻到头。 */
async function pages(store: Store, limit: number) {
  const out: Item[] = [];
  let before: string | undefined;
  for (;;) {
    const p = await store.tail("t", { limit, ...(before ? { before } : {}) });
    expect(p.lost).toBeUndefined(); expect(p.items.length).toBeLessThanOrEqual(limit);
    out.unshift(...p.items);
    if (!p.more) return out;
    before = p.items[0]!.id;
  }
}

describe("重开后和内存里一样", () => {
  it.each([1, 2, 3, 4, 5, 6])("随机改 700 次，中间随时落盘和重开（第 %i 组）", async (seed) => {
    const r = dice(seed * 7919);
    let store = open();
    for (let n = 0; n < 700; n++) {
      act(store, r, n);
      if (r(6) === 0) store.flush();
      if (r(60) === 0) {
        const want = structuredClone(store.thread("t"));
        store.freeze(); store = open();
        // 冷的：不进内存，从文件末尾往前翻
        expect(await pages(store, 1 + r(90))).toEqual(want);
        expect(await store.peek("t")).toEqual(want);
        expect(store.cachedThread("t")).toBeUndefined();
        expect(store.thread("t")).toEqual(want);
        expect(await pages(store, 1 + r(90))).toEqual(want);
      }
    }
    store.freeze();
    expect(fs.existsSync(at("t.log"))).toBe(true);
    expect(open().thread("t")).toEqual(store.thread("t"));
  }, 60000);

  it("作废的攒多了会合并，合并后内容不变、续写清掉", () => {
    const store = open(), text = "x".repeat(300_000);
    store.item("t", { id: "a", at: 1, t: "say", text }); store.flush();
    let logs = 0;
    for (let i = 0; i < 12; i++) { store.item("t", { id: "a", at: 1, t: "say", text: text + i }); store.flush(); logs = Math.max(logs, fs.existsSync(at("t.log")) ? fs.statSync(at("t.log")).size : 0); }
    expect(logs).toBeLessThan(2_000_000);
    expect(open().thread("t")).toEqual([{ id: "a", at: 1, t: "say", text: text + 11 }]);
  });
});

describe("写到任意一步被强杀", () => {
  /** 第 kill 次动磁盘时断掉，之后什么都写不进去；正在写的那一下只写进去一半。 */
  function cut(kill: number) {
    let n = 0;
    const dead = () => { if (++n >= kill) throw new Error("killed"); };
    const real = { write: fs.writeSync, file: fs.writeFileSync };
    for (const k of ["renameSync", "rmSync", "ftruncateSync", "fsyncSync"] as const) {
      const was = fs[k] as (...a: unknown[]) => unknown;
      vi.spyOn(fs, k).mockImplementation(((...a: unknown[]) => { dead(); return k === "fsyncSync" ? undefined : was(...a); }) as never);
    }
    vi.spyOn(fs, "writeSync").mockImplementation(((fd: number, b: Buffer, off: number, len: number, pos: number) => {
      if (n + 1 === kill) real.write(fd, b, off, len >> 1, pos);
      dead(); return real.write(fd, b, off, len, pos);
    }) as never);
    vi.spyOn(fs, "writeFileSync").mockImplementation(((f: string, v: Buffer, o: object) => {
      if (n + 1 === kill) real.file(f, v.subarray(0, v.length >> 1), o);
      dead(); real.file(f, v, o);
    }) as never);
    return () => n >= kill;
  }
  it("每次只改一处时，读到的要么是改之前，要么是改之后；接着写也对", () => {
    let killed = 0;
    for (let kill = 1; kill <= 70; kill++) {
      fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(path.join(dir, "threads"), { recursive: true });
      const r = dice(kill * 31), first = open();
      first.item("t", { id: "base", at: 1, t: "say", text: "底".repeat(22_000) }); first.freeze();
      const store = open(); let before = structuredClone(store.thread("t"));
      const over = cut(kill);
      for (let n = 0; n < 60 && !over(); n++) {
        before = structuredClone(store.thread("t"));
        // 隔一阵整份换一次，合并的每一步也会轮到
        if (n % 9 === 8) store.replace("t", before.map((x) => ({ ...x }))); else act(store, r, n);
        store.flush();
      }
      const after = structuredClone(store.thread("t"));
      vi.restoreAllMocks();
      if (over()) killed++;
      const again = open(), got = structuredClone(again.thread("t"));
      expect([before, after]).toContainEqual(got);
      again.item("t", { id: "z", at: 1e6, t: "me", text: "接着" }, true);
      expect(open().thread("t")).toEqual([...got, { id: "z", at: 1e6, t: "me", text: "接着" }]);
      store.freeze();
    }
    expect(killed).toBeGreaterThan(50);
  }, 60000);
  it("一次写很多条时断掉：确认过的都在，没有重复，先后不乱", () => {
    for (let kill = 1; kill <= 12; kill++) {
      fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(path.join(dir, "threads"), { recursive: true });
      const store = open();
      store.item("t", { id: "base", at: 1, t: "say", text: "底".repeat(22_000) }); store.flush();
      store.item("t", { id: "me", at: 2, t: "me", text: "确认过" }, true);
      const sure = structuredClone(store.thread("t"));
      cut(kill);
      for (let i = 0; i < 30; i++) store.item("t", { id: "n" + i, at: 3 + i, t: "say", text: "字".repeat(50) });
      store.flush(); vi.restoreAllMocks();
      const ids = open().thread("t").map((x) => x.id);
      expect(open().thread("t").slice(0, 2)).toEqual(sure);
      expect(ids.slice(2)).toEqual(Array.from({ length: ids.length - 2 }, (_, i) => "n" + i));
      store.flush(); expect(open().thread("t")).toEqual(store.thread("t"));
      store.freeze();
    }
  }, 60000);
});

describe("0.3.1 留下的文件", () => {
  const old = (n: number, size: number): Item[] => Array.from({ length: n }, (_, i) => (i % 3 ? { id: "o" + i, at: i, t: "say", text: `第 ${i} 条 "\\` + "x".repeat(size) } : { id: "o" + i, at: i, t: "steps", list: [{ id: "s", at: i, verb: "run", what: '},{"id":"x"', ok: true }] }));
  it("整份的大文件直接打开、接着写、再重开，原文件一个字节不动", async () => {
    const items = old(2000, 1000); fs.writeFileSync(at("t.json"), JSON.stringify(items));
    const raw = fs.readFileSync(at("t.json")), store = open();
    const p = await store.tail("t"); expect(p).toMatchObject({ more: true }); expect(p.items).toEqual(items.slice(-120)); expect(store.cachedThread("t")).toBeUndefined();
    store.item("t", { id: "new", at: 9999, t: "me", text: "接着" }, true); store.item("t", { ...items[4]!, at: 4, t: "say", text: "改了" } as Item); store.unitem("t", "o7"); store.freeze();
    expect(fs.readFileSync(at("t.json")).equals(raw)).toBe(true);
    const want = items.filter((x) => x.id !== "o7").map((x) => (x.id === "o4" ? { ...x, text: "改了" } : x)).concat({ id: "new", at: 9999, t: "me", text: "接着" });
    expect(open().thread("t")).toEqual(want); expect(await pages(open(), 300)).toEqual(want);
  });
  it("退回旧版在底稿上接着写过：两边的都在，按时间排，下次写时合并", async () => {
    const items = old(200, 1000); fs.writeFileSync(at("t.json"), JSON.stringify(items));
    const store = open(); store.item("t", { id: "new", at: 1000, t: "me", text: "新版说的" }); store.item("t", { ...items[1], text: "新版改的" } as Item); store.freeze();
    // 旧版只认底稿，读得开；接着说一句，整份写回
    const seen = JSON.parse(fs.readFileSync(at("t.json"), "utf8")) as Item[]; expect(seen).toEqual(items);
    fs.writeFileSync(at("t.json"), JSON.stringify([...seen, { id: "old", at: 2000, t: "me", text: "旧版说的" }]));
    const back = open(), l = (await back.tail("t")).items;
    expect(l.slice(-2).map((x) => x.id)).toEqual(["new", "old"]); expect(back.thread("t")).toHaveLength(202); expect(back.thread("t")[1]).toMatchObject({ text: "新版改的" });
    const want = structuredClone(back.thread("t")); back.freeze();
    expect(fs.existsSync(at("t.log"))).toBe(false); expect(JSON.parse(fs.readFileSync(at("t.json"), "utf8"))).toEqual(want);
  });
  it("坏底稿改名留着，续写里有的还读得到；坏行跳过，合并时把原件留下", async () => {
    fs.writeFileSync(at("t.json"), JSON.stringify(old(200, 1000)));
    const store = open(); store.item("t", { id: "new", at: 1000, t: "me", text: "还在" }); store.freeze();
    fs.writeFileSync(at("t.json"), "[{坏的"); expect(await open().peek("t")).toMatchObject([{ id: "new" }]); expect(fs.readFileSync(at("t.json"), "utf8")).toBe("[{坏的");
    const next = open(); expect((await next.tail("t")).items).toMatchObject([{ id: "new" }]); next.freeze();
    const kept = fs.readdirSync(path.join(dir, "threads")).find((f) => f.startsWith("t.json.broken-"))!; expect(fs.readFileSync(at(kept), "utf8")).toBe("[{坏的");
    fs.writeFileSync(at("u.json"), JSON.stringify(old(200, 1000)));
    const u = open(); u.item("u", { id: "a", at: 1000, t: "me", text: "一" }); u.flush(); u.item("u", { id: "b", at: 1001, t: "me", text: "二" }); u.freeze();
    fs.writeFileSync(at("u.log"), fs.readFileSync(at("u.log"), "utf8").replace('"row":{"id":"a"', '"row":{坏'));
    const v = open(); expect(v.thread("u").at(-1)).toMatchObject({ id: "b" }); expect(v.thread("u")).toHaveLength(201); v.freeze();
    expect(fs.readdirSync(path.join(dir, "threads")).some((f) => f.startsWith("u.log.broken-"))).toBe(true);
  });
});

describe("取一页", () => {
  const long = () => { const s = open(); s.replace("t", Array.from({ length: 1000 }, (_, i): Item => ({ id: "i" + i, at: i, t: i === 5 ? "me" : "say", text: "x".repeat(900), ...(i === 5 ? { wait: true } : {}) }) as Item)); s.flush(); return s; };
  it("条数和字节都有上限，一条就超的也给出来；前一页没了从头取", async () => {
    long().freeze(); const s = open();
    expect((await s.tail("t")).items).toHaveLength(120); expect((await s.tail("t", { limit: 5000 })).items).toHaveLength(1000);
    s.item("t", { id: "big", at: 5000, t: "say", text: "字".repeat(200_000) }); s.freeze();
    expect((await open().tail("t")).items.map((x) => x.id)).toEqual(["big"]); expect((await s.tail("t")).items.map((x) => x.id)).toEqual(["big"]);
    expect(await open().tail("t", { before: "没有" })).toEqual({ items: [], lost: true }); expect(await s.tail("t", { before: "没有" })).toEqual({ items: [], lost: true });
    expect(await open().tail("nobody")).toEqual({ items: [] });
  });
  it("页外还在排队的话另外带上，在不在内存里都一样", async () => {
    long().freeze();
    const cold = open(), warm = open(); warm.thread("t");
    for (const s of [cold, warm]) expect((await s.tail("t", { want: ["i5", "i999"] })).wait).toMatchObject([{ id: "i5" }]);
  });
  it("读到一半内容变了，给出来的不会半新半旧", async () => {
    long().freeze(); const s = open(), p = s.tail("t", { limit: 1000 });
    s.unitem("t", "i900"); s.add("t", "i999", "尾"); s.flush();
    const got = (await p).items; expect(got).toHaveLength(999); expect(got.at(-1)).toMatchObject({ text: "x".repeat(900) + "尾" });
  });
  it("这一轮在页外走了几步", async () => {
    const s = open(), k = { talk: { id: "t", project: "p", state: "work", ses: [], jobs: [], marks: [], rounds: [{ from: 50 }] }, back: { queue: [], inbox: [] } };
    s.talks.set("t", k as never);
    s.replace("t", Array.from({ length: 300 }, (_, i): Item => ({ id: "i" + i, at: i, t: "steps", list: [{ id: "a", at: i, verb: "run", what: "" }, { id: "b", at: i, verb: "run", what: "" }] })));
    expect((await s.view("t", {})).steps).toEqual({ from: 50, n: 130 * 2 });
    expect((await s.view("t", { before: "i100", limit: 20 })).steps).toEqual({ from: 50, n: 30 * 2 });
  });
});

const line = (id: string, at: number, text = id): Item => ({ id, at, text, t: "say" });
const seed = () => {
  const s = open();
  s.replace("t", [line("a", 0, "x".repeat(70000)), line("b", 1)]);
  s.flush();
  s.item("t", line("c", 2), true);
  return s;
};
const ids = (s: Store) => s.thread("t").map(x => x.id).join("");
function block(file: string, code: string) {
  const read = fs.readFileSync;
  return vi.spyOn(fs, "readFileSync").mockImplementation((f, ...args) => {
    if (f === at(file)) throw Object.assign(Error(code), { code });
    return read(f, ...args);
  });
}
it.each(["EIO", "EMFILE", "EACCES"])("读错 %s 时拒绝空页，恢复后按序补写", async code => {
  for (const file of ["t.json", "t.log"]) {
    seed().freeze();
    const s = open(), snapshot = () => ["t.json","t.log"].map(f => fs.readFileSync(at(f), "utf8"));
    const before = snapshot(), fault = block(file, code);
    s.thread("t");
    s.item("t", line("d", 3), true);
    s.add("t", "b", "+");
    s.unitem("t", "c");
    s.flush();
    await expect(s.tail("t")).rejects.toThrow(/重试/);
    fault.mockRestore();
    expect(snapshot().every((v, i) => v === before[i])).toBe(true);
    s.freeze();
    expect(ids(open())).toBe("abd");
    expect(open().thread("t")[1]).toMatchObject({ text: "b+" });
  }
});
it("清理失败时同内容底稿不复活删除，后续同步写入可重开", async () => {
  const s = seed();
  const rm = vi.spyOn(fs, "rmSync").mockImplementation(() => { throw Error("busy"); });
  s.replace("t", s.thread("t").slice(0, 2));
  s.freeze();
  const r = open();
  expect(ids(r)).toBe("ab");
  r.item("t", line("d", 3), true);
  expect(ids(open())).toBe("abd");
  rm.mockRestore();
  expect((await pages(open(), 1)).map(x => x.id)).toEqual(["a","b","d"]);
  r.freeze();
});
it("退版两边都改时保留旧版最后的时间及正文，归档冲突，删除不复活", () => {
  const s = seed();
  s.item("t", line("b", 1, "first"), true);
  s.item("t", line("a", 5), true);
  s.freeze();
  fs.writeFileSync(at("t.json"), JSON.stringify([line("b", 4, "last")]));
  const r = open();
  expect(ids(r)).toBe("cb");
  expect(r.thread("t")[1]).toEqual(line("b", 4, "last"));
  r.freeze();
  const copy = fs.readdirSync(at("")).find(f => f.startsWith("t.log.broken-"));
  expect(copy && fs.readFileSync(at(copy), "utf8").includes("first")).toBe(true);
});

it("随机增改删、整份替换、重开与读写故障，逐步对照独立模型", () => {
  const rand = dice(38465);
  let store = seed(), model = [line("a", 0, "x".repeat(70000)), line("b", 1), line("c", 2)];
  const check = () => {
    expect(JSON.stringify(store.thread("t")) === JSON.stringify(model)).toBe(true);
  };
  for (let i = 0; i < 2200; i++) {
    const n = rand(31), index = 1 + rand(Math.max(1, model.length - 1)), old = model[index];
    if (!old || n < 9) {
      const row = line("i" + i, 10 + i);
      store.item("t", { ...row });
      model.push(row);
    } else if (n < 14) {
      store.unitem("t", old.id);
      model.splice(index, 1);
    } else if (n < 18) {
      const row = line(old.id, n % 2 ? old.at : 10 + i, String(i));
      store.item("t", { ...row });
      if (old.at === row.at) model[index] = row;
      else { model.splice(index, 1); model.push(row); }
    } else if (n < 21 && old.t === "say") {
      store.add("t", old.id, "+");
      old.text += "+";
    } else if (n < 23) {
      model = model.filter((_, j) => !j || j % 4);
      store.replace("t", structuredClone(model));
    } else if (n < 26) {
      store.freeze();
      store = open();
      const fault = block(n === 23 ? "t.log" : "t.json", "EIO");
      const row = line("r" + i, 10 + i);
      store.item("t", { ...row });
      model.push(row);
      store.flush();
      fault.mockRestore();
    } else if (n < 29) {
      const row = line("w" + i, 10 + i);
      store.item("t", { ...row });
      model.push(row);
      const fail = () => { throw Object.assign(Error("disk"), { code: "ENOSPC" }); };
      vi.spyOn(fs, "writeSync").mockImplementation(fail);
      vi.spyOn(fs, "writeFileSync").mockImplementation(fail);
      store.flush();
      vi.restoreAllMocks();
    } else {
      store.freeze();
      store = open();
    }
    check();
    if (i % 11 === 0) {
      store.freeze();
      store = open();
      check();
    }
  }
  store.freeze();
  expect(open().thread("t")).toEqual(model);
}, 120000);

it("旧格式合并只跳过已经提交的前缀，读取不能延迟覆盖后来的写入", async () => {
  seed().freeze();
  const log = at("t.log"), { size, mark } = JSON.parse(fs.readFileSync(log, "utf8").split("\n")[0]!);
  const lines = [
    { v: 1, size, mark },
    { o: "p", row: line("c", 2) },
    { o: "n", size, mark },
    { o: "p", row: line("d", 3) },
  ];
  fs.writeFileSync(log, lines.map(x => JSON.stringify(x) + "\n").join(""));
  const reader = open(), writer = open();
  expect((await pages(reader, 1)).map(x => x.id)).toEqual(["a", "b", "d"]);
  expect(ids(reader)).toBe("abd");
  writer.item("t", line("e", 4), true);
  reader.freeze();
  expect(ids(open())).toBe("abde");
  writer.freeze();
});
