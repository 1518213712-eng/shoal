import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Store, type Saved } from "./store";
import { makeProject, setProject } from "./parts/projects";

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
  const clean = () => { vi.useRealTimers(); vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); };
  afterEach(clean);
  /** 一段已经有 size 字节的对话，正在接着说；数底稿整份写了几次、续写长了多少。 */
  const talking = (size: number, back: Partial<Saved["back"]> = {}) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "shark-store-"));
    vi.useFakeTimers();
    const store = new Store(dir, () => {}), s = saved("t-a"), at = (f: string) => path.join(dir, f), text = at("threads/t-a.json"), log = at("threads/t-a.log"), talk = at("talks/t-a.json");
    Object.assign(s.back, back);
    store.item("t-a", { id: "i-old", at: 1, t: "say", text: "x".repeat(size) });
    store.item("t-a", { id: "i-now", at: 2, t: "say", text: "", live: true });
    store.saveTalk(s, true); store.flush();
    const writes: string[] = [], real = fs.renameSync, more = fs.ftruncateSync;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => { writes.push(String(to)); real(from, to); });
    // 每次续写都先截掉没写完的半行，正好一次一下
    vi.spyOn(fs, "ftruncateSync").mockImplementation((fd, n) => { writes.push(log); more(fd, n); });
    const say = (ms: number) => { for (let t = 0; t < ms; t += 100) { store.add("t-a", "i-now", "字"); vi.advanceTimersByTime(100); } };
    return { store, s, text, log, talk, say, count: (f: string) => writes.filter((x) => x === f).length, order: writes, size: () => (fs.existsSync(log) ? fs.statSync(log).size : 0), read: () => new Store(dir, () => {}).thread("t-a") };
  };

  it("短的整份写，长的底稿不再动，只续写变了的", () => {
    const small = talking(1000); small.say(10_000);
    expect(small.count(small.text)).toBeGreaterThanOrEqual(16); expect(small.size()).toBe(0); small.store.freeze(); clean();
    const big = talking(8_000_000), was = fs.statSync(big.text); big.say(30_000);
    expect(big.count(big.text)).toBe(0); expect(fs.statSync(big.text).mtimeMs).toBe(was.mtimeMs);
    expect(big.size()).toBeLessThan(20_000); big.store.freeze();
    expect(big.read()[1]).toMatchObject({ text: "字".repeat(300) });
  });

  it("说完了、发出去的话、退出，都不等；改不到的不写", () => {
    const a = talking(100_000); a.say(1000);
    a.store.item("t-a", { id: "i-me", at: 4, t: "me", text: "接着做" }, true);
    expect(a.read().map((x) => x.id)).toEqual(["i-old", "i-now", "i-me"]);
    vi.advanceTimersByTime(1000);
    const n = a.count(a.log); a.store.step("t-a", "没有这一条", { id: "x", verb: "run", what: "ls" } as never); vi.advanceTimersByTime(1000);
    expect(a.count(a.log)).toBe(n); a.store.add("t-a", "i-now", "完"); a.store.freeze();
    expect(a.count(a.log)).toBe(n + 1); expect(a.read()[1]).toMatchObject({ text: "字".repeat(10) + "完" });
  });

  it("状态只有用量在变时按大小限速，做到哪儿变了半秒内写，等着落盘的立刻写", () => {
    const a = talking(1000); a.s.talk.jobs = Array.from({ length: 200 }, (_, i) => ({ id: "j" + i, state: "done", task: "x".repeat(5000), files: [] })) as never;
    a.store.saveTalk(a.s, true); a.store.flush(); a.order.length = 0;
    const later = (ms: number) => { vi.advanceTimersByTime(ms); return a.count(a.talk); };
    a.s.talk.used = 5; a.store.saveTalk(a.s, true); expect(later(3000)).toBe(0); expect(later(3000)).toBe(1);
    a.s.talk.used = 6; a.store.saveTalk(a.s, true); expect(later(600)).toBe(1);
    a.s.talk.jobs[0]!.state = "work"; a.store.saveTalk(a.s, true); expect(later(600)).toBe(2);
    a.s.back.inbox.push("j1"); a.store.saveTalk(a.s, true); expect(later(600)).toBe(3);
    a.s.talk.used = 7; a.store.saveTalk(a.s, true, true); expect(a.count(a.talk)).toBe(4);
  });

  it("读到哪儿不会比正文先落盘", () => {
    const a = talking(8_000_000, { cursor: { kind: "bytes", pos: 1 } as never }); a.order.length = 0;
    a.store.add("t-a", "i-now", "字"); a.s.back.cursor!.pos = 99; a.store.saveTalk(a.s, true); vi.advanceTimersByTime(600);
    expect(a.order).toEqual([a.log, a.talk]); expect(JSON.parse(fs.readFileSync(a.talk, "utf8")).back.cursor.pos).toBe(99);
  });

  it("写不进去的隔三秒再试，正文没写成，读到哪儿也不写", () => {
    const a = talking(1000, { cursor: { kind: "bytes", pos: 1 } as never }), real = fs.writeFileSync;
    let full = true;
    vi.spyOn(fs, "writeFileSync").mockImplementation((f, ...rest) => { if (full && String(f).includes("threads")) throw new Error("ENOSPC"); real(f, ...rest); });
    a.store.add("t-a", "i-now", "字"); a.store.saveTalk(a.s, true); vi.advanceTimersByTime(2000);
    expect([a.count(a.text), a.count(a.talk)]).toEqual([0, 0]);
    full = false; vi.advanceTimersByTime(2000);
    expect(a.order).toEqual([a.text, a.talk]); expect(a.read()[1]).toMatchObject({ text: "字" });
  });

  it("删对话时底稿和续写都删，还在路上的写入不会把文件带回来", () => {
    const a = talking(100_000); a.s.talk.ses = [{ id: "s-a" }] as never;
    a.store.item("s-a", { id: "i", at: 1, t: "say", text: "x".repeat(70_000) }); a.store.flush(); a.store.item("s-a", { id: "j", at: 2, t: "say", text: "y" }); a.say(1000);
    expect(fs.readdirSync(path.join(dir, "threads")).sort()).toEqual(["s-a.json", "s-a.log", "t-a.json", "t-a.log"]);
    a.store.add("t-a", "i-now", "字"); a.store.dropTalk("t-a"); vi.advanceTimersByTime(5000); a.store.freeze();
    expect(fs.readdirSync(path.join(dir, "threads"))).toEqual([]);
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

  it("做完的大对话零星补几个字，不会每写一次盘就把整份读回来", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pool-big-"));
    vi.useFakeTimers();
    const store = new Store(dir, () => {});
    const s = saved("a");
    s.talk.state = "done";
    store.saveTalk(s);
    store.replace("a", [{ id: "x", at: 1, t: "say", text: "字".repeat(3 << 20) }, { id: "y", at: 2, t: "say", text: "" }]);
    const first = store.thread("a");
    for (let i = 0; i < 20; i++) { store.add("a", "y", "字"); vi.advanceTimersByTime(700); expect(store.cachedThread("a")).toBe(first); }
    vi.advanceTimersByTime(15000);
    expect(store.cachedThread("a")).toBeUndefined();
    expect(store.thread("a")[1]!.t === "say" && (store.thread("a")[1] as { text: string }).text).toBe("字".repeat(20));
    store.freeze();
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

it("上一页只送出末尾几条，下页缩小时也能沿用读到的位置", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"tail-"));
  try {
    const store = new Store(dir, () => {});
    const rows = Array.from({length:100}, (_, i) => ({id:String(i), at:i, t:"say", text:"x"}));
    fs.writeFileSync(path.join(dir,"threads/a.json"), JSON.stringify(rows));
    const stat = vi.spyOn(fs.promises,"stat");
    try {
      await store.tail("a",{limit:40});
      stat.mockClear();
      const next = await store.tail("a",{before:"96",limit:8});
      expect(next.items).toEqual(rows.slice(88,96));
      expect((await store.tail("a",{before:"91",limit:40})).items).toEqual(rows.slice(51,91));
      expect(stat).not.toHaveBeenCalled();
    } finally { stat.mockRestore(); }
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

describe("同步提交", () => {
  let dir: string;
  afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });
  const setup = () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pool-commit-"));
    return new Store(dir, () => {});
  };
  it("新建、改名和换目录马上可见，缺项目的记录保留并报告", async () => {
    const store = setup(), open = () => new Store(dir, () => {});
    const ctx = { store, asks:[], o: { push:vi.fn(), env: {}, accounts: { members: () => [{ id: "claude", harness: "claude" }] } } } as never;
    const { project } = makeProject(ctx, { path: dir, boss: "claude" });
    expect(open().project(project.id)?.id).toBe(project.id);
    await setProject(ctx, { id: project.id, name: "next", path: path.join(dir, "threads") });
    expect(open().project(project.id)).toMatchObject({ name: "next", path: fs.realpathSync(path.join(dir, "threads")) });
    store.saveTalk(saved("missing"), true, true);
    const log = vi.fn();
    new Store(dir, () => {}, log);
    expect(log).toHaveBeenCalledOnce();
    expect(fs.existsSync(path.join(dir, "talks/missing.json"))).toBe(true);
  });
  it("追加一半写满不推进状态，半秒刷过的正文也要等同步完成", () => {
    const store = setup(), s = saved("t");
    store.item("t", { t: "say", id: "a", at: 1, text: "x".repeat(70000) }, true);
    store.item("t", { t: "say", id: "b", at: 2, text: "b" }, true);
    expect(store.commit(s)).toBe(true);
    const log = path.join(dir, "threads/t.log"), before = fs.readFileSync(log, "utf8");
    const state = path.join(dir, "talks/t.json"), was = fs.readFileSync(state, "utf8");
    store.add("t", "b", "+");
    s.talk.title += "+";
    const write = fs.writeSync;
    vi.spyOn(fs, "writeSync").mockImplementation(((fd: number, data: Buffer, start: number, n: number, pos: number) => {
      write(fd, data, start, n >> 1, pos);
      throw Object.assign(Error("disk"), { code: "ENOSPC" });
    }) as never);
    expect(store.commit(s)).toBe(false);
    expect(fs.readFileSync(log, "utf8")).toBe(before);
    vi.restoreAllMocks();
    store.flush();
    vi.spyOn(fs, "fsyncSync").mockImplementation(() => { throw Error("EIO"); });
    expect(store.commit(s)).toBe(false);
    expect(fs.readFileSync(state, "utf8")).toBe(was);
    vi.restoreAllMocks();
    expect(store.commit(s)).toBe(true);
    expect(new Store(dir, () => {}).thread("t")[1]).toMatchObject({ text: "b+" });
    store.freeze();
  });
  it.each(["threads/x.json","state.json","talks/t.json"])("半写或改名失败不覆盖 %s，重试再提交", target => {
    const store = setup(), s = saved("t");
    store.item("x", { t:"say", id:"a", at:1, text:"a" }, true);
    store.saveBase();
    expect(store.commit(s,"x")).toBe(true);
    const file = path.join(dir, target), raw = fs.readFileSync(file, "utf8");
    for (const half of [true,false]) {
      store.add("x","a","+");
      store.saveBase();
      s.talk.title += "+";
      const write = fs.writeFileSync, rename = fs.renameSync;
      vi.spyOn(fs,"writeFileSync").mockImplementation((f,b,o) => {
        if (half && String(f).startsWith(file+".") && Buffer.isBuffer(b)) return write(f,b.subarray(0,b.length >> 1),o);
        write(f,b,o);
      });
      vi.spyOn(fs,"renameSync").mockImplementation((a,b) => {
        if (!half && b === file) throw Object.assign(Error("disk"), { code:"ENOSPC" });
        rename(a,b);
      });
      expect(store.commit(s,"x")).toBe(false);
      expect(fs.readFileSync(file,"utf8")).toBe(raw);
      vi.restoreAllMocks();
    }
    expect(store.commit(s,"x")).toBe(true);
    expect(new Store(dir,()=>{}).thread("x")[0]).toMatchObject({text:"a++"});
    store.dropTalk("t");
    expect(store.commit(s)).toBe(false);
    store.freeze();
  });
});
