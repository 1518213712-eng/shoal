import "./fixture-disk";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Lane, Member } from "../../../product/contract";
import { INTERNAL, type RunEnd, type RunOpts } from "../engine/types";
import { Pool } from "./pool";
import { dispatchNudge } from "./prompts";
import * as projects from "./parts/projects";

const lane = (who: string): Lane => ({ id: "build", name: "实现", hint: "", how: "auto", team: [{ who }], spare: [] });
const item = { lane: "build", title: "change", task: "edit", writes: ["a"] };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
let pool: Pool, dir: string, work: string, talk: string, lead: RunOpts, finish: (end: RunEnd) => void, remaining: number;
const messages = vi.fn(() => true);
const jobs = () => pool.store.talks.get(talk)!.talk.jobs;
const dispatch = (...jobs: object[]) => lead.on.call("dispatch", { jobs });
function pendingFolder() {
  let release!: (dir: string) => void, fail!: (e: Error) => void;
  const wait = new Promise<string>((resolve, reject) => { release = resolve; fail = reject; });
  vi.mocked(projects.folder).mockImplementationOnce(() => wait);
  return { release: () => release(work), fail: () => fail(Error("unavailable")) };
}

beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dispatch-race-")));
  work = path.join(dir, "work");
  fs.mkdirSync(work);
  messages.mockClear();
  remaining = 90;
  vi.spyOn(projects, "folder");
  const members: Member[] = (["claude", "codex", "gemini"] as const).map(id => ({
    id, name: id, base: id, kind: "sub", harness: id, state: "ready", models: [{ id, name: id }],
  }));
  pool = new Pool({
    dir, env: { HOME: dir, SHARK_HOME: dir }, command: async () => "", push() {},
    accounts: {
      members: () => members, left: () => remaining, spent() {}, check: async () => undefined,
      launch: async () => ({ harness: "claude", bin: "fixture", env: {}, close() {} }),
    },
    start(o) {
      let end!: (e: RunEnd) => void;
      const done = new Promise<RunEnd>(resolve => end = resolve);
      if (o.name === "claude") { lead = o; finish = end; }
      o.on.session(o.name);
      return { done, say: messages, stop: () => end({ ok: false, stopped: true, why: "you" }) };
    },
  });
  pool.setLanes([lane("codex")]);
  const project = pool.addProject({ path: work, boss: "claude", name: "test" }).id;
  talk = pool.send({ project, to: "new", mode: "split", boss: "claude", model: "claude", effort: "medium", perm: "ask", text: "start" }).talk;
  await tick();
});

afterEach(async () => {
  pool.shut(false);
  await tick();
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

it.each(["solo", "split again", "stop", "finished"])("查目录时失去本轮派活权，不落半批任务 %s", async mode => {
  const gate = pendingFolder();
  const reply = dispatch(item, { ...item, folder: work, writes: ["b"] });
  expect(projects.folder).toHaveBeenCalledOnce();
  if (mode === "stop") pool.stop(talk);
  else if (mode === "finished") { finish({ ok: true }); await tick(); }
  else {
    pool.plan({ talk, mode: "solo" });
    if (mode === "split again") pool.plan({ talk, mode: "split" });
  }
  gate.release();
  await expect(reply).rejects.toThrow(/solo|next turn|Stopped/);
  expect(jobs()).toHaveLength(0);
  expect(pool.store.thread(talk).some(x => x.t === "team")).toBe(false);
});

it("查目录后用新分工，并发派活仍要重查写入冲突", async () => {
  const first = pendingFolder(), second = pendingFolder();
  const a = dispatch({ ...item, folder: work }), b = dispatch({ ...item, folder: work });
  pool.plan({ talk, lanes: [lane("gemini")] });
  second.release();
  expect(await b).toContain("gemini");
  first.release();
  expect(await a).toContain("writing the same files");
  expect(jobs().map(job => job.who)).toEqual(["gemini"]);
});

it("目录返回时成员已无额度，不建单也不催", async () => {
  const gate = pendingFolder();
  const reply = dispatch({ ...item, folder: work });
  remaining = 0;
  gate.release();
  expect(await reply).toContain("NOT SENT");
  for (let i = 0; i < 12; i++) lead.on.step(String(i), "run", "ls");
  expect(messages).not.toHaveBeenCalled();
  expect(jobs()).toHaveLength(0);
});

it("并发派活全部退出前不催，目录失败和参数异常都不阻塞后续提醒", async () => {
  const first = pendingFolder(), second = pendingFolder();
  const a = dispatch({ ...item, folder: work }), b = dispatch({ ...item, folder: work });
  await expect(dispatch()).rejects.toThrow("empty");
  first.fail();
  expect(await a).toContain("NOT SENT");
  for (let i = 0; i < 5; i++) lead.on.step(String(i), "run", "ls");
  expect(messages).not.toHaveBeenCalled();
  second.fail();
  expect(await b).toContain("NOT SENT");
  lead.on.step("next", "read", "a");
  expect(messages).toHaveBeenCalledWith(expect.stringContaining("dispatch"), INTERNAL);
  // 第六步首次送出但未确认，第十一步补发被拒。只在用户再说话时补一次。
  for (let i = 7; i <= 10; i++) lead.on.step(String(i), "run", "ls");
  expect(messages).toHaveBeenCalledOnce();
  lead.on.step("11", "run", "ls");
  expect(messages).toHaveBeenCalledTimes(2);
  lead.on.reminded?.(false);
  const again = async () => {
    finish({ ok: true });
    await tick();
    const { project, state } = pool.store.talks.get(talk)!.talk;
    expect(state).toBe("done");
    pool.send({ project, talk, to: "same", mode: "split", boss: "claude", model: "claude", effort: "medium", perm: "ask", text: "next" });
    await tick();
    return lead.prompt;
  };
  expect(await again()).toContain(dispatchNudge(11));
  expect(await again()).not.toContain(dispatchNudge(11));
});
