import "./fixture-disk";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Member } from "../../../product/contract";
import type { RunEnd, RunOpts } from "../engine/types";
import { Skills } from "../skills/skills";
import { Pool } from "./pool";

const members: Member[] = (["claude", "gemini"] as const).map(id => ({
  id, name: id, base: id, harness: id, kind: "sub", state: "ready", models: [{ id, name: id }],
}));
const turns: { on: RunOpts["on"]; finish(): void }[] = [];
let dir: string, pool: Pool, project: string, skills: Skills;
const send = (talk?: string) => pool.send({
  project, talk, to: talk ? "same" : "new", mode: "split", boss: "claude", model: "claude",
  effort: "medium", perm: "ask", text: "test",
}).talk;
async function turn(i: number) {
  await vi.waitFor(() => expect(turns[i]).toBeDefined(), { interval: 5 });
  return turns[i]!;
}

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "skill-reuse-")));
  const env = { HOME: dir, SHARK_HOME: dir };
  fs.mkdirSync(path.join(dir, "work"));
  skills = new Skills(dir, dir);
  for (const name of ["book", "copy"]) {
    const folder = path.join(dir, ".claude", "skills", name);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "SKILL.md"), "---\ndescription: sample\n---\n" + "a".repeat(12258) + "🦈tail");
    skills.set({ name, who: "shoal:claude", on: true });
  }
  turns.length = 0;
  pool = new Pool({
    dir, env, command: async () => "", push() {},
    accounts: {
      members: () => members, left: () => 90, spent() {}, check: async () => undefined,
      launch: async () => ({ harness: "claude", bin: "fixture", env, close() {} }),
    },
    start({ on, session }) {
      let end!: (e: RunEnd) => void;
      const done = new Promise<RunEnd>(resolve => end = resolve);
      turns.push({ on, finish() { on.text("ok"); end({ ok: true }); } });
      on.session(session ?? "fixture-" + turns.length);
      return { done, say: () => false, stop: () => end({ ok: false, stopped: true, why: "you" }) };
    },
  });
  pool.setLanes([{ id: "build", name: "实现", hint: "", how: "auto", team: [{ who: "gemini" }], spare: [] }]);
  project = pool.addProject({ path: path.join(dir, "work"), name: "test", boss: "claude" }).id;
});
afterEach(async () => {
  pool.shut(false);
  await new Promise(resolve => setImmediate(resolve));
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

it("同一页只送一次，保留字节续点，强制重读、压缩、同文不同文件和下一轮各自独立", async () => {
  const talk = send(), lead = await turn(0);
  const read = (args = {}) => lead.on.call("read_skill", { name: "book", ...args });
  const first = await read(), repeat = await read({ offset: 0, again: false });
  const offset = Number(first.match(/offset (\d+)/)?.[1]);
  expect(offset).toBe(12286);
  expect(repeat).toContain("offset " + offset);
  expect(repeat).toContain("again:true");
  expect(repeat.length).toBeLessThan(80);
  console.info("read_skill bytes", Buffer.byteLength(first), "->", Buffer.byteLength(repeat));
  expect(await read({ offset })).toContain("🦈tail");
  expect(await read({ offset })).not.toMatch(/tail|Next/);
  expect(await read({ again: true })).toBe(first);
  expect(await read({ name: "copy" })).toContain("a".repeat(500));
  lead.on.compact?.();
  expect(await read()).toBe(first);
  lead.finish();
  await vi.waitFor(() => expect(pool.store.talks.get(talk)?.talk.state).toBe("done"), { interval: 5 });
  send(talk);
  expect(await (await turn(1)).on.call("read_skill", { name: "book" })).toBe(first);
});

it("每次复核授权和页内容，搜索不去重，错误类型不能退化为搜索或强制读取", async () => {
  send();
  const { on } = await turn(0);
  const read = (args: Record<string, unknown>) => on.call("read_skill", args);
  for (const args of [{ name: 1 }, { name: "book", again: "true" }, { offset: false }, { offset: -1 }, { offset: 0.5 }])
    await expect(read(args)).rejects.toThrow();
  const query = { query: "sample" }, page = { name: "book" };
  expect(await read(query)).toContain("book");
  expect(await read(query)).toContain("book");
  const first = await read(page);
  const changed = skills.readSelected("book", skills.selected().map(x => x.file));
  vi.spyOn(Skills.prototype, "readSelected").mockReturnValueOnce({ ...changed, text: "b" + changed.text.slice(1) });
  expect(await read(page)).toBe(first.replace("\n---", "\nb--"));
  expect(await read(page)).toBe(first);
  skills.set({ name: "book", who: "shoal:claude", on: false });
  await expect(read(page)).rejects.toThrow();
  expect(await read(query)).not.toContain("book");
});

it("子任务第一次读仍拿到总控已读的整页", async () => {
  send();
  const { on } = await turn(0);
  const first = await on.call("read_skill", { name: "book" });
  await on.call("dispatch", { jobs: [{ lane: "build", title: "check", task: "check", writes: [] }] });
  expect(await (await turn(1)).on.call("read_skill", { name: "book" })).toBe(first);
});
