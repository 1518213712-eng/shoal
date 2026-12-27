import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ask, Item, Job, Member, Project, Push, Talk } from "../../../product/contract";
import { lean, phoneBoard, phoneDetail, TalkFeed } from "./board";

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

describe("对话状态推给窗口", () => {
  const job = (id: string, state = "done") => ({ id, ses: "s", who: "codex", lane: "a", title: id, state, task: "很长的派活全文".repeat(50), result: "结论", steps: 1, files: ["a.ts"], from: 1, to: 2, tokens: {}, trail: { every: 1, n: "9", k: 1, at: 1 } });
  const make = () => ({ id: "k", project: "p", title: "t", mode: "split", boss: "claude", model: "m", effort: "high", perm: "ask", state: "work", at: 1, touched: 1, used: 1, cap: 9, tokens: {}, ses: [{ id: "s", who: "codex", n: 1 }], jobs: [job("a"), job("b", "work")], marks: [{ at: 1, kind: "say", who: "me", text: "说" }], rounds: [{ from: 1 }] }) as unknown as Talk;
  /** 界面那边怎么拼，见 app/src/live.ts。 */
  const join = (was: Talk | undefined, p: Push): Talk => {
    if (p.t === "talk") return structuredClone(p.talk);
    if (p.t !== "talk-part") throw new Error(p.t);
    const now = { ...was!, ...structuredClone(p.set) } as Talk & Record<string, unknown>, jobs = new Map(p.jobs?.map((j) => [j.id, structuredClone(j)]));
    for (const k of p.drop ?? []) delete now[k];
    now.jobs = [...was!.jobs.map((j) => { const x = jobs.get(j.id); jobs.delete(j.id); return x ?? j; }), ...jobs.values()];
    return now;
  };
  const view = () => { let seen: Talk | undefined; const sent: Push[] = [], feed = new TalkFeed((p) => { sent.push(p); seen = join(seen, p); }); return { feed, sent, seen: () => seen }; };
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("只少了派活全文，界面要用的都在", () => {
    const k = make(), { task: _, ...rest } = k.jobs[0]!;
    expect(lean(k)).toEqual({ ...k, jobs: k.jobs.map((j) => ({ ...j, task: "" })) }); expect(lean(k).jobs[0]).toMatchObject(rest); expect(k.jobs[0]!.task).not.toBe("");
  });
  it("头一次整份，之后只发变了的；用量攒着发，状态变了马上发", () => {
    const k = make(), v = view(); v.feed.push(k); expect(v.sent).toHaveLength(1);
    for (let i = 0; i < 20; i++) { k.used++; k.jobs[1]!.steps++; v.feed.push(k); vi.advanceTimersByTime(10); }
    expect(v.sent).toHaveLength(1); vi.advanceTimersByTime(300); expect(v.sent).toHaveLength(2);
    expect(v.sent[1]).toMatchObject({ t: "talk-part", set: { used: 21 }, jobs: [{ id: "b", steps: 21, task: "" }] }); expect(JSON.stringify(v.sent[1]).length).toBeLessThan(500);
    k.jobs[1]!.state = "done"; k.state = "done"; v.feed.push(k); expect(v.sent).toHaveLength(3); expect(v.seen()).toEqual(lean(k));
    vi.advanceTimersByTime(1000); expect(v.sent).toHaveLength(3);
  });
  it("多一件、去掉一项、活被抽走、新窗口连上，拼出来都和后台一样", () => {
    const k = make(), v = view(); v.feed.push(k);
    k.quotaWait = { until: 5 }; v.feed.push(k); delete k.quotaWait; k.jobs.push(job("c", "work") as never); v.feed.push(k); expect(v.seen()).toEqual(lean(k)); expect(v.sent.at(-1)).toMatchObject({ t: "talk-part", drop: ["quotaWait"] });
    k.jobs.shift(); v.feed.push(k); expect(v.sent.at(-1)!.t).toBe("talk"); expect(v.seen()).toEqual(lean(k));
    v.feed.reset(); k.jobs[0]!.state = "done"; v.feed.push(k); expect(v.sent.at(-1)!.t).toBe("talk");
    k.used = 99; v.feed.push(k); v.feed.drop("k"); const n = v.sent.length; vi.advanceTimersByTime(1000); expect(v.sent).toHaveLength(n);
  });
});
