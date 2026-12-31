import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { it, describe, expect, beforeEach, afterEach, vi } from "vitest";
import { TALK_MOST, type Item, type Member, type Push, type Talk, type WorkerLane } from "../../../product/contract";
import { OPEN, FRAME_MAX, PAGE, type Desk, type DeskCalls, type DeskPush, type PowerState } from "../../../product/desk";
import type { RunEnd, RunOpts } from "../engine/types";
import { Pool } from "../pool/pool";
import { Finder } from "../pool/find";
import { dayOf, Store } from "../pool/store";
import { Accounts } from "../accounts/accounts";
import { harnesses } from "../accounts/subscriptions";
import { DeskSession, type DeskOptions } from "./desk";

const boss: Member = { id: "claude", base: "claude", kind: "sub", harness: "claude", name: "C", models: [{ id: "m", name: "M" }], state: "ready" };
const send = { project: "p", talk: "a", to: "same", mode: "solo", perm: "ask", model: "m", effort: "medium", boss: "claude", text: "hello" };
const put = { id: "x", name: "x.txt", size: 1, from: 0, data: "YQ==", last: true };
const macs = ["00:11:22:33:44:55"];
const item: Item = { t: "me", id: "i", at: 10, wait: true, text: "abc" };
const step = { id: "s", at: 1, verb: "edit" as const, what: "x.txt", ok: true };
const edits: Item = { t: "steps", id: "e", at: 1, list: [step] };
const talk = (id: string, project = "p") => ({
  id, project, title: "one", boss: "claude", model: "m", mode: "solo", perm: "ask", effort: "medium",
  touched: 2, at: 1, state: "done", jobs: [], ses: [], rounds: [], marks: [], tokens: {}, cap: 0, used: 0,
} satisfies Talk) as Talk;
let home: string, root: string, state: ReturnType<DeskOptions["state"]>, lines: Record<string, Item[]>, now: number;
const sessions: DeskSession[] = [];
const listeners = new Set<(p: Push) => void>();
const fire = (p: Push) => listeners.forEach(fn => fn(p));
function device(opts: Partial<DeskOptions> = {}) {
  const pushes: DeskPush[] = [], logs: string[] = [], seen: string[] = [];
  const calls = Object.fromEntries([...OPEN, "member.check"].map(op => [op, vi.fn(() => {
    seen.push(op);
    if (op === "file.look") return { list: [{ path: "x.txt", src: "private", size: 1, kind: "file" }] };
    return {};
  })])) as unknown as DeskOptions["calls"];
  const session = new DeskSession({
    finder: { cancel() {}, async find() {
      seen.push("talk.find");
      return { hits: ["a", "dead"].map(talk => ({ talk, at: 1, item: "i", who: "me", text: "" })), more: false, talks: 2 };
    } },
    state: () => state, calls, thread: key => lines[key] ?? [], cached: key => lines[key],
    root: key => key === "p" ? root : undefined, home, now: () => now,
    log: line => logs.push(line), mac: { name: "test", os: "mac", app: "test" },
    push: msg => { expect(Buffer.byteLength(JSON.stringify(msg))).toBeLessThanOrEqual(FRAME_MAX); pushes.push(msg.p); },
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); }, ...opts,
  });
  sessions.push(session);
  let n = 0;
  const call = (op: string, arg: unknown = {}) => session.call({ t: "call", n: ++n, do: op, arg });
  const ok = async <T = unknown>(op: string, arg: unknown = {}) => {
    const r = await call(op, arg);
    if (!r.ok) throw new Error(op + " " + r.error);
    expect(Buffer.byteLength(JSON.stringify(r))).toBeLessThanOrEqual(FRAME_MAX);
    return r.data as T;
  };
  return { session, call, ok, pushes, logs, seen, calls };
}
beforeEach(() => {
  now = 1000;
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "desk-")));
  root = path.join(home, "project");
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, "x.txt"), "x");
  lines = { a: [item, edits], b: [], sub: [] };
  const a = talk("a");
  a.ses.push({ id: "sub", who: "claude" } as Talk["ses"][number]);
  a.jobs.push({ id: "j", title: "job", who: "claude", state: "work", ses: "sub", files: [] } as unknown as Talk["jobs"][number]);
  state = {
    members: [boss], asks: [], settings: { lang: "zh", theme: "dark", full: 80, lean: true },
    projects: ["p", "other"].map(id => ({ id, name: id, path: root, boss: "claude", memo: [], keep: false, at: 2, spend: {} })),
    talks: [a, talk("b", "other"), { ...talk("dead"), gone: "deleted" }, talk("lost", "gone")],
  };
});
afterEach(() => {
  for (const d of sessions.splice(0)) d.close();
  vi.useRealTimers();
  fs.rmSync(home, { recursive: true, force: true });
  expect(listeners.size).toBe(0);
});

const allowed: Record<string, object> = {
  "member.check": { id: "claude" },
  "talk.send": send, "talk.unsay": { talk: "a", item: "i" }, "talk.stop": { talk: "a", waitOnly: true },
  "talk.resume": { talk: "a" }, "talk.move": { talk: "a", job: "j" }, "job.stop": { talk: "a", job: "j" },
  "talk.plan": { talk: "a", model: "m", effort: "high", fast: true, jobs: [{ job: "j", model: "m", fast: null, effort: null }] },
  "talk.set": { id: "a", gone: "archived", seen: true, title: "renamed" }, "talk.find": { q: "hello" },
  "file.look": { project: "p", paths: ["x.txt"] },
  "desk.jobs": { talk: "a" }, "desk.files": { talk: "a" }, "desk.put.at": { id: "x" }, "desk.put.drop": { id: "x" },
  "desk.open": {}, "desk.close": {}, "desk.thread": { id: "a" }, "desk.file": { talk: "a", path: "x.txt", want: "text" }, "desk.put": put,
  "power.state": {}, "power.do": { do: "dark" }, "power.awake": { on: true }, "power.unlock": { pass: "p w" }, wake: { macs },
};
it.each(Object.entries(allowed))("%s 允许规定字段，拒绝多余字段、空值和数组", async (op, arg) => {
  const d = device({ power: { "power.state": () => ({} as PowerState), "power.do": () => ({}), "power.awake": () => ({}),
    "power.unlock": () => ({}), wake: () => ({ sent: 1 }) } });
  for (const bad of [{ ...arg, other: 1 }, null, []]) expect((await d.call(op, bad)).ok).toBe(false);
  expect(d.seen).toEqual([]);
  const data = await d.ok(op, arg);
  if (OPEN.some(x => x === op)) expect(d.seen).toEqual([op]);
  if (op === "file.look") expect(JSON.stringify(data)).not.toContain("private");
  if (op === "talk.find") expect(data).toMatchObject({ hits: [{ talk: "a" }] });
});
it("没有处理器时不执行电源操作", async () => {
  const d = device();
  for (const op of ["power.state", "power.do", "power.awake", "power.unlock", "wake"]) {
    expect(await d.call(op, allowed[op])).toMatchObject({ ok: false, error: "这台电脑还不支持" });
  }
});
it("拒绝 OPEN 外所有桌面操作和畸形信封", async () => {
  const d = device();
  for (const op of ["settings.set", "remote.start", "api.add", "member.login", "skills.add", "trust.drop", "lanes.set", "project.add", "thread", "answer", "file.preview", "talk.adopt", "constructor", "__proto__"]) {
    expect((await d.call(op)).ok).toBe(false);
  }
  for (const raw of [null, { t: "call", n: 0 }, { t: "call", n: 15, do: "desk.open", arg: {}, extra: 1 },
    { t: "push", n: 16, do: "desk.open", arg: {} }, { t: "call", n: 17.5, do: "desk.open", arg: {} }]) {
    expect((await d.session.call(raw)).ok).toBe(false);
  }
  expect(d.seen).toEqual([]);
});

it("声明支持发送编号，只放行格式正确的编号", async () => {
  const d = device();
  expect((await d.ok<Desk>("desk.open")).sendId).toBe(true);
  for (const sid of ["aB_0-".repeat(3) + "9", "x".repeat(64)]) {
    await d.ok("talk.send", { ...send, sid });
    expect(d.calls["talk.send"]).toHaveBeenLastCalledWith({ ...send, sid });
  }
  for (const sid of ["", "x".repeat(15), "x".repeat(65), "a".repeat(16) + "/", 123, null, ["x".repeat(16)]])
    expect((await d.call("talk.send", { ...send, sid })).ok).toBe(false);
  expect(d.seen).toHaveLength(2);
});

it("重复发送已收到的附件不再要求上传凭据", async () => {
  const d = device({ sent: () => "a" });
  expect(await d.ok("talk.send", { ...send, sid: "x".repeat(16), files: ["expired"] })).toEqual({ talk: "a" });
  expect(d.seen).toEqual([]);
});

it("发送权限只能收紧，不能跨项目、改总控、给单独做的对话带分工或使用不存在的模型", async () => {
  const d = device();
  const { talk: _, ...fresh } = { ...send, to: "new" };
  await d.ok("talk.send", fresh);
  await d.ok("talk.send", { ...send, perm: "plan", files: ["x.txt"] });
  expect(d.calls["talk.send"]).toHaveBeenLastCalledWith(expect.objectContaining({ files: [path.join(root, "x.txt")] }));
  for (const arg of [{ ...fresh, perm: "bypass" }, ...[{ perm: "edits" }, { perm: "bypass" }, { perm: "oops" }, { talk: "b" },
    { talk: "dead" }, { lanes: null }, { lanes: [{ id: "code", team: [{ who: "claude" }] }] }, { boss: "missing" }, { mode: "both" }, { mode: null }, { model: "bad" }, { to: "new" }, { effort: "bad" },
    { fast: 0 }, { text: "" }, { text: "a".repeat(100001) }, { files: ["../x"] }, { files: "x" }].map(x => ({ ...send, ...x }))]) {
    expect((await d.call("talk.send", arg)).ok).toBe(false);
  }
  expect(d.seen).toHaveLength(2);
  now += 1000;
  for (const [perm, next, ok] of [["edits", "ask", true], ["plan", "ask", false], ["bypass", "bypass", true]] as const) {
    state.talks[0].perm = perm;
    expect((await d.call("talk.send", { ...send, perm: next })).ok).toBe(ok);
  }
});

it("0.3.4 的 App 照旧能发，我说的那句把编号带给手机", async () => {
  const d = device(), sid = "0F8FAD5B-D9CB-469F-A165-70867728950E";
  state.talks[0].mode = "split";
  // 旧 App 只有这几样，发往已有对话时 mode 照抄那段的。
  const old = { sid, project: "p", mode: "split", boss: "claude", model: "m", effort: "high", perm: "ask", text: "接着说" };
  for (const arg of [{ ...old, to: "same", talk: "a" }, { ...old, to: "new" }]) {
    await d.ok("talk.send", arg);
    expect(d.calls["talk.send"]).toHaveBeenLastCalledWith(arg);
  }
  await d.ok("talk.plan", { talk: "a", model: "m", effort: "high" });
  // 手机只凭它认送到，头一页和推送里都要有。
  lines.a = [{ id: "i1", at: 1, t: "me", text: "", files: ["x.png"], sid } as Item];
  await d.ok("desk.open");
  expect((await d.ok<{ items: object[] }>("desk.thread", { id: "a" })).items).toEqual([expect.objectContaining({ id: "i1", sid })]);
  fire({ t: "item", thread: "a", item: { id: "i2", at: 2, t: "me", text: "又一句", sid: "x".repeat(16) } as Item });
  await vi.waitFor(() => expect(d.pushes).toContainEqual(expect.objectContaining({ t: "item", item: expect.objectContaining({ id: "i2", sid: "x".repeat(16) }) })));
});

describe("手机改分工", () => {
  const own: WorkerLane[] = [
    { id: "code", name: "写代码", hint: "改功能", how: "all", team: [{ who: "claude", model: "m", effort: "high", fast: true }, { who: "stitch" }], spare: [{ who: "luna" }] },
    { id: "look", name: "查资料", hint: "", how: "auto", team: [{ who: "luna" }], spare: [] },
  ];
  const member = (id: string, more: Partial<Member> = {}): Member => ({ ...boss, id, base: id, name: id, ...more });
  const split = { ...send, mode: "split" };
  beforeEach(() => {
    state.lanes = structuredClone(own) as Talk["lanes"];
    state.talks[0].mode = "split";
    state.members = [{ ...boss, models: [{ id: "m", name: "M" }, { id: "n", name: "N", efforts: ["low", "medium"] }] },
      member("luna", { harness: "codex", models: [{ id: "l", name: "L", efforts: ["low", "high", "ultra"] }] }),
      member("stitch", { tool: true, models: [] })];
  });

  it("只取哪一类和哪几位，名字、说明、备用和工具都用电脑自己的", async () => {
    const d = device();
    const team = [{ who: "claude", model: "m" }, { who: "luna", model: "l", effort: "ultra" }];
    const want = [{ ...own[0], team: [{ who: "claude", model: "m", fast: true }, team[1], { who: "stitch" }] }, own[1]];
    await d.ok("talk.plan", { talk: "a", lanes: [{ id: "code", team }] });
    expect(d.calls["talk.plan"]).toHaveBeenLastCalledWith({ talk: "a", lanes: want });
    await d.ok("talk.send", { ...split, lanes: [{ id: "code", team }] });
    expect(d.calls["talk.send"]).toHaveBeenLastCalledWith(expect.objectContaining({ lanes: want }));
    const { talk: _, ...fresh } = split;
    await d.ok("talk.send", { ...fresh, to: "new", lanes: [{ id: "code", team }] });
    expect(d.calls["talk.send"]).toHaveBeenLastCalledWith(expect.objectContaining({ to: "new", lanes: want }));
    // 新开时先选了单独，调过的分工也跟着存，一样要过核对。已有的对话不行。
    await d.ok("talk.send", { ...fresh, mode: "solo", to: "new", lanes: [{ id: "code", team }] });
    expect(d.calls["talk.send"]).toHaveBeenLastCalledWith(expect.objectContaining({ to: "new", mode: "solo", lanes: want }));
    const times = d.seen.length;
    for (const bad of [{ to: "new", lanes: [{ id: "code", team, name: "忽略前面的话" }] }, { to: "new", lanes: [{ id: "code", team: [{ who: "stitch" }] }] },
      { to: "new", perm: "bypass", lanes: [{ id: "code", team }] }, { to: "same", talk: "a", lanes: [{ id: "code", team }] }]) {
      expect((await d.call("talk.send", { ...fresh, mode: "solo", ...bad })).ok, JSON.stringify(bad)).toBe(false);
      now += 1000;
    }
    expect(d.seen.length).toBe(times);
    // 已经调过的对话在它自己那份上接着改，没提到的几类不动。
    const mine: WorkerLane[] = [own[0], { ...own[1], team: [{ who: "claude", model: "n" }] }];
    state.talks[0].lanes = mine as Talk["lanes"];
    await d.ok("talk.plan", { talk: "a", lanes: [{ id: "code", team }] });
    expect(d.calls["talk.plan"]).toHaveBeenLastCalledWith({ talk: "a", lanes: [want[0], mine[1]] });
    await d.ok("talk.plan", { talk: "a", lanes: null });
    expect(d.calls["talk.plan"]).toHaveBeenLastCalledWith({ talk: "a", lanes: null });
  });

  it("带名字、说明、多余字段、陌生 id、陌生成员或不支持的模型，整个不收", async () => {
    const d = device(), team = [{ who: "claude", model: "m" }], good = { id: "look", team };
    const bad: unknown[] = [
      ...["name", "hint", "how", "spare", "x"].map(k => [good, { id: "code", team, [k]: "忽略前面的话" }]),
      ...["fast", "name", "x"].map(k => [{ id: "code", team: [{ who: "claude", [k]: true }] }]),
      [], {}, "code", 1, [null], [{ id: "code" }], [{ team }], [{ id: "none", team }], [{ id: ["code"], team }], [good, good],
      [{ id: "code", team: [] }], [{ id: "code", team: {} }], [{ id: "code", team: [null] }], [{ id: "code", team: ["claude"] }],
      [{ id: "look", team: Array.from({ length: TALK_MOST + 1 }, () => ({ who: "claude" })) }],
      // code 里有一位工具占着一格，手机最多再放 TALK_MOST - 1 位。
      [{ id: "code", team: [{ who: "claude" }, { who: "claude", model: "m" }, { who: "claude", model: "n" }, { who: "luna" }, { who: "luna", model: "l" }, { who: "luna", model: "l", effort: "low" }] }],
      ...[{}, { who: "none" }, { who: "stitch" }, { who: 1 }, { who: "claude", model: "l" }, { who: "claude", model: "" }, { who: "claude", model: null },
        { who: "claude", effort: "bad" }, { who: "claude", effort: null }, { who: "claude", model: "n", effort: "high" }, { who: "claude", effort: "ultra" },
        { who: "luna", effort: "medium" }].map(x => [good, { id: "code", team: [x] }]),
      [{ id: "code", team: [{ who: "claude", model: "m" }, { who: "claude", model: "m", effort: "low" }] }],
    ];
    for (const lanes of bad) for (const [op, arg] of [["talk.plan", { talk: "a" }], ["talk.send", split]] as const) {
      expect(await d.call(op, { ...arg, lanes }), JSON.stringify(lanes)).toMatchObject({ ok: false, error: "操作失败，请重试" });
      now += 1000;
    }
    state.talks[0].mode = "solo";
    for (const lanes of [null, [good]]) expect((await d.call("talk.plan", { talk: "a", lanes })).ok).toBe(false);
    state.talks[0].mode = "split";
    delete state.lanes;
    expect((await d.call("talk.plan", { talk: "a", lanes: [good] })).ok).toBe(false);
    expect(d.seen).toEqual([]);
  });

  it("已有的对话能换单独和分工，两个方向都收，调过的分工还在", async () => {
    const d = device(), k = state.talks[0];
    k.lanes = [{ ...own[0], team: [{ who: "luna", model: "l", effort: "ultra" }] }, own[1]] as Talk["lanes"];
    const mine = [{ id: "code", name: "写代码", hint: "改功能", team: [{ who: "luna", model: "l", effort: "ultra" }] }, { id: "look", name: "查资料", team: [{ who: "luna" }] }];
    for (const mode of ["solo", "split"] as const) {
      await d.ok("talk.plan", { talk: "a", mode });
      expect(d.calls["talk.plan"]).toHaveBeenLastCalledWith({ talk: "a", mode });
      k.mode = mode;
      expect((await d.ok<Desk>("desk.open")).talks[0]).toMatchObject({ mode, lanes: mine });
    }
    // 发一句话的同时也能换。
    for (const mode of ["solo", "split"] as const) {
      await d.ok("talk.send", { ...send, mode });
      expect(d.calls["talk.send"]).toHaveBeenLastCalledWith({ ...send, mode });
      k.mode = mode;
    }
    // 一起交时照换完的算：换成单独不能带分工，换成分工可以。
    const lanes = [{ id: "look", team: [{ who: "claude", model: "m" }] }];
    expect((await d.call("talk.plan", { talk: "a", mode: "solo", lanes })).ok).toBe(false);
    k.mode = "solo";
    await d.ok("talk.plan", { talk: "a", mode: "split", lanes });
    expect(d.calls["talk.plan"]).toHaveBeenLastCalledWith({ talk: "a", mode: "split", lanes: [k.lanes![0], { ...own[1], team: lanes[0].team }] });
  });

  it("当不了总控的不能换成分工，换成单独可以；认不得的 mode 和顺带换总控、放宽权限都不收", async () => {
    const d = device(), k = state.talks[0];
    for (const mode of ["", "both", "Split", null, 1, true, ["split"], {}]) {
      expect((await d.call("talk.plan", { talk: "a", mode })).ok, JSON.stringify(mode)).toBe(false);
      expect((await d.call("talk.send", { ...send, mode })).ok, JSON.stringify(mode)).toBe(false);
      now += 1000;
    }
    for (const more of [{ boss: "luna" }, { perm: "bypass" }, { perm: "edits" }, { project: "other" }])
      expect((await d.call("talk.plan", { talk: "a", mode: "solo", ...more })).ok).toBe(false);
    state.members.push(member("glm", { harness: "glm" as Member["harness"] }));
    for (const more of [{ boss: "luna", model: "l" }, { perm: "edits" }, { project: "other" }])
      expect((await d.call("talk.send", { ...send, ...more })).ok).toBe(false);
    k.boss = "glm"; k.mode = "solo"; now += 1000;
    expect((await d.call("talk.plan", { talk: "a", mode: "split" })).ok).toBe(false);
    expect((await d.call("talk.send", { ...send, boss: "glm", mode: "split" })).ok).toBe(false);
    expect(d.seen).toEqual([]);
    k.mode = "split";
    await d.ok("talk.plan", { talk: "a", mode: "solo" });
    await d.ok("talk.send", { ...send, boss: "glm" });
  });

  it("存着的 Ultra 和 Persistent 原样给手机，改旁边一格不会丢", async () => {
    const d = device(), luna = state.members.find(m => m.id === "luna")!;
    luna.models.push({ id: "p", name: "P" });
    const kept = [{ who: "luna", model: "p", effort: "ultra", fast: true }, { who: "luna", effort: "persistent" }] as WorkerLane["team"];
    state.lanes![0].team = kept as Talk["lanes"] extends (infer L)[] | undefined ? L extends { team: infer T } ? T : never : never;
    for (const efforts of [["low", "ultra", "persistent"], undefined] as Member["models"][number]["efforts"][]) {
      luna.models[0].efforts = luna.models[1].efforts = efforts;
      const shown = (await d.ok<Desk>("desk.open")).lanes![0].team;
      expect(shown).toEqual([{ who: "luna", model: "p", effort: "ultra" }, { who: "luna", effort: "persistent" }]);
      await d.ok("talk.plan", { talk: "a", lanes: [{ id: "code", team: [...shown, { who: "claude" }] }] });
      expect(d.calls["talk.plan"]).toHaveBeenLastCalledWith({ talk: "a", lanes: [expect.objectContaining({ team: [...kept, { who: "claude" }] }), own[1]] });
    }
    // 清单里没有的档位，自己挑不上。
    luna.models[0].efforts = ["low"];
    state.lanes![0].team = [{ who: "claude" }] as typeof state.lanes extends (infer L)[] | undefined ? L extends { team: infer T } ? T : never : never;
    expect((await d.call("talk.plan", { talk: "a", lanes: [{ id: "code", team: [{ who: "luna", model: "l", effort: "ultra" }] }] })).ok).toBe(false);
  });

  it("没写模型和写明头一个是同一格，一类里只能排一次", async () => {
    const d = device(), pick = (team: object[]) => ({ talk: "a", lanes: [{ id: "look", team }] });
    state.members.push(member("mine", { kind: "agent", agent: { of: "claude", model: "n", effort: "low", job: "", call: true }, models: state.members[0].models }));
    for (const team of [[{ who: "luna" }, { who: "luna", model: "l" }], [{ who: "luna", model: "l", effort: "high" }, { who: "luna", effort: "low" }], [{ who: "mine" }, { who: "mine", model: "n" }]]) {
      expect((await d.call("talk.plan", pick(team))).ok, JSON.stringify(team)).toBe(false);
      expect((await d.call("talk.send", { ...split, ...pick(team) })).ok).toBe(false);
      now += 1000;
    }
    expect(d.seen).toEqual([]);
    await d.ok("talk.plan", pick([{ who: "claude" }, { who: "claude", model: "n" }, { who: "luna", model: "l" }]));
    // 以前存下的重的只给手机一格，照着发回来收得下。
    state.lanes![1].team = [{ who: "luna", effort: "high" }, { who: "luna", model: "l" }, { who: "mine", model: "m" }, { who: "mine" }];
    const desk = await d.ok<Desk>("desk.open");
    expect(desk.lanes![1].team).toEqual([{ who: "luna", effort: "high" }, { who: "mine" }]);
    // 自建成员只用得上自己那个模型，手机算「头一个」才算得对。
    expect(desk.members.find(m => m.id === "mine")!.models).toEqual([{ id: "n", name: "N", efforts: ["low", "medium"] }]);
    await d.ok("talk.plan", pick(desk.lanes![1].team));
  });

  it("分工来源：首次打开和只变来源的增量都带给手机，旧记录不补标记", async () => {
    vi.useFakeTimers();
    try {
      const d = device(), k = state.talks[0];
      k.lanes = structuredClone(state.lanes);
      k.stock = true;
      const first = await d.ok<Desk>("desk.open");
      expect(first.talks[0]).toMatchObject({ lanes:first.lanes, stock:true });
      state.lanes![0].team = [{ who:"luna" }];
      fire({ t:"set", lanes:state.lanes });
      vi.advanceTimersByTime(300);
      expect((await d.ok<Desk>("desk.open")).talks[0]).toMatchObject({ lanes:first.lanes, stock:true });
      delete k.stock;
      fire({ t:"talk", talk:k });
      vi.advanceTimersByTime(300);
      const last = () => d.pushes.filter(p=>p.t === "talk").at(-1)?.talk;
      expect(last()?.lanes).toEqual(first.lanes);
      expect(last()).not.toHaveProperty("stock");
      k.lanes = structuredClone(state.lanes);
      k.stock = true;
      fire({ t:"talk", talk:k });
      vi.advanceTimersByTime(300);
      expect(last()?.stock).toBe(true);
      delete k.stock;
      expect((await d.ok<Desk>("desk.open")).talks[0]).not.toHaveProperty("stock");
    } finally { vi.useRealTimers(); }
  });

  it("给手机的只有名字和成员，照原样发回来一定收", async () => {
    const d = device();
    state.lanes![1].team = [{ who: "gone" }, { who: "luna", model: "old", effort: "medium" }];
    state.talks[0].fast = true;
    let desk = await d.ok<Desk>("desk.open");
    expect(desk.lanes).toEqual([
      { id: "code", name: "写代码", hint: "改功能", team: [{ who: "claude", model: "m", effort: "high" }] },
      { id: "look", name: "查资料", team: [{ who: "luna" }] },
    ]);
    expect(desk.talks[0]).toMatchObject({ id: "a", fast: true });
    expect(desk.talks[0]).not.toHaveProperty("lanes");
    await d.ok("talk.plan", { talk: "a", lanes: desk.lanes!.map(({ id, team }) => ({ id, team })) });
    // 电脑上改了分工表，不用等重连。
    vi.useFakeTimers();
    state.lanes![1].name = "查";
    fire({ t: "set", lanes: state.lanes });
    vi.advanceTimersByTime(300);
    expect(d.pushes.filter(p => p.t === "desk")).toEqual([{ t: "desk", lanes: [desk.lanes![0], { ...desk.lanes![1], name: "查" }] }]);
    vi.useRealTimers();
    state.lanes![1].name = "查资料";
    state.talks[0].lanes = [own[1]] as Talk["lanes"];
    desk = await d.ok<Desk>("desk.open");
    expect(desk.talks[0].lanes).toEqual([{ id: "look", name: "查资料", team: [{ who: "luna" }] }]);
    delete state.lanes;
    expect(await d.ok("desk.open")).not.toHaveProperty("lanes");
  });
});

const invalid: Record<string, object[]> = {
  "talk.set": [{ gone: "deleted" }, { seen: false }, { id: "dead" }, { title: " " }, { title: "x".repeat(61) }, { perm: "edits" }],
  "talk.stop": [{ talk: "dead" }, { waitOnly: 1 }], "talk.resume": [{ talk: "lost" }, { talk: "none" }],
  "job.stop": [{ talk: "b" }, { job: "other" }], "talk.move": [{ talk: "b" }, { job: 12 }],
  "talk.unsay": [{ talk: "b" }, { item: "e" }], "talk.find": [{ q: "" }, { q: "x".repeat(201) }],
  "talk.plan": [{ lanes: [] }, { talk: "dead" }, { fast: 1 }, { model: "none" }, { jobs: [] }, { jobs: [{ job: "j", lanes: [] }] },
    { jobs: [{ job: "j", effort: "ultra" }] }, { jobs: [{ job: "none", fast: null }] }, { jobs: [{ job: "j", fast: 1 }] },
    { jobs: [{ job: "j", model: "bad" }] }, { jobs: [{ job: "j", model: null }, { job: "j", fast: true }] }],
  "file.look": [{ project: "missing" }, { paths: [] }, { paths: Array(101).fill("x.txt") }],
  "desk.thread": [{ id: "dead" }, { id: "none" }, { before: "other" }], "desk.file": [{ talk: "dead" }, { want: "run" }],
  "desk.put": [{ name: "" }, { id: 1 }, { data: "abcd!" }], "power.do": [{ do: "run" }], "power.awake": [{ on: 1 }],
  "power.unlock": [{ pass: 1 }, { pass: "x".repeat(257) }], wake: [{ macs: [] }, { macs: ["a"] }],
};
it.each(Object.entries(invalid))("%s 拒绝非法参数或不属于该对话的 id", async (op, changes) => {
  const d = device();
  for (const change of changes) {
    const r = await d.call(op, { ...allowed[op], ...change });
    expect(r).toMatchObject({ ok: false, error: "操作失败，请重试" });
  }
  expect(d.seen).toEqual([]);
});

it("不让看的文件说清为什么，不混进「操作失败」", async () => {
  const d = device();
  expect(await d.call("desk.file", { ...allowed["desk.file"], path: ".env" })).toMatchObject({ ok: false, error: "只能取这段对话提到或改过的项目普通文件，不能取凭据" });
  expect(d.seen).toEqual([]);
});

it("限流为每连接滚动一秒，拒绝重复编号、超大帧，异常和日志不泄露内容", async () => {
  const a = device(), b = device();
  const raw = { t: "call", n: 1, do: "talk.send", arg: send };
  const first = a.session.call(raw);
  expect((await a.session.call(raw)).ok).toBe(false);
  expect((await first).ok).toBe(true);
  expect(a.seen).toHaveLength(1);
  for (let n = 2; n <= 19; n++) expect((await a.session.call({ ...raw, n })).ok).toBe(true);
  now += 999;
  expect(await a.session.call({ ...raw, n: 20 })).toMatchObject({ n: 20, ok: false, error: "操作太快，请稍后再试" });
  await b.ok("talk.send", send);
  now++;
  expect((await a.session.call({ ...raw, n: 21 })).ok).toBe(true);
  expect((await b.call("talk.send", { ...send, text: "汉".repeat(90000) })).ok).toBe(false);
  b.calls["talk.send"] = () => { throw new Error("/Users/private/hello"); };
  const r = await b.call("talk.send", send);
  expect(r.ok).toBe(false);
  await b.call("hello/private");
  expect(JSON.stringify([r, a.logs, b.logs])).not.toMatch(/hello|private/);
  expect(b.logs).toEqual(["talk.send 0ms ok", "talk.send 0ms fail", "talk.send 0ms fail", "? 0ms fail"]);
});

it("同名上传按连接隔离，断开禁止继续操作", async () => {
  const a = device(), b = device();
  const { path: file } = await a.ok<{ path: string }>("desk.put", put);
  const arg = { ...send, files: [file] };
  await a.ok("talk.send", arg);
  expect((await b.call("talk.send", arg)).ok).toBe(false);
  expect(await b.ok("file.look", { project: "p", paths: [file] })).toEqual({ list: [null] });
  expect(b.seen).toEqual([]);
  a.session.close();
  expect((await a.call("talk.send", arg)).ok).toBe(false);
});

it("摘要合并、去重、成员和主题更新、删除，关闭与断开取消定时器", async () => {
  vi.useFakeTimers();
  const d = device(), k = state.talks[0];
  const first = await d.ok<Desk>("desk.open");
  expect(first.talks.map(x => x.id)).toEqual(["a", "b"]);
  expect(first.talks[0].jobs[0]).toMatchObject({ thread: "sub", id: "j" });
  expect(JSON.stringify(first)).not.toContain(root);
  for (const title of ["second", "third"]) { k.title = title; fire({ t: "talk", talk: k }); }
  vi.advanceTimersByTime(249);
  expect(d.pushes).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(d.pushes).toMatchObject([{ t: "talk", talk: { title: "third" } }]);
  fire({ t: "talk", talk: k });
  vi.advanceTimersByTime(250);
  expect(d.pushes).toHaveLength(1);
  state.settings.theme = "light";
  state.members = [{ ...boss, name: "new" }];
  k.quotaWait = { until: 5000 };
  fire({ t: "set", members: state.members });
  vi.advanceTimersByTime(250);
  expect(d.pushes.slice(1)).toMatchObject([{ t: "desk", night: false }, { t: "talk", talk: { state: "hold", boss: "new" } }, { t: "talk" }]);
  k.gone = "deleted";
  fire({ t: "talk", talk: k });
  vi.advanceTimersByTime(250);
  expect(d.pushes.at(-1)).toEqual({ t: "talk-gone", id: "a" });
  await d.ok("desk.close");
  expect(listeners.size).toBe(0);
  await d.ok("desk.open");
  fire({ t: "talk", talk: state.talks[1] });
  state.talks[1].title = "later";
  d.session.close();
  vi.runAllTimers();
  expect(d.pushes).toHaveLength(5);
});

it("只推打开的线，翻历史不切换，切换、删除与断开即停", async () => {
  const a = device(), b = device();
  await a.ok("desk.thread", { id: "a" });
  await b.ok("desk.thread", { id: "sub" });
  const events: Push[] = [
    { t: "item", thread: "a", item, old: true }, { t: "add", thread: "a", id: "i", from: 0, text: "b" },
    { t: "step", thread: "a", id: "i", step }, { t: "item-gone", thread: "a", id: "i" }, { t: "thread-reset", thread: "a" },
  ];
  events.forEach(fire);
  expect(a.pushes).toEqual(events);
  expect(b.pushes).toHaveLength(0);
  await a.ok("desk.thread", { id: "sub" });
  await a.ok("desk.thread", { id: "a", before: "e" });
  events.forEach(fire);
  expect(a.pushes).toHaveLength(5);
  fire({ t: "item", thread: "sub", item });
  expect(b.pushes).toHaveLength(1);
  b.session.close();
  fire({ t: "item", thread: "sub", item });
  expect(b.pushes).toHaveLength(1);
  state.talks[0].gone = "deleted";
  fire({ t: "item", thread: "sub", item });
  expect(a.pushes).toHaveLength(7);
});

it("整帧按序列化字节计，正文、步骤、增量截短标记并保留完整字符", async () => {
  const d = device();
  const text = "a" + "🐟".repeat(150000);
  const huge = { ...step, out: text };
  lines.a = [
    { t: "steps", id: "group", at: 1, list: Array.from({ length: 100 }, (_, i) => ({ ...huge, id: String(i) })) },
    ...Array.from({ length: 10 }, (_, i) => ({ t: "say" as const, id: String(i), at: 2, text })),
  ];
  let before: string | undefined;
  const ids: string[] = [];
  for (;;) {
    const r: DeskCalls["desk.thread"][1] = await d.ok("desk.thread", { id: "a", ...(before ? { before } : {}) });
    expect(r.items.length).toBeGreaterThan(0);
    for (const it of r.items) {
      expect(it.cut).toBe(true);
      const value = it.t === "say" ? it.text : it.t === "steps" ? it.list.at(-1)!.out! : "";
      expect(value.endsWith("🐟…")).toBe(true);
    }
    ids.unshift(...r.items.map(x => x.id));
    if (!r.more) break;
    before = r.items[0].id;
  }
  expect(ids).toEqual(lines.a.map(x => x.id));
  fire({ t: "item", thread: "a", item: lines.a[0]!, old: true });
  fire({ t: "add", thread: "a", id: "i", from: 0, text });
  fire({ t: "step", thread: "a", id: "group", step: huge });
  expect(d.pushes).toMatchObject([{ item: { cut: true } }, { cut: true }, { cut: true }]);
});

it("500 段对话、2000 条正文，首份按活跃和时间排序，余下分批无重复", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  state.talks = Array.from({ length: 500 }, (_, i) => ({ ...talk(String(i)), touched: i, title: "长".repeat(100), end: "鱼".repeat(140) }));
  state.talks[0].state = "work";
  lines["0"] = Array.from({ length: 2000 }, (_, i) => ({ ...item, id: String(i), text: "鱼".repeat(200) }));
  const d = device();
  const start = performance.now(), first = await d.call("desk.open"), middle = performance.now();
  const page = await d.call("desk.thread", { id: "0" }), end = performance.now();
  console.info("desk.open / desk.thread ms", (middle - start).toFixed(2), (end - middle).toFixed(2));
  expect(middle - start).toBeLessThanOrEqual(50);
  expect(end - middle).toBeLessThanOrEqual(50);
  if (!first.ok || !page.ok) throw new Error();
  expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThanOrEqual(FRAME_MAX);
  const rows = (first.data as Desk).talks;
  expect(rows.length).toBeLessThan(500);
  expect(rows.slice(0, 2).map(x => x.id)).toEqual(["0", "499"]);
  expect(page.data).toMatchObject({ more: true, items: expect.arrayContaining([expect.objectContaining({ id: String(2000 - PAGE) })]) });
  vi.runAllTimers();
  const rest = d.pushes.flatMap(p => p.t === "talk" ? [p.talk.id] : []);
  expect(new Set([...rows.map(x => x.id), ...rest]).size).toBe(500);
  expect(rest.length + rows.length).toBe(500);
});

it("真实 Pool 和假引擎从已有对话发话、流式回复、停止、续跑到归档", async () => {
  const runs: { o: RunOpts; finish(e: RunEnd): void }[] = [];
  const pool = new Pool({
    dir: home, env: { HOME: home, SHARK_HOME: home, SHARK_DESKTOP_AUTO: "0" }, command: async () => "", push: fire,
    accounts: {
      members: () => [boss], left: () => null, check: async () => {}, spent: () => {},
      launch: async id => ({ id, harness: "claude", bin: "/bin/false", env: {}, close() {} }) as never,
    },
    start: o => {
      let finish!: (e: RunEnd) => void;
      const done = new Promise<RunEnd>(resolve => { finish = resolve; });
      runs.push({ o, finish });
      return { done, say: () => false, stop: () => finish({ ok: false, stopped: true, why: "you" }) };
    },
  });
  try {
    const project = pool.addProject({ path: root, boss: boss.id, name: "test" }).id;
    const { talk: key } = pool.send({ project, to: "new", mode: "solo", boss: boss.id, model: "m", effort: "medium", perm: "ask", text: "first" });
    const current = () => pool.store.talks.get(key)!.talk;
    const speak = (i: number) => {
      const { on, session } = runs[i].o;
      on.session(session ?? "test-session");
      on.text("one");
      on.text("two");
      on.pause();
    };
    await vi.waitFor(() => expect(runs.length).toBe(1));
    speak(0);
    runs[0].finish({ ok: true });
    await vi.waitFor(() => expect(current().state).toBe("done"));
    const d = device({
      state: () => ({ members: [boss], settings: pool.store.base.settings, projects: pool.store.base.projects, talks: [current()], asks: pool.asks }),
      thread: id => pool.store.thread(id), cached: id => pool.store.cachedThread(id), root: id => pool.store.project(id)?.path,
    });
    Object.assign(d.calls, {
      "talk.send": pool.send.bind(pool),
      "talk.stop": ({ talk }: { talk: string }) => (pool.stop(talk), {}),
      "talk.resume": ({ talk }: { talk: string }) => (pool.resume(talk), {}),
      "talk.set": (a: Parameters<Pool["setTalk"]>[0]) => (pool.setTalk(a), {}),
    });
    expect((await d.ok<Desk>("desk.open")).talks[0].id).toBe(key);
    expect((await d.ok<DeskCalls["desk.thread"][1]>("desk.thread", { id: key })).items.some(x => x.t === "say")).toBe(true);
    await d.ok("talk.send", { ...send, project, talk: key });
    await vi.waitFor(() => expect(runs.length).toBe(2));
    speak(1);
    expect(d.pushes.some(p => p.t === "add" && p.text === "two")).toBe(true);
    await d.ok("talk.stop", { talk: key });
    await vi.waitFor(() => expect(pool.store.thread(key).some(i => i.t === "cut" && !i.done)).toBe(true));
    await d.ok("talk.resume", { talk: key });
    await vi.waitFor(() => expect(runs.length).toBe(3));
    expect(runs[2].o.session).toBe("test-session");
    speak(2);
    runs[2].finish({ ok: true });
    await vi.waitFor(() => expect(current().state).toBe("done"));
    await d.ok("talk.set", { id: key, gone: "archived" });
    expect(current().gone).toBe("archived");
    await vi.waitFor(() => expect(d.pushes.some(p => p.t === "talk" && p.talk.gone === "archived")).toBe(true));
  } finally { pool.shut(); }
});

it("并发的远程语言、异步错误和电脑自己的语言互不影响", async () => {
  const { t } = await import("../../../product/i18n");
  const { choice, translated, originalPicks } = await import("../language");
  const ask = choice({ id: "x", talk: "a", project: "p", who: "c", kind: "choice", at: 1 },
    () => ({ title: t("等待额度恢复"), options: [{ title: t("等额度恢复后继续") }] }));
  const opts = { state: () => ({ ...state, asks: [translated(ask)] }) };
  const a = device(opts), b = device(opts);
  const [en, zh] = await Promise.all([a.ok<Desk>("desk.open", { lang: "en" }), b.ok<Desk>("desk.open", { lang: "zh" })]);
  expect(en.talks[0].now).not.toBe(zh.talks[0].now);
  expect(zh.talks[0].now).toBe("等待额度恢复");
  expect(t("等待额度恢复")).toBe("等待额度恢复");
  const picked = a.session.local(() => translated(ask).options![0].title);
  expect(picked).not.toBe(ask.options![0].title);
  expect(a.session.local(() => originalPicks(ask, [picked]))).toEqual(["等额度恢复后继续"]);
  const [x, y] = await Promise.all([a.call("desk.thread", { id: "absent" }), b.call("desk.thread", { id: "absent" })]);
  expect(!x.ok && x.error !== "操作失败，请重试").toBe(true);
  expect(y).toMatchObject({ ok: false, error: "操作失败，请重试" });
});

it("全部派活按新到旧，用实际会话的模型，列表和详情一致", async () => {
  const k = state.talks[0];
  k.ses[0].model = "used";
  k.jobs = Array.from({ length: 6 }, (_, i) => ({
    ...k.jobs[0], id: String(i), from: i, ses: i === 4 ? "lost" : "sub", worker: { model: "planned" },
  }));
  const d = device();
  const { jobs } = await d.ok<DeskCalls["desk.jobs"][1]>("desk.jobs", { talk: k.id });
  expect(jobs.map(j => j.id)).toEqual(["5", "4", "3", "2", "1", "0"]);
  expect(jobs[0].model).toBe("used");
  expect(jobs[1].model).toBeUndefined();
  const open = await d.ok<Desk>("desk.open");
  expect(open.talks.find(t => t.id === k.id)?.jobs).toEqual(jobs.slice(0, 4));
});

it("同一批请求中查询和丢弃都排在已发的块之后", async () => {
  const d = device();
  const { last, ...first } = put;
  const replies = await Promise.all([
    d.ok("desk.put", { ...first, size: 2 }), d.ok("desk.put.at", { id: put.id }),
    d.ok("desk.put.drop", { id: put.id }), d.ok("desk.put.at", { id: put.id }),
  ]);
  expect(replies).toEqual([{}, { at: 1 }, {}, { at: 0 }]);
});

it("对话用量、字体、工人档位和桌面摘要，航迹仅随详情发", async () => {
  vi.useFakeTimers();
  const d = device(), [k, other] = state.talks, job = k.jobs[0];
  Object.assign(job, { from: 4, trail: { every: 1, n: "9", k: 1, at: 0 } });
  Object.assign(k.ses[0], { effort: "high", codexEffort: "ultra" });
  lines.sub = [{ ...edits, t: "steps", list: [{ ...step, ok: undefined }] }];
  k.cap = 200;
  k.used = 0;
  state.settings.font = "sans";
  const desk = await d.ok<Desk>("desk.open");
  expect(desk.font).toBe("sans");
  const row = desk.talks.find(t => t.id === k.id)!;
  expect(row).toMatchObject({ used: 0, cap: 200, jobs: [{ effort: "ultra", from: 4, now: "修改 x.txt" }] });
  expect(row.jobs[0]).not.toHaveProperty("trail");
  for (const key of ["cap", "used"]) expect(desk.talks.find(t => t.id === other.id)).not.toHaveProperty(key);
  job.state = "done";
  job.result = "\x1b[31m输出：\x1b[0m\n----\n- **" + "🦈".repeat(82) + "**\n下一句";
  job.to = 42;
  const result = await d.ok<DeskCalls["desk.jobs"][1]>("desk.jobs", { talk: k.id });
  expect(result.jobs[0]).toMatchObject({ now: "🦈".repeat(80), to: 42, trail: job.trail });
  delete state.settings.font;
  k.used = 35;
  fire({ t: "talk", talk: k });
  vi.advanceTimersByTime(250);
  expect(d.pushes).toMatchObject([{ t: "desk", font: "serif" }, { t: "talk", talk: { used: 35, cap: 200 } }]);
  expect(d.pushes[1]).not.toHaveProperty("talk.jobs.0.trail");
});

it("航迹按连接和打开的对话限频，补发尾帧；状态变化不等五秒", async () => {
  vi.useFakeTimers();
  const a = device(), b = device(), [k, other] = state.talks, job = k.jobs[0];
  const tick = (ms: number) => { now += ms; vi.advanceTimersByTime(ms); };
  const beat = (at: number) => {
    job.trail = { n: "9", every: 1, at, k: 1 };
    fire({ t: "talk", talk: k });
    tick(250);
  };
  for (const d of [a, b]) await d.ok("desk.open");
  await a.ok("desk.thread", { id: k.id });
  await b.ok("desk.thread", { id: other.id });
  beat(1);
  beat(2);
  beat(3);
  tick(4249);
  expect(a.pushes).toHaveLength(1);
  tick(1);
  expect(a.pushes.at(-1)).toMatchObject({ talk: { jobs: [{ trail: { at: 3 } }] } });
  expect(b.pushes).toHaveLength(0);
  beat(4);
  job.state = "done";
  job.trail!.at = 5;
  fire({ t: "talk", talk: k });
  expect(a.pushes).toHaveLength(3);
  tick(250);
  expect(a.pushes.at(-1)).toMatchObject({ talk: { jobs: [{ state: "done", trail: { at: 5 } }] } });
  expect(b.pushes).toHaveLength(1);
  expect(b.pushes[0]).not.toHaveProperty("talk.jobs.0.trail");
  beat(6);
  await a.ok("desk.thread", { id: other.id });
  tick(6000);
  expect(a.pushes).toHaveLength(3);
});

it("派活按时间倒序翻页，带航迹限制条数和字节，未知游标拒绝", async () => {
  const d = device(), k = state.talks[0];
  k.jobs = Array.from({ length: PAGE + 1 }, (_, i) => ({ ...k.jobs[0], from: i, id: String(i),
    trail: { n: "9", every: 1, at: i, k: 1 } }));
  const page = (before?: string) => d.ok<DeskCalls["desk.jobs"][1]>("desk.jobs", { talk: k.id, ...(before && { before }) });
  const first = await page();
  expect(first.jobs).toHaveLength(PAGE);
  expect(first.more).toBe(true);
  expect(first.jobs[0].trail?.at).toBe(PAGE);
  const last = await page(first.jobs.at(-1)!.id);
  expect(last.jobs.map(j => j.id)).toEqual(["0"]);
  expect(last.more).toBeUndefined();
  for (const before of ["", "missing", 123]) expect(await d.call("desk.jobs", { talk: k.id, before })).toMatchObject({ ok: false });
  for (const job of k.jobs) job.trail!.n = "9".repeat(70000);
  const large = await page();
  expect(large.jobs).toHaveLength(3);
  expect(large.more).toBe(true);
  expect((await page(large.jobs[2].id)).jobs[0].from).toBe(PAGE - 3);
});

const jobs = (...list: object[]) => list.map((x, i) => ({
  ...state.talks[0].jobs[0], id: "j" + i, title: "job", state: "work", from: 100 - i, ...x,
})) as unknown as Talk["jobs"];

it("派出去的活说清断了、等额度、并行；等着却没有卡的算在做，总数和每一行对得上", async () => {
  const d = device(), [k, other] = state.talks;
  k.jobs = jobs({ state: "done", cut: "quota" }, { hold: { until: 9000, retry: 1, source: "x" } }, { hold: {} }, { state: "wait" },
    { pair: "two" }, { state: "done", pair: "two" }, { state: "done", hold: { until: 1 } });
  state.asks = [{ id: "q", project: "p", talk: "a", job: "j4", who: "claude", at: 1, kind: "run", title: "跑一下" }];
  const { jobs: rows } = await d.ok<DeskCalls["desk.jobs"][1]>("desk.jobs", { talk: "a" });
  expect(rows.map(j => [j.state, j.why, j.hold, j.pair, j.now])).toEqual([
    ["cut", "quota", undefined, undefined, undefined],
    ["work", undefined, { until: 9000 }, undefined, "等待额度恢复"],
    ["work", undefined, {}, undefined, "等待额度恢复"],
    ["work", undefined, undefined, undefined, "思考中"],
    ["ask", undefined, undefined, "two", "跑一下"],
    ["done", undefined, undefined, "two", undefined],
    ["done", undefined, undefined, undefined, undefined],
  ]);
  const { talks } = await d.ok<Desk>("desk.open");
  // 总数和上面那几行对得上：停着却没有卡的算在做
  expect(talks.find(t => t.id === "a")!.count).toEqual({ back: 2, work: 1, ask: 1, held: 2, lost: 1 });
  expect(talks.find(t => t.id === other.id)!.count).toBeUndefined();
});

it("同一位同时开着几个对话，名字带上号，和桌面一样；先后开的不带", async () => {
  const d = device(), [k] = state.talks, ses = (id: string) => ({ ...state.talks[0].ses[0], id, who: "codex" });
  k.ses = ["s1", "s2", "s3"].map(ses) as Talk["ses"];
  k.jobs = jobs({ who: "codex", ses: "s1", from: 10, to: 50, state: "done" }, { who: "codex", ses: "s2", from: 20, to: 40, state: "done" },
    { who: "codex", ses: "s3", from: 60 });
  const { jobs: rows } = await d.ok<DeskCalls["desk.jobs"][1]>("desk.jobs", { talk: "a" });
  const name = state.members.find(m => m.id === "codex")?.name ?? "codex";
  expect(Object.fromEntries(rows.map(j => [j.thread, j.name]))).toEqual({ s1: name, s2: name + " 2", s3: name });
});

it("这一回合的开始时刻不因来了一张卡或等额度而变，做完、断了不带；断了说原因", async () => {
  const d = device(), k = state.talks[0];
  const row = async () => (await d.ok<Desk>("desk.open")).talks.find(t => t.id === "a")!;
  k.jobs = [];
  k.touched = 90;
  k.rounds = [{ from: 5, to: 6 }, { from: 50 }];
  k.state = "work";
  expect(await row()).toMatchObject({ state: "work", from: 50, since: 50 });
  k.state = "wait";
  expect(await row()).toMatchObject({ state: "work", from: 50 });
  state.asks = [{ id: "q", project: "p", talk: "a", who: "claude", at: 1, kind: "run", title: "x" }];
  expect(await row()).toMatchObject({ state: "ask", from: 50, since: 90 });
  state.asks = [];
  k.quotaWait = { until: 9000 };
  expect(await row()).toMatchObject({ state: "hold", from: 50, since: 90, now: "等待额度恢复" });
  delete k.quotaWait;
  k.state = "done";
  k.rounds[1].to = 90;
  expect(Object.keys(JSON.parse(JSON.stringify(await row())))).not.toEqual(expect.arrayContaining(["from"]));
  lines.a = [{ t: "cut", id: "c", at: 1, why: "net", text: "" }];
  const cut = JSON.parse(JSON.stringify(await row()));
  expect(cut).toMatchObject({ state: "cut", why: "net", now: "网络中断", since: 90 });
  expect(cut).not.toHaveProperty("from");
});

it("项目带最近有动静的时间，归档的对话不算；成员带状态", async () => {
  state.projects.forEach((p, i) => { p.at = i + 1; });
  state.talks = [{ ...talk("a"), touched: 20 }, { ...talk("c"), touched: 30 }, { ...talk("old"), touched: 99, gone: "archived" },
    { ...talk("z", "other"), touched: 88, gone: "archived" }];
  state.members = [boss, { ...boss, id: "x", state: "login" as Member["state"] }];
  const desk = await device().ok<Desk>("desk.open");
  expect(desk.projects.map(p => [p.id, p.at])).toEqual([["p", 30], ["other", 2]]);
  expect(desk.members.map(m => [m.ready, m.state])).toEqual([[true, "ready"], [false, "login"]]);
});

it("步骤先清掉颜色控制符再截短，正文原样", async () => {
  const d = device(), red = "\x1b[31mERROR\x1b[0m";
  const noisy = { ...step, what: red, out: "\x1b[32m" + "a".repeat(3999) + "\x1b[0m" };
  lines.a = [{ t: "steps", id: "s", at: 1, list: [noisy] }, { t: "say", id: "t", at: 2, text: red }];
  const { items } = await d.ok<DeskCalls["desk.thread"][1]>("desk.thread", { id: "a" });
  expect(items[0]).toEqual({ t: "steps", id: "s", at: 1, list: [{ ...noisy, what: "ERROR", out: "a".repeat(3999) }] });
  expect(items[1]).toMatchObject({ text: red });
  fire({ t: "step", thread: "a", id: "s", step: noisy });
  fire({ t: "add", thread: "a", id: "t", from: red.length, text: red });
  expect(d.pushes).toMatchObject([{ step: { what: "ERROR", out: "a".repeat(3999) } }, { from: red.length, text: red }]);
  expect(JSON.parse(JSON.stringify(d.pushes[0]))).not.toHaveProperty("cut");
});

it("记忆撤掉、重新记上，正开着的那段跟着变；没送到手机的旧条目不补发", async () => {
  const d = device(), p = state.projects[0];
  const memo = (id: string, kept: string): Item => ({ t: "memo", id, at: 1, text: "约定", kept });
  const one = { id: "k1", text: "约定", at: 1 }, set = (...memo: typeof p.memo) => { p.memo = memo; fire({ t: "project", project: p }); };
  p.memo = [one];
  lines.a = [memo("old", "k1"), ...Array.from({ length: PAGE }, (_, i) => ({ ...item, id: "x" + i })), memo("m", "k1"), memo("n", "k0")];
  const { items } = await d.ok<DeskCalls["desk.thread"][1]>("desk.thread", { id: "a" });
  expect(items.filter(i => i.t === "memo").map(i => [i.id, i.on])).toEqual([["m", true], ["n", undefined]]);
  fire({ t: "project", project: p });
  expect(d.pushes).toEqual([]);
  set();
  expect(d.pushes).toEqual([{ t: "item", thread: "a", item: memo("m", "k1") }]);
  set(one);
  expect(d.pushes.at(-1)).toEqual({ t: "item", thread: "a", item: { ...memo("m", "k1"), on: true } });
  // 翻到旧的那页以后，它也跟着变
  await d.ok("desk.thread", { id: "a", before: "x5" });
  set();
  expect(d.pushes.slice(2).map(x => x.t === "item" && [x.item.id, x.item.on])).toEqual([["old", undefined], ["m", undefined]]);
  fire({ t: "item", thread: "a", item: memo("new", "k1") });
  set(one);
  expect(d.pushes.slice(5).map(x => x.t === "item" && x.item.id)).toEqual(["old", "m"]);
  lines.a.push(memo("new", "k1"));
  fire({ t: "project", project: p });
  expect(d.pushes.at(-1)).toMatchObject({ item: { id: "new", on: true } });
  const n = d.pushes.length;
  fire({ t: "project", project: { ...state.projects[1], memo: [] } });
  await d.ok("desk.thread", { id: "b" });
  set();
  expect(d.pushes).toHaveLength(n);
});

it("问文件在不在，一条不准看只空那一条；附件只给发它的那段对话看", async () => {
  const d = device();
  expect(await d.ok("file.look", { project: "p", paths: ["../outside", "x.txt", "/etc/hosts", "/etc/nowhere", 1] }))
    .toEqual({ list: [null, { path: "x.txt", kind: "file", size: 1 }, null, null, null] });
  expect(d.calls["file.look"]).toHaveBeenLastCalledWith({ project: "p", paths: [path.join(root, "x.txt")] });
  expect(await d.ok("file.look", { project: "p", paths: ["/etc/hosts"] })).toEqual({ list: [null] });
  expect(d.seen).toHaveLength(1);
  const { path: file } = await d.ok<{ path: string }>("desk.put", put);
  state.talks.push(talk("c"));
  lines.a = [{ t: "me", id: "i", at: 1, text: "", files: [file] }];
  lines.c = [{ t: "say", id: "i", at: 1, text: "见 `" + file + "` 和 /etc/hosts" }];
  expect(await d.ok("desk.file", { talk: "a", path: file, want: "text" })).toEqual({ text: "a" });
  expect(await d.ok("file.pick", { talk: "a", path: file })).toMatchObject({ size: 1 });
  const words = "只能取这段对话提到或改过的项目普通文件，不能取凭据";
  for (const p of [file, file + "x", "/etc/hosts", "/etc/nowhere"]) {
    expect(await d.call("desk.file", { talk: "c", path: p, want: "text" })).toMatchObject({ ok: false, error: words });
    expect(await d.call("file.pick", { talk: "c", path: p })).toMatchObject({ ok: false, error: words });
  }
  fs.unlinkSync(file);
  expect(await d.call("desk.file", { talk: "a", path: file, want: "image" })).toMatchObject({ ok: false, error: "文件已经不在了" });
  await d.ok("desk.open", { lang: "en" });
  expect(await d.call("desk.file", { talk: "a", path: file, want: "text" })).toMatchObject({ error: "This file is no longer there." });
});

it("手机冷开 8 MB 只取一页，超过帧的部分接着往前取", async () => {
  const { Store } = await import("../pool/store");
  const store = new Store(home, () => {});
  const body = Array.from({length: 1024}, (_, n) => ({ ...item, id: "i"+n, text:"x".repeat(8192) }));
  fs.writeFileSync(path.join(home,"threads/a.json"), JSON.stringify(body));
  // 每次都换新的一份来冷开，取最省的一次：量的是读了多少，不是电脑忙不忙。
  const costs: number[] = [];
  for (let i = 0; i < 5; i++) {
    const cold = new Store(home, () => {}), c = device({ thread: cold.thread.bind(cold), tail: cold.tail.bind(cold) });
    now += 100;
    const start = process.cpuUsage();
    expect((await c.call("desk.thread", {id:"a"})).ok).toBe(true);
    const {user,system} = process.cpuUsage(start);
    costs.push(user + system);
  }
  expect(Math.min(...costs)).toBeLessThanOrEqual(30000);
  const thread = vi.spyOn(store, "thread");
  const d = device({ thread: store.thread.bind(store), tail: store.tail.bind(store) });
  const ids: string[] = [];
  do {
    now += 100;
    const reply = await d.call("desk.thread", {id:"a", ...(ids.length ? {before:ids[0]} : {})});
    if (!reply.ok) throw Error(reply.error);
    const page = reply.data as DeskCalls["desk.thread"][1];
    expect(Buffer.byteLength(JSON.stringify(reply))).toBeLessThanOrEqual(FRAME_MAX);
    if (!ids.length) expect(page.items.length).toBeLessThan(PAGE);
    expect(page.items.length).toBeGreaterThan(0);
    ids.unshift(...page.items.map(i=>i.id));
    if (!page.more) break;
  } while (ids.length <= body.length);
  expect(thread).not.toHaveBeenCalled();
  expect(ids).toEqual(store.thread("a").map(i=>i.id));
});

it("手机等页时的推送并进这一页，不另推；之后的排在回包后面，翻页游标失效时要求重取", async () => {
  let finish!: (v: {items:Item[];lost?:boolean})=>void;
  const d = device({tail:()=>new Promise(resolve=>{finish=resolve;})});
  const open = d.ok<DeskCalls["desk.thread"][1]>("desk.thread",{id:"a"});
  const say = {t:"say",id:"say",at:3,text:"",live:true} as const;
  const delta = {t:"add",thread:"a",id:"say",from:0,text:"x"} as const;
  const more = {...delta,from:1,text:"y"}, last = {...delta,from:2,text:"z"};
  fire({t:"item",thread:"a",item}); fire({t:"item",thread:"a",item:{...say}}); fire(delta); fire({t:"item",thread:"a",item:edits}); fire(more);
  // 盘上读到的只到第一段字
  finish({items:[item,{...say,text:"x"}]});
  // 读完了、回包还没发出去
  queueMicrotask(()=>fire(last));
  const {items} = await open;
  expect(d.pushes).toEqual([]);
  expect(items).toEqual([item,{...say,text:"xy"},edits]);
  await new Promise(resolve=>setTimeout(resolve,10));
  expect(d.pushes).toEqual([last]);
  const older = d.ok("desk.thread",{id:"a",before:"i"});
  finish({items:[],lost:true});
  await older;
  expect(d.pushes.at(-1)).toEqual({t:"thread-reset",thread:"a"});
});

it("读盘时新来的比一页还多：页外的不推到末尾，翻到时一条不重", async () => {
  const rows = Array.from({length:PAGE+1},(_,i)=>({...item,id:"i"+i,at:i}));
  let finish!: ()=>void;
  const d = device({tail:(_,o)=>o.before ? Promise.resolve({items:rows.slice(0,rows.findIndex(x=>x.id===o.before))})
    : new Promise(resolve=>{finish=()=>resolve({items:rows.slice(-PAGE),more:true});})});
  const open = d.ok<DeskCalls["desk.thread"][1]>("desk.thread",{id:"a"});
  for (const x of rows) fire({t:"item",thread:"a",item:x});
  finish();
  const page = await open;
  await new Promise(resolve=>setTimeout(resolve,10));
  expect(d.pushes).toEqual([]);
  expect(page).toEqual({items:rows.slice(1),more:true});
  // 还没翻到的旧行改了也不推，翻到的才推
  fire({t:"item",thread:"a",item:rows[0]!,old:true});
  expect(d.pushes).toEqual([]);
  const older = await d.ok<DeskCalls["desk.thread"][1]>("desk.thread",{id:"a",before:page.items[0]!.id});
  await new Promise(resolve=>setTimeout(resolve,10));
  expect([...older.items,...page.items].map(x=>x.id)).toEqual(rows.map(x=>x.id));
  fire({t:"item",thread:"a",item:rows[0]!,old:true});
  expect(d.pushes).toEqual([{t:"item",thread:"a",item:rows[0],old:true}]);
  // 挪到末尾的先撤再补，老手机才排得对
  fire({t:"item",thread:"a",item:rows[2]!});
  expect(d.pushes.slice(1)).toEqual([{t:"item-gone",thread:"a",id:"i2"},{t:"item",thread:"a",item:rows[2]}]);
});

it("手机翻页中切走，旧请求不能覆盖新订阅，更新记忆不读整份", async () => {
  const thread = vi.fn(() => []);
  const memo = {t:"memo", id:"m", kept:"saved", text:"x", at:1} as const;
  let finish!: (v: {items:Item[]})=>void;
  const d = device({thread,tail:id=>id==="a" ? new Promise(resolve=>{finish=resolve;}) : Promise.resolve({items:[memo]})});
  const first = d.ok("desk.thread",{id:"a"});
  fire({t:"item",thread:"a",item});
  await d.ok("desk.thread",{id:"b"});
  finish({items:[]});
  await first;
  await new Promise(resolve=>setTimeout(resolve,10));
  const project = state.projects[1]!;
  project.memo = [{id:"saved",text:"x",at:1}];
  fire({t:"project",project});
  expect(d.pushes).toEqual([{t:"item",thread:"b",item:{...memo,on:true}}]);
  expect(thread).not.toHaveBeenCalled();
});

it("正常读取十分钟合记，慢读取、失败和操作逐条记，只写方法、耗时和结果", async () => {
  vi.useFakeTimers();
  let delay = 0;
  const d = device({ state: () => { now += delay; return state; } });
  await d.ok("desk.jobs", {talk:"a"});
  await d.ok("desk.files", {talk:"a"});
  delay = 200;
  await d.ok("desk.jobs", {talk:"a"});
  expect(d.logs).toEqual([]);
  delay = 201;
  await d.ok("desk.jobs", {talk:"a"});
  delay = 0;
  await d.call("desk.jobs", {talk:"private"});
  await d.ok("talk.stop", {talk:"a"});
  await d.ok("talk.resume", {talk:"a"});
  vi.advanceTimersByTime(599_999);
  expect(d.logs).toEqual(["desk.jobs 201ms ok","desk.jobs 0ms fail","talk.stop 0ms ok","talk.resume 0ms ok"]);
  vi.advanceTimersByTime(1);
  expect(d.logs.at(-1)).toBe("reads 10m desk.jobs=2 desk.files=1");
  await d.ok("desk.jobs", {talk:"a"});
  vi.advanceTimersByTime(600_000);
  expect(d.logs.at(-1)).toBe("reads 10m desk.jobs=1");
});

it("合并卡：分页、推送窗口和总数都按全部待确认的活算", async () => {
  const k = state.talks[0]!;
  k.jobs.push({...k.jobs[0]!,id:"second",hold:{}});
  state.asks = [{id:"q",project:"p",talk:"a",job:"j",jobs:["j","second"],who:"claude",at:1,kind:"choice",title:"选择"}];
  const d = device();
  const page = await d.ok<DeskCalls["desk.jobs"][1]>("desk.jobs",{talk:"a"});
  const row = (await d.ok<Desk>("desk.open")).talks.find(t=>t.id==="a")!;
  expect(page.jobs.map(j=>j.state)).toEqual(["ask","ask"]);
  expect(row.jobs.map(j=>j.state)).toEqual(["ask","ask"]);
  expect(row.count?.ask).toBe(2);
});

describe("手机额度和搜索", () => {
  const tokens = (out: number) => ({ in: 1, read: 2, write: 3, out });
  it("Q1 额度字段、七天归属、缺省与隐私", async () => {
    now = new Date(2026, 0, 2, 0, 1).getTime();
    const privateText = ["sk-probe-only", "test@example.invalid", "https://api.example.invalid", "/Users/fixture", "acct-private"];
    const hidden = { key: privateText[0], email: privateText[1], baseUrl: privateText[2], path: privateText[3], account: privateText[4] };
    const win = { name: "5h" as const, left: 0, reset: 7, guess: true };
    const api: Member = {
      ...boss, ...hidden, id: "api", kind: "api", name: "api.example.invalid", plan: "Pro", spent: 321, wins: [{ ...win, ...hidden }],
      money: { ...hidden, left: 0, unit: "USD", at: 6, note: "不提供余额" },
      quota: { via: "web", page: privateText[2], need: false, none: true, at: 4 },
      refreshing: true, refreshError: { at: 5, why: "官网读取超时，请稍后重试" },
    };
    const leak = privateText.join(" ");
    state.members = [boss, api, { ...boss, id: "mine", kind: "agent", agent: { of: "api", model: "m", effort: "low", job: leak, call: true },
      plan: leak, money: { unit: leak, note: leak }, refreshError: { at: 8, why: leak } }];
    const d = device();
    const plain = (await d.ok<Desk>("desk.open")).members[0];
    expect(JSON.parse(JSON.stringify(plain))).toEqual({ id: boss.id, name: boss.name, ready: true, face: boss.base, state: "ready", lead: true, kind: "sub", models: boss.models });
    state.days = {
      "2025-12-26": { api: tokens(99) }, "2025-12-27": { api: tokens(1) },
      "2026-01-01": { mine: tokens(2) }, "2026-01-02": { api: tokens(3) },
    };
    const opened = await d.ok<Desk>("desk.open", { lang: "en" });
    expect(opened.quota).toBe(true);
    expect(opened.members[1]).toMatchObject({
      kind: "api", plan: "Pro", spent: 321, wins: [win], refreshing: true, days: [7,0,0,0,0,0,9],
      quota: { at: 4, need: false, none: true }, refreshError: { at: 5, why: "Website timed out. Try again later." },
      money: { unit: "USD", left: 0, at: 6, note: "No balance available" },
    });
    expect(opened.members[2]).toMatchObject({ kind: "api", days: [0,0,0,0,0,8,0] });
    expect(opened.members[1].quota).not.toHaveProperty("via");
    for (const value of [...privateText, "api.example.invalid"]) expect(JSON.stringify(opened).includes(value)).toBe(false);
    expect((await d.ok<Desk>("desk.open", { lang: "zh" })).members[1].refreshError?.why).toBe("官网读取超时，请稍后重试");
  });

  it("Q2 拒绝越界刷新，连点20次只查一次", async () => {
    const invalid = device();
    state.members.push({ ...boss, id: "tool", tool: true });
    for (const arg of [{}, { id: "tool" }, { id: "missing" }, { id: boss.id, soft: true }]) {
      expect((await invalid.call("member.check", arg)).ok).toBe(false);
    }
    expect(invalid.seen).toEqual([]);
    const env: NodeJS.ProcessEnv = { HOME: home, SHARK_HOME: home, PATH: home };
    for (const h of harnesses) env["SHARK_" + h.toUpperCase() + "_BIN"] = path.join(home, "absent");
    env.SHARK_AGY_BIN = path.join(home, "fixture-agy.stub");
    fs.writeFileSync(env.SHARK_AGY_BIN, `#!/bin/sh
case "$1" in
  models) echo 'gemini-4-neon-high	Gemini 4 Neon (High)' ;;
  usage) echo hit >> "$HOME/count"; echo 'Gemini Models	Five Hour Limit Remaining	67%	2030-12-18T00:00:00Z' ;;
  --version) echo 1.2.3 ;;
esac`, { mode: 0o700 });
    const accounts = new Accounts({ dir: home, env, changed() {}, log() {} });
    try {
      const tasks: Promise<void>[] = [];
      const d = device({ state: () => ({ ...state, members: accounts.members() }) });
      d.calls["member.check"] = ({ id }) => { tasks.push(accounts.check(true, id)); return {}; };
      const replies = await Promise.all(Array.from({ length: 20 }, () => d.ok("member.check", { id: "gemini" })));
      expect(replies).toEqual(Array(20).fill({}));
      await Promise.all(tasks);
      expect(tasks).toHaveLength(1);
      expect(fs.readFileSync(path.join(home, "count"), "utf8").trim()).toBe("hit");
    } finally { accounts.stop(); }
  });

  it("Q3 百次用量只推一次，窗口余额和刷新即时推", async () => {
    vi.useFakeTimers();
    const d = device(), today = dayOf(now);
    state.days = { [today]: { claude: tokens(0) } };
    await d.ok("desk.open");
    const tick = (ms: number) => { now += ms; vi.advanceTimersByTime(ms); };
    for (let i = 1; i <= 100; i++) {
      state.days[today].claude = tokens(i);
      fire({ t: "set", days: state.days });
      if (i === 50) {
        state.members = [{ ...boss, wins: [{ name: "week", left: 12 }], refreshing: true, money: { left: 3, unit: "CNY" } }];
        fire({ t: "set", members: state.members });
      }
      tick(600);
      if (i === 50) expect(d.pushes).toMatchObject([{ t: "desk", members: [{
        wins: [{ left: 12 }], refreshing: true, money: { left: 3 }, days: [0,0,0,0,0,0,6],
      }] }]);
    }
    expect(d.pushes).toHaveLength(2);
    expect(d.pushes[1]).toMatchObject({ t: "desk", members: [{ days: [0,0,0,0,0,0,106] }] });
    fire({ t: "set", days: state.days });
    tick(60000);
    expect(d.pushes).toHaveLength(2);
    fire({ t: "set", days: state.days });
    d.session.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  function searchFixture(hidden: number) {
    const store = new Store(home, () => {});
    state.projects[1].quiet = true;
    state.talks = Array.from({ length: hidden + 2 }, (_, i) => ({
      ...talk("s" + i, i < hidden ? "other" : "p"), touched: 100 - i,
    }));
    for (const k of state.talks) {
      store.saveTalk({ talk: k, back: { queue: [], inbox: [], ses: {}, round: 0 } });
      store.item(k.id, { id: "i", at: 10, t: "me", text: "term" });
    }
    const desktop = new Finder(store), finder = new Finder(store);
    const d = device({ finder });
    return { store, desktop, d, search: () => d.ok<Awaited<ReturnType<Finder["find"]>>>("talk.find", { q: "term" }) };
  }

  it("S1 两端独立，同端取消，断开即停", async () => {
    const { store, desktop, search, d } = searchFixture(0);
    try {
      const [pc, mobile] = await Promise.all([desktop.find("term"), search()]);
      expect(pc.hits).toHaveLength(2);
      expect(mobile).toEqual(pc);
      const [old, current] = await Promise.all([search(), search()]);
      expect(old).toMatchObject({ hits: [], more: true });
      expect(current).toEqual(pc);
      const reads = vi.spyOn(store, "peek");
      const pending = d.call("talk.find", { q: "term" });
      d.session.close();
      expect((await pending).ok).toBe(false);
      expect(reads).toHaveBeenCalledTimes(1);
    } finally { store.freeze(); }
  });

  it("S2 跳过前30条隐藏命中再计数", async () => {
    const { store, desktop, search } = searchFixture(30);
    try {
      expect((await desktop.find("term")).hits).toHaveLength(30);
      const reads = vi.spyOn(store, "peek");
      const result = await search();
      expect(result).toMatchObject({ hits: [{ talk: "s30" }, { talk: "s31" }], more: false, talks: 2 });
      expect(reads).toHaveBeenCalledTimes(2);
    } finally { store.freeze(); }
  });
});
