import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Calls } from "../../../product/contract";
import type { RunEnd } from "../engine/types";
import { Pool, type Members } from "./pool";
import { SEND_HISTORY, Store } from "./store";

let dir: string, pool: Pool, args: Calls["talk.send"][0];
const sid = "1234567890_ab-CD";
const accounts: Members = {
  members: () => [{ id: "claude", name: "C", base: "claude", kind: "sub", harness: "claude", state: "ready", models: [{ id: "m", name: "M" }] }],
  left: () => null, check: async () => {}, spent() {},
  launch: async () => ({ harness: "claude", bin: "/bin/false", env: {}, close() {} }) as never,
};
const start = vi.fn(() => {
  let finish!: (result: RunEnd) => void;
  const done = new Promise<RunEnd>(resolve => { finish = resolve; });
  return { done, say: () => false, stop: () => finish({ ok: false, stopped: true }) };
});
const open = () => new Pool({ dir, env: { HOME: dir, SHARK_HOME: dir }, command: async () => "", accounts, start, push() {} });
function project(name: string) {
  const folder = path.join(dir, name);
  fs.mkdirSync(folder);
  return pool.addProject({ path: folder, boss: "claude", name }).id;
}
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "send-once-")));
  start.mockClear();
  pool = open();
  args = { project: project("one"), sid, to: "new", mode: "solo", boss: "claude", model: "m", effort: "medium", perm: "ask", text: "test" };
});
afterEach(() => {
  vi.restoreAllMocks();
  pool.shut();
  fs.rmSync(dir, { recursive: true, force: true });
});
const count = (talk: string) => pool.store.thread(talk).filter(i => i.t === "me").length;

it("并发新建、改内容重试和续聊重试都只收一次", async () => {
  const [first, second] = await Promise.all([1, 2].map(async () => pool.send(args)));
  expect(second).toEqual(first);
  expect(pool.send({ ...args, text: "other" })).toEqual(first);
  expect(pool.store.talks.size).toBe(1);
  expect(count(first.talk)).toBe(1);
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  const next = { ...args, to: "same" as const, talk: first.talk, sid: sid + "2" };
  expect(pool.send(next)).toEqual(first);
  expect(pool.send(next)).toEqual(first);
  expect(count(first.talk)).toBe(2);
  expect(start).toHaveBeenCalledTimes(1);
});

it("加载状态后重发命中原对话，不加载正文", async () => {
  const first = pool.send(args);
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  pool.shut();
  const store = new Store(dir, () => {});
  expect(store.sent(args.project, sid)).toBe(first.talk);
  expect(store.cachedThread(first.talk)).toBeUndefined();
  store.freeze();
  pool = open();
  const read = vi.spyOn(pool.store, "thread");
  expect(pool.send(args)).toEqual(first);
  expect(read).not.toHaveBeenCalled();
  expect(pool.store.talks.size).toBe(1);
});

it.each(["new", "same"] as const)("对话状态写入失败后能重试 %s", to => {
  const talk = to === "same" ? pool.send({ ...args, sid: undefined }).talk : undefined;
  const rename = fs.renameSync;
  const fail = vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
    if (path.dirname(String(b)) === path.join(dir, "talks")) throw new Error("disk");
    rename(a, b);
  });
  const send = () => pool.send({ ...args, to, talk });
  expect(send).toThrow();
  fail.mockRestore();
  pool.store.flush();
  expect(pool.store.sent(args.project, sid)).toBeUndefined();
  const store = new Store(dir, () => {});
  expect(store.sent(args.project, sid)).toBeUndefined();
  store.freeze();
  const result = send();
  expect(send()).toEqual(result);
  expect(count(result.talk)).toBe(talk ? 2 : 1);
});

it("不带编号、编号不同和跨项目各自接收，删除立即失效", () => {
  const first = pool.send(args);
  expect(pool.send({ ...args, project: project("two") })).not.toEqual(first);
  expect(pool.send({ ...args, sid: sid + "b" })).not.toEqual(first);
  expect(pool.send({ ...args, sid: undefined })).not.toEqual(pool.send({ ...args, sid: undefined }));
  pool.setTalk({ id: first.talk, gone: "deleted" });
  expect(pool.send(args)).not.toEqual(first);
  expect(pool.store.talks.size).toBe(6);
});

it("只保留最近的编号，重启也不找回淘汰的编号", () => {
  const { talk } = pool.send(args);
  const s = pool.store.talks.get(talk)!;
  for (let i = 0; i < SEND_HISTORY; i++)
    expect(pool.store.commitSend(s, sid + i)).toBe(true);
  const loaded = new Store(dir, () => {});
  for (const store of [pool.store, loaded]) {
    expect(store.sent(args.project, sid)).toBeUndefined();
    expect(store.talks.get(talk)?.sendIds).toHaveLength(SEND_HISTORY);
    expect(store.sent(args.project, sid + "0")).toBe(talk);
  }
  loaded.freeze();
});
