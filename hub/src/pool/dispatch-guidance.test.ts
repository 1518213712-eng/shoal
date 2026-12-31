import "./fixture-disk";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Member } from "../../../product/contract";
import { INTERNAL, type RunEnd, type RunOpts } from "../engine/types";
import { Pool } from "./pool";

type Lead = "claude" | "codex";
interface Turn {
  opts: RunOpts;
  inputs: { text: string; id?: string }[];
  finish(result?: RunEnd): void;
}

const members: Member[] = (["claude", "codex", "gemini"] as const).map(id => ({
  id, name: id, base: id, kind: "sub", harness: id, state: "ready", models: [{ id, name: id }],
}));
const drain = () => new Promise<void>(resolve => setImmediate(resolve));
let root: string, pool: Pool, project: string, talk: string, boss: Lead;
let turns: Turn[], available: boolean, supportsInput: boolean;

function open(dir: string) {
  const env = { HOME: root, SHARK_HOME: dir };
  return new Pool({
    dir, env, command: async () => "", push() {},
    accounts: {
      members: () => members, left: id => id === "gemini" && !available ? 0 : 90,
      spent() {}, check: async () => undefined,
      launch: async id => ({ harness: members.find(m => m.id === id)!.harness, bin: "fixture", env, close() {} }),
    },
    start(opts) {
      let end!: (result: RunEnd) => void;
      const done = new Promise<RunEnd>(resolve => end = resolve);
      const inputs: Turn["inputs"] = [];
      turns.push({ opts, inputs, finish: (result = { ok: true }) => end(result) });
      opts.on.session(opts.session ?? "native-" + turns.length);
      opts.on.accepted?.();
      return {
        done,
        say(text, id) {
          if (!supportsInput) return false;
          inputs.push({ text, id });
          return true;
        },
        stop: () => end({ ok: false, stopped: true, why: "you" }),
      };
    },
  });
}

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dispatch-guidance-")));
  fs.mkdirSync(path.join(root, "work"));
  turns = [];
  available = supportsInput = true;
  pool = open(path.join(root, "state"));
  pool.setLanes([{ id: "build", name: "实现", hint: "", how: "auto", team: [{ who: "gemini" }], spare: [] }]);
});

afterEach(async () => {
  pool.shut(false);
  await drain();
  fs.rmSync(root, { recursive: true, force: true });
});

async function turn(index: number) {
  await vi.waitFor(() => expect(turns).toHaveLength(index + 1), { interval: 5 });
  return turns[index]!;
}

function send(text: string, mode: "split" | "solo" = "split") {
  talk = pool.send({
    project, to: talk ? "same" : "new", talk: talk || undefined,
    mode, boss, model: boss, effort: "medium", perm: "ask", text,
  }).talk;
}

function begin(lead: Lead = "claude", mode: "split" | "solo" = "split") {
  boss = lead;
  talk = "";
  project = pool.addProject({ path: path.join(root, "work"), boss, name: "test" }).id;
  send("initial-request", mode);
  return turn(0);
}

const messages = () => pool.store.thread(talk).filter(x => x.t === "me");
function work(t: Turn, first: number, last: number) {
  for (let n = first; n <= last; n++) {
    t.opts.on.step(String(n), "run", "test");
    t.opts.on.stepEnd(String(n), true, "");
  }
}

async function finishIdle(t: Turn) {
  const count = turns.length;
  t.finish();
  await vi.waitFor(() => expect(pool.store.talks.get(talk)!.talk.state).toBe("done"), { interval: 5 });
  await drain();
  expect(turns).toHaveLength(count);
}

it.each(["claude", "codex"] as const)("%s 同轮只按真实调用计数，第五步提醒，第十步强化一次", async lead => {
  const t = await begin(lead);
  const { on } = t.opts;
  on.think("plan");
  on.step("thinking", "think", "plan");
  on.step("skill", "read", "/project/skills/test/SKILL.md");
  on.step("catalog", "tool", "mcp__pool__read_skill");
  on.step("plan", "tool", "update_plan");
  on.step("search", "tool", "ToolSearch");
  on.step("one", "read", "a.ts");
  on.step("one", "read", "a.ts");
  on.stepEnd("one", true, "");
  on.stepEnd("one", true, "");
  // 一次编辑分成两条文件记录，和重放同一条步骤是两种去重情形。
  on.step("a", "edit", "a.ts", "a.ts", "patch");
  on.step("b", "edit", "b.ts", "b.ts", "patch");
  on.step("three", "search", "symbol");
  on.step("four", "run", "test");
  expect(t.inputs).toEqual([]);
  on.step("five", "read", "b.ts");
  expect(t.inputs).toEqual([{ id: INTERNAL, text: expect.stringMatching(/dispatch\b.*\b(now|first|before)\b/i) }]);
  on.reminded?.(true);
  work(t, 6, 9);
  expect(t.inputs).toHaveLength(1);
  work(t, 10, 10);
  expect(t.inputs).toHaveLength(2);
  expect(t.inputs[1]).toMatchObject({ id: INTERNAL, text: expect.stringMatching(/dispatch\b.*before.*tools/i) });
  expect(t.inputs[1].text).not.toBe(t.inputs[0].text);
  on.reminded?.(true);
  work(t, 11, 32);
  expect(t.inputs).toHaveLength(2);
  expect(messages().map(x => x.text)).toEqual(["initial-request"]);
  await finishIdle(t);
});

it.each(["solo", "切换单独", "无可用候选"])("%s 时不提醒", async scenario => {
  const t = await begin("claude", scenario === "solo" ? "solo" : "split");
  work(t, 1, 4);
  if (scenario === "切换单独") pool.plan({ talk, mode: "solo" });
  if (scenario === "无可用候选") available = false;
  work(t, 5, 20);
  expect(t.inputs).toEqual([]);
  await finishIdle(t);
});

it("已派活的总控和子任务不受催促，交回后验收也不催", async () => {
  const lead = await begin();
  work(lead, 1, 4);
  const reply = await lead.opts.on.call("dispatch", { jobs: [{ lane: "build", title: "检查", task: "check" }] });
  expect(reply).toContain("j1");
  const worker = await turn(1);
  expect(worker.opts.name).toBe("gemini");
  work(lead, 5, 20);
  work(worker, 1, 20);
  expect(lead.inputs).toEqual([]);
  expect(worker.inputs).toEqual([]);
  lead.finish();
  worker.opts.on.text("PASS checked");
  worker.finish();
  const review = await turn(2);
  expect(review.opts.prompt).toContain("checked");
  work(review, 1, 20);
  expect(review.inputs).toEqual([]);
  const resumed = await stopAndResume();
  work(resumed, 1, 20);
  expect(resumed.inputs).toEqual([]);
  await finishIdle(resumed);
});

it.each(["claude", "codex"] as const)("%s 插话排队和等待回执期间让用户优先，确认后再提醒", async lead => {
  const t = await begin(lead);
  work(t, 1, 4);
  send("user-interjection");
  const id = messages().at(-1)!.id;
  work(t, 5, 7);
  expect(t.inputs).toEqual([{ id, text: "user-interjection" }]);
  t.opts.on.heard(id);
  work(t, 8, 8);
  expect(t.inputs).toHaveLength(2);
  expect(t.inputs[1].id).toBe(INTERNAL);
  t.opts.on.reminded?.(true);
  await finishIdle(t);
  send("follow-up");
  const next = await turn(1);
  expect(next.opts.prompt).toContain("follow-up");
  expect(next.opts.prompt).not.toMatch(/user-interjection|Last round you did|system-reminder/);
});

it.each(["正常结束", "断电重启", "提醒未确认就断电"])("%s 后只补未确认的插话，内部回执不占用户的位置", async scenario => {
  const t = await begin("codex");
  work(t, 1, 5);
  expect(t.inputs.map(x => x.id)).toEqual([INTERNAL]);
  send("pending-first");
  send("confirmed-second");
  const [, first, second] = messages();
  work(t, 6, 6);
  expect(t.inputs.slice(1)).toEqual([{ id: first.id, text: first.text }, { id: second.id, text: second.text }]);
  t.opts.on.heard(second.id);
  if (scenario !== "提醒未确认就断电") t.opts.on.reminded?.(true);
  t.opts.on.heard(second.id);
  if (scenario !== "正常结束") {
    // 先复制已落盘的数据，关机时的额外写入不能替代回执的同步提交。
    const copy = path.join(root, "restart");
    fs.cpSync(path.join(root, "state"), copy, { recursive: true });
    pool.shut(false);
    await drain();
    pool = open(copy);
    pool.carryOn();
  } else t.finish();
  const next = await turn(1);
  expect(next.opts.prompt.match(/pending-first/g)).toHaveLength(1);
  expect(next.opts.prompt).not.toContain(t.inputs[0].text);
  expect(next.opts.prompt).not.toMatch(/confirmed-second|initial-request|system-reminder|shoal-internal/);
  expect(messages().map(x => x.text)).toEqual(["initial-request", "pending-first", "confirmed-second"]);
  if (scenario !== "正常结束") {
    work(next, 1, 20);
    expect(next.inputs).toEqual([]);
  }
  await finishIdle(next);
});

it("用户回执不能替未确认的提醒销账，用户插话也不重发", async () => {
  const t = await begin();
  work(t, 1, 5);
  send("confirmed-user");
  work(t, 6, 6);
  const id = messages().at(-1)!.id;
  expect(t.inputs.map(x => x.id)).toEqual([INTERNAL, id]);
  t.opts.on.heard(id);
  await finishIdle(t);
  send("next-request");
  const next = await turn(1);
  expect(next.opts.prompt).toMatch(/Last round.*6 steps.*dispatch.*first/i);
  expect(next.opts.prompt).not.toContain("confirmed-user");
});

it.each(["不支持插话", "拒绝回执", "没有回执"])("%s 时不额外唤醒，只在下一次用户请求补提醒", async scenario => {
  supportsInput = scenario !== "不支持插话";
  const t = await begin();
  work(t, 1, 5);
  expect(t.inputs.map(x => x.id)).toEqual(supportsInput ? [INTERNAL] : []);
  if (scenario === "拒绝回执") t.opts.on.reminded?.(false);
  await finishIdle(t);
  expect(messages().map(x => x.text)).toEqual(["initial-request"]);
  send("next-request");
  const next = await turn(1);
  expect(next.opts.prompt).toMatch(/Last round.*5 steps.*dispatch.*first/i);
  expect(next.opts.prompt).toContain("next-request");
  await finishIdle(next);
  send("third-request");
  expect((await turn(2)).opts.prompt).not.toContain("Last round");
});

async function stopAndResume() {
  const count = turns.length;
  pool.stop(talk);
  await vi.waitFor(() => expect(pool.store.talks.get(talk)!.talk.state).toBe("done"), { interval: 5 });
  expect(turns).toHaveLength(count);
  pool.resume(talk);
  return turn(count);
}

it.each(["claude", "codex"] as const)("%s 手动继续累计步数，连续停止也只提醒两次", async lead => {
  const first = await begin(lead);
  work(first, 1, 4);
  const second = await stopAndResume();
  expect(second.inputs).toEqual([]);
  work(second, 1, 1);
  expect(second.inputs.map(x => x.id)).toEqual([INTERNAL]);
  second.opts.on.reminded?.(true);
  work(second, 2, 4);
  const third = await stopAndResume();
  work(third, 1, 1);
  expect(third.inputs).toEqual([]);
  work(third, 2, 2);
  expect(third.inputs).toEqual([{ id: INTERNAL, text: expect.stringMatching(/before any more tools/) }]);
  third.opts.on.reminded?.(true);
  const last = await stopAndResume();
  work(last, 1, 20);
  expect(last.inputs).toEqual([]);
  await finishIdle(last);
  expect(messages().map(x => x.text)).toEqual(["initial-request"]);
  send("next-request");
  expect((await turn(4)).opts.prompt).toContain("Last round you did 30 steps");
});

it.each([true, false])("继续时保留上次提醒的确认状态 %s，未确认也不主动唤醒", async confirmed => {
  const first = await begin();
  work(first, 1, 5);
  first.opts.on.reminded?.(confirmed);
  const next = await stopAndResume();
  work(next, 1, 4);
  expect(next.inputs).toEqual([]);
  await finishIdle(next);
  send("next-request");
  expect((await turn(2)).opts.prompt.includes("Last round you did 9 steps")).toBe(!confirmed);
});

it.each(["单独", "切回分工", "审批", "等待答复", "插话未确认"])("停止时处于%s，继续不恢复提醒", async scenario => {
  const t = await begin();
  work(t, 1, 4);
  if (scenario === "审批") {
    void t.opts.on.ask({ kind: "run", title: "ls" });
    await vi.waitFor(()=>expect(pool.asks).toHaveLength(1));
  } else if (scenario === "等待答复") {
    await t.opts.on.call("ask_user", { question: "which?" });
    expect(pool.asks).toHaveLength(1);
  } else if (scenario === "插话未确认") {
    send("additional-request");
    work(t, 5, 5);
  } else {
    pool.plan({ talk, mode: "solo" });
    if (scenario === "切回分工") pool.plan({ talk, mode: "split" });
  }
  const next = await stopAndResume();
  work(next, 1, 20);
  expect(next.inputs).toEqual([]);
  await finishIdle(next);
});

it("自动重连不恢复提醒，之后手动继续也不继承旧计数", async () => {
  const first = await begin();
  work(first, 1, 4);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    first.finish({ ok: false, why: "net" });
    await drain();
    expect(pool.store.talks.get(talk)!.talk.pause?.why).toBe("net");
    await vi.advanceTimersByTimeAsync(5000);
  } finally { vi.useRealTimers(); }
  const retry = await turn(1);
  work(retry, 1, 20);
  expect(retry.inputs).toEqual([]);
  const next = await stopAndResume();
  work(next, 1, 20);
  expect(next.inputs).toEqual([]);
  await finishIdle(next);
});
