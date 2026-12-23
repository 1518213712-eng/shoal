import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Item, Job, Project, Ses, Talk } from "../../../product/contract";
import { around, Finder, terms } from "./find";
import { Store } from "./store";

let dir = "", store: Store;
const AT = 1_700_000_000_000;
const say = (id: string, text: string, at = AT, more: object = {}): Item => ({ id, at, t: "say", text, ...more });
const me = (id: string, text: string, at = AT): Item => ({ id, at, t: "me", text });
function talk(id: string, items: Item[], more: Partial<Talk> = {}) {
  store.saveTalk({ talk: { id, project: "p", title: id, mode: "split", boss: "claude", model: "m", effort: "medium", perm: "ask", state: "done", at: AT, touched: AT, ses: [], jobs: [], marks: [], rounds: [], used: 0, cap: 0, tokens: {}, ...more }, back: { boss: { who: "claude", model: "m" }, ses: {}, queue: [], inbox: [] } } as never);
  for (const it of items) store.item(id, it);
}
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "find-")); store = new Store(dir, () => undefined); store.base.projects.push({ id: "p", name: "P", path: dir, boss: "claude", at: AT, memo: [], spend: {} } as unknown as Project); store.saveBase(); });
afterEach(() => { store.freeze(); fs.rmSync(dir, { recursive: true, force: true }); });
/** 写进文件，再从头开一个：内存里什么都没有，只能去读文件。 */
const reopen = () => { store.freeze(); store = new Store(dir, () => undefined); return new Finder(store); };

describe("在说过的话里找", () => {
  it("你说的、总控说的都找得到，不分大小写，几个词要都在；工具输出不搜", async () => {
    talk("a", [me("1", "首屏打包 太慢"), say("2", "用 Vite 拆包，Chart 懒加载"), { id: "3", at: AT, t: "steps", list: [{ id: "s", at: AT, verb: "run", what: "vite build", ok: true, out: "chart.js 900kB" }] }]);
    const f = reopen();
    expect((await f.find("CHART")).hits).toEqual([{ talk: "a", item: "2", at: AT, who: "claude", text: "用 Vite 拆包，Chart 懒加载" }]);
    expect((await f.find("首屏 慢")).hits.map((x) => [x.item, x.who])).toEqual([["1", "me"]]);
    expect((await f.find("首屏 懒加载")).hits).toEqual([]);
    expect((await f.find("900kB")).hits).toEqual([]);
    expect(await f.find("  ")).toEqual({ hits: [], more: false, talks: 0 });
  });
  it("派出去的那条线：算在说这句话时手上的那件活，谁说的写谁", async () => {
    const ses = [{ id: "s1", who: "codex", n: 1, model: "x", effort: "medium", used: 0, cap: 0, at: AT }] as unknown as Ses[];
    const job = (id: string, from: number) => ({ id, ses: "s1", who: "codex", from, title: id, state: "done" }) as unknown as Job;
    talk("a", [], { ses, jobs: [job("j1", AT), job("j2", AT + 60000)] });
    store.item("s1", say("1", "查一下限流", AT, { by: "claude" })); store.item("s1", say("2", "限流是每分钟六百次", AT + 5000)); store.item("s1", say("3", "限流已经改好", AT + 90000));
    const { hits } = await reopen().find("限流");
    expect(hits.map((x) => [x.item, x.who, x.sub])).toEqual([["3", "codex", "j2"], ["2", "codex", "j1"], ["1", "claude", "j1"]]);
  });
  it("新的在前；一段最多三处；删掉的不找", async () => {
    talk("old", [say("1", "天气")], { touched: AT }); talk("new", Array.from({ length: 9 }, (_, i) => say(`n${i}`, "天气", AT + i)), { touched: AT + 9 }); talk("bin", [say("x", "天气")], { touched: AT + 99, gone: "deleted" });
    const r = await reopen().find("天气");
    expect(r.hits.map((x) => x.item)).toEqual(["n8", "n7", "n6", "1"]); expect(r).toMatchObject({ more: false, talks: 2 });
  });
  it("不占对话缓存；改过的认得出来，还没写进文件的也找得到", async () => {
    talk("a", [say("1", "旧的一句")]); const f = reopen();
    expect((await f.find("旧的")).hits).toHaveLength(1); expect(store.cachedThread("a")).toBeUndefined();
    store.item("a", say("2", "刚写的一句", AT + 1)); expect((await f.find("刚写的")).hits.map((x) => x.item)).toEqual(["2"]);
    store.add("a", "2", "，又补了尾巴"); expect((await f.find("尾巴")).hits).toHaveLength(1);
  });
  it("后一次搜索进来，前一次就停", async () => {
    for (let i = 0; i < 40; i++) talk(`t${i}`, [say("1", "天气")], { touched: AT + i });
    const f = reopen(), first = f.find("天气"), second = f.find("天气");
    expect((await first)).toMatchObject({ hits: [], more: true }); expect((await second).hits).toHaveLength(30);
  });
  it("坏掉的文件跳过，不影响别的", async () => {
    talk("a", [say("1", "天气")]); talk("b", [say("1", "天气")]); store.freeze(); fs.writeFileSync(path.join(dir, "threads/b.json"), "{坏的"); store = new Store(dir, () => undefined);
    expect((await new Finder(store).find("天气")).hits.map((x) => x.talk)).toEqual(["a"]);
    expect(fs.existsSync(path.join(dir, "threads/b.json"))).toBe(true);
  });
  it("摘一段：前后带一点，掐掉的地方有省略号，换行并成空格", () => {
    const long = `${"前".repeat(200)}目标\n在这里${"后".repeat(300)}`;
    const s = around(long, 200, 100);
    expect(s.startsWith("…")).toBe(true); expect(s.endsWith("…")).toBe(true); expect(s).toContain("目标 在这里"); expect(s.length).toBeLessThanOrEqual(102);
    expect(around("短句", 0)).toBe("短句"); expect(terms("  A b  a ")).toEqual(["a", "b"]);
  });
});

it("替换成同长度、同编号的内容，搜索也能看见修改", async () => {
  talk("a", [say("1", "原文")]);
  const finder = new Finder(store);
  expect((await finder.find("原文")).hits).toHaveLength(1);
  store.item("a", say("1", "新文"));
  expect((await finder.find("新文")).hits).toHaveLength(1);
  expect((await finder.find("原文")).hits).toHaveLength(0);
});
