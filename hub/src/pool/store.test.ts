import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Store, type Saved } from "./store";

const saved = (id: string): Saved => ({
  talk: {
    id, project: "p", title: "title", auto: true, seen: Date.now(), mode: "solo", boss: "boss", model: "model", effort: "medium", perm: "ask",
    state: "work", at: Date.now(), touched: Date.now(), ses: [], jobs: [], marks: [], rounds: [], used: 0, cap: 1000, tokens: {},
  },
  back: { ses: {}, queue: [], inbox: [], round: 0 },
} as Saved);

it("用户输入的会话和消息可在通知前同步落盘，流式写入仍可延迟合并", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shark-store-"));
  try {
    let persistedAtNotify = false;
    const store = new Store(dir, (push) => {
      if (push.t === "item" && push.item.id === "i-input") {
        const file = path.join(dir, "threads", "t-input.json");
        persistedAtNotify = fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8"))[0]?.text === "hello";
      }
    });
    const s = saved("t-input");
    store.saveTalk(s, true, true);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "talks", "t-input.json"), "utf8")).talk.id).toBe("t-input");

    store.item(s.talk.id, { id: "i-input", at: Date.now(), t: "me", text: "hello" }, true);
    const thread = path.join(dir, "threads", "t-input.json");
    expect(JSON.parse(fs.readFileSync(thread, "utf8"))[0].text).toBe("hello");
    expect(persistedAtNotify).toBe(true);

    store.item(s.talk.id, { id: "i-stream", at: Date.now(), t: "say", text: "partial", live: true });
    expect(JSON.parse(fs.readFileSync(thread, "utf8"))).toHaveLength(1);
    store.flush();
    expect(JSON.parse(fs.readFileSync(thread, "utf8"))).toHaveLength(2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("多久写一次盘", () => {
  let dir = "";
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });
  /** 一段已经有 size 字节的对话，正在接着说；数正文整份写了几次。 */
  const talking = (size: number, back: Partial<Saved["back"]> = {}) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "shark-store-"));
    vi.useFakeTimers();
    const store = new Store(dir, () => {}), s = saved("t-a"), text = path.join(dir, "threads", "t-a.json"), talk = path.join(dir, "talks", "t-a.json");
    Object.assign(s.back, back);
    store.item("t-a", { id: "i-old", at: 1, t: "say", text: "x".repeat(size) });
    store.item("t-a", { id: "i-now", at: 2, t: "say", text: "", live: true });
    store.saveTalk(s, true); store.flush();
    const writes: string[] = [], real = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => { writes.push(String(to)); real(from, to); });
    const say = (ms: number) => { for (let t = 0; t < ms; t += 100) { store.add("t-a", "i-now", "字"); vi.advanceTimersByTime(100); } };
    return { store, s, text, talk, say, count: (f: string) => writes.filter((x) => x === f).length, order: writes, last: () => (JSON.parse(fs.readFileSync(text, "utf8")) as { id: string; text?: string }[]).at(-1)! };
  };

  it("短对话还是半秒一次，长对话按大小拉开，最多攒 10 秒", () => {
    const small = talking(1000); small.say(10_000);
    expect(small.count(small.text)).toBeGreaterThanOrEqual(16); small.store.freeze(); vi.useRealTimers(); vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true });
    const mid = talking(3_000_000); mid.say(13_000);
    expect(mid.count(mid.text)).toBe(4); mid.store.freeze(); vi.useRealTimers(); vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true });
    const big = talking(20_000_000); big.say(9000);
    expect(big.count(big.text)).toBe(0); big.say(1500);
    expect(big.count(big.text)).toBe(1); expect(big.last().text!.length).toBeGreaterThanOrEqual(100);
  });

  it("这一轮说完了、发出去的话、退出，都不等", () => {
    const a = talking(8_000_000); a.say(1000);
    expect(a.count(a.text)).toBe(0);
    a.store.item("t-a", { id: "i-end", at: 3, t: "end", ms: 1, jobs: 0, files: 0 }); vi.advanceTimersByTime(500);
    expect(a.count(a.text)).toBe(1); expect(a.last().id).toBe("i-end");
    a.say(1000); a.store.item("t-a", { id: "i-me", at: 4, t: "me", text: "接着做" }, true);
    expect(a.count(a.text)).toBe(2); expect(a.last().id).toBe("i-me");
    a.store.step("t-a", "没有这一条", { id: "x", verb: "run", what: "ls" } as never); a.say(1000);
    expect(a.count(a.text)).toBe(2); a.store.freeze();
    expect(a.count(a.text)).toBe(3); expect(JSON.parse(fs.readFileSync(a.text, "utf8"))[1].text).toHaveLength(30);
  });

  it("读到哪儿不会比正文先落盘；没有这个位置的对话照旧半秒内写", () => {
    const a = talking(8_000_000, { cursor: { kind: "bytes", pos: 1 } as never }); a.say(300);
    a.s.back.cursor!.pos = 99; a.store.saveTalk(a.s, true); a.say(2000);
    expect([a.count(a.text), a.count(a.talk)]).toEqual([0, 0]);
    a.say(8000);
    expect(a.order.slice(0, 2)).toEqual([a.text, a.talk]); expect(JSON.parse(fs.readFileSync(a.talk, "utf8")).back.cursor.pos).toBe(99);
    a.store.freeze(); vi.useRealTimers(); vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true });
    const b = talking(8_000_000); b.say(300); b.store.saveTalk(b.s, true); b.say(600);
    expect([b.count(b.text), b.count(b.talk)]).toEqual([0, 1]);
  });

  it("写不进去的隔三秒再试，正文没写成，读到哪儿也不写", () => {
    const a = talking(1000, { cursor: { kind: "bytes", pos: 1 } as never }), real = fs.writeFileSync;
    let full = true;
    vi.spyOn(fs, "writeFileSync").mockImplementation((f, ...rest) => { if (full && String(f).includes("threads")) throw new Error("ENOSPC"); real(f, ...rest); });
    a.store.add("t-a", "i-now", "字"); a.store.saveTalk(a.s, true); vi.advanceTimersByTime(2000);
    expect([a.count(a.text), a.count(a.talk)]).toEqual([0, 0]);
    full = false; vi.advanceTimersByTime(2000);
    expect(a.order).toEqual([a.text, a.talk]); expect(a.last().text).toBe("字");
  });
});

describe("正文回收和异常写盘", () => {
  let dir: string;
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("做着、等着、没落盘的线都保留，闲置的过期后按需重读", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pool-idle-"));
    vi.useFakeTimers();
    const store = new Store(dir, () => {});
    for (const state of ["done", "work", "wait"] as const) {
      const s = saved(state);
      s.talk.state = state;
      s.talk.ses.push({ id: state + "-sub" } as Saved["talk"]["ses"][number]);
      store.saveTalk(s);
      for (const id of [state, state + "-sub"]) store.item(id, { id: "a", at: 1, t: "me", text: "ok" });
    }
    store.flush();
    vi.spyOn(fs, "writeFileSync").mockImplementation(() => { throw Error("ENOSPC"); });
    store.item("pending", { id: "a", at: 1, t: "me", text: "pending" });
    vi.advanceTimersByTime(15000);
    for (const id of ["work", "wait", "work-sub", "wait-sub", "pending"]) expect(store.cachedThread(id)).toHaveLength(1);
    expect(store.cachedThread("done")).toBeUndefined();
    expect(store.cachedThread("done-sub")).toBeUndefined();
    expect(store.thread("done")).toMatchObject([{ text: "ok" }]);
    vi.restoreAllMocks();
    store.freeze();
    expect(vi.getTimerCount()).toBe(0);
    expect(new Store(dir, () => {}).thread("pending")).toMatchObject([{ text: "pending" }]);
  });

  it.each([true, false])("正文写失败，立即保存=%s 和退出都不能跳过未写入的内容", (durable) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pool-flush-"));
    const store = new Store(dir, () => {}), s = saved("a");
    s.back.cursor = { kind: "bytes", pos: 1 } as NonNullable<Saved["back"]["cursor"]>;
    store.saveTalk(s, true, true);
    const write = fs.writeFileSync;
    vi.spyOn(fs, "writeFileSync").mockImplementation((file, ...args) => {
      if (String(file).includes("threads")) throw Error("ENOSPC");
      write(file, ...args);
    });
    store.item("a", { id: "i", at: 1, t: "me", text: "test" });
    s.back.cursor.pos = 2;
    store.saveTalk(s, true, durable);
    store.freeze();
    expect(JSON.parse(fs.readFileSync(path.join(dir, "talks/a.json"), "utf8")).back.cursor.pos).toBe(1);
  });
});
