import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Member, Mode } from "../../../product/contract";
import type { Channel } from "../accounts/api";
import { canSpeak, speak, trueSize } from "../accounts/speech";
import type { RunEnd, RunOpts } from "../engine/types";
import { Pool } from "./pool";

const key = "fake-secret-openai-123", lead: Member = { id: "claude", kind: "sub", base: "claude", name: "Claude", harness: "claude", models: [], state: "ready" };
const c = { id: "api-1", preset: "openai", name: "OpenAI", baseUrl: "https://api.openai.com/v1", apiKey: key, protocol: "openai", models: [] } as unknown as Channel;
const calls: { url: string; init: RequestInit; body: Record<string, string> }[] = [], turns: { o: RunOpts; finish(e: RunEnd): void }[] = [], log = vi.fn(), push = vi.fn();
let dir: string, work: string, pool: Pool, project: string, has: boolean, reply: (b: Record<string, string>, s: AbortSignal) => Response | Promise<Response>;
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), "speak-"))); work = join(dir, "work"); fs.mkdirSync(work); has = true;
  reply = () => new Response("sound");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => { const body = JSON.parse(String(init.body)); calls.push({ url, init, body }); return reply(body, init.signal!); });
  pool = new Pool({ dir, env: { HOME: dir, PATH: dir }, push, log, accounts: {
    members: () => [lead], left: () => null, check: async () => {}, spent() {}, launch: async () => ({ harness: "claude", bin: "fake", env: {}, close() {} }),
    speaker: () => (has ? "OpenAI" : undefined), speak: (root, clips, signal) => speak(c, root, clips, signal),
  }, start(o) { let finish!: (v: RunEnd) => void; const done = new Promise<RunEnd>((r) => { finish = r; }); turns.push({ o, finish }); return { done, stop: () => finish({ ok: false, stopped: true }), say: () => false }; } });
  project = pool.addProject({ path: work, name: "测试", boss: lead.id }).id;
});
afterEach(() => {
  pool.shut(); vi.unstubAllGlobals(); fs.rmSync(dir, { recursive: true, force: true });
  expect(JSON.stringify([push.mock.calls, log.mock.calls, turns.map((x) => x.o.prompt)])).not.toContain(key);
  calls.length = turns.length = 0; push.mockClear(); log.mockClear();
});
const begin = async (perm: Mode = "bypass", mode: "solo" | "split" = "split") => { const { talk } = pool.send({ project, boss: lead.id, mode, to: "new", model: "", effort: "medium", perm, text: "配音" }); await vi.waitFor(() => expect(turns).toHaveLength(1)); return pool.store.talks.get(talk)!.talk; };
const clip = (file = "声音/01.wav", o: object = {}) => ({ file, text: "大家好", voice: "marin", ...o });
const call = (...clips: object[]) => turns[0]!.o.on.call("speak", { clips });
const end = () => turns[0]!.finish({ ok: true });

it("不用确认的对话也要先问，点头后才请求，做完叫醒总控", async () => {
  const talk = await begin();
  expect(await call(clip("声音/01.wav", { style: "平静" }), clip("声音/02.mp3"))).toContain("Asked");
  end(); await vi.waitFor(() => expect(talk.state).toBe("wait"));
  expect(calls).toHaveLength(0);
  expect(pool.asks[0]).toMatchObject({ kind: "choice", title: "使用「OpenAI」生成 2 段配音，共 6 字" });
  expect(pool.asks[0]!.detail).toContain("声音/01.wav · marin\n大家好");
  let go!: () => void; const gate = new Promise<void>((r) => { go = r; }); reply = async () => { await gate; return new Response("sound"); };
  pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["生成配音"] });
  expect(talk.state).toBe("work"); go();
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  expect(turns[1]!.o.prompt).toContain(join(work, "声音/01.wav"));
  expect(fs.readFileSync(join(work, "声音/02.mp3"), "utf8")).toBe("sound");
  expect(calls[0]).toMatchObject({ url: "https://api.openai.com/v1/audio/speech", init: { redirect: "error" }, body: { voice: "marin", input: "大家好", instructions: "平静", response_format: "wav" } });
});
it("不同意、直接打字回，都不花钱", async () => {
  await begin(); await call(clip()); end();
  pool.answer({ id: pool.asks[0]!.id, do: "choose", text: "生成配音之前换个声音" });
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  expect(calls).toHaveLength(0); expect(turns[1]!.o.prompt).toContain("换个声音");
});
it("没有官方账号就没有这个工具；一个人做时也有；只出方案时不给用", async () => {
  await begin("plan", "solo"); expect(turns[0]!.o.tools.map((x) => x.name)).toContain("speak");
  await expect(call(clip())).rejects.toThrow("plan only"); end();
  has = false; pool.send({ project, boss: lead.id, mode: "split", to: "new", model: "", effort: "medium", perm: "ask", text: "再来" });
  await vi.waitFor(() => expect(turns).toHaveLength(2)); expect(turns[1]!.o.tools.map((x) => x.name)).not.toContain("speak");
});
it("项目外面、藏起来的、已有的文件和不认识的声音都不接", async () => {
  await begin(); fs.writeFileSync(join(work, "有了.wav"), "旧");
  for (const x of [clip("../a.wav"), clip("/tmp/a.wav"), clip("a.sh"), clip(".git/a.wav"), clip("有了.wav"), clip("a.wav", { voice: "x" }), clip("a.wav", { text: "" })]) await expect(call(x)).rejects.toThrow();
  await expect(call(clip(), clip())).rejects.toThrow("twice"); expect(pool.asks).toHaveLength(0);
});
it("一段失败别的照做，不重试，不带出返回正文；软链接不写", async () => {
  fs.symlinkSync(dir, join(work, "外"));
  reply = (b) => (b.input === "坏" ? new Response(`bad key ${key}`, { status: 429 }) : new Response("sound"));
  const r = await speak(c, work, [clip("a.wav"), clip("b.wav", { text: "坏" }), clip("外/c.wav")], new AbortController().signal);
  expect(r).toEqual({ made: ["a.wav"], failed: expect.arrayContaining([{ file: "b.wav", why: "余额不足或请求过于频繁" }, { file: "外/c.wav", why: "保存位置经过软链接，未写入" }]) });
  expect(calls).toHaveLength(3); expect(fs.existsSync(join(dir, "c.wav"))).toBe(false);
});
it("生成中点停止会中断请求", async () => {
  const talk = await begin(); await call(clip()); end();
  reply = (_, s) => new Promise((_r, no) => s.addEventListener("abort", () => no(s.reason)));
  pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["生成配音"] });
  await vi.waitFor(() => expect(calls).toHaveLength(1)); pool.stop(talk.id);
  await vi.waitFor(() => expect(talk.state).toBe("done"));
  expect(calls[0]!.init.signal!.aborted).toBe(true); expect(turns).toHaveLength(1);
});
it("密钥只发给官方地址；补上 wav 的真实长度", () => {
  expect(canSpeak(c)).toBe(true);
  for (const baseUrl of ["http://api.openai.com/v1", "https://api.openai.com.x.io/v1", "https://u:p@api.openai.com/v1", "https://relay.io/v1"]) expect(canSpeak({ ...c, baseUrl })).toBe(false);
  const b = Buffer.alloc(52); b.write("RIFF", 0, "latin1"); b.write("WAVEfmt ", 8, "latin1"); b.writeUInt32LE(16, 16); b.write("data", 36, "latin1"); b.writeUInt32LE(0xffffffff, 40); trueSize(b);
  expect([b.readUInt32LE(4), b.readUInt32LE(40)]).toEqual([44, 8]);
});
