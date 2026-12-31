import "./fixture-disk";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Member } from "../../../product/contract";
import type { RunEnd, RunOpts } from "../engine/types";
import { Pool } from "./pool";

const members: Member[] = (["claude", "gemini", "opencode", "codex"] as const).map(id => ({
  id, name: id, base: id, harness: id, kind: "sub", state: "ready",
  models: [{ id, name: id }, { id: "small", name: "small", ctx: 64000 }],
}));
let pool: Pool, dir: string, work: string, project: string, talk: string;
const turns: { opts: RunOpts; finish(): void }[] = [];
const current = () => pool.store.talks.get(talk)!.talk;
async function sync(who: string) {
  pool.sync(who);
  await vi.waitFor(() => expect(pool.syncs().find(x => x.who === who)?.state).toBe("ok"), { interval: 10 });
}
async function send(model = "claude") {
  const i = turns.length;
  talk = pool.send({
    project, talk: talk || undefined, to: talk ? "same" : "new", mode: "split",
    boss: "claude", model, effort: "medium", perm: "ask", text: "test",
  }).talk;
  await vi.waitFor(() => expect(turns[i]).toBeDefined(), { interval: 5 });
  return turns[i]!.opts;
}
async function finish() {
  turns.at(-1)!.finish();
  await vi.waitFor(() => expect(current().state).toBe("done"), { interval: 5 });
}

function open() {
  const env = { HOME: dir, SHARK_HOME: dir, SHARK_OPENCODE_DB: path.join(dir, "opencode.db") };
  return new Pool({
    dir, env, command: async () => "", push() {},
    accounts: {
      members: () => members, left: () => 90, spent() {}, check: async () => undefined,
      launch: async () => ({ harness: "claude", bin: "fixture", env, close() {} }),
    },
    start(opts) {
      let end!: (e: RunEnd) => void;
      const done = new Promise<RunEnd>(resolve => end = resolve);
      turns.push({ opts, finish() { opts.on.text("ok"); end({ ok: true }); } });
      opts.on.session(opts.session ?? "fixture-" + turns.length);
      return { done, say: () => false, stop: () => end({ ok: false, stopped: true, why: "you" }) };
    },
  });
}
async function restart() {
  pool.shut(false);
  await new Promise(resolve => setImmediate(resolve));
  pool = open();
}
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "context-budget-")));
  work = path.join(dir, "work");
  fs.mkdirSync(work);
  turns.length = 0;
  talk = "";
  pool = open();
  pool.setLanes([{ id: "build", name: "实现", hint: "", how: "auto", team: [{ who: "gemini" }], spare: [] }]);
  project = pool.addProject({ path: work, name: "test", boss: "claude" }).id;
});
afterEach(async () => {
  pool.shut(false);
  await new Promise(resolve => setImmediate(resolve));
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

it("用量和上限独立，压缩后回落，同模型跨轮保留实测窗口，换模型重置", async () => {
  const { on } = await send();
  on.context(225000, 258400);
  on.tokens({ in: 999999, read: 500000, out: 2000, write: 0 });
  expect(current()).toMatchObject({ used: 225000, cap: 258400 });
  on.context(-1, 1000000);
  for (const n of [NaN, Infinity, -1, 0, 3.5, 2 ** 53]) on.context(n, n);
  expect(current()).toMatchObject({ used: 225000, cap: 1000000 });
  on.compact?.(225000);
  on.context(1200);
  expect(current()).toMatchObject({ used: 1200, cap: 1000000 });
  on.context(1000000);
  await finish();
  const next = await send();
  expect(next.session).toBe("fixture-1");
  expect(current()).toMatchObject({ used: 1000000, cap: 1000000 });
  await finish();
  await send("small");
  expect(current().cap).toBe(64000);
  await finish();
  await send("small");
  expect(current().cap).toBe(64000);
});

it("流式读数在回合结束前异步落盘，重启和续轮保留同模型的实测值", async () => {
  const { on } = await send();
  on.context(210000);
  on.context(-1, 258400);
  on.context(210001);
  const measured = { cap: 258400, used: 210001 };
  await vi.waitFor(() => {
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "talks", talk + ".json"), "utf8"));
    expect(saved.talk).toMatchObject(measured);
  });
  await finish();
  await restart();
  expect(current()).toMatchObject(measured);
  expect((await send()).session).toBe("fixture-1");
  expect(current()).toMatchObject(measured);
});

it("手动换模型后重启先取新目录，实测后再重启不受旧会话模型干扰", async () => {
  (await send()).on.context(18000, 258400);
  await finish();
  pool.plan({ talk, model: "small" });
  await restart();
  expect(current()).toMatchObject({ model: "small", cap: 64000 });
  (await send("small")).on.context(-1, 200000);
  await finish();
  await restart();
  expect(current()).toMatchObject({ model: "small", cap: 200000 });
});

it("旧记录的占位值和异常窗口改用目录，缺少目录时回到默认值", async () => {
  await send("small");
  await finish();
  delete current().leads;
  for (const cap of [undefined, 0, -1, 0.5, 2 ** 53, 200000]) {
    const saved = pool.store.talks.get(talk)!;
    Object.assign(saved.talk, { cap });
    pool.store.saveTalk(saved);
    await restart();
    expect(current().cap).toBe(64000);
  }
  pool.plan({ talk, model: "claude" });
  await restart();
  expect(current().cap).toBe(200000);
});

it("旧记录没有上轮模型名时不推断换过模型", async () => {
  (await send("small")).on.context(1000, 96000);
  await finish();
  const s = pool.store.talks.get(talk)!;
  delete s.talk.leads;
  s.back.boss!.model = "";
  pool.store.saveTalk(s);
  await restart();
  expect(current().cap).toBe(96000);
});

it("逐 token 更新只合并保存，最后一个读数仍生效", async () => {
  const { on } = await send();
  const save = vi.spyOn(pool.store, "saveTalk");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    for (let i = 1; i <= 500; i++) on.context(i, 258400);
    expect(save).toHaveBeenCalledTimes(1);
    expect(current().used).toBe(500);
    vi.advanceTimersByTime(500);
    expect(save).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
  await finish();
  expect(current().used).toBe(500);
});

it("子任务上报窗口不影响主对话，也不改变 85% 满载线", async () => {
  const { on } = await send();
  on.context(1200, 258400);
  await on.call("dispatch", { jobs: [{ lane: "build", title: "check", task: "check", writes: [] }] });
  await vi.waitFor(() => expect(turns[1]).toBeDefined(), { interval: 5 });
  const worker = turns[1]!.opts.on;
  worker.context(169999, 64000);
  worker.context(-1, 1000000);
  const ses = current().ses[0]!;
  expect(ses).toMatchObject({ used: 169999, cap: 170000 });
  expect(ses.full).toBeFalsy();
  worker.context(170000, 1000000);
  expect(ses.full).toBe(true);
  expect(current()).toMatchObject({ used: 1200, cap: 258400 });
});

it("接入外部会话只取最后一次请求输入，超过默认窗口仍保留，花费另计", async () => {
  const root = path.join(dir, ".claude/projects/work");
  fs.mkdirSync(root, { recursive: true });
  const rows = [800000, 230000].map(input => ({
    type: "assistant", timestamp: Date.now(), message: {
      id: String(input), content: "ok", stop_reason: "end_turn",
      usage: { input_tokens: input, cache_read_input_tokens: 3000, cache_creation_input_tokens: 500, output_tokens: 100 },
    },
  }));
  const file = path.join(root, "usage.jsonl");
  fs.writeFileSync(file, [{ type: "user", cwd: work, message: { content: "test" } }, ...rows]
    .map(row => JSON.stringify(row)).join("\n") + "\n");
  talk = (await pool.adopt({ project, who: "claude", id: "usage" })).talk;
  expect(current()).toMatchObject({ used: 233500, cap: 200000, tokens: { claude: { in: 1030000, out: 200 } } });
  // 同一请求跨游标改为只有输出，账本要冲销旧版，上下文保留最后一次有效输入。
  fs.appendFileSync(file, JSON.stringify({ type: "assistant", timestamp: Date.now(), message: {
    id: "230000", content: "ok", stop_reason: "end_turn", usage: { output_tokens: 1 },
  } }) + "\n");
  await sync("claude");
  expect(current().tokens.claude).toEqual({ in: 800000, read: 3000, write: 500, out: 101 });
  expect(current().used).toBe(233500);
});

it("Codex 累计分类修正含负数时，即使合计为正也只能调账", async () => {
  const root = path.join(dir, ".codex/sessions"), file = path.join(root, "rollout-c.jsonl");
  fs.mkdirSync(root, { recursive: true });
  const at = Date.now() - 300000;
  const event = (input: number, cached: number, last?: number) => JSON.stringify({
    type: "event_msg", timestamp: at, payload: { type: "token_count", info: {
      total_token_usage: { total_tokens: input, input_tokens: input, cached_input_tokens: cached },
      last_token_usage: last && { input_tokens: last },
    } },
  }) + "\n";
  const header = [
    { type: "session_meta", payload: { id: "c", cwd: work } },
    { type: "event_msg", payload: { type: "user_message", message: "test" } },
  ];
  fs.writeFileSync(file, header.map(row => JSON.stringify(row)).join("\n") + "\n" + event(100, 0, 100));
  fs.utimesSync(file, new Date(at), new Date(at));
  talk = (await pool.adopt({ project, who: "codex", id: "c" })).talk;
  expect(current().used).toBe(100);
  fs.appendFileSync(file, event(125, 75));
  await sync("codex");
  expect(current().tokens.codex).toMatchObject({ in: 50, read: 75 });
  expect(current().used).toBe(100);
});

it("OpenCode 的会话总额和后续差额都只记账，重复同步不重复收取", async () => {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
  const db = new DatabaseSync(path.join(dir, "opencode.db"));
  try {
    db.exec(`CREATE TABLE session_v2(id,directory,parent_id,title,model,time_updated,
      tokens_input,tokens_cache_read,tokens_cache_write,tokens_output,tokens_reasoning);
      CREATE TABLE session_message(id,session_id,type,seq,time_created,data);
      CREATE TABLE session_part(message_id,type,ordinal,data);`);
    const at = Date.now() - 300000;
    db.prepare("INSERT INTO session_v2 VALUES ('o1',?,NULL,'test','',?,300000,10,20,100,5)").run(work, at);
    db.prepare("INSERT INTO session_message VALUES ('m1','o1','user',1,?,?)").run(at, JSON.stringify({ text: "test" }));
    talk = (await pool.adopt({ project, who: "opencode", id: "o1" })).talk;
    expect(current()).toMatchObject({ used: 0, tokens: { opencode: { in: 300000, out: 105 } } });
    db.exec("UPDATE session_v2 SET tokens_input=305000,time_updated=time_updated+1000");
    await sync("opencode");
    await sync("opencode");
    expect(current().tokens.opencode).toEqual({ in: 305000, read: 10, write: 20, out: 105 });
    expect(current().used).toBe(0);
  } finally { db.close(); }
});
