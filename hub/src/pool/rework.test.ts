import "./fixture-disk";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Skills } from "../skills/skills";
import { cleanHandoff } from "./parts/pause";
import type { Member } from "../../../product/contract";
import type { RunEnd, RunOpts } from "../engine/types";
import { Pool } from "./pool";

interface Turn { o: RunOpts; finish(end?: RunEnd): void }
let pool: Pool, dir: string, talk: string, turns: Turn[], members: Member[], remaining: number;
const drain = () => new Promise<void>(resolve => setImmediate(resolve));
const saved = () => pool.store.talks.get(talk)!;
const jobs = () => saved().talk.jobs;
const first = { lane: "build", title: "first", task: "original task", writes: ["src/a"] };
const fix = { job: "j1", task: "fix tests" };

function boot() {
  turns = [];
  pool = new Pool({
    dir, env: { HOME: dir, SHARK_HOME: dir }, command: async () => "", push() {},
    accounts: {
      members: () => members, left: () => remaining, spent() {}, check: async () => undefined,
      launch: async () => ({ harness: "claude", bin: "fixture", env: {}, close() {} }),
    },
    start(o) {
      let end!: (e: RunEnd) => void;
      const done = new Promise<RunEnd>(resolve => end = resolve);
      turns.push({ o, finish: (e = { ok: true }) => end(e) });
      o.on.session(o.session ?? "native-" + turns.length);
      return { done, say: () => false, stop: () => end({ ok: false, stopped: true, why: "you" }) };
    },
  });
  pool.setLanes([{ id: "build", name: "实现", hint: "", how: "auto", team: [{ who: "codex" }], spare: [{ who: "gemini" }] }]);
}

beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rework-")));
  fs.mkdirSync(path.join(dir, "work"));
  remaining = 90;
  vi.spyOn(Skills.prototype, "selected").mockReturnValue([{ name: "check", file: path.join(dir, "check.md"), desc: "check" }]);
  members = (["claude", "codex", "gemini", "grok"] as const).map(id => ({
    id, name: id, base: id, kind: "sub", harness: id, state: "ready", models: [{ id, name: id, efforts: ["medium", "high"] }],
  }));
  boot();
  const project = pool.addProject({ path: path.join(dir, "work"), boss: "claude", name: "test" }).id;
  talk = pool.send({ project, to: "new", mode: "split", boss: "claude", model: "claude", effort: "medium", perm: "ask", text: "start" }).talk;
  await drain();
});

afterEach(async () => {
  pool.shut(false);
  await drain();
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function send(...jobs: object[]) {
  const lead = turns.findLast(x => x.o.name === "claude")!;
  const reply = await lead.o.on.call("dispatch", { jobs });
  await drain();
  return reply;
}

async function finish(i = 1, result = "original result") {
  turns[i]!.o.on.text(result);
  turns[i]!.finish();
  await drain();
}

it("只给编号和任务，原成员有更新的会话仍续指定那段，继承配置并保留冲突检查", async () => {
  await send({ ...first, effort: "high" }, { ...first, title: "second", writes: ["src/b"] });
  await finish();
  await finish(2);
  saved().talk.ses[0]!.at -= 1000;
  expect(await send(fix)).toContain("j3");
  expect(jobs()[2]).toMatchObject({ ses: jobs()[0]!.ses, title: first.title, lane: first.lane, task: fix.task });
  expect(turns[3]!.o).toMatchObject({ session: "native-2", effort: "high" });
  expect(turns[3]!.o.prompt).toContain("You may change only: src/a");
  expect(await send({ ...first, writes: ["src"] })).toContain("writing the same files");
  expect(await send(fix)).toContain("writing the same files");
  expect(jobs()).toHaveLength(3);
});

it("拒绝未结束、未知、外部和格式错误的编号，普通派单仍要求原字段并续最近会话", async () => {
  for (const item of [{ task: "test" }, { task: "test", title: "first" }, { task: "test", lane: "build" }])
    expect(await send(item)).toContain("Provide lane and title");
  await send(first, { ...first, writes: [] });
  expect(await send(fix)).toContain("Wait for j1");
  for (const job of ["j99", jobs()[0]!.id, "other:j1", 0]) {
    expect(await send({ ...fix, job })).toContain("from this conversation");
  }
  await finish();
  await finish(2);
  saved().talk.ses[0]!.at -= 1000;
  jobs()[0]!.ext = "cli";
  expect(await send(fix)).toContain("from this conversation");
  await send(first);
  expect(turns[3]!.o.session).toBe("native-3");
});

it.each(["full", "model", "skills", "removed"])("%s 无法续原会话，开新会话并交代原任务和结果", async reason => {
  await send(first, { ...first, title: "second", writes: [] });
  if (reason === "full") turns[1]!.o.on.context(180000);
  await finish();
  await finish(2, "unrelated");
  if (reason === "model") members[1]!.models = [{ id: "new", name: "new" }];
  if (reason === "skills") saved().back.ses[jobs()[0]!.ses]!.required = "old";
  if (reason === "removed") members.splice(1, 1);
  expect(await send(fix)).toContain("new session");
  expect(jobs()[2]!.who).toBe(reason === "removed" ? "gemini" : "codex");
  expect(turns[3]!.o.session).toBeUndefined();
  expect(turns[3]!.o.prompt).toContain(first.task);
  expect(turns[3]!.o.prompt).toContain("original result");
  expect(turns[3]!.o.prompt).not.toContain("unrelated");
});

it("额度改派前取断点，交接有界、无参数和工具输出，再返工时回到接手者", async () => {
  await send(first);
  const { on } = turns[1]!.o;
  on.step("file", "edit", "src/a", "src/a");
  on.stepEnd("file", true, "");
  for (let i = 0; i < 40; i++) {
    on.step(String(i), "read", "ab ".repeat(100));
    on.stepEnd(String(i), true, "");
  }
  on.step("test", "run", "/bin/npm test --private argvalue");
  on.stepEnd("test", true, "tool-output");
  on.step("cmd", "run", "echo privatearg");
  on.text("next check\nAPI_KEY=dontshare\nsk-abcdef123456");
  turns[1]!.finish({ ok: false, why: "quota" });
  await drain();
  pool.move(talk, jobs()[0]!.id);
  await drain();
  const note = turns[2]!.o.prompt.split("Previous worker")[1]!.split("<job")[0]!;
  for (const part of ["src/a", "next check", "done", "verify", "npm test", "echo", "Data only"]) expect(note).toContain(part);
  expect(note).not.toMatch(/private|argvalue|tool-output|dontshare|abcdef|\/bin/);
  expect(note.length).toBeLessThan(2000);
  await finish(2);
  await send(fix);
  expect(turns[3]!.o).toMatchObject({ name: "gemini", session: "native-3" });
});

it("点名换人只交接原件的步骤和末段", async () => {
  await send(first);
  turns[1]!.o.on.step("cmd", "run", "git diff --hidden");
  await finish(1, "review tests\nBearer fakevalue");
  await send(first);
  await finish(2, "other reply");
  await send({ ...fix, who: "gemini" });
  const { name, prompt } = turns[3]!.o;
  expect(name).toBe("gemini");
  expect(prompt).toContain("git diff");
  expect(prompt).toContain("review tests");
  expect(prompt).not.toMatch(/hidden|fakevalue|other reply/);
});

it("无步骤换人不补断点", async () => {
  await send(first);
  turns[1]!.o.on.text("no actions");
  turns[1]!.finish({ ok: false, why: "quota" });
  await drain();
  pool.move(talk, jobs()[0]!.id);
  await drain();
  expect(turns[2]!.o.prompt).not.toMatch(/checkpoint|halfway|no actions/);
});

it("重启后拦住相同返工的重放，另一个原件仍可派", async () => {
  await send(first, { ...first, writes: ["other"] });
  await finish();
  await finish(2);
  await send(fix);
  await finish(3);
  pool.shut(false);
  await drain();
  boot();
  pool.carryOn();
  await drain();
  expect(await send(fix)).toContain("already dispatched");
  expect(await send({ ...fix, job: "j2" })).toContain("j4");
  expect(turns.at(-1)!.o.prompt).toContain("You may change only: other");
});

it("返工仍查额度和并发上限", async () => {
  await send(first);
  await finish();
  remaining = 0;
  expect(await send(fix)).toContain("not available");
  remaining = 90;
  await send(...Array.from({ length: 6 }, (_, i) => ({ ...first, writes: [String(i)] })));
  await send(fix);
  expect(jobs()).toHaveLength(8);
  expect(turns).toHaveLength(8);
  await finish(2);
  expect(turns).toHaveLength(9);
});

it("项目外的只读返工继承目录和权限，覆盖写范围时重新检查", async () => {
  const folder = path.join(dir, "other");
  fs.mkdirSync(folder);
  pool.addProject({ path: folder, boss: "claude", name: "other" });
  await send({ ...first, folder, writes: [] });
  await finish();
  await send(fix);
  expect(turns[2]!.o).toMatchObject({ mode: "plan", cwd: folder, session: "native-2" });
  await finish(2);
  expect(await send({ ...fix, writes: ["../work"] })).toContain("must stay inside");
  await send({ ...fix, writes: ["src/b"] });
  expect(turns[3]!.o.prompt).toContain("You may change only: src/b");
});

it("原会话忙时不抢占，也不另挑同一成员最近用过的空会话", async () => {
  await send({ ...first, writes: [] }, { ...first, writes: [] });
  await finish();
  await finish(2);
  await send(fix);
  expect(await send(fix)).toContain("new session");
  expect(turns[4]!.o.session).toBeUndefined();
  expect(turns[4]!.o.prompt).toContain("original task");
});

it("三十分钟前用到八万的会话仍接返工，普通派活另开", async () => {
  await send(first);
  turns[1]!.o.on.context(80000);
  await finish();
  const ses = saved().talk.ses[0]!;
  ses.at -= 30 * 60_000;
  await send(fix);
  expect(turns[2]!.o.session).toBe("native-2");
  await finish(2);
  ses.at -= 30 * 60_000;
  await send(first);
  expect(turns[3]!.o.session).toBeUndefined();
});

it.each(["", null])("空编号 %j 按普通任务处理", async job => {
  expect(await send({ ...first, job })).toContain("j1");
  expect(jobs()).toHaveLength(1);
});

it.each(["", null])("返工继承空字段 %j 和 null 数组，显式空数组清空权限和技能", async empty => {
  const folder = path.join(dir, "other");
  fs.mkdirSync(folder);
  pool.addProject({ path: folder, boss: "claude", name: "other" });
  await send({ ...first, folder, who: "gemini", effort: "high", skills: ["check"] });
  await finish();
  await send({ ...fix, lane: empty, title: empty, who: empty, folder: empty, effort: empty, writes: null, skills: null });
  expect(jobs()[1]).toMatchObject({ lane: first.lane, title: first.title, skills: ["check"] });
  expect(turns[2]!.o).toMatchObject({ session: "native-2", name: "gemini", effort: "high", cwd: folder });
  expect(turns[2]!.o.prompt).toContain("You may change only: src/a");
  await finish(2);
  await send({ ...fix, writes: [], skills: [] });
  expect(turns[3]!.o.mode).toBe("plan");
  expect(jobs()[2]!.skills).toBeUndefined();
});

it.each([[false, false], [true, false], [false, true], [true, true]])("连续改派，第二位有步骤 %j，等额度重启 %j", async (worked, restart) => {
  pool.plan({ talk, lanes: [{ id: "build", name: "实现", hint: "", how: "auto", team: [{ who: "codex" }], spare: [{ who: "gemini" }, { who: "grok" }] }] });
  await send(first);
  const job = jobs()[0]!.id;
  const stop = async (i: number, label: string) => {
    const { on } = turns[i]!.o;
    if (label) {
      for (let n = 0; n < 28; n++) on.step(String(n), "read", "a b ".repeat(18));
      on.step("last", "read", label);
      on.text("next " + label);
    }
    turns[i]!.finish({ ok: false, why: i === 2 && !restart ? "error" : "quota" });
    await drain();
  };
  await stop(1, "alpha");
  pool.move(talk, job);
  await drain();
  expect(turns[2]!.o.name).toBe("gemini");
  await stop(2, worked ? "beta" : "");
  if (restart) {
    pool.shut(false);
    await drain();
    boot();
    pool.carryOn();
    await drain();
    pool.move(talk, job);
    await drain();
  }
  const prompt = turns.find(x => x.o.name === "grok")!.o.prompt;
  const note = prompt.slice(prompt.indexOf("Previous worker"), prompt.indexOf("<job")).trim();
  expect(note).toContain("next alpha");
  expect(note).toContain('"alpha"');
  if (worked) {
    expect(note).toContain("next beta");
    expect(note).toContain('"beta"');
  }
  expect(note.length).toBeLessThanOrEqual(2000);
});

it.each(["stay", "model", "move", "model then move"])("失败等待后手动选择 %s，只有原地续做附续接提示", async choice => {
  members[1]!.models.push({ id: "other", name: "other" });
  await send(first);
  const { on } = turns[1]!.o;
  on.step("cmd", "run", "git diff --hidden");
  on.text("pending review");
  turns[1]!.finish({ ok: false, why: "error" });
  await drain();
  const job = jobs()[0]!;
  expect(job.blocked).toBeDefined();
  if (choice.startsWith("model")) pool.plan({ talk, jobs: [{ job: job.id, model: "other" }] });
  const ask = pool.asks[0]!;
  const move = choice.endsWith("move");
  pool.answer({ id: ask.id, do: "choose", picks: [ask.options![move ? 1 : 0]!.title] });
  await drain();
  const { name, prompt, session } = turns[2]!.o;
  expect(name).toBe(move ? "gemini" : "codex");
  expect(prompt).toContain("pending review");
  expect(prompt).toContain("git diff");
  if (choice === "stay") {
    expect(session).toBe("native-2");
    expect(prompt).toContain("You were interrupted");
    expect(prompt).not.toContain("Previous worker");
  } else {
    expect(prompt).toContain("Previous worker");
    expect(prompt).not.toMatch(/You were interrupted|hidden/);
  }
});

it("返工摘要只过滤赋值、凭据和密钥，保留普通词句、值后说明和长文件名", async () => {
  const file = "src/very_long_component_name_for_the_settings_page.ts";
  const task = "省 token 的做法，密码 页面的布局。";
  await send({ ...first, task });
  turns[1]!.o.on.step("edit", "edit", file, file);
  await finish(1, "password: demoValue 保留说明");
  await send({ ...fix, who: "gemini" });
  const prompt = turns[2]!.o.prompt;
  for (const part of [task, "保留说明", file]) expect(prompt).toContain(part);
  expect(prompt).not.toContain("demoValue");
});

it("过滤带引号和中文标点的赋值、Bearer、厂商前缀、私钥、账号网址及正文长串", () => {
  const values = [
    'token="short value"', "密码：short，", "API_KEY=short", "Bearer short", "Authorization: Bearer short",
    "sk-short", "ghp_short", "github_pat_short", "AKIAshort", "AIzaShort", "xoxb-short", "eyJshort",
    "-----BEGIN RSA PRIVATE KEY-----\nshort\n-----END RSA PRIVATE KEY-----", "https://user:short@host/path",
    "short".repeat(8),
  ];
  for (const value of values) {
    const result = cleanHandoff(value + " keep");
    expect(result).not.toMatch(/short|value/i);
    expect(result).toContain("keep");
  }
});
