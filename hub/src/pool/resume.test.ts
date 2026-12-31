import "./fixture-disk";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Lane, Member } from "../../../product/contract";
import type { RunEnd, RunOpts } from "../engine/types";
import { Pool, type Members } from "./pool";

const members = ["claude", "codex", "gemini"].map((id): Member => ({
  id, name: id, kind: "sub", base: id, harness: id as Member["harness"], state: "ready", models: [{ id, name: id }],
}));
const accounts: Members = {
  members: () => members, left: () => null, spent() {}, check: async () => {},
  launch: async () => ({ harness: "claude", bin: "/bin/false", env: {}, close() {} }) as never,
};
const lane: Lane = { id: "build", name: "实现", hint: "实现", how: "auto", team: [{ who: "codex" }], spare: [{ who: "gemini" }] };
interface Turn { o: RunOpts; live: boolean; finish(e?: RunEnd): void }
let dir: string, pool: Pool, id: string, turns: Turn[];
const drain = () => new Promise<void>(r => setImmediate(r));
const workers = () => turns.filter(x => x.live && x.o.name !== "claude");
const saved = () => pool.store.talks.get(id)!;
const jobs = () => saved().talk.jobs;
function make() {
  turns = [];
  pool = new Pool({
    dir, env: { HOME: dir, SHARK_HOME: dir }, accounts, command: async () => "", push() {}, tick: 1000,
    start(o) {
      let end!: (e: RunEnd) => void;
      const done = new Promise<RunEnd>(r => end = r);
      const turn = { o, live: true, finish(e = { ok: true } as RunEnd) { this.live = false; end(e); } };
      turns.push(turn);
      o.on.session(o.session ?? "session-" + turns.length);
      return { done, say: () => false, stop: () => turn.finish({ ok: false, stopped: true, why: "you" }) };
    },
  });
  pool.setLanes([lane]);
}
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "resume-")));
  fs.mkdirSync(path.join(dir, "work"), {recursive:true});
  make();
});
afterEach(async () => {
  pool.shut(false);
  await drain();
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
});
async function open(n: number) {
  const project = pool.store.base.projects[0]?.id ?? pool.addProject({ path: path.join(dir, "work"), boss: "claude", name: "P" }).id;
  id = pool.send({ project, to: "new", mode: "split", boss: "claude", model: "claude", effort: "medium", perm: "ask", text: "start" }).talk;
  await drain();
  const lead = turns.at(-1)!;
  for (let i = 0; i < n; i += 6)
    await lead.o.on.call("dispatch", { jobs: Array.from({ length: Math.min(6, n-i) }, (_, j) =>
      ({ lane: "build", title: "T" + (i+j), task: "task " + (i+j), writes: ["f" + (i+j) + "-" + id] })) });
  await drain();
  expect(jobs().length).toBe(n);
  return lead;
}
async function restart(quit = false) {
  pool.shut(quit);
  await drain();
  make();
  pool.carryOn();
  await drain();
}
async function resume() { pool.resume(id); await drain(); }
async function stop() { pool.stop(id); await drain(); }
const fail = (error = "broken") => workers().forEach(w => w.finish({ ok:false, why:"error", error }));
async function failAll() {
  for (let i = 0; i < 6 && workers().length; i++) { fail(); await drain(); }
}
async function pick(index: number) {
  const a = pool.asks[0]!;
  pool.answer({ id: a.id, do: "choose", picks: [a.options![index]!.title] });
  await drain();
}

it("1 事故：86 份历史中断和 3 份刚断的只接 3 份", async () => {
  await open(3);
  const first = jobs()[0]!;
  jobs().unshift(...Array.from({ length:86 }, (_, i) => ({
    ...first, id:"old"+i, from:1, to:2, state:"done" as const, cut:i<69 ? "lead" as const : "quit" as const,
  })));
  saved().back.falls = 3;
  await restart();
  await resume();
  expect(workers().length).toBe(3);
  expect(jobs().filter(j => j.cut).length).toBe(86);
  expect(pool.asks.length).toBe(0);
});
it("1 同轮总控和用户单停均排除，反复整段停止、退出仍接原批", async () => {
  const lead = await open(4);
  await lead.o.on.call("stop_job", { job:"1" });
  pool.stopJob(id, jobs()[1]!.id);
  await stop();
  for (let i=0; i<2; i++) {
    await resume();
    expect(workers().length).toBe(2);
    expect(workers()[0]!.o.prompt).toContain("You may change only: f2-");
    expect(jobs().slice(0,2).map(j=>j.cut)).toEqual(["lead","you"]);
    await stop();
    await restart();
  }
});
it("2 退出后 10 份最多跑 6 份，结束一份补一份", async () => {
  await open(10);
  await restart(true);
  await resume();
  expect(workers().length).toBe(6);
  const before = turns.length;
  workers()[0]!.finish();
  await drain();
  expect(turns.length).toBe(before+1);
  expect(workers().length).toBe(6);
});
it("2 两段自动恢复合计最多 8 份", async () => {
  await open(7); await open(7);
  await restart();
  expect(workers().length).toBe(8);
  workers()[0]!.finish();
  await drain();
  expect(workers().length).toBe(8);
});
it("3 同一会话串行，其他会话先做", async () => {
  await open(3); await stop();
  jobs()[1]!.ses = jobs()[0]!.ses;
  await resume();
  expect(workers().length).toBe(2);
  const first = workers()[0]!;
  first.finish();
  await drain();
  expect(workers().at(-1)!.o.session).toBe(first.o.session);
});
it("3 写入占用隔五秒重试，半分钟后才问", async () => {
  vi.useFakeTimers({toFake:["Date","setTimeout","clearTimeout"]});
  await open(1);
  for (let i=0; i<6; i++) {
    fail("thread abc already has an active writer"); await drain();
    expect(pool.asks.length).toBe(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(workers().length).toBe(1);
  }
  fail("thread abc already has an active writer"); await drain();
  expect(pool.asks[0]?.why).toContain("会话");
});
it("4 文件夹消失直接交回", async () => {
  await open(1); await stop();
  jobs()[0]!.dir = path.join(dir, "missing");
  await resume();
  expect(workers().length).toBe(0);
  expect(pool.asks.length).toBe(0);
  expect(jobs()[0]!.result).toContain("文件夹");
  expect(saved().back.inbox).toContain(jobs()[0]!.id);
});
it("5 29 份失败合并，继续限流，重启仍一张，全部交回", async () => {
  await open(29);
  await failAll();
  expect(jobs().filter(j=>j.blocked).length).toBe(29);
  expect(pool.asks.length).toBe(1);
  expect(pool.asks[0]?.title).toContain("29");
  expect(pool.asks[0]?.why?.match(/broken/g)?.length).toBe(1);
  expect(pool.asks[0]?.options?.length).toBe(3);
  await pick(0);
  expect(workers().length).toBe(6);
  await failAll();
  await restart();
  expect(pool.asks.length).toBe(1);
  await pick(2);
  expect(jobs().filter(j=>j.state==="done").length).toBe(29);
  expect(saved().back.inbox.length).toBe(29);
  expect(pool.asks.length).toBe(0);
});
it("5 单停从卡里去掉，停止对话清空", async () => {
  await open(3); await failAll();
  expect(jobs().every(j => j.state === "wait")).toBe(true);
  pool.stopJob(id, jobs()[0]!.id); await drain();
  expect(pool.asks.length).toBe(1);
  expect(pool.asks[0]?.why).not.toContain("T0");
  await stop();
  expect(pool.asks.length).toBe(0);
  await resume();
  expect(workers().length).toBe(2);
});
it("2/5 同一成员额度一张卡，醒来仍排队", async () => {
  vi.useFakeTimers({toFake:["Date","setInterval","clearInterval"]});
  await open(10);
  for(let i=0;i<2;i++) {
    workers().forEach(x=>x.finish({ok:false,why:"quota"}));
    await drain();
  }
  expect(jobs().filter(j=>j.hold).length).toBe(10);
  expect(pool.asks.length).toBe(1);
  vi.setSystemTime(Date.now()+1800000);
  await vi.advanceTimersByTimeAsync(1000);
  expect(workers().length).toBe(6);
  expect(pool.asks.length).toBe(0);
});
it.each(["交回","总控","稳定"])("6 三次重启后有进展重新计数 %s", async mode => {
  vi.useFakeTimers({toFake:["Date","setTimeout","clearTimeout"]});
  await open(2);
  for(let i=0;i<3;i++) await restart();
  if(mode==="交回") workers()[0]!.finish();
  if(mode==="总控") turns.find(x=>x.o.name==="claude")!.finish();
  if(mode==="稳定") await vi.advanceTimersByTimeAsync(600000);
  await drain();
  await restart();
  expect(saved().back.falls).toBe(1);
  expect(workers().length).toBe(mode==="交回"?1:2);
});
it("7 旧版只接最后一轮未交回的 you/quit", async () => {
  await open(4); await stop();
  const b = saved().back;
  delete b.interrupted;
  jobs()[0]!.from = 1;
  jobs()[1]!.cut = "quit";
  b.quiet = [jobs()[0]!.id,jobs()[2]!.id];
  b.inbox = [jobs()[1]!.id];
  await resume();
  expect(jobs().map(j=>j.state)).toEqual(["done","work","work","done"]);
});
it("7 旧版误开静默合并说明，不再启动", async () => {
  await open(3);
  delete saved().back.interrupted;
  for(const job of jobs().slice(0,2)) { job.from=1; job.files=["old.ts"]; }
  await restart();
  expect(workers().length).toBe(1);
  expect(pool.asks.length).toBe(0);
  expect(saved().back.inbox.length).toBe(0);
  expect(turns.find(x=>x.o.name==="claude")!.o.prompt).toContain("old.ts");
});

it("5 分组后最多六行，不同候补不允许批量改派", async () => {
  const lead = await open(9);
  lead.finish();
  jobs()[0]!.lane = "other";
  for (let i = 0; i < 2; i++) {
    for (const w of workers()) w.finish({ ok: false, why: "error", error: "cause-" + turns.indexOf(w) });
    await drain();
  }
  const a = pool.asks[0]!;
  expect(a.jobs?.length).toBe(9);
  expect(a.why?.split("\n").length).toBe(6);
  expect(a.why).toContain("还有 4 份任务");
  expect(a.options?.map(x => x.title)).toEqual(["全部由原成员继续", "全部交回总控处理"]);
  await resume();
  expect(workers().length).toBe(6);
  expect(pool.asks.length).toBe(0);
});

it("5 批量改派只认卡上的候补", async () => {
  await open(3);
  await failAll();
  const old = pool.asks[0]!;
  expect(old.options?.[1]?.title).toBe("全部改派给 gemini");
  pool.setLanes([{ ...lane, spare: [{ who: "claude" }] }]);
  expect(pool.asks[0]?.id).toBe(old.id);
  pool.plan({ talk: id, lanes:null });
  expect(pool.asks[0]?.id).not.toBe(old.id);
  expect(pool.asks[0]?.options?.[1]?.title).toBe("全部改派给 claude");
  expect(() => pool.answer({ id: old.id, do: "choose", picks: [old.options![1].title] })).toThrow(/过期/);
  await drain();
  expect(jobs().every(j => j.blocked && j.who === "codex")).toBe(true);
  expect(pool.asks).toHaveLength(1);
  await pick(2);
  expect(jobs().every(j => j.state === "done" && j.who === "codex")).toBe(true);
});

it("3 等旧进程退出时停止，定时器不再启动", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  await open(1);
  fail("thread abc already has an active writer");
  await drain();
  await stop();
  await vi.advanceTimersByTimeAsync(6000);
  expect(turns.length).toBe(2);
  expect(jobs()[0]!.cut).toBe("you");
});

it("1/7 手动恢复后跨回合再次闪退仍认原名单", async () => {
  await open(2);
  await stop();
  await resume();
  await restart();
  expect(workers().length).toBe(2);
  expect(saved().back.interrupted?.length).toBe(2);
});

it.each([1,2])("升级：旧版连续停止再接着做 %i 次仍自动恢复原任务", async n => {
  await open(1);
  for (let i=0; i<n; i++) { await stop(); await resume(); }
  delete saved().back.interrupted;
  pool.store.commit(saved());
  await restart();
  expect(workers()).toHaveLength(1);
  expect(jobs()[0]?.cut).toBeUndefined();
  expect(turns.some(x => x.o.prompt.includes("Do not redo them"))).toBe(false);
});
it("升级：旧版手动续做按最近一次发话，缺标记退到倒数第二轮", async () => {
  await open(2); await stop(); await resume(); await stop();
  const s = saved();
  delete s.back.interrupted;
  s.talk.marks = [];
  s.talk.rounds = [{from:10},{from:20},{from:30}];
  jobs()[0]!.from = 15;
  jobs()[1]!.from = 25;
  s.back.inbox = jobs().map(j=>j.id);
  await resume();
  expect(jobs().map(j=>j.state)).toEqual(["done","work"]);
});
it.each([true,false])("升级：名单已存在或缺少可靠分界都保留运行中的活，名单 %s", async listed => {
  await open(1);
  jobs()[0]!.from = 1;
  if (listed) saved().back.interrupted = [];
  else { delete saved().back.interrupted; saved().talk.marks = []; }
  pool.store.commit(saved());
  await restart();
  expect(workers()).toHaveLength(1);
});
it("升级：旧版两天前已交回的运行和待选择任务静默结束，总控自动接上", async () => {
  await open(3);
  workers()[0]!.finish({ok:false,why:"error",error:"broken"});
  await drain();
  expect(jobs().some(j=>j.blocked)).toBe(true);
  delete saved().back.interrupted;
  for (const j of jobs()) j.from -= 2 * 86400000;
  pool.store.commit(saved());
  await restart();
  expect(jobs().every(j=>j.state==="done" && !j.blocked && !j.hold)).toBe(true);
  expect(pool.asks).toHaveLength(0);
  expect(workers()).toHaveLength(0);
  expect(turns.map(x=>x.o.name)).toEqual(["claude"]);
});
it("升级：一段恢复回调出错不挡住其他段和排队任务", async () => {
  await open(1);
  pool.shut(false); await drain(); make();
  const ctx = pool["ctx"], log = vi.spyOn(ctx.o,"log");
  ctx.parked!.unshift(() => { throw new Error("private"); });
  pool.carryOn(); await drain();
  expect(ctx.parked).toBeUndefined();
  expect(workers()).toHaveLength(1);
  expect(log.mock.calls).toHaveLength(1);
  expect(log.mock.calls[0]![0]).not.toContain("private");
});
it("合并卡：29 份两种原因，每行三个名字并限制原因长度", async () => {
  await open(29);
  let i = 0;
  while (workers().length) {
    for (const w of workers()) w.finish({ok:false,why:"error",error:++i<=15?"原因".repeat(100):"broken"});
    await drain();
  }
  const lines = pool.asks[0]!.why!.split("\n");
  expect(lines).toHaveLength(2);
  expect(lines[0]).toMatch(/^T0、T1、T2等 15 份：/);
  expect(lines[1]).toMatch(/^T15、T16、T17等 14 份：broken$/);
  expect(lines[0]!.split("：")[1]!.length).toBeLessThanOrEqual(81);
});
it("合并卡：回答只记在总控，不挂到首份", async () => {
  await open(2); await failAll(); await pick(2);
  const mark = saved().talk.marks.findLast(m=>m.kind==="ask")!;
  expect(mark.job).toBeUndefined();
  expect(mark.who).toBe(saved().talk.boss);
  expect(pool.store.thread(id).some(i=>i.t==="picked")).toBe(true);
});
it("合并卡：旧手机概览也把每份列为待确认", async () => {
  await open(2); await failAll();
  const {phoneBoard} = await import("./board");
  const board = phoneBoard({talks:[saved().talk], projects:pool.store.base.projects, asks:pool.asks, thread:()=>[], member:id=>members.find(m=>m.id===id), now:Date.now()});
  expect(board[0]!.jobs.map(j=>j.state)).toEqual(["ask","ask"]);
});
