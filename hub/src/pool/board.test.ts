import { expect, it } from "vitest";
import type { Ask, Item, Job, Member, Project, Talk } from "../../../product/contract";
import { phoneBoard, phoneDetail } from "./board";

const now = 100000000;
const talk = (id: string, data: Partial<Talk> = {}) => ({
  id, project: "p", title: id, boss: "a", model: "m", state: "done", touched: now, jobs: [], rounds: [], ...data,
} as Talk);
const job = (from: number, data: Partial<Job> = {}) => ({
  id: String(from), from, title: "x".repeat(100), who: "a", state: "done", result: "y".repeat(300), ...data,
} as Job);
function source(talks: Talk[], items?: Item[], asks: Ask[] = []) {
  const members: Member[] = [
    { id: "a", name: "Alice", kind: "agent", base: "custom", state: "ready", harness: "codex", agent: { of: "b", model: "m", effort: "high", job: "", call: true }, models: [{ id: "m", name: "Model" }] },
    { id: "b", base: "codex", name: "Bob", kind: "sub", harness: "codex", models: [], state: "ready" },
  ];
  return { now, talks, asks, projects: [{ id: "p", name: "Project" }, { id: "q", quiet: true }] as Project[],
    thread: () => items, member: (id: string) => members.find(m => m.id === id) };
}

it("总控等额度时手机列表和详情保留进行中状态", () => {
  const o = source([talk("q", { state: "work", quotaWait: { until: now + 60_000 } })],
    [{ id: "c", at: now, t: "cut", why: "quota", text: "" }]);
  expect(phoneBoard(o)[0]).toMatchObject({ state: "work", now: "等待额度恢复" });
  expect(phoneDetail(o, "q")).toMatchObject({ state: "work", now: "等待额度恢复" });
});

it("排着还没开做的活算在做，不写成做完", () => {
  const o = source([talk("q", { state: "work", jobs: [job(1), job(2, { state: "wait", result: undefined })] })], []);
  expect(phoneBoard(o)[0]!.jobs.map(j => j.state)).toEqual(["work", "done"]);
});

it("filters before limiting and keeps older active talks first", () => {
  const o = source([
    talk("gone", { gone: "deleted" }), talk("archived", { gone: "archived" }), talk("quiet", { project: "q" }),
    talk("child", { from: { id: "a", at: 0 } }), talk("old", { touched: 0 }),
    talk("recent", { touched: now - 1 }), talk("new"), talk("work", { state: "work", touched: 1 }),
    talk("ask", { touched: 2 }), talk("edge", { touched: now - 86400000 }),
  ], undefined, [{ talk: "ask", job: "j", title: "x" }] as Ask[]);
  expect(phoneBoard(o).map(k => k.id)).toEqual(["ask", "work", "new", "recent", "edge"]);
  expect(phoneDetail(o, "quiet")).toBeUndefined();
  o.talks.push(...Array.from({ length: 15 }, (_, i) => talk(String(i))));
  expect(phoneBoard(o)).toHaveLength(12);
});

it("uses the current round, last step, live output and waiting jobs", () => {
  const k = talk("a", { state: "work", rounds: [{ from: 42 }], model: "other" });
  const items: Item[] = [];
  const read = () => phoneBoard(source([k], items))[0];
  expect(read()).toMatchObject({ state: "work", since: 42, now: "思考中", model: "other" });
  k.jobs.push(job(1, { state: "work" }));
  expect(read().now).toBe("等 1 件活交回");
  items.push({ t: "say", text: "", live: true, id: "s", at: 1 });
  expect(read().now).toBe("正在输出");
  items.push({ t: "steps", id: "s2", at: 2, list: [{ id: "r", at: 2, verb: "run", what: "x".repeat(100) }] });
  expect(read().now).toBe("运行 " + "x".repeat(60));
});

it("distinguishes a resumed cut from an interrupted job", () => {
  const k = talk("a");
  const item: Item = { t: "cut", why: "net", id: "c", at: 1, text: "" };
  const read = () => phoneBoard(source([k], [item]))[0];
  expect(read()).toMatchObject({ state: "cut", now: "网络中断" });
  item.done = true;
  expect(read().state).toBe("done");
  expect(read().now).toBeUndefined();
  k.jobs.push(job(1, { cut: "quota" }));
  expect(read().now).toBe("额度已用尽");
  expect(read().jobs[0].state).toBe("cut");
});

it("prioritizes child questions and limits jobs, titles, results and conclusions", () => {
  const jobs = Array.from({ length: 14 }, (_, i) => job(i, { result: String(i) + "y".repeat(300) }));
  jobs[1].state = "work";
  const k = talk("a", { jobs, state: "work", end: "e".repeat(180) });
  const o = source([k], undefined, [{ talk: "a", job: "0", title: "问".repeat(90) }] as Ask[]);
  const d = phoneDetail(o, "a")!;
  expect(d).toMatchObject({ project: "Project", model: "Model", face: "codex", boss: "Alice", state: "ask",
    since: now, now: "问".repeat(80), more: 10, end: "e".repeat(140), steps: [] });
  expect(d.jobs.map(j => j.state)).toEqual(["work", "ask", "done", "done"]);
  expect(d.jobs[0]).toMatchObject({ name: "Alice", face: "codex", title: "x".repeat(60) });
  expect(d.jobs[2]).not.toHaveProperty("result");
  expect(d.all).toHaveLength(12);
  expect(d.all[2].result).toBe("13" + "y".repeat(198));
});

it("keeps the last six steps across items and strips markdown before clipping", () => {
  const batch = (start: number): Item => ({ id: String(start), at: start, t: "steps",
    list: Array.from({ length: 4 }, (_, i) => ({ id: String(i), at: i, verb: "edit", what: (start + i) + "x".repeat(90), ok: false })) });
  const o = source([talk("a")], [batch(0), { t: "say", id: "s", at: 1, text: "# **A**\n> [B](url) `C`" + "z".repeat(1600) }, batch(4)]);
  const d = phoneDetail(o, "a")!;
  expect(d.last).toBe("A\nB C" + "z".repeat(1495));
  expect(d.steps.map(s => s.what[0])).toEqual(["2","3","4","5","6","7"]);
  expect(d.steps[0]).toEqual({ verb: "edit", what: "2" + "x".repeat(79), ok: false });
});
