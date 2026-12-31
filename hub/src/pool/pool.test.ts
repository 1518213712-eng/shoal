import "./fixture-disk";
import { Skills } from "../skills/skills";
import { Finder } from "./find";
import * as storage from "./store";
import { dayOf } from "./store";
// 调度的规则。引擎是假的：每一轮由测试决定说什么、调什么工具、什么时候完。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item, Lane, Member, Push, Why } from "../../../product/contract";
import type { Run, RunEnd, RunOpts } from "../engine/types";
import * as desktopUse from "../engine/computerUse";
import { codexArgs, codexAsk } from "../engine/codex";
import { Pool, type Members } from "./pool";
import * as historyApi from "../outside/history";
import * as desktopApi from "../outside/desktop";
import * as external from "./parts/sync";

interface Turn { o: RunOpts; heard: string[]; live: boolean; stopped: boolean; finish(e?: RunEnd): void; say(t: string, end?: boolean): Promise<void>; call(n: string, a: object): Promise<string> }
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const member = (id: string, more: Partial<Member> = {}): Member => ({ id, kind: "sub", base: id, name: id.toUpperCase(), harness: id as Member["harness"], models: [{ id: `${id}-1`, name: `${id} 1` }], state: "ready", ...more });

let dir = "", work = "", turns: Turn[] = [], pushes: Push[] = [], members: Member[], left: Record<string, number>, spent: string[], pool: Pool, inject = true, deaf = false, slow = 0;
const accounts: Members = {
  members: () => members, left: (id) => left[id] ?? null, check: async () => undefined,
  spent: (id) => { spent.push(id); left[id] = 0; },
  launch: async (id, model) => ({ harness: "claude", bin: "/bin/false", env: {}, ...(model ? { model } : {}), close() {} , id }) as never,
};
const start = (o: RunOpts): Run => {
  let end!: (e: RunEnd) => void;
  const done = new Promise<RunEnd>((r) => (end = r));
  const me = `native-${turns.length + 1}`;
  const x: Turn = {
    o, heard: [], live: true, stopped: false,
    finish(e = { ok: true }) { x.live = false; end(e); },
    async say(t, over = true) { o.on.session(o.session ?? me); o.on.text(t); o.on.pause(); if (over) x.finish(); await wait(5); },
    call: (n, a) => o.on.call(n, a as Record<string, unknown>),
  };
  turns.push(x);
  return { done, say: (t) => { if (!inject || !x.live) return false; x.heard.push(t); if (!deaf) o.on.heard(); return true; }, stop: () => { x.stopped = true; const bye = () => x.finish({ ok: false, stopped: true, why: "you" }); if (slow) setTimeout(bye, slow); else bye(); } };
};
const lanes: Lane[] = [
  { id: "build", name: "实现", hint: "写代码", how: "auto", team: [{ who: "codex" }], spare: [{ who: "gemini" }] },
  { id: "review", name: "审查", hint: "挑错", how: "all", team: [{ who: "grok" }, { who: "gemini" }], spare: [] },
];
let stall = 0, tick = 0;
let ps = "", opened: string[] = [];
let reloads = 0;
const make = (desktop = false) => { const p = new Pool({ dir, ...(desktop ? { reload: { want: () => void reloads++, stop: () => undefined, trusted: true } as never } : {}), env: { HOME: dir, SHARK_HOME: dir, SHARK_DESKTOP_AUTO: desktop ? "1" : "0" }, command: async (file, args) => {
  if (file === "/bin/ps") return ps;
  if (file === "/usr/bin/open") opened.push(args[0]);
  return "";
}, accounts, start, push: (x) => void pushes.push(JSON.parse(JSON.stringify(x))), ...(stall ? { stall } : {}), ...(tick ? { tick } : {}) }); p.setLanes(lanes); return p; };
const tell = (project: string, text: string, more: object = {}) => pool.send({ project, to: "new", mode: "split", boss: "claude", model: "claude-1", effort: "medium", perm: "ask", text, ...more }).talk;
const items = (id: string) => pool.store.thread(id);
const kinds = (id: string) => items(id).map((x) => x.t);
const talkOf = (id: string) => pool.store.talks.get(id)!.talk;
const job = (title: string, more: object = {}) => ({ lane: "build", title, task: `do ${title}`, ...more });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pool-")); work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "proj-")));
  ps = ""; opened = []; turns = []; pushes = []; left = {}; spent = []; inject = true; deaf = false; slow = 0; stall = 0; tick = 0;
  members = ["claude", "codex", "gemini", "grok"].map((x) => member(x));
  pool = make();
});
afterEach(() => { pool.shut(); for (const d of [dir, work]) fs.rmSync(d, { recursive: true, force: true }); });
const project = () => pool.addProject({ path: work, boss: "claude", name: "P" }).id;

it("固定种子随机发话、流式输出、派活、停止、搜索、回收和重启，逐条对照不回收的池", async () => {
  pool.shut();
  const original = dir;
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  const ids = vi.spyOn(storage, "newId");
  const play = async (evict: boolean) => {
    dir = path.join(original, evict ? "evict" : "keep");
    fs.mkdirSync(dir);
    vi.setSystemTime(1800000000000);
    turns = [];
    let seq = 0, seed = 71923, dropped = 0, stops = 0, jobs = 0, restarts = 0;
    ids.mockImplementation(prefix => prefix + "-" + ++seq);
    const pick = (n: number) => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * n);
    const open = () => {
      pool = make();
      if (!evict) vi.spyOn(pool.store as unknown as { trim(): void }, "trim").mockImplementation(() => {});
    };
    open();
    const p = project(), talks: string[] = [], searches = [];
    const drain = () => new Promise<void>(resolve => setImmediate(resolve));
    const trim = () => {
      vi.setSystemTime(Date.now() + 6000);
      const before = pool.store["threads"].size;
      pool.store["trim"]();
      dropped += before - pool.store["threads"].size;
    };
    const snapshot = () => [...pool.store.talks.values()].flatMap(({ talk }) =>
      [talk.id, ...talk.ses.map(x => x.id)].map(id => [id, JSON.stringify(items(id))])).sort();
    const restart = async () => {
      restarts++;
      const before = snapshot();
      pool.shut(false);
      await drain();
      open();
      expect(snapshot()).toEqual(before);
    };
    for (let i = 0; i < 80; i++) {
      const existing = talks.length && pick(3) ? talks[pick(talks.length)] : undefined;
      const k = tell(p, "input-" + i, existing ? { to: "same", talk: existing } : {});
      if (!existing) talks.push(k);
      await drain();
      const lead = turns.at(-1)!;
      expect(lead.live).toBe(true);
      lead.o.on.session(lead.o.session ?? "native-" + i);
      const stream = (t: Turn) => {
        t.o.on.text("stream-" + i + "\n");
        for (let j = 1 + pick(5); j; j--) {
          t.o.on.text("chunk-" + j);
          trim();
        }
      };
      stream(lead);
      if (pick(3) === 0) {
        expect(await lead.call("dispatch", { jobs: [job("job-" + i)] })).toContain("j");
        await drain();
        const worker = turns.at(-1)!;
        expect(worker).not.toBe(lead);
        jobs++;
        stream(worker);
      }
      if (pick(4) === 0) {
        stops++;
        pool.stop(k);
      } else {
        for (const t of turns.filter(t => t.live)) t.finish();
        await drain();
        for (const t of turns.filter(t => t.live)) t.finish();
      }
      await drain();
      expect(talkOf(k).state).toBe("done");
      // 回合结束就会同步提交，已落盘的线可以立即回收。
      const saved = JSON.stringify(items(k));
      trim();
      expect(JSON.stringify(items(k))).toBe(saved);
      if (pick(2)) pool.store.flush();
      if (pick(3) === 0) {
        const found = await new Finder(pool.store).find("stream-" + i);
        expect(found.hits.length).toBeGreaterThan(0);
        searches.push(found.hits);
      }
      if (pick(10) === 0) await restart();
    }
    await restart();
    const result = { rows: snapshot(), searches };
    pool.shut();
    expect(Math.min(stops, jobs, restarts, searches.length)).toBeGreaterThan(1);
    if (evict) expect(dropped).toBeGreaterThan(0);
    return result;
  };
  try {
    const reference = await play(false);
    expect(await play(true)).toEqual(reference);
  } finally {
    pool.shut();
    dir = original;
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
}, 180000);

describe("一段对话", () => {
  it("外部结束不换会话重试，标准错误只进可展开的步骤", async () => {
    const p = project(), k = tell(p, "first");
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    await turns[0]!.say("ok");
    tell(p, "next", { to: "same", talk: k });
    await vi.waitFor(() => expect(turns).toHaveLength(2), { timeout: 10000 });
    turns[1]!.finish({ ok: false, why: "error", signal: "SIGTERM", error: "stopped", detail: "diagnostic" });
    await vi.waitFor(() => expect(talkOf(k).state).toBe("done"));
    expect(turns).toHaveLength(2);
    expect(talkOf(k).native).toBe("native-1");
    expect(items(k).slice(-2)).toMatchObject([{ t: "steps", list: [{ out: "diagnostic" }] }, { t: "cut", text: "stopped" }]);
    expect(pool.store.talks.get(k)!.back.queue).toHaveLength(1);
  });
  it("第一句带上项目、分工表、共同记忆；第二句只有话本身，不重复", async () => {
    const p = project(); pool.addMemo({ project: p, text: "用 pnpm" });
    const k = tell(p, "改标题"); await wait(5);
    expect(turns[0]!.o.prompt).toContain("folder: " + work); expect(turns[0]!.o.prompt).toContain("- build:"); expect(turns[0]!.o.prompt).toContain("用 pnpm");
    expect(turns[0]!.o.session).toBeUndefined();
    await turns[0]!.say("好了");
    expect(talkOf(k).state).toBe("done"); expect(kinds(k)).toEqual(["me", "note", "say", "end"]);
    tell(p, "再大一点", { to: "same", talk: k }); await wait(5);
    expect(turns[1]!.o.session).toBe("native-1"); expect(turns[1]!.o.prompt).toBe("再大一点");
    expect(turns[1]!.o.system).toBe(turns[0]!.o.system);
  });
  it.each([
    { mode: "split", dispatch: false, available: true, nudged: true },
    { mode: "split", dispatch: true, available: true, nudged: false },
    { mode: "split", dispatch: false, available: false, nudged: false },
    { mode: "solo", dispatch: false, available: true, nudged: false },
  ])("总控自己做了 12 步后的提示（%j）", async ({ mode, dispatch, available, nudged }) => {
    const p = project(), k = tell(p, "第一轮", { mode }); await wait(5);
    const lead = turns[0]!, steps = (turn: Turn, count: number) => {
      for (let i = 0; i < count; i++) {
        turn.o.on.step(String(i), "run", "ls"); turn.o.on.stepEnd(String(i), true, "");
      }
    };
    steps(lead, 12);
    if (dispatch) expect(await lead.call("dispatch", { jobs: [job("甲")] })).toContain("j1");
    if (!available) for (const m of members) left[m.id] = 0;
    await lead.say("第一轮结束");
    if (dispatch) await turns[1]!.say("任务完成");
    else { tell(p, "第二轮", { to: "same", talk: k, mode }); await wait(5); }
    const next = turns.at(-1)!, note = "<note>Last round you did 12 steps yourself and handed out nothing.";
    expect(next.o.prompt.includes(note)).toBe(nudged);
    expect(next.o.system).toBe(lead.o.system);
    steps(next, 11); await next.say("第二轮结束");
    tell(p, "第三轮", { to: "same", talk: k, mode }); await wait(5);
    expect(turns.at(-1)!.o.prompt).not.toContain("Last round you did");
  });
  it("共同记忆变了只补变的那条；总控自己记的不再念回给它", async () => {
    const p = project(), k = tell(p, "a"); await wait(5);
    await turns[0]!.call("remember", { text: "端口是 4790" }); await turns[0]!.say("ok");
    pool.addMemo({ project: p, text: "新规矩" });
    tell(p, "b", { to: "same", talk: k }); await wait(5);
    expect(turns[1]!.o.prompt).toContain("新规矩"); expect(turns[1]!.o.prompt).not.toContain("4790");
    expect(kinds(k)).toContain("memo");
  });
  it("正在做的时候补一句：它下一步动手时才插进去，送过去之前能撤回", async () => {
    const p = project(), k = tell(p, "a"); await wait(5);
    tell(p, "补一句", { to: "same", talk: k });
    const keep = items(k).at(-1)!;
    expect(keep).toMatchObject({ t: "me", wait: true, soon: true });
    tell(p, "撤掉我", { to: "same", talk: k });
    expect(pool.unsay(k, items(k).at(-1)!.id).text).toBe("撤掉我");
    // 它一直没动手：不送，还能撤
    await wait(40);
    expect(turns[0]!.heard).toEqual([]);
    turns[0]!.o.on.step("s1", "run", "npm test");
    expect(turns[0]!.heard).toEqual(["补一句"]);
    expect(items(k).find((x) => x.id === keep.id)).toMatchObject({ t: "me", text: "补一句", mid: true });
    expect(items(k).find((x) => x.id === keep.id)).not.toHaveProperty("wait");
    expect(() => pool.unsay(k, keep.id)).toThrow();
    // 派出去的活动手不算：只看总控自己
    await turns[0]!.say("好"); expect(turns).toHaveLength(1);
  });
  it("插不进去的，这一轮说完自动送", async () => {
    inject = false;
    const p = project(), k = tell(p, "a"); await wait(5);
    tell(p, "排着", { to: "same", talk: k }); await wait(40);
    await turns[0]!.say("好"); await wait(5);
    expect(turns[1]!.o.prompt).toBe("排着"); expect(items(k).filter((x) => x.t === "me").every((x) => !("wait" in x))).toBe(true);
  });
  it("总控定了就不换：想换人只能新开一段，原来那段不动", async () => {
    const p = project(), k = tell(p, "先聊聊方案"); await wait(5); await turns[0]!.say("方案是甲");
    expect(() => tell(p, "你来做", { to: "same", talk: k, boss: "codex", model: "codex-1" })).toThrow(); expect(talkOf(k).boss).toBe("claude"); expect(turns).toHaveLength(1);
    expect(items(k).filter((x) => x.t === "me")).toHaveLength(1);
  });
  it("主对话沿用同一会话，记录自动压缩和下一次占用", async () => {
    members[0].models[0].ctx = 500000;
    const p = project(), k = tell(p, "a"); await wait(5);
    turns[0].o.on.context(500000); await turns[0].say("结论乙");
    tell(p, "b", { to: "same", talk: k }); await wait(5);
    expect(turns[1].o.session).toBe("native-1");
    expect(talkOf(k).cap).toBe(500000);
    turns[1].o.on.compact?.(500000);
    turns[1].o.on.context(1200);
    await turns[1].say("done");
    expect(items(k).filter(x => x.t === "note")).toMatchObject([{ note: { k: "compact", before: 500000 } }]);
    expect(talkOf(k)).toMatchObject({ used: 1200, native: "native-1" });
  });
  it("早先留下的追问照旧认：开头带上它接着的那段的结论；现在不再新建追问", async () => {
    const p = project(), k = tell(p, "a"); await wait(5); await turns[0]!.say("结论丙");
    // 现在另开的一段不带来历
    const f = tell(p, "为什么"); expect(talkOf(f).from).toBeUndefined(); await wait(5); expect(turns[1]!.o.prompt).not.toContain("结论丙");
    // 老记录里有来历的：带着结论换新的时候，把它接着的那一段也带上
    talkOf(f).from = { id: k, at: Date.now() }; turns[1]!.o.on.session("s2"); turns[1]!.o.on.context(190000); await turns[1]!.say("先这样");
    delete pool.store.talks.get(f)!.back.boss!.id;
    tell(p, "接着说", { to: "same", talk: f }); await wait(5);
    expect(turns[2]!.o.session).toBeUndefined(); expect(turns[2]!.o.prompt).toContain("结论丙"); expect(items(k)).toHaveLength(3);
  });
  it("那边的会话找不到了：自动带着内容重开一次", async () => {
    const p = project(), k = tell(p, "a"); await wait(5); await turns[0]!.say("x");
    tell(p, "b", { to: "same", talk: k }); await wait(5);
    turns[1]!.finish({ ok: false, why: "error", error: "No conversation found" }); await wait(5);
    expect(turns[2]!.o.session).toBeUndefined(); expect(turns[2]!.o.prompt).toContain("b"); await turns[2]!.say("y"); expect(talkOf(k).state).toBe("done");
  });
  it("只让一个做：没有派活的工具，第一句里也没有分工表", async () => {
    tell(project(), "a", { mode: "solo", boss: "codex" }); await wait(5);
    expect(turns[0]!.o.tools.map((x) => x.name)).toEqual(["ask_user", "remember"]); expect(turns[0]!.o.prompt).not.toContain("<lanes>");
  });
});

function desktopFixture() {
  const command = path.join(dir, "cua_node/bin/node_repl");
  fs.mkdirSync(path.dirname(command), { recursive: true });
  fs.writeFileSync(command, "", { mode: 0o700 });
  fs.mkdirSync(path.join(dir, ".codex"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".codex/config.toml"), `[mcp_servers.mac]\ncommand = "${command}"`);
  return vi.spyOn(accounts, "launch").mockImplementation(async id => ({
    harness: id === "claude" ? "claude" : "codex", bin: "/bin/false", env: { HOME: dir }, close() {},
  }));
}

it("Codex 单独执行时显示 Computer Use 应用确认卡，拒绝后回绝请求，派出的工人关闭入口", async () => {
  const launch = desktopFixture();
  try {
    const p = project();
    tell(p, "a", { mode: "solo", boss: "codex", model: "codex-1", perm: "ask" });
    await vi.waitFor(() => expect(turns[0]?.o.computerUse).toEqual({ servers: ["mac"], instructions: expect.stringContaining('"mac js"') }));
    expect(turns[0]!.o.prompt).toContain(turns[0]!.o.computerUse!.instructions!);
    // @oai/sky 的 targets/mac/computer-use-policy.js 传 message 和 meta，app-server 展开表单。
    const request = codexAsk("mcpServer/elicitation/request", {
      threadId: "t", turnId: "u", serverName: "mac", mode: "form", requestedSchema: { type: "object", properties: {} },
      message: 'Allow Computer Use to use "Notes"?',
      _meta: { codex_approval_kind: "mcp_tool_call", connector_id: "computer-use", connector_name: "Computer Use",
        persist: ["session"], riskLevel: "low", tool_name: "get_app_state", tool_params: { app: "com.apple.Notes" },
        tool_params_display: [{ name: "app", display_name: "App", value: "Notes" }] },
    }, undefined, work)!;
    const answer = turns[0]!.o.on.ask(request.req);
    await wait();
    expect(pool.asks[0]).toMatchObject({ kind: "tool", title: 'mac: Allow Computer Use to use "Notes"?' });
    expect(pool.asks[0]!.detail).toContain("com.apple.Notes");
    pool.answer({ id: pool.asks[0]!.id, do: "no" });
    expect(request.reply(await answer)).toEqual({ action: "decline", content: null, _meta: null });
    await turns[0]!.say("done");
    tell(p, "b");
    await vi.waitFor(() => expect(turns[1]).toBeDefined());
    expect(turns[1]!.o.computerUse).toBeUndefined();
    expect(turns[1]!.o.prompt).not.toContain("@oai/sky");
    await turns[1]!.call("dispatch", { jobs: [job("甲")] });
    await vi.waitFor(() => expect(turns[2]?.o.computerUse).toEqual({ servers: ["mac"] }));
    expect(turns[2]!.o.prompt).not.toContain("@oai/sky");
    expect(desktopArgs(turns[2]!)).toContain("mcp_servers.mac.enabled=false");
  } finally { launch.mockRestore(); }
});

function desktopArgs(turn: Turn) {
  return codexArgs(turn.o, { server: "pool", command: "fake", args: [], env: {}, close() {} });
}

describe("Computer Use 随会话增量送达", () => {
  const lead = { boss: "codex", model: "codex-1" };
  let launch: ReturnType<typeof desktopFixture>;
  beforeEach(() => { launch = desktopFixture(); });
  afterEach(() => { launch.mockRestore(); });

  async function checkTurn(index: number, included: boolean) {
    await vi.waitFor(() => expect(turns.length).toBe(index + 1), { interval: 5 });
    const turn = turns[index]!;
    expect(turn.o.prompt.match(/@oai\/sky/g)?.length ?? 0).toBe(included ? 1 : 0);
    expect(turn.o.system).not.toContain("@oai/sky");
    return turn;
  }
  function follow(talk: string, perm = "ask") {
    tell(talkOf(talk).project, "next", { ...lead, to: "same", talk, perm });
  }

  it("首轮一次，旧数据补一次，说明变化或压缩后再发", async () => {
    const k = tell(project(), "first", lead);
    await (await checkTurn(0, true)).say("ok");
    follow(k);
    await (await checkTurn(1, false)).say("ok");
    const nat = pool.store.talks.get(k)!.back.boss!;
    delete nat.told!.computerUse;
    follow(k);
    const old = await checkTurn(2, true);
    expect(old.o.session).toBe("native-1");
    await old.say("ok");
    follow(k);
    await (await checkTurn(3, false)).say("ok");
    nat.told!.computerUse = "previous version";
    follow(k);
    const changed = await checkTurn(4, true);
    changed.o.on.accepted?.();
    changed.o.on.compact?.();
    await changed.say("ok");
    follow(k);
    await (await checkTurn(5, true)).say("ok");
    follow(k);
    await checkTurn(6, false);
  });

  it("恢复的总控换人再换回，新会话重发", async () => {
    const p = project(), k = tell(p, "first", lead);
    await (await checkTurn(0, true)).say("ok");
    // 发送接口不允许原地换总控，模拟载入时总控与上次记录不同。
    talkOf(k).boss = "claude";
    tell(p, "second", { to: "same", talk: k });
    await (await checkTurn(1, false)).say("ok");
    talkOf(k).boss = "codex";
    follow(k);
    expect((await checkTurn(2, true)).o.session).toBeUndefined();
  });

  it("旧线程未送达，自动重试仍带，重试失败后手动续接再带", async () => {
    const k = tell(project(), "first", lead);
    await (await checkTurn(0, true)).say("ok");
    delete pool.store.talks.get(k)!.back.boss!.told!.computerUse;
    follow(k);
    (await checkTurn(1, true)).finish({ ok: false, why: "error", error: "no session" });
    const retry = await checkTurn(2, true);
    expect(retry.o.session).toBeUndefined();
    retry.o.on.session("retry");
    retry.finish({ ok: false, why: "error", rejected: true });
    await vi.waitFor(() => expect(talkOf(k).state).toBe("done"));
    pool.resume(k);
    const resumed = await checkTurn(3, true);
    expect(resumed.o.session).toBe("retry");
    await resumed.say("ok");
    follow(k);
    await checkTurn(4, false);
  });

  it("只出方案关闭服务，切回时只补未说过的说明", async () => {
    const k = tell(project(), "first", { ...lead, perm: "plan" });
    for (const [i, perm] of ["plan", "ask", "plan", "bypass"].entries()) {
      if (i) follow(k, perm);
      const turn = await checkTurn(i, i === 1);
      expect(desktopArgs(turn).includes("mcp_servers.mac.enabled=false")).toBe(perm === "plan");
      await turn.say("ok");
    }
  });

  it("API 总控不加载用户入口", async () => {
    members.push(member("api-test", { kind: "api", harness: "codex" }));
    tell(project(), "api", { boss: "api-test", model: "api-test-1" });
    const turn = await checkTurn(0, false);
    expect(turn.o.computerUse).toBeUndefined();
    expect(desktopArgs(turn)).toContain("mcp_servers={}");
  });

  it.each(["停止", "删除", "排队"])("等待配置时%s，不重复启动或吞掉排队消息", async action => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const read = desktopUse.codexComputerUse;
    const lookup = vi.spyOn(desktopUse, "codexComputerUse").mockImplementationOnce(async (...args) => {
      const result = await read(...args);
      await gate;
      return result;
    });
    try {
      const p = project(), k = tell(p, "first", lead);
      await vi.waitFor(() => expect(lookup).toHaveBeenCalledOnce());
      if (action === "停止") pool.stop(k);
      else if (action === "删除") pool.setTalk({ id: k, gone: "deleted" });
      else tell(p, "queued-only", { ...lead, to: "same", talk: k, perm: "plan" });
      expect(launch).toHaveBeenCalledOnce();
      expect(turns).toHaveLength(0);
      release();
      if (action === "排队") {
        const first = await checkTurn(0, true);
        expect(first.o.mode).toBe("ask");
        expect(first.o.prompt).not.toContain("queued-only");
        await first.say("ok");
        const next = await checkTurn(1, false);
        expect(next.o.mode).toBe("plan");
        expect(next.o.prompt).toBe("queued-only");
        expect(desktopArgs(next)).toContain("mcp_servers.mac.enabled=false");
        await next.say("ok");
        expect(turns).toHaveLength(2);
      } else {
        await vi.waitFor(() => expect(talkOf(k).state).toBe("done"));
        expect(turns).toHaveLength(0);
      }
    } finally {
      release();
      lookup.mockRestore();
    }
  });
});

describe("派活", () => {
  const open = async (jobs: object[], more: object = {}) => { const p = project(), k = tell(p, "做个页面", more); await wait(5); const said = await turns[0]!.call("dispatch", { jobs }); await wait(); return { p, k, said }; };
  it("多个 Codex 同时断开，重启后合并确认并分别续用原会话", async () => {
    const { k } = await open([job("甲", { writes: ["a"] }), job("乙", { writes: ["b"] })]);
    await turns[0]!.say("已派");
    for (const [i, child] of turns.slice(1).entries()) {
      child.o.on.session("child-" + i);
      child.finish({ ok: false, why: "error", signal: "SIGTERM", error: "stopped" });
    }
    await vi.waitFor(() => expect(pool.asks[0]?.jobs).toHaveLength(2));
    expect(pool.asks).toHaveLength(1);
    pool.shut(false);
    turns = [];
    pool = make();
    pool.carryOn();
    expect(pool.asks).toHaveLength(1);
    expect(pool.asks[0].jobs).toEqual(talkOf(k).jobs.map(j => j.id));
    pool.answer({ id: pool.asks[0].id, do: "choose", picks: ["全部由原成员继续"] });
    await vi.waitFor(() => expect(turns).toHaveLength(2));
    expect(turns[0].o.session).toBe("child-0");
    expect(talkOf(k).jobs.every(j => !j.blocked)).toBe(true);
    expect(pool.asks).toHaveLength(0);
    expect(turns[1].o.session).toBe("child-1");
  });
  it("恢复时仍在跑的接着做，等确认的留在原地且能单独停止", async () => {
    const { k } = await open([job("甲"), job("乙")]);
    await turns[0]!.say("已派");
    turns[1]!.finish({ ok: false, why: "error", error: "stopped" });
    turns[2]!.o.on.session("running");
    await vi.waitFor(() => expect(pool.asks).toHaveLength(1));
    pool.shut(false);
    turns = [];
    pool = make();
    pool.carryOn();
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0].o.session).toBe("running");
    expect(pool.asks).toHaveLength(1);
    const job1 = talkOf(k).jobs[0];
    pool.stopJob(k, job1.id);
    expect(pool.asks).toHaveLength(0);
    expect(job1).toMatchObject({ state: "done", cut: "you" });
    expect(job1.blocked).toBeUndefined();
    expect(turns[0].live).toBe(true);
  });
  it("网络重试等候中停止子任务立即释放名额，不必等两秒", async () => {
    const { k } = await open([job("甲", { who: "gemini" })]);
    await turns[0]!.say("已派");
    const child = turns[1]!;
    expect(child.o.name).toBe("GEMINI");
    child.finish({ ok: false, why: "net" });
    await new Promise<void>(r => setImmediate(r));
    const j = talkOf(k).jobs[0];
    pool.stopJob(k, j.id);
    await vi.waitFor(() => expect(j).toMatchObject({ state: "done", cut: "you" }));
    expect(turns).toHaveLength(2);
    expect(pool["ctx"].plans.has(j.id)).toBe(false);
  });
  it("派出去马上返回；全做完才叫醒总控一次，结果一起给", async () => {
    const { k, said } = await open([job("甲", { writes: ["a"] }), job("乙", { writes: ["b"] })]);
    expect(said).toContain("j1"); await turns[0]!.say("派了"); await wait(5);
    expect(turns).toHaveLength(3); expect(talkOf(k).state).toBe("work");
    await turns[1]!.say("甲做完了"); expect(turns).toHaveLength(3);
    await turns[2]!.say("乙做完了"); await wait(5);
    expect(turns).toHaveLength(4); expect(turns[3]!.o.prompt).toContain("甲做完了"); expect(turns[3]!.o.prompt).toContain("乙做完了"); expect(turns[3]!.o.session).toBe("native-1");
    await turns[3]!.say("都好了"); expect(talkOf(k).state).toBe("done");
    expect(items(k).at(-1)).toMatchObject({ t: "end", jobs: 2 });
  });
  it("总控还在说话时活就做完了：等它说完再给", async () => {
    await open([job("甲")]); await turns[1]!.say("快");
    expect(turns).toHaveLength(2); await turns[0]!.say("派了"); await wait(5); expect(turns).toHaveLength(3);
  });
  it("两件活要写同一个地方：后一件不派，说清楚等谁", async () => {
    const { said } = await open([job("甲", { writes: ["src"] }), job("乙", { writes: ["src/a.ts"] }), job("丙", { writes: ["../x"] })]);
    expect(said).toMatch(/NOT SENT "乙": job j1/); expect(said).toMatch(/NOT SENT "丙"/);
  });
  it("派到别的项目文件夹：在那边跑、只准改那边的；没加过的、太大的不派", async () => {
    const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "other-"))), stray = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "stray-")));
    try {
      const o = pool.addProject({ path: other, boss: "claude", name: "别处" }).id;
      const { p, k, said } = await open([job("甲", { folder: other, writes: ["a.ts"] }), job("乙", { folder: stray }), job("丙", { folder: "/" }), job("丁", { folder: other, writes: [path.join(work, "x")] }), job("戊", { folder: other, writes: ["a.ts"] }), job("己", { writes: ["a.ts"] })]);
      for (const x of ["乙", "丙", "丁", "戊"]) expect(said).toContain(`NOT SENT "${x}"`); expect(said).not.toContain('NOT SENT "己"');
      const t = turns[1]!; expect(t.o.cwd).toBe(other); expect(t.o.prompt).toContain(`folder: ${other}`); expect(turns[2]!.o.cwd).toBe(work); expect(talkOf(k).jobs[0]!.ses).not.toBe(talkOf(k).jobs[1]!.ses);
      t.o.on.step("1", "edit", "a.ts", path.join(other, "a.ts")); expect(talkOf(k).jobs[0]!.files).toEqual([path.join(other, "a.ts")]);
      // 这边的「始终允许」管不到那边；在那边点的，记在那边
      pool.store.base.trusts.push({ id: "y", project: p, who: "codex", at: 0 }); void t.o.on.ask({ kind: "run", title: "ls" }); await wait(5); expect(pool.asks).toHaveLength(1); expect(pool.asks[0]!.project).toBe(p);
      await pool.answer({ id: pool.asks[0]!.id, do: "always" }); expect(pool.store.base.trusts.at(-1)!.project).toBe(o);
    } finally { for (const d of [other, stray]) fs.rmSync(d, { recursive: true, force: true }); }
  });
  it("没加过的文件夹：选了全部自动才派得过去", async () => {
    const stray = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "stray-")));
    try { await open([job("甲", { folder: stray })], { perm: "bypass" }); expect(turns[1]!.o.cwd).toBe(stray); } finally { fs.rmSync(stray, { recursive: true, force: true }); }
  });
  it("一起接的：都派；要动手的只有第一个动手，其他只出主意", async () => {
    const { k } = await open([job("审一下", { lane: "review" }), job("边审边改", { lane: "review", writes: ["a"] })]); await wait(5);
    const [a, b, c, d] = talkOf(k).jobs; expect(a!.pair).toBe(b!.pair); expect(c!.pair).not.toBe(a!.pair);
    expect(turns.slice(1).map((x) => x.o.mode)).toEqual(["plan", "plan", "ask", "plan"]); expect(d!.who).toBe("gemini");
  });
  it("同一个人接着派：续用原来的对话；并着派就另开", async () => {
    const { k } = await open([job("甲", { writes: ["a"] }), job("乙", { writes: ["b"] })]); await turns[0]!.say("派了");
    await turns[1]!.say("1"); await turns[2]!.say("2"); await wait(5);
    await turns[3]!.call("dispatch", { jobs: [job("丙")] }); await wait(5);
    const t = talkOf(k); expect(t.ses).toHaveLength(2); expect([t.jobs[0]!.ses, t.jobs[1]!.ses]).toContain(t.jobs[2]!.ses);
    expect(turns[4]!.o.session).toBeTruthy(); expect(turns[4]!.o.prompt).not.toContain("<project>");
  });
  it("子对话装满了：开第二段，带上它之前的结论", async () => {
    pool.setSettings({ full: 95 });
    const { k } = await open([job("甲")]); expect(talkOf(k).ses[0].cap).toBe(170000); await turns[0]!.say("派了"); turns[1]!.o.on.context(175000); await turns[1]!.say("记住丁"); await wait(5);
    await turns[2]!.call("dispatch", { jobs: [job("乙")] }); await wait(5);
    expect(talkOf(k).ses.map((x) => [x.n, !!x.full])).toEqual([[1, true], [2, false]]); expect(turns[3]!.o.prompt).toContain("记住丁");
  });
  const out = async (n = 1) => { turns[n]!.finish({ ok: false, why: "quota", error: "用完了" }); await wait(10); };
  const pick = (title: string) => pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: [title] });
  describe("额度自动续跑", () => {
    const jump = async (ms: number) => { vi.setSystemTime(Date.now() + ms); await wait(35); };
    const windowAt = (m: Member, reset?: number, left = 0) => {
      m.wins = [{ name: "5h", left, reset }];
      m.quota = { via: "cli", at: Date.now() };
    };
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      tick = 10; pool.shut(); pool = make();
    });
    afterEach(() => { delete accounts.fresh; vi.useRealTimers(); });
    it.each(["总控", "子任务"])("%s 睡过恢复点，旧读数不能开工，新读数仍为零等到下次，再断也不猛试", async role => {
      const worker = role === "子任务", n = worker ? 1 : 0, m = members[n]!;
      const { k } = worker ? await open([job("甲")]) : { k: tell(project(), "继续") };
      await wait(10);
      if (worker) await turns[0]!.say("派了");
      await turns[n]!.say("开头", false);
      windowAt(m, Date.now() + 12000);
      const fresh = vi.fn(async () => {});
      accounts.fresh = fresh;
      await out(n);
      expect(talkOf(k).state).not.toBe("done");
      if (worker) pick("等额度恢复后继续");
      fresh.mockClear();
      delete left[m.id];
      await jump(9000);
      expect(turns).toHaveLength(n + 1);
      m.wins![0]!.guess = true; m.wins![0]!.left = 100;
      await jump(60000);
      expect(fresh).toHaveBeenCalledTimes(1);
      expect(turns).toHaveLength(n + 1);
      fresh.mockImplementation(async () => windowAt(m, Date.now() + 600000));
      await jump(60000);
      fresh.mockImplementation(async () => { delete left[m.id]; windowAt(m, Date.now() + 3600000, 80); });
      await jump(590000); expect(turns).toHaveLength(n + 1);
      await jump(11000); expect(turns[n+1]?.o.session).toBe("native-" + (n+1));
      await out(n+1); delete left[m.id];
      await jump(60000); expect(turns).toHaveLength(n + 2);
      await jump(1800000); expect(turns).toHaveLength(n + 3);
    });
    it("总控未知时间，重启后保留半小时期限和积压的交回，只接一次", async () => {
      const { k } = await open([job("甲")]);
      await turns[0]!.say("开头", false); await out(0);
      await turns[1]!.say("交回甲");
      await jump(900000); pool.shut(false); pool = make(); pool.carryOn();
      // 重启微任务会恢复 spent，模拟到点查询拿到的新读数。
      const deadline = talkOf(k).quotaWait!.retry!;
      accounts.fresh = async () => { if (Date.now() >= deadline) delete left.claude; };
      await jump(899999); expect(turns).toHaveLength(2);
      await jump(1); await vi.waitFor(() => expect(turns[2]?.o.session).toBe("native-1"));
      delete accounts.fresh;
      expect(turns[2]?.o.prompt).toContain("交回甲");
      await turns[2]!.say("完成"); await jump(3600000); expect(turns).toHaveLength(3);
      expect(talkOf(k).state).toBe("done");
    });
    it.each(["停止","不等了","新消息","手动","删除","移除","停用"])("总控等待期间%s，旧等待失效", async how => {
      const p = project(), k = tell(p, "继续"); await wait(5); await out(0);
      expect(talkOf(k).state).toBe("work");
      if (how === "停止") pool.stop(k);
      if (how === "不等了") pool.stop(k, true);
      if (how === "删除") pool.setTalk({ id:k, gone:"deleted" });
      if (how === "移除") members.shift();
      if (how === "停用") members[0]!.state = "off";
      if (how === "新消息") tell(p,"补充", {to:"same",talk:k});
      if (how === "手动") pool.resume(k);
      await wait(20);
      if (["新消息","手动"].includes(how)) await turns[1]!.say("好");
      delete left.claude;
      await jump(3600000);
      expect(turns).toHaveLength(["新消息","手动"].includes(how) ? 2 : 1);
      expect(talkOf(k).state).toBe("done");
      if (how === "不等了") {
        pool.shut(false); pool = make(); pool.carryOn(); await wait(20);
        expect(turns).toHaveLength(1); pool.resume(k); await wait(10); expect(turns).toHaveLength(2);
      }
    });
    it("总控登录中断，重启后保留退避并自行接上", async () => {
      const k = tell(project(), "继续"); await wait(10);
      turns[0]!.finish({ ok:false, why:"login" }); await wait(10);
      pool.shut(false); pool = make(); pool.carryOn();
      expect(talkOf(k).pause?.why).toBe("login");
      pool.resume(k); await wait(10);
      expect(turns).toHaveLength(2);
    });
    it("同账号九个总控到点按全局八个名额接，空出一个再接下一个", async () => {
      const p = project();
      for (let i = 0; i < 9; i++) tell(p, "继续");
      await vi.waitFor(() => expect(turns).toHaveLength(9));
      for (const turn of turns) turn.finish({ ok:false, why:"quota" });
      await wait(30); delete left.claude;
      await jump(1800000);
      expect(turns.filter(x => x.live)).toHaveLength(8);
      await turns[9]!.say("好"); await wait(30);
      expect(turns).toHaveLength(18);
    });
    it.each(["lead", "job"])("%s 到点查询中叫停，迟到的新读数不再续跑", async role => {
      const n = role === "lead" ? 0 : 1;
      const { k } = n ? await open([job("甲")]) : { k: tell(project(), "继续") };
      await wait(10);
      if (n) await turns[0]!.say("派了");
      await out(n);
      let resolve!: () => void;
      accounts.fresh = () => new Promise<void>(r => { resolve = r; });
      await jump(1800001);
      if (n) pool.stopJob(k, talkOf(k).jobs[0]!.id);
      else pool.stop(k);
      delete left[members[n]!.id]; resolve();
      await jump(1800001); expect(turns).toHaveLength(n+1);
    });
    it("自建成员用原账号查询，暂时未就绪或查询失败继续等", async () => {
      members.push(member("own", { kind:"agent", harness:"claude", agent:{ of:"claude", model:"claude-1", effort:"medium", call:true, job:"检查" } }));
      tell(project(), "继续", { boss:"own",model:"own-1" }); await wait(5);
      const m = members[0]!; windowAt(m, Date.now()+5000); await out(0);
      delete left.own; m.state = "login";
      const fresh = vi.fn(async (_ids: string[]): Promise<void> => { throw Error(); });
      accounts.fresh = fresh;
      await jump(6000); expect(turns).toHaveLength(1);
      m.state = "ready"; await jump(60000); expect(turns).toHaveLength(1);
      fresh.mockImplementation(async () => windowAt(m, Date.now()+50000, 80));
      await jump(60000); expect(fresh.mock.calls.at(-1)?.[0]).toEqual(["claude"]); expect(turns).toHaveLength(2);
    });
  });
  it("额度用完：先问，选改派才换备选，带上技能和前面改过的文件", async () => {
    addSkill("write", "说明"); const shared = publicSkill("write");
    const { k } = await open([job("甲", { writes: ["a"], skills: ["write"] })]); await turns[0]!.say("派了");
    turns[1]!.o.on.step("1", "edit", "a/x.ts", path.join(work, "a/x.ts")); await out();
    expect(spent).toEqual(["codex"]); expect(turns).toHaveLength(2); expect(talkOf(k).state).toBe("wait");
    expect(pool.asks[0]).toMatchObject({ kind: "choice", who: "codex", options: [{ title: "等额度恢复后继续" }, { title: "改派给 GEMINI" }] });
    pick("改派给 GEMINI"); await wait(5);
    expect(turns[2]!.o.prompt).toContain(shared);
    expect(turns[2]!.o.prompt).toContain("a/x.ts"); expect(turns[2]!.o.prompt).toContain("do 甲"); expect(talkOf(k).jobs[0]!.who).toBe("gemini"); expect(talkOf(k).jobs[0]!.hold).toBeUndefined();
    await turns[2]!.say("接着做完了"); await wait(5); expect(turns[3]!.o.prompt).toContain("接着做完了");
    expect(items(k).some((x) => x.t === "note" && x.note.k === "swap")).toBe(true);
  });
  const recovered = async (ms = 1800000) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + ms + 100);
      members[1]!.wins = [{ name: "5h", left: 80 }];
      members[1]!.quota = { via:"cli", at: Date.now() };
      delete left.codex;
      await vi.waitFor(() => expect(turns.at(-1)?.live).toBe(true), { interval: 10 });
    } finally { vi.useRealTimers(); }
  };
  it("选了等：恢复后同一位接着同一段做；再断不重复问；没选的也照样接着做", async () => {
    tick = 10; pool.shut(); pool = make();
    const { k } = await open([job("甲")]); await turns[0]!.say("派了"); turns[1]!.o.on.session("native-2"); await out();
    members[1]!.wins = [{ name: "5h", left: 0, reset: Date.now() + 3600000 }]; await wait(30);
    expect(talkOf(k).jobs[0]!.hold!.until).toBeGreaterThan(Date.now());
    pick("等额度恢复后继续"); await wait(30); expect(turns).toHaveLength(2); expect(talkOf(k).state).toBe("work"); expect(pool.busy()).toBe(0);
    await recovered(3600000);
    expect(turns[2]!.o.session).toBe("native-2"); expect(turns[2]!.o.prompt).toContain("interrupted"); expect(talkOf(k).jobs[0]!.hold).toBeUndefined();
    await out(2); expect(pool.asks).toHaveLength(0); await recovered(); expect(turns).toHaveLength(4);
    await turns[3]!.say("做完了"); await wait(5); expect(turns[4]!.o.prompt).toContain("做完了"); await turns[4]!.say("好");
    tell(talkOf(k).project, "再来", { to: "same", talk: k }); await wait(5); await turns[5]!.call("dispatch", { jobs: [job("乙")] }); await turns[5]!.say("派了"); await out(6);
    expect(pool.asks).toHaveLength(1); await recovered(); expect(turns).toHaveLength(8); expect(pool.asks).toHaveLength(0);
  });
  it("等的时候别的活照常交回，总控知道哪件停着；随时能改派", async () => {
    const { k } = await open([job("甲"), { lane: "review", title: "看", task: "look", who: "grok" }]); await turns[0]!.say("派了"); await out();
    pick("等额度恢复后继续"); await turns[2]!.say("看过了"); await wait(5);
    expect(turns[3]!.o.prompt).toContain("看过了"); expect(turns[3]!.o.prompt).toContain('j1 "甲" (CODEX)'); await turns[3]!.say("收到"); expect(talkOf(k).state).toBe("work");
    pool.move(k, talkOf(k).jobs[0]!.id); await wait(5); expect(talkOf(k).jobs[0]!.who).toBe("gemini");
  });
  it("没有别人能接：另一个选项是交回总控；自己打的字也带过去", async () => {
    left.gemini = 0; await open([job("甲")]); await turns[0]!.say("派了"); await out();
    expect(pool.asks[0]!.options!.map((x) => x.title)).toEqual(["等额度恢复后继续", "交回总控处理"]);
    pool.answer({ id: pool.asks[0]!.id, do: "choose", text: "你自己做" }); await wait(5); expect(turns[2]!.o.prompt).toContain("NOT DONE"); expect(turns[2]!.o.prompt).toContain("你自己做");
  });
  it("等的时候点停止，活就停下", async () => {
    const { k } = await open([job("甲")]); await turns[0]!.say("派了"); await out(); pool.stop(k); await wait(5);
    expect(talkOf(k)).toMatchObject({ state: "done" }); expect(talkOf(k).jobs[0]).toMatchObject({ state: "done", cut: "you" }); expect(pool.asks).toHaveLength(0);
  });
  it("恢复等额度的任务后立刻退出，排好的微任务不再刷新账号", async () => {
    await open([job("甲")]);
    await turns[0]!.say("派了");
    await out();
    pick("等额度恢复后继续");
    await wait(5);
    pool.shut();
    await wait();
    const fresh = accounts.fresh = vi.fn(async () => undefined);
    try {
      pool = make();
      pool.shut();
      await wait();
      expect(fresh).not.toHaveBeenCalled();
    } finally {
      delete accounts.fresh;
    }
  });
  it("停止并退出也取消子任务的额度等待", async () => {
    tick = 10;
    const { k } = await open([job("甲")]);
    await turns[0]!.say("派了");
    await out();
    pick("等额度恢复后继续");
    await wait(5);
    pool.shut(true);
    turns = [];
    pool = make();
    pool.carryOn();
    await wait(30);
    expect(talkOf(k).jobs[0]!).toMatchObject({ state: "done", cut: "quit" });
    expect(turns).toHaveLength(0);
  });
  it("重启后接着等，不重复问，恢复后带上原技能", async () => {
    addSkill("write", "说明"); const shared = publicSkill("write");
    tick = 10; const { k } = await open([job("甲", { writes: ["a"], skills: ["write"] })]); await turns[0]!.say("派了"); turns[1]!.o.on.session("native-2"); await out(); pick("等额度恢复后继续"); await wait(5);
    pool.shut(false); turns = []; pool = make(); await wait(30);
    expect(talkOf(k).state).toBe("work"); expect(talkOf(k).jobs[0]!.cut).toBeUndefined(); expect(pool.asks).toHaveLength(0); expect(items(k).some((x) => x.t === "cut")).toBe(false);
    expect(talkOf(k).jobs[0]!.skills).toEqual(["write"]);
    await recovered(); expect(turns[0]!.o.prompt).toContain(shared); expect(turns[0]!.o.session).toBe("native-2"); await turns[0]!.say("做完了"); await wait(5); expect(turns[1]!.o.prompt).toContain("做完了");
  });
  it("闷着不报错、官方额度已见底：也算额度用完；额度还有的不动它", async () => {
    stall = 400; pool.shut(); pool = make(); await open([job("甲")]); await turns[0]!.say("派了"); await wait(180); expect(turns[1]!.stopped).toBe(false);
    members[1]!.wins = [{ name: "5h", left: 0 }]; await vi.waitFor(() => { expect(turns[1]!.stopped).toBe(true); expect(pool.asks[0]?.title).toContain("CODEX 额度已用尽"); });
  });
  const runningAtZero = async (reset = Date.now() + 3600000) => {
    stall = 800; tick = 10; pool.shut(); pool = make();
    const { k } = await open([job("甲", { writes: ["a"] })]); await turns[0]!.say("派了");
    const run = turns[1]!;
    run.o.on.session("native-2");
    run.o.on.step("1", "edit", "a/x.ts", path.join(work, "a/x.ts"));
    members[1]!.wins = [{ name: "5h", left: 0, reset }];
    return { k, run };
  };
  const runningQuestion = () => vi.waitFor(() => {
    expect(pool.asks[0]).toMatchObject({ title: "CODEX 额度已用尽，「甲」仍在进行", kind: "choice", who: "codex", by: "claude" });
  }, { interval: 10 });
  it("额度见底仍在做：只问一次，其他确认照常", async () => {
    const { k, run } = await runningAtZero(); await runningQuestion();
    const quota = pool.asks[0]!;
    expect(quota.job).toBe(talkOf(k).jobs[0]!.id);
    const approval = run.o.on.ask({ kind: "run", title: "ls" });
    await wait();
    const command = pool.asks.find((a) => a.kind === "run")!;
    pool.answer({ id: command.id, do: "yes" }); await expect(approval).resolves.toEqual({ ok: true });
    await wait(220);
    expect(pool.asks).toEqual([quota]); expect(run.stopped).toBe(false); expect(spent).toEqual([]);
    expect(pushes.filter((p) => p.t === "set" && p.asks?.some((a) => a.title === quota.title && a.id !== quota.id))).toEqual([]);
  });
  it("运行中选等额度：停下，恢复后续用原会话，不再问", async () => {
    const { k, run } = await runningAtZero(); await runningQuestion(); pick("等额度恢复后继续");
    await vi.waitFor(() => expect(talkOf(k).jobs[0]!.hold?.until).toBeGreaterThan(Date.now()));
    expect(run.stopped).toBe(true); expect(spent).toEqual(["codex"]); expect(pool.asks).toHaveLength(0);
    await recovered(talkOf(k).jobs[0]!.hold!.until! - Date.now());
    await vi.waitFor(() => expect(turns[2]?.o.session).toBe("native-2"));
    await out(2); expect(pool.asks).toHaveLength(0);
  });
  it("运行中选改派：下一位收到已改的文件", async () => {
    const { k, run } = await runningAtZero(); await runningQuestion(); pick("改派给 GEMINI");
    await vi.waitFor(() => expect(turns[2]?.o.prompt).toContain("Already changed: a/x.ts"));
    expect(run.stopped).toBe(true); expect(spent).toEqual(["codex"]); expect(talkOf(k).jobs[0]!.who).toBe("gemini"); expect(pool.asks).toHaveLength(0);
  });
  it("运行中输入交回的话：停下并带给总控", async () => {
    left.gemini = 0;
    const { k, run } = await runningAtZero(); await runningQuestion();
    expect(pool.asks[0]!.options?.[1]?.title).toBe("交回总控处理");
    pool.answer({ id: pool.asks[0]!.id, do: "choose", text: "你来收尾" });
    await vi.waitFor(() => expect(turns[2]?.o.prompt).toContain("你来收尾"));
    expect(run.stopped).toBe(true); expect(spent).toEqual(["codex"]); expect(talkOf(k).jobs[0]!.cut).toBe("quota");
  });
  it("运行中额度询问未答：做完照常交回并关闭询问", async () => {
    const { run } = await runningAtZero(); await runningQuestion(); await run.say("照常做完");
    expect(pool.asks).toHaveLength(0); expect(run.stopped).toBe(false); expect(turns[2]!.o.prompt).toContain("照常做完");
  });
  it("运行中额度询问未答：因额度断开后重新询问", async () => {
    await runningAtZero(); await runningQuestion(); const id = pool.asks[0]!.id;
    await out(); expect(pool.asks).toHaveLength(1);
    expect(pool.asks[0]!.id).not.toBe(id); expect(pool.asks[0]!.title).toContain("做到一半停下了");
  });
  it.each(["单独停止", "后台退出"])("%s立即关闭运行中的额度询问", async (how) => {
    const { k, run } = await runningAtZero(); await runningQuestion(); slow = 30;
    if (how === "单独停止") pool.stopJob(k, talkOf(k).jobs[0]!.id); else pool.shut();
    expect(pool.asks).toHaveLength(0); expect(run.stopped).toBe(true);
    await vi.waitFor(() => expect(run.live).toBe(false));
    expect(pool.asks).toHaveLength(0);
  });
  it("额度窗口已过恢复时间：不问也不停", async () => {
    const { run } = await runningAtZero(Date.now() - 1000);
    run.o.on.stepEnd("1", true, "");
    await wait(250); expect(pool.asks).toHaveLength(0); expect(run.stopped).toBe(false);
  });
  it("项目外的图：只认这个项目里真发过的附件", async () => {
    const { k } = await open([job("甲")]), p = talkOf(k).project, pic = "/elsewhere/a.png";
    pool.store.item(k, { id: "i-pic", at: Date.now(), t: "me", text: "看图", files: [pic, "/elsewhere/b.pdf"] } as Parameters<typeof pool.store.item>[1]);
    expect(pool.attached(p, [pic, "/elsewhere/other.png", "/elsewhere/b.pdf", 3])).toEqual([pic]); expect(pool.attached("别的项目", [pic])).toEqual([]);
  });
  it("额度见底的不派给它，直接找备选", async () => { left.codex = 3; const { k } = await open([job("甲")]); expect(talkOf(k).jobs[0]!.who).toBe("gemini"); });
  it("都不在：告诉总控自己做", async () => { left.codex = 0; left.gemini = 0; expect((await open([job("甲")])).said).toContain("nobody"); });
  it("最多同时六件，多的排着", async () => {
    const { p, k } = await open(Array.from({ length: 6 }, (_, i) => job(`活${i}`, { writes: [`d${i}`] }))); await turns[0]!.call("dispatch", { jobs: [job("第七件")] }); await wait(5);
    expect(turns).toHaveLength(7); await turns[1]!.say("好"); await wait(5); expect(turns).toHaveLength(8); expect(talkOf(k).project).toBe(p);
  });
  it("做活的时候你插话：马上回你，活照做", async () => {
    const { p, k } = await open([job("甲")]); await turns[0]!.say("派了"); tell(p, "进度？", { to: "same", talk: k }); await wait(5);
    expect(turns[2]!.o.prompt).toBe("进度？"); expect(turns[1]!.live).toBe(true);
  });
});

describe("断了和接上", () => {
  const go = async () => { const p = project(), k = tell(p, "做"); await wait(5); await turns[0]!.call("dispatch", { jobs: [job("甲")] }); await wait(); return { p, k }; };
  it("停下：总控和活一起停，不再自己往下跑；接着做时说清哪件没做完", async () => {
    const { k } = await go(); pool.stop(k); await wait(10);
    expect(turns.slice(0, 2).every((x) => x.stopped)).toBe(true); expect(talkOf(k).state).toBe("done"); expect(talkOf(k).jobs[0]!.cut).toBe("you"); expect(turns).toHaveLength(2);
    expect(items(k).filter((x) => x.t === "cut")).toHaveLength(1);
    pool.resume(k); await wait(5); expect(turns[2]!.o.prompt).toContain("STOPPED by the user"); expect(turns[2]!.o.prompt).toContain("interrupted"); expect(items(k).find((x) => x.t === "cut")).toMatchObject({ done: true });
  });
  it.each<Why>(["quota", "net", "login"])("总控自己断了（%s）：停在这里，活做完也不去撞", async (why) => {
    const { k } = await go(); turns[0]!.o.on.text("派"); turns[0]!.finish({ ok: false, why, error: "断了" }); await wait(5);
    await turns[1]!.say("甲好了"); await wait(5); expect(turns).toHaveLength(2); expect(talkOf(k).state).toBe("work");
    pool.resume(k); await wait(5); expect(turns[2]!.o.prompt).toContain("甲好了");
  });
  it("还没开口就断了：原话留着，接着做时重新送", async () => {
    const k = tell(project(), "很重要的话"); await wait(5); turns[0]!.finish({ ok: false, why: "net", error: "没网" }); await wait(5);
    pool.resume(k); await wait(5); expect(turns[1]!.o.prompt).toContain("很重要的话");
  });
  it("人选了停止并退出：没做完的标成断了，等人点", async () => {
    const { k } = await go(); pool.shut(); turns = []; const old = pool; pool = make(); pool.carryOn(); await wait(5);
    expect(turns).toHaveLength(0); expect(talkOf(k)).toMatchObject({ state: "done" }); expect(talkOf(k).jobs[0]).toMatchObject({ cut: "quit", state: "done" }); expect(items(k).at(-1)).toMatchObject({ t: "cut", why: "quit" });
    pool.resume(k); await wait(5); expect(turns[0]!.o.prompt).toContain("NOT DONE"); old.store.flush();
  });
  it("应用自己没了：活和总控都在原来的会话里接上，不等人点", async () => {
    const { k } = await go(); turns[0]!.o.on.session("boss-1"); turns[1]!.o.on.session("native-1"); turns[1]!.o.on.step("x", "edit", "改", "/tmp/nowhere/a.ts"); await wait(5);
    pool.store.flush(); turns = []; pool = make(); await wait(10);
    // 上次剩下的进程还没清掉，先不动
    expect(turns).toHaveLength(0); expect(talkOf(k).state).toBe("work"); expect(pool.going()).toBe(1);
    pool.carryOn(); await wait(10);
    expect(turns).toHaveLength(2); const lead = turns.find((x) => x.o.session === "boss-1")!, sub = turns.find((x) => x.o.session === "native-1")!;
    expect(lead.o.prompt).toContain("interrupted"); expect(sub.o.prompt).toContain("continue from there"); expect(sub.o.prompt).toContain("job title");
    expect(items(k).some((x) => x.t === "cut")).toBe(false); expect(items(k).some((x) => x.t === "note" && x.note.k === "back")).toBe(true);
    await lead.say("接着等"); await sub.say("做完了"); await wait(5); expect(turns[2]!.o.prompt).toContain("做完了"); await turns[2]!.say("收工"); await wait(5);
    expect(talkOf(k).state).toBe("done"); expect(pool.going()).toBe(0); expect(pool.store.talks.get(k)!.back.held ?? {}).toEqual({});
  });
  it("一个回合里连着断三次还没做完：不再自己试，等人点", async () => {
    const { k } = await go();
    for (let i = 0; i < 3; i++) { pool.store.flush(); pool = make(); pool.carryOn(); await wait(5); expect(talkOf(k).state).toBe("work"); }
    pool.store.flush(); turns = []; pool = make(); pool.carryOn(); await wait(5); expect(turns).toHaveLength(0); expect(talkOf(k).jobs[0]).toMatchObject({ cut: "quit" });
  });
  it("总控问着你的时候应用没了：问题还在，答了接着走", async () => {
    const p = project(), k = tell(p, "做"); await wait(5); await turns[0]!.call("ask_user", { question: "哪种？", options: [{ title: "宽的" }, { title: "窄的" }] }); await turns[0]!.say("问你了"); await wait(5); expect(pool.going()).toBe(0);
    pool.shut(false); turns = []; pool = make(); pool.carryOn(); await wait(5);
    expect(turns).toHaveLength(0); expect(talkOf(k).state).toBe("wait"); pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["窄的"] }); await wait(5); expect(turns[0]!.o.prompt).toContain("窄的");
  });
  it("只停一件：别的照做，停的那件不叫醒总控，等结果交回时一起说", async () => {
    const p = project(), k = tell(p, "做"); await wait(5); await turns[0]!.call("dispatch", { jobs: [job("甲", { writes: ["a"] }), job("乙", { writes: ["b"] })] }); await turns[0]!.say("派了"); await wait(5);
    const [a, b] = talkOf(k).jobs; pool.stopJob(k, a!.id); await wait(5);
    expect(turns[1]!.stopped).toBe(true); expect(turns[2]!.stopped).toBe(false); expect(talkOf(k).jobs[0]!.cut).toBe("you"); expect(talkOf(k).state).toBe("work"); expect(turns).toHaveLength(3);
    await turns[2]!.say("乙好了"); await wait(5); expect(turns[3]!.o.prompt).toContain("STOPPED by the user"); expect(turns[3]!.o.prompt).toContain("乙好了"); expect(b!.cut).toBeUndefined();
  });
  it("最后一件也被你停了：收工，不叫醒总控", async () => {
    const { k } = await go(); await turns[0]!.say("派了"); pool.stopJob(k, talkOf(k).jobs[0]!.id); await wait(5); expect(turns).toHaveLength(2); expect(talkOf(k).state).toBe("done"); pool.stopJob(k, talkOf(k).jobs[0]!.id); expect(() => pool.stopJob(k, "没有")).toThrow();
  });
  it.each(["you", "lead"] as const)("R3 %s 取消任务在进程退出前已落盘", async why => {
    const { k } = await go();
    await vi.waitFor(() => expect(turns).toHaveLength(2));
    slow = 100;
    const pending = why === "lead" ? turns[0]!.call("stop_job", { job: "j1" }) : pool.stopJob(k, talkOf(k).jobs[0]!.id);
    expect(turns[1]!.live).toBe(true);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "talks", k + ".json"), "utf8"));
    expect(saved.talk.jobs[0].cut).toBe(why);
    await pending;
    await vi.waitFor(() => expect(turns[1]!.live).toBe(false));
  });
  it("总控自己停一件：停稳了才回话，同样的文件马上能再派", async () => {
    const p = project(), k = tell(p, "做"); await wait(5); await turns[0]!.call("dispatch", { jobs: [job("甲", { writes: ["a"] })] }); await wait(5);
    expect(await turns[0]!.call("stop_job", { job: "j1" })).toContain("Stopped"); expect(talkOf(k).jobs[0]!.cut).toBe("lead");
    expect(await turns[0]!.call("dispatch", { jobs: [job("甲二", { writes: ["a"] })] })).not.toContain("NOT SENT"); await expect(turns[0]!.call("stop_job", { job: "j9" })).rejects.toThrow();
    await turns[0]!.say("换了个做法"); await wait(5); await turns[2]!.say("好了"); await wait(5); expect(turns[3]!.o.prompt).not.toContain("STOPPED");
  });
  it("删掉正在跑的：停掉", async () => { const { k } = await go(); pool.setTalk({ id: k, gone: "deleted" }); await wait(5); expect(turns.every((x) => x.stopped)).toBe(true); });
});

describe("点头", () => {
  const run = { kind: "run" as const, title: "npm test" }, edit = { kind: "edit" as const, title: "a.ts", plain: true };
  const begin = async (perm: string) => { const p = project(), k = tell(p, "做", { perm }); await wait(5); return { p, k, ask: turns[0]!.o.on.ask }; };
  it("对话授权只覆盖同项目同成员，跳过选择题，删除撤回",async()=>{
    const {p,k,ask}=await begin("ask"), other=tell(p,"另一段",{perm:"ask"});
    await wait(5);
    const a=ask(run),b=ask(edit);
    void turns[1]!.o.on.ask(run);
    await wait();
    void ask({...run,questions:[{question:"哪件",options:[{title:"一"}]}]});
    await wait();
    expect(pool.asks[0]?.area?.id).toBe(p);
    pool.answer({id:pool.asks[0]!.id,do:"talk"});
    expect(await Promise.all([a,b])).toEqual([{ok:true},{ok:true}]);
    expect(pool.asks.map(x=>[x.talk,x.kind])).toEqual([[other,"run"],[k,"choice"]]);
    expect(pool.store.base.trusts.at(-1)).toMatchObject({talk:k,project:p,who:"claude"});
    expect(await ask(run)).toEqual({ok:true});
    expect(talkOf(k).marks.at(-1)?.reply).toBe("这段对话里都允许");
    await pool.setTalk({id:k,gone:"deleted"});
    expect(pool.store.base.trusts.some(x=>x.talk===k)).toBe(false);
  });
  it("每次都问；不允许时把你的话带回去", async () => {
    const { k, ask } = await begin("ask"), a = ask(run); await wait();
    expect(talkOf(k).state).toBe("wait"); pool.answer({ id: pool.asks[0]!.id, do: "no", text: "先别跑" });
    expect(await a).toMatchObject({ ok: false, say: expect.stringContaining("先别跑") }); expect(talkOf(k).state).toBe("work");
    // 总控自己问的，不记是哪件活
    expect(talkOf(k).marks.at(-1)).toMatchObject({ kind: "ask", text: "npm test" }); expect(talkOf(k).marks.at(-1)!.job).toBeUndefined();
  });
  it("改文件不问：只放行看得清的，命令照问", async () => { const { ask } = await begin("edits"); expect(await ask(edit)).toEqual({ ok: true }); void ask({ ...edit, plain: false }); void ask(run); await wait(); expect(pool.asks).toHaveLength(2); });
  it("只出方案压过「都允许」", async () => { const { p, ask } = await begin("plan"); pool.store.base.trusts.push({ id: "y", project: p, who: "claude", at: 0 }); expect((await ask(run)).ok).toBe(false); });
  it("这个项目里都允许：排着的一起放行，别的项目、别人照问", async () => {
    const { ask } = await begin("ask"), l = [ask(run), ask(run)]; await wait(); pool.answer({ id: pool.asks[0]!.id, do: "always" });
    expect((await Promise.all(l)).every((x) => x.ok)).toBe(true); expect(await ask(run)).toEqual({ ok: true });
    await turns[0]!.call("dispatch", { jobs: [job("甲")] }); await wait(5); void turns[1]!.o.on.ask(run); await wait(); expect(pool.asks[0]).toMatchObject({ who: "codex", by: "claude" });
  });
  it("停下时还没答的一律当不允许", async () => { const { k, ask } = await begin("ask"), a = ask(run); await wait(); pool.stop(k); expect((await a).ok).toBe(false); expect(pool.asks).toHaveLength(0); });
  it("总控问你：马上收工等着，你答了接着说", async () => {
    const { k } = await begin("ask"); await turns[0]!.call("ask_user", { question: "哪种？", options: [{ title: "宽的", best: true }, { title: "窄的" }] }); await turns[0]!.say("问你了");
    expect(talkOf(k).state).toBe("wait"); expect(() => pool.answer({ id: pool.asks[0]!.id, do: "yes" })).toThrow();
    pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["窄的", "没有的"] }); await wait(5);
    expect(turns[1]!.o.prompt).toContain("窄的"); expect(turns[1]!.o.prompt).not.toContain("没有的"); expect(kinds(k)).toContain("picked");
  });
  it("问着你的时候你直接打字：当成回答，问题收掉", async () => {
    const { p, k } = await begin("ask"); await turns[0]!.call("ask_user", { question: "哪种？", options: [{ title: "a" }, { title: "b" }] }); await turns[0]!.say("问你了");
    tell(p, "都不要", { to: "same", talk: k }); await wait(5); expect(pool.asks).toHaveLength(0); expect(turns[1]!.o.prompt).toContain("都不要");
  });
  it("它问的时候你正写着别的：话照样送到，题留着，也说清这句不是答案", async () => {
    const { p, k } = await begin("ask"), open = 'has not answered "哪种？" yet', options = [{ title: "a" }, { title: "b" }], aside = { to: "same", talk: k, aside: true };
    await turns[0]!.call("ask_user", { question: "哪种？", options });
    // 它这一轮还没收工：插进去的那句也要说清
    tell(p, "日期写全", aside); turns[0]!.o.on.step("s1", "run", "ls"); expect(turns[0]!.heard).toEqual([expect.stringMatching(/^The user has not answered "哪种？"[^]*\n\n日期写全$/)]);
    await turns[0]!.say("问你了"); tell(p, "标题再大一点", aside); await wait(5);
    expect(pool.asks).toHaveLength(1); expect(turns[1]!.o.prompt).toContain(open); expect(turns[1]!.o.prompt.endsWith("标题再大一点")).toBe(true);
    await turns[1]!.say("记下了"); expect(talkOf(k).state).toBe("wait"); expect(kinds(k)).not.toContain("end");
    pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["b"] }); await wait(5);
    expect(pool.asks).toHaveLength(0); expect(turns[2]!.o.prompt).toContain('Answer to "哪种？": b'); expect(turns[2]!.o.prompt).not.toContain(open);
  });
});

describe("审查时找出来的", () => {
  const go = async (jobs = [job("甲")]) => { const p = project(), k = tell(p, "做"); await wait(5); await turns[0]!.call("dispatch", { jobs }); await wait(); return { p, k }; };
  const ask = (n: number, title = "ls") => turns[n]!.o.on.ask({ kind: "run", title });
  it("中间出了意料之外的错：收住，说得出原因，原话还在", async () => {
    const p = project(), was = members; let boom = true;
    const k = tell(p, "第一句"); await wait(5); await turns[0]!.say("好");
    const real = accounts.launch; accounts.members = () => { if (boom && new Error().stack!.includes("speak")) throw new Error("坏了"); return was; };
    try { tell(p, "第二句", { to: "same", talk: k }); await wait(5); expect(talkOf(k).state).toBe("done"); expect(items(k).at(-1)).toMatchObject({ t: "cut", why: "error", text: "坏了" }); boom = false; pool.resume(k); await wait(5); expect(turns[1]!.o.prompt).toContain("第二句"); } finally { accounts.members = () => members; accounts.launch = real; }
  });
  it("退出时不再起新的一轮；下次打开知道哪件没做完", async () => {
    slow = 10; const { k } = await go(); await turns[0]!.say("派了"); pool.shut(); await wait(40); expect(turns).toHaveLength(2);
    turns = []; pool = make(); expect(talkOf(k).jobs[0]).toMatchObject({ cut: "quit" }); expect(items(k).at(-1)).toMatchObject({ t: "cut", why: "quit" });
  });
  it("总控自己断了，派出去的活要问的照样问得到人", async () => {
    const { k } = await go(); turns[0]!.o.on.text("派"); turns[0]!.finish({ ok: false, why: "net", error: "断了" }); await wait(5);
    const a = ask(1); await wait(2); expect(pool.asks).toHaveLength(1); pool.answer({ id: pool.asks[0]!.id, do: "yes" }); expect(await a).toEqual({ ok: true }); expect(talkOf(k).state).toBe("work");
  });
  it("删掉项目：文件不会又写回来，正在跑的也不再冒出来", async () => {
    const { p, k } = await go(); slow = 10; pool.dropProject(p); pushes = []; turns[1]!.o.on.text("还在说"); await wait(40); pool.store.flush();
    expect(pool.store.talks.has(k)).toBe(false); expect(fs.readdirSync(path.join(dir, "talks"))).toEqual([]); expect(fs.readdirSync(path.join(dir, "threads"))).toEqual([]); expect(pushes.filter((x) => x.t === "talk")).toEqual([]);
  });
  it("补的话它没读到就断了：下一轮重新送", async () => {
    deaf = true; const p = project(), k = tell(p, "a"); await wait(5); turns[0]!.o.on.session("s1"); turns[0]!.o.on.text("在做"); tell(p, "别忘了这个", { to: "same", talk: k }); turns[0]!.o.on.step("x1", "run", "ls"); await wait(40); expect(turns[0]!.heard).toEqual(["别忘了这个"]);
    turns[0]!.finish({ ok: false, why: "net", error: "断" }); await wait(5); pool.resume(k); await wait(5); expect(turns[1]!.o.prompt).toContain("别忘了这个");
  });
  it("存项目的文件坏了：用上一次打开时的那份", async () => {
    const p = project(); tell(p, "a"); await wait(5); await turns[0]!.say("好"); pool.shut(); pool = make(); pool.shut(); fs.writeFileSync(path.join(dir, "state.json"), "{坏"); pool = make();
    expect(pool.store.base.projects.map((x) => x.id)).toEqual([p]); expect(pool.store.talks.size).toBe(1);
  });
  it("它没等到回答就没了：原来的确认框收掉，Codex 任务停在原位等确认", async () => {
    const { k } = await go(); await turns[0]!.say("派了"); const a = ask(1); await wait(2); expect(talkOf(k).state).toBe("wait"); turns[1]!.finish({ ok: false, why: "error", error: "崩了" }); await wait(5);
    expect(await a).toEqual({ ok: false });
    expect(pool.asks).toHaveLength(1);
    expect(talkOf(k).jobs[0]).toMatchObject({ state: "wait", blocked: { who: "codex", why: "error" } });
    expect(pool.asks[0]!.options?.map(x => x.title)).toEqual(["继续由 CODEX 执行", "改派给 GEMINI"]);
    pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["改派给 GEMINI"] }); await wait(5);
    expect(turns[2]!.o.name).toBe("GEMINI"); expect(talkOf(k).jobs[0]!.who).toBe("gemini"); expect(talkOf(k).jobs[0]!.blocked).toBeUndefined();
  });
  it("总控问完就断了：你答了就接着往下", async () => {
    const k = tell(project(), "做"); await wait(5); await turns[0]!.call("ask_user", { question: "哪种？", options: [{ title: "宽的" }, { title: "窄的" }] }); turns[0]!.o.on.text("问你"); turns[0]!.finish({ ok: false, why: "net", error: "断" }); await wait(5);
    pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["宽的"] }); await wait(5); expect(turns).toHaveLength(2); expect(turns[1]!.o.prompt).toContain("宽的"); expect(kinds(k)).not.toContain("cut");
  });
  it("点了停下、它还没停稳：这时到点的补话不送进去，留到下一轮", async () => {
    slow = 60; const p = project(), k = tell(p, "做"); await wait(5); turns[0]!.o.on.text("在做"); tell(p, "还有这个", { to: "same", talk: k }); pool.stop(k); await wait(35);
    expect(turns[0]!.heard).toEqual([]); await wait(50); pool.resume(k); await wait(5); expect(turns.at(-1)!.o.prompt).toContain("还有这个");
  });
  it("等账号检查的那几秒里点了停下、退出：不再起进程，话还在", async () => {
    const was = members, real = accounts.check; let go!: () => void; members = [{ ...member("claude"), state: "checking" as const }, ...was.slice(1)]; accounts.check = () => new Promise<void>((r) => (go = r)) as never;
    try {
      const k = tell(project(), "第一句"); await wait(5); expect(turns).toHaveLength(0); pool.stop(k); go(); await wait(5); expect(turns).toHaveLength(0); expect(talkOf(k).state).toBe("done");
      expect(pool.store.talks.get(k)!.back.turning).toBeUndefined();
      members = was; pool.resume(k); await wait(5); expect(turns[0]!.o.prompt).toContain("第一句");
    } finally { accounts.check = real; members = was; }
  });
  it("旧会话找不到、正在重开的时候退出：那句话不丢也不重", async () => {
    const p = project(), k = tell(p, "a"); await wait(5); await turns[0]!.say("好"); tell(p, "第二句", { to: "same", talk: k }); await wait(5);
    turns[1]!.finish({ ok: false, why: "error", error: "no session" }); await wait(5); expect(turns).toHaveLength(3); pool.shut(); turns = []; pool = make(); pool.resume(k); await wait(5);
    expect(turns[0]!.o.prompt.split("第二句")).toHaveLength(2);
  });
  it("「都允许」连带放行了别的对话：那边也不再显示在等你，记录里有", async () => {
    const p = project(), a = tell(p, "a"), b = tell(p, "b"); await wait(5); const x = turns[0]!.o.on.ask({ kind: "run", title: "ls" }), y = turns[1]!.o.on.ask({ kind: "run", title: "pwd" }); await wait(2); expect(talkOf(b).state).toBe("wait");
    pool.answer({ id: pool.asks[0]!.id, do: "always" }); expect(await x).toEqual({ ok: true }); expect(await y).toEqual({ ok: true }); expect(talkOf(a).state).toBe("work"); expect(talkOf(b).state).toBe("work"); expect(talkOf(b).marks.at(-1)).toMatchObject({ kind: "ask", text: "pwd" });
  });
  it("存项目的文件成了别的东西：不拿它盖掉好的那份", async () => {
    const p = project(); pool.shut(); pool = make(); pool.shut(); fs.writeFileSync(path.join(dir, "state.json"), "[]"); pool = make(); expect(pool.store.base.projects.map((x) => x.id)).toEqual([p]);
  });
  it("叫停之后马上说别的：陆续停下的活不再多叫醒它一次，也不会被重新派", async () => {
    slow = 15; const { p, k } = await go([job("甲"), job("乙")]); pool.stop(k); tell(p, "换个话题", { to: "same", talk: k }); await wait(60);
    const after = turns.length; await turns.at(-1)!.say("好"); await wait(30); expect(turns).toHaveLength(after); expect(talkOf(k).state).toBe("done");
    tell(p, "再来", { to: "same", talk: k }); await wait(5); expect(turns.map((x) => x.o.prompt).join("\n")).not.toContain("NOT DONE");
  });
  it("一类活派给几个人：有人不在时，备选里同一个人不会补成两份", async () => {
    pool.setLanes([{ id: "review", name: "审查", hint: "", how: "all", team: [{ who: "grok" }, { who: "gemini" }], spare: [{ who: "gemini" }, { who: "codex" }] }]); left.grok = 0;
    const { k } = await go([job("看看", { lane: "review" })]); expect(talkOf(k).jobs.map((j) => j.who)).toEqual(["gemini", "codex"]);
  });
  it("总控按难度点名到某个模型：同一家排了两个模型时用 who@model；点到这一类里没有的模型就不派", async () => {
    const i = members.findIndex((m) => m.id === "codex"); members[i] = member("codex", { models: [{ id: "big", name: "Big" }, { id: "small", name: "Small" }] });
    pool.setLanes([{ id: "build", name: "实现", hint: "", how: "auto", team: [{ who: "codex", model: "big" }, { who: "codex", model: "small" }], spare: [] }]);
    const { k } = await go([job("难的", { who: "codex@big" }), job("简单的", { who: "codex@small" })]);
    expect(talkOf(k).ses.filter((x) => x.who === "codex").map((x) => x.model).sort()).toEqual(["big", "small"]);
    const lanesSent = turns[0]!.o.prompt;
    expect(lanesSent).toContain("Candidates: codex@big = CODEX Big; codex@small = CODEX Small");
  });
  it("原生会话丢失后换新对话：还在做的活说清是在做，不写成空的", async () => {
    const { p, k } = await go(); turns[0]!.o.on.session("s1"); turns[0]!.o.on.context(190000); await turns[0]!.say("派了"); delete pool.store.talks.get(k)!.back.boss!.id; tell(p, "进度？", { to: "same", talk: k }); await wait(5); expect(turns[2]!.o.session).toBeUndefined(); expect(turns[2]!.o.prompt).toContain("甲: still running");
  });
  it("没断过的对话点不出「接着做」", async () => { const k = tell(project(), "a"); await wait(5); await turns[0]!.say("好"); pool.resume(k); await wait(5); expect(turns).toHaveLength(1); });
  it("删掉正在做的对话：这一回合也算结束了", async () => { const { k } = await go(); pool.setTalk({ id: k, gone: "deleted" }); await wait(5); expect(talkOf(k).rounds.every((r) => r.to)).toBe(true); });
});

it("token 按成员、项目、天分开记；累计数不会重复加", async () => {
  const p = project(), k = tell(p, "a"); await wait(5); const on = turns[0]!.o.on;
  on.tokens({ in: 10, read: 0, write: 5, out: 1 }); on.tokens({ in: 12, read: 100, write: 5, out: 4 }); await turns[0]!.say("x");
  expect(talkOf(k).tokens.claude).toEqual({ in: 12, read: 100, write: 5, out: 4 }); expect(Object.values(pool.store.project(p)!.spend)).toEqual([121]);
});
it("项目：整个主目录不让当项目；同一个文件夹不重复建", () => {
  expect(() => pool.addProject({ path: os.homedir(), boss: "claude" })).toThrow(); expect(project()).toBe(project()); expect(() => pool.addProject({ path: dir, boss: "nobody" })).toThrow();
});
it("界面按推送拼出来的线，和存下来的一样", async () => {
  const p = project(), k = tell(p, "a"); await wait(5); const { on } = turns[0]!.o;
  on.text("\n\n你"); on.text("好"); on.step("1", "run", "ls"); on.stepEnd("1", true, "a"); on.step("2", "read", "b"); on.stepEnd("2", false, ""); tell(p, "补", { to: "same", talk: k }); await wait(40); await turns[0]!.say("完");
  const l: Item[] = [];
  for (const x of pushes) {
    if (!("thread" in x) || x.thread !== k) continue;
    if (x.t === "thread-reset") throw Error("普通对话不应要求重取整段记录");
    const i = l.findIndex((y) => y.id === (x.t === "item" ? x.item.id : x.id));
    if (x.t === "item") { if (i < 0) l.push(x.item); else if (l[i]!.at !== x.item.at) { l.splice(i, 1); l.push(x.item); } else l[i] = x.item; }
    else if (x.t === "item-gone") l.splice(i, 1);
    else if (x.t === "add") (l[i] as { text: string }).text += x.text;
    else if (x.t === "step") { const s = (l[i] as Extract<Item, { t: "steps" }>).list, j = s.findIndex((y) => y.id === x.step.id); if (j < 0) s.push(x.step); else s[j] = x.step; }
  }
  expect(l).toEqual(JSON.parse(JSON.stringify(items(k)))); expect(l[1]).toMatchObject({ t: "say", text: "你好" }); expect(l[2]).toMatchObject({ t: "steps", list: [{ ok: true }, { ok: false }] });
});

it("套餐用不了的那家：记下来，停在原成员等明确改派，不叫人去重新登录", async () => {
  const barred: string[] = []; (accounts as { barred?: (id: string, why: string) => void }).barred = (id) => void barred.push(id);
  const p = project(), k = tell(p, "做"); await wait(5); await turns[0]!.call("dispatch", { jobs: [job("实现")] }); await turns[0]!.say("派了");
  turns[1]!.finish({ ok: false, why: "plan", error: "CODEX 的套餐现在用不了这一项" }); await wait(10);
  expect(barred).toEqual(["codex"]); expect(turns).toHaveLength(2);
  expect(talkOf(k).jobs[0]).toMatchObject({ state: "wait", blocked: { who: "codex", why: "plan" } });
  expect(pool.asks[0]!.options?.map(x => x.title)).toEqual(["继续由 CODEX 执行", "改派给 GEMINI"]);
  pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["改派给 GEMINI"] }); await wait(5);
  expect(turns[2]!.o.name).toBe("GEMINI"); expect(talkOf(k).jobs[0]!.who).toBe("gemini");
  delete (accounts as { barred?: unknown }).barred;
});
describe("项目管理：未读、短标题、文件夹挪走", () => {
  it("第一轮让总控顺手起标题：摘出来当标题，不进正文；你改过名就不再起", async () => {
    const p = project(), k = tell(p, "帮我看看首页为什么这么慢，顺便把图片压一压"); await wait(5);
    expect(turns[0]!.o.prompt).toContain("Title:"); expect(talkOf(k).auto).toBe(true);
    turns[0]!.o.on.session("n1"); turns[0]!.o.on.text("Tit"); turns[0]!.o.on.text("le: 首页提速\n\n先看了"); turns[0]!.o.on.text("网络面板。"); turns[0]!.o.on.pause(); turns[0]!.finish(); await wait(5);
    expect(talkOf(k).title).toBe("首页提速"); expect(items(k).find((x) => x.t === "say")).toMatchObject({ text: "先看了网络面板。" });
    tell(p, "接着", { to: "same", talk: k }); await wait(5); expect(turns[1]!.o.prompt).toBe("接着");
    // 先动手、后说话：标题那一行在几步之后才来，照样认得出
    const d = tell(p, "先看再说"); await wait(5); const n = turns.length - 1;
    turns[n]!.o.on.step("s1", "read", "a.txt"); turns[n]!.o.on.stepEnd("s1", true, ""); turns[n]!.o.on.pause(); turns[n]!.o.on.text("Title: 看文件\n\n看完了。"); turns[n]!.o.on.pause(); turns[n]!.finish(); await wait(5);
    expect(talkOf(d).title).toBe("看文件"); expect(items(d).filter((x) => x.t === "say").at(-1)).toMatchObject({ text: "看完了。" });
    // 它没按说的来：原样当正文，标题不动
    const b = tell(p, "第二件"); await wait(5); await turns.at(-1)!.say("直接回了一句"); expect(talkOf(b).title).toBe("第二件"); expect(items(b).find((x) => x.t === "say")).toMatchObject({ text: "直接回了一句" });
    // 只有标题没有正文、连换行都没有
    const c = tell(p, "第三件"); await wait(5); turns.at(-1)!.o.on.text("**Title:** 「第三件事」"); turns.at(-1)!.finish(); await wait(5); expect(talkOf(c).title).toBe("第三件事");
    pool.setTalk({ id: c, title: "我起的名字" }); expect(talkOf(c).auto).toBeUndefined();
  });
  it("做完了没看过算未读；正看着的、看过的不算", async () => {
    const { unread } = await import("../../../product/contract");
    const p = project(), k = tell(p, "做"); await wait(5); expect(unread(talkOf(k))).toBe(false);
    await wait(3); await turns[0]!.say("好了"); expect(unread(talkOf(k))).toBe(true);
    await wait(3); pool.setTalk({ id: k, seen: true }); expect(unread(talkOf(k))).toBe(false);
    tell(p, "再来", { to: "same", talk: k }); await wait(8); await turns[1]!.say("又好了"); expect(unread(talkOf(k))).toBe(true);
    pool.setTalk({ id: k, gone: "archived" }); expect(unread(talkOf(k))).toBe(false);
  });
  it("文件夹挪走了：标出来、发不了话；重新指过去以后照常，记着的文件跟着换", async () => {
    const p = project(); fs.writeFileSync(path.join(work, "README.md"), "x"); pool.addMemo({ project: p, text: path.join(work, "README.md"), file: true });
    const moved = `${work}-moved`; fs.renameSync(work, moved); pushes = [];
    await pool.folders(); expect(pool.store.base.projects[0]!.lost).toBe(true); expect(pushes.filter((x) => x.t === "project")).toHaveLength(1);
    expect(() => tell(p, "做")).toThrow("项目文件夹不存在");
    await expect(pool.setProject({ id: p, path: "/" })).rejects.toThrow("目录范围过大"); await expect(pool.setProject({ id: p, path: path.join(moved, "nope") })).rejects.toThrow("无法打开该文件夹");
    await pool.setProject({ id: p, path: moved });
    const now = pool.store.base.projects[0]!; expect(now.lost).toBeUndefined(); expect(now.path).toBe(fs.realpathSync(moved)); expect(now.memo[0]!.text).toBe(path.join(fs.realpathSync(moved), "README.md"));
    tell(p, "做"); await wait(5); expect(turns[0]!.o.cwd).toBe(fs.realpathSync(moved));
    fs.renameSync(moved, work);
  });
});
describe("断线自动接回", () => {
  beforeEach(() => {
    pool.shut();
    vi.useFakeTimers();
    stall = 1000;
    pool = make();
    accounts.fresh = vi.fn(async () => {});
  });
  afterEach(() => { delete accounts.fresh; pool.shut(); vi.useRealTimers(); });
  const advance = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  async function open(worker: boolean) {
    const p = project(), k = tell(p, "第一件事");
    await advance();
    if (worker) {
      await turns[0].call("dispatch", { jobs: [job("子任务")] });
      turns[0].finish();
      await advance();
    }
    const i = Number(worker), turn = turns[i], m = members[i];
    turn.o.on.session("original");
    return { p, k, turn, m, i };
  }

  it("换配置排队的消息不混进前一轮的摘录", async () => {
    const { p, k, turn } = await open(false);
    delete pool.store.talks.get(k)!.back.boss!.id;
    turn.finish({ ok: false, why: "net" }); await advance();
    tell(p, "另选权限", { to: "same", talk: k, perm: "plan" });
    await advance(5000);
    expect(turns[1].o.prompt).not.toContain("另选权限");
    turns[1].o.on.session("new"); turns[1].finish(); await advance();
    expect(turns[2].o.prompt.match(/另选权限/g)).toHaveLength(1);
    expect(turns[2].o.mode).toBe("plan");
  });

  it("审批后还有第二问，停止时不再弹出来", async () => {
    const { k, turn } = await open(false);
    const question = { question: "选择", multi: false, options: [{ title: "甲" }] };
    const answered = turn.o.on.ask({ kind: "choice", title: "选择", questions: [question, question] });
    pool.answer({ id: pool.asks[0].id, do: "choose", picks: ["甲"] });
    pool.stop(k); await advance();
    expect(pool.asks).toHaveLength(0);
    expect(await answered).toEqual({ ok: false });
  });

  it.each([false, true])("说不清原因的断开先在原会话重试两次，还不行才换新会话（子任务：%s）", async worker => {
    if (worker) pool.setLanes([{ ...lanes[0]!, team: [{ who: "gemini" }], spare: [] }]);
    const { p, k, turn } = await open(worker);
    if (!worker) { turn.o.on.text("ok"); turn.finish(); await advance(); tell(p, "第二件事", { to: "same", talk: k }); await advance(); }
    else {
      turn.finish({ ok: false, why: "net" }); await advance(5000);
    }
    const from = turns.length - 1, odd = { ok: false, why: "error" as const, error: "Claude 意外退出（1）", detail: "failed to record rollout items: thread 401 not found" };
    expect(turns[from]!.o.session).toBe("original");
    turns[from]!.finish(odd); await advance();
    expect(turns).toHaveLength(from + 1);
    expect([...(talkOf(k).pause?.more ?? []), talkOf(k).pause].some(x => x?.why === "silent")).toBe(true);
    await advance(5000);
    expect(turns[from + 1]!.o.session).toBe("original");
    turns[from + 1]!.finish(odd); await advance(20000);
    expect(turns[from + 2]!.o.session).toBe("original");
    turns[from + 2]!.finish(odd); await advance();
    expect(turns).toHaveLength(from + 4);
    expect(turns[from + 3]!.o.session).toBeUndefined();
    expect(turns[from + 3]!.o.prompt).toContain(worker ? "子任务" : "第二件事");
  });
  it.each([false, true])("进程名额用完时一直留着原会话，三次都起不来就停下说明（子任务：%s）", async worker => {
    const { k, turn, i } = await open(worker);
    const full = { ok: false, why: "net" as const, crowded: true as const, error: "名额用完" };
    turn.finish(full); await advance();
    const pauses = [talkOf(k).pause!, ...(talkOf(k).pause!.more ?? [])];
    expect(pauses.some(x => x.why === "crowded")).toBe(true);
    for (const [n, ms] of [5000, 20000, 60000].entries()) {
      await advance(ms);
      expect(turns[i + 1 + n]!.o.session).toBe("original");
      turns[i + 1 + n]!.finish(full); await advance();
    }
    const s = pool.store.talks.get(k)!;
    if (worker) expect(Object.values(s.back.ses).some(x => x.id === "original")).toBe(true);
    else {
      expect(s.back.boss!.id).toBe("original");
      expect(items(k).at(-1)).toMatchObject({ t: "cut", why: "error", text: "名额用完" });
    }
  });
  it("已交回的任务在重连后不会被同一条派单再次启动", async () => {
    const { k, turn } = await open(false);
    const args = { jobs: [job("检查")] };
    await turn.call("dispatch", args);
    await advance();
    turns[1].finish();
    turn.finish({ ok: false, why: "net" });
    await advance(5000);
    expect(turns[2].o.prompt).toContain("检查");
    await turns[2].call("dispatch", args);
    await advance();
    expect(talkOf(k).jobs).toHaveLength(1);
    expect(turns).toHaveLength(3);
  });

  it("停止时撤掉正在探测的登录等待，迟到的答复不能唤醒总控", async () => {
    const { k, turn } = await open(false);
    let release!: () => void;
    accounts.fresh = () => new Promise<void>(resolve => { release = resolve; });
    turn.finish({ ok: false, why: "login" });
    await advance(5000);
    pool.stop(k);
    expect(talkOf(k).state).toBe("done");
    release(); await advance(90000);
    expect(turns).toHaveLength(1);
  });

  it("首轮额度探测没有返回时，到点仍能重新查实并接回", async () => {
    const { m, turn } = await open(false);
    const reset = Date.now() + 40000;
    m.wins = [{ name: "5h", left: 0, reset }];
    accounts.fresh = async (_, due) => {
      if (!due) return new Promise<void>(() => {});
      m.wins = [{ name: "5h", left: 80 }];
      delete left.claude;
    };
    turn.finish({ ok: false, why: "quota" });
    await advance(40000);
    expect(turns).toHaveLength(2);
  });

  it("登录抖动时排队，恢复只送一次", async () => {
    const { p, k, turn, m } = await open(false);
    turn.finish({ ok: false, why: "login" });
    await advance();
    m.state = "login";
    tell(p, "第二件事", { to: "same", talk: k });
    await advance(4999);
    expect(turns).toHaveLength(1);
    m.state = "ready";
    await advance(1);
    expect(accounts.fresh).toHaveBeenCalledWith(["claude"], true);
    expect(turns[1].o.prompt.match(/第二件事/g)).toHaveLength(1);
    expect(turns[1].o.prompt).toContain("第一件事");
    turns[1].finish();
    await advance(90000);
    expect(turns).toHaveLength(2);
  });

  for (const worker of [false, true]) describe(worker ? "子任务" : "总控", () => {
    it("确认掉登录，外部登录后自动接回", async () => {
      const { k, m, turn, i } = await open(worker);
      turn.finish({ ok: false, why: "login" });
      m.state = "login";
      await advance(5000);
      expect(talkOf(k).pause?.ask).toBe(true);
      m.state = "ready";
      await advance(15000);
      expect(turns[i + 1].o.session).toBe("original");
      expect(talkOf(k).pause).toBeUndefined();
    });
    it("命令行自行退避时计入活动，静默两次接回，第三次停止", async () => {
      const { k, turn, i } = await open(worker);
      turn.o.on.step("step", "run", "touch marker");
      turn.o.on.stepEnd("step", true, "");
      turn.o.on.retry!(3, 10, 4000);
      await advance(4000);
      expect(talkOf(k).pause).toMatchObject({ tries: 3, api: { max: 10 } });
      expect(turn.stopped).toBe(false);
      await advance(3000);
      expect(turns[i + 1].o.prompt).toContain('["run","touch marker","done"]');
      expect(turns[i + 1].o.session).toBe("original");
      await advance(6000);
      expect(turns[i + 2].o.session).toBe("original");
      await advance(15000);
      expect(turns).toHaveLength(i + 3);
      expect(talkOf(k).pause).toBeUndefined();
      expect(worker ? talkOf(k).jobs[0].blocked?.why : kinds(k).at(-1)).toBe(worker ? "error" : "cut");
    });
    it("断网三次退避后停下", async () => {
      const { k, i } = await open(worker);
      for (const ms of [5000, 20000, 60000, 90000]) {
        turns.at(-1)!.finish({ ok: false, why: "net" });
        await advance(ms);
      }
      expect(turns).toHaveLength(i + 4);
      expect(talkOf(k).pause).toBeUndefined();
    });
    it("重启时还在查账号，查完接上", async () => {
      const { m, i } = await open(worker);
      pool.shut(false);
      m.state = "checking";
      pool = make(); pool.carryOn();
      await advance(10000);
      expect(turns).toHaveLength(i + 1);
      m.state = "ready"; await advance(2000);
      expect(turns[i + 1].o.session).toBe("original");
    });
    it.each(["login", "net", "silent", "ask", "checking", "busy"])("等待 %s 时立即停止", async why => {
      const { m, k, turn, i } = await open(worker);
      if (why === "checking") {
        pool.shut(false); m.state = "checking"; pool = make(); pool.carryOn();
      } else if (why === "busy") turn.o.on.retry!(2, 4, 6000);
      else if (why === "silent") await advance(1000);
      else {
        if (why === "ask") m.state = "login";
        turn.finish({ ok: false, why: why === "net" ? "net" : "login" });
      }
      await advance(why === "ask" ? 5000 : 0);
      expect(talkOf(k).pause).toBeDefined();
      if (worker) pool.stopJob(k, talkOf(k).jobs[0].id); else pool.stop(k);
      await advance();
      expect(talkOf(k).pause).toBeUndefined();
      expect(talkOf(k).state).toBe("done");
      m.state = "ready"; await advance(90000);
      expect(turns).toHaveLength(i + 1);
    });
  });
});

describe("卡住了", () => {
  const begin = async (jobs: object[]) => { const n = turns.length, p = project(), k = tell(p, "做"); await wait(5); const out = await turns[n]!.call("dispatch", { jobs }); await turns[n]!.say("派了"); return { p, k, out }; };
  it("几分钟一点动静都没有：回原会话；跑着命令、等你点头的不算", async () => {
    stall = 400; pool.shut(); pool = make();
    const { k } = await begin([job("实现")]); const first = turns[1]!;
    first.o.on.step("s1", "run", "npm test"); await wait(700); expect(first.stopped).toBe(false);
    first.o.on.stepEnd("s1", true, ""); const a = first.o.on.ask({ kind: "run", title: "ls" }); await wait(700); expect(first.stopped).toBe(false);
    pool.answer({ id: pool.asks[0]!.id, do: "yes" }); await a;
    // 哪件活停下来问的，答完记在那一问上：总览里要把它挂到那件活底下
    expect(talkOf(k).marks.at(-1)).toMatchObject({ kind: "ask", text: "ls", job: talkOf(k).jobs[0]!.id });
    await vi.waitFor(() => expect(first.stopped).toBe(true));
    expect(talkOf(k).pause?.why).toBe("silent");
    pool.resume(k); await wait(5);
    expect(turns[2]!.o.name).toBe("CODEX");
    expect(turns[2]!.o.prompt).toContain("npm test");
    await turns[2]!.say("做完了"); expect(talkOf(k).jobs[0]!.cut).toBeUndefined();
  });
  it("每件活记着一路上的动静：只在想也算，隔一阵推一次，不是来一个字推一次", async () => {
    const { k } = await begin([job("实现")]), run = turns[1]!, one = () => talkOf(k).jobs[0]!;
    const base = one().from, clock = vi.spyOn(Date, "now");
    const at = (s: number, fn: () => void) => { clock.mockReturnValue(base + s * 1000); fn(); };
    try {
      at(1, () => run.o.on.think("")); // 头一下就推，界面马上知道它动了
      pushes = [];
      for (let s = 2; s <= 9; s++) at(s, () => { run.o.on.think(""); run.o.on.think(""); });
      expect(pushes.filter((x) => x.t === "talk")).toHaveLength(0);
      expect(one().trail).toEqual({ every: 1, n: "0999999999", k: 1, at: 9 });
      at(20, () => run.o.on.think(""));
      const sent = pushes.filter((x) => x.t === "talk");
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ talk: { jobs: [{ trail: { at: 20 } }] } });
      at(30, () => run.o.on.step("s", "read", "a.ts"));
      expect(one().trail!.at).toBe(30);
    } finally { clock.mockRestore(); }
    await run.say("做完了"); await wait(5);
    expect(one().state).toBe("done"); expect(one().trail!.n.length).toBeLessThanOrEqual(96);
  });
});

describe("这段对话自己的分工、总控的模型", () => {
  it("分工来源：首句、改默认、调整和恢复、旧记录都按各自来源落盘", () => {
    const p = project(), k = tell(p, "开始"), next = [lanes[1]!];
    const disk = () => JSON.parse(fs.readFileSync(path.join(dir, "talks", k + ".json"), "utf8")).talk;
    expect(disk()).toMatchObject({ stock: true, lanes });
    pool.setLanes(next);
    tell(p, "续聊", { talk:k, to:"same" });
    expect(disk()).toMatchObject({ stock: true, lanes });
    const pulse = storage.pulse(talkOf(k));
    pool.plan({ talk:k, lanes });
    expect(storage.pulse(talkOf(k))).not.toBe(pulse);
    expect(disk()).not.toHaveProperty("stock");
    pool.plan({ talk:k, lanes:null });
    expect(disk()).toMatchObject({ stock:true, lanes:next });
    pool.setLanes(lanes);
    delete talkOf(k).stock;
    tell(p, "旧记录", { talk:k, to:"same" });
    expect(disk().lanes).toEqual(next);
    expect(disk()).not.toHaveProperty("stock");
    delete talkOf(k).lanes;
    tell(p, "补记", { talk:k, to:"same" });
    expect(disk()).toMatchObject({ stock:true, lanes });
    expect(talkOf(tell(p, "自选", { lanes })).stock).toBeUndefined();
  });
  it("分工回弹：首句保存快照，旧对话续聊时补记，以后各自独立", () => {
    const p = project(), k = tell(p, "开始"), old = tell(p, "旧版");
    delete talkOf(old).lanes;
    pool.setLanes([lanes[1]!]);
    tell(p, "继续", { talk:old, to:"same" });
    pool.setLanes([lanes[0]!]);
    tell(p, "继续", { talk:k, to:"same" });
    expect(talkOf(k).lanes).toEqual(lanes);
    expect(talkOf(old).lanes).toEqual([lanes[1]]);
    expect(talkOf(old).lanes?.[0]).not.toBe(pool.lanes()[0]);
  });
  it("分工回弹：运行中换顺序和强度按本段的分类保存，不跟默认增删，也不改磁盘默认", () => {
    const k = tell(project(), "开始");
    pool.setLanes([lanes[0]!]);
    pool.store.flush();
    const disk = () => JSON.stringify(JSON.parse(fs.readFileSync(path.join(dir,"state.json"),"utf8")).lanes);
    const prior = disk(), own = structuredClone(lanes);
    own[1]!.team.reverse();
    own[1]!.team[0]!.effort = "high";
    pool.plan({ talk:k, lanes:own });
    expect(disk()).toBe(prior);
    expect(talkOf(k).lanes).toEqual(own);
    expect(JSON.parse(fs.readFileSync(path.join(dir,"talks",k+".json"),"utf8")).talk.lanes).toEqual(own);
  });
  it("分工回弹：默认表写盘失败时不推送假结果，重试立即落盘", () => {
    const write = vi.spyOn(pool.store as unknown as { saveJson():void }, "saveJson");
    write.mockImplementationOnce(() => { throw new Error("ENOSPC"); });
    try {
      expect(() => pool.setLanes([lanes[1]!])).toThrow("未保存");
      expect(pool.lanes()).toEqual(lanes);
      pool.setLanes([lanes[1]!]);
      expect(JSON.parse(fs.readFileSync(path.join(dir,"state.json"),"utf8")).lanes).toEqual([lanes[1]]);
    } finally { write.mockRestore(); }
  });
  it("这段对话自己的分工：只管这一段；写了强度的照写的；和分工表一样也保存", async () => {
    const p = project(), mine: Lane[] = [{ ...lanes[0]!, team: [{ who: "gemini", effort: "high" }], spare: [] }, lanes[1]!];
    const k = tell(p, "做", { lanes: mine }); await wait(5);
    expect(talkOf(k).lanes?.[0]!.team).toEqual([{ who: "gemini", effort: "high" }]); expect(turns[0]!.o.prompt).toContain("gemini = GEMINI"); expect(turns[0]!.o.prompt).not.toContain("codex = CODEX");
    await turns[0]!.call("dispatch", { jobs: [job("实现", { effort: "low" })] }); await wait(5);
    expect(talkOf(k).jobs[0]!.who).toBe("gemini"); expect(talkOf(k).ses[0]!.effort).toBe("high");
    // 别的对话还是照分工表；总控定的强度在没写的时候才算数
    const n = turns.length, other = tell(p, "另一件"); await wait(5);
    expect(talkOf(other).lanes).toEqual(lanes); await turns[n]!.call("dispatch", { jobs: [job("实现", { effort: "low" })] }); await wait(5);
    expect(talkOf(other).jobs[0]!.who).toBe("codex"); expect(talkOf(other).ses[0]!.effort).toBe("low");
    expect(talkOf(tell(p, "第三件", { lanes })).lanes).toEqual(lanes);
  });
  it("不说话也能改，改完马上算数；放回默认就复制当前分工表", async () => {
    const p = project(), k = tell(p, "做"); await wait(5);
    pool.plan({ talk: k, lanes: [{ ...lanes[0]!, team: [{ who: "grok" }] }] }); expect(talkOf(k).lanes?.map((l) => l.id)).toEqual(["build", "review"]);
    await turns[0]!.call("dispatch", { jobs: [job("实现")] }); await wait(5); expect(talkOf(k).jobs[0]!.who).toBe("grok");
    const many = ["a", "b", "c", "d", "e", "f", "g"].map((model) => ({ who: "grok", model }));
    pool.plan({ talk: k, lanes: [{ ...lanes[0]!, team: many }] }); expect(talkOf(k).lanes![0]!.team).toHaveLength(6);
    pool.plan({ talk: k, lanes: null });
    pool.setLanes([lanes[1]!]);
    expect(talkOf(k).lanes).toEqual(lanes);
    expect(() => pool.plan({ talk: k, lanes: [{ ...lanes[0]!, name: "" }] })).toThrow();
  });
  it("一段对话的总控不能换；换模型和强度会记下来，对话里留一行", async () => {
    members[0] = member("claude", { models: [{ id: "claude-1", name: "claude 1" }, { id: "claude-2", name: "claude 2" }] });
    const p = project(), k = tell(p, "第一句"); await wait(5); await turns[0]!.say("第一轮做完了");
    expect(talkOf(k).leads).toMatchObject([{ who: "claude", model: "claude-1", effort: "medium" }]); expect(talkOf(k).leads![0]!.at).toBe(talkOf(k).at);
    expect(() => pool.send({ project: p, to: "same", talk: k, mode: "split", boss: "codex", model: "codex-1", effort: "high", perm: "ask", text: "换个人接着做" })).toThrow(); expect(talkOf(k).boss).toBe("claude"); expect(turns).toHaveLength(1);
    pool.send({ project: p, to: "same", talk: k, mode: "split", boss: "claude", model: "claude-2", effort: "high", perm: "ask", text: "接着做" }); await wait(5);
    expect(turns[1]!.o.name).toBe("CLAUDE"); expect(talkOf(k).leads).toMatchObject([{ who: "claude", model: "claude-1" }, { who: "claude", model: "claude-2", effort: "high" }]); expect(talkOf(k).leads![1]!.at).toBeGreaterThan(talkOf(k).leads![0]!.at);
    expect(items(k).filter((x) => x.t === "note" && x.note.k === "lead")).toMatchObject([{ note: { k: "lead", from: "claude", to: "claude", model: "claude-2", effort: "high" } }]);
    // 同一个模型和强度接着说，不重复记
    await turns[1]!.say("第二轮做完了"); pool.send({ project: p, to: "same", talk: k, mode: "split", boss: "claude", model: "claude-2", effort: "high", perm: "ask", text: "再来" }); await wait(5);
    expect(talkOf(k).leads).toHaveLength(2);
  });
});

describe("在别处接着说", () => {
  it("接管外部会话时沿用 Claude 记录里的模型、推理强度和速度", async () => {
    members[0].models = [{ id: "claude-opus-5-5", name: "Opus 5.5", efforts: ["low", "medium", "high", "xhigh", "max"], fast: "fast" }];
    const p = project(), root = path.join(dir, ".claude/projects/work"), file = path.join(root, "settings.jsonl");
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(file, [
      { type: "user", cwd: work, message: { content: "first" } },
      { type: "api-request", params: { model: "claude-opus-5-5", output_config: { effort: "max" } } },
      { type: "assistant", message: { model: "claude-opus-5-5", usage: { speed: "fast" }, content: "done", stop_reason: "end_turn" }, effort: "max" },
    ].map(x => JSON.stringify(x)).join("\n"));
    ps = "";
    const adopted = await pool.adopt({ project: p, who: "claude", id: "settings" });
    expect(talkOf(adopted.talk)).toMatchObject({ model: "claude-opus-5-5", effort: "max", fast: true });
  });

  it("刷新忙闲，并发接入只建一段，接着原会话带团队", async () => {
    const p = project(), root = path.join(dir, ".claude/projects/work");
    fs.mkdirSync(root, { recursive: true });
    for (const id of ["original", "worker"]) fs.writeFileSync(path.join(root, id + ".jsonl"), [
      { type: "user", cwd: work, message: { content: "first" }, timestamp: 1700000000 },
      { type: "assistant", message: { content: "second", model: "other" }, timestamp: 1700000002 },
    ].map(r => JSON.stringify(r)).join("\n"));
    const c = { project: p, who: "claude", id: "original" };
    expect((await pool.outside(p)).list).toHaveLength(2);
    ps = "claude --resume=original";
    await expect(pool.adopt(c)).rejects.toThrow(/回复/);
    // 那边说完了：记录里最后一句带上 end_turn。进程还带着会话号（桌面端停着也不退）也能接。
    fs.appendFileSync(path.join(root, "original.jsonl"), "\n" + JSON.stringify({ type: "assistant", message: { content: "third", model: "other", stop_reason: "end_turn" }, timestamp: 1700000004 }));
    members[0].state = "login";
    await expect(pool.adopt(c)).rejects.toThrow(/登录/);
    ps = "";
    members[0].state = "ready"; members[0].models.push({ id: "other", name: "Other" });
    const [a, b] = await Promise.all([pool.adopt(c), pool.adopt(c)]);
    expect(a).toEqual(b); expect(pool.store.talks.size).toBe(1);
    const k = talkOf(a.talk);
    expect(k).toMatchObject({ native: "original", adopted: true, model: "other", title: "first", mode: "split", rounds: [{ from: 1700000000000, to: 1700000004000 }] });
    expect(k.auto).toBeUndefined(); expect(k.marks).toHaveLength(1); expect(kinds(k.id)).toEqual(["me", "say", "say"]);
    pool.store.talks.get(k.id)!.back.ses.worker = { id: "worker", who: "claude", model: "other" };
    expect((await pool.outside(p)).list).toEqual([]);
    tell(p, "continue", { to: "same", talk: k.id, model: "other" }); await wait(5);
    expect(turns[0].o.session).toBe("original"); expect(turns[0].o.prompt).toContain("From now on you lead a team");
    expect(turns[0].o.prompt).toContain("Delegate only via dispatch");
    expect(turns[0].o.prompt).not.toContain("For Terminal steps");
    expect(turns[0].o.system).toContain("For Terminal steps");
    await turns[0].say("ok");
    expect(await pool.adopt(c)).toEqual(a);
  });
  it("订阅推送和补旧记录，桌面应用只用假的打开命令", async () => {
    const p = project(), k = tell(p, "first");
    expect(pool.where(k)).toEqual({});
    await wait(5); await turns[0].say("ok");
    expect(pushes.some(x => x.t === "talk" && x.talk.native === "native-1")).toBe(true);
    expect(pool.where(k).app).toBeUndefined();
    members[0].app = { has: true };
    expect(pool.where(k)).toEqual({ app: "Claude", terminal: "cd '" + work + "' && claude --resume native-1" });
    await pool.show(k);
    members[1].app = { has: true };
    const c = tell(p, "next", { boss: "codex" }); await wait(5); await turns[1].say("ok");
    expect(pool.where(c).app).toBe("ChatGPT"); await pool.show(c);
    expect(opened).toEqual(["claude://resume?session=native-1", "codex://threads/native-2"]);
    delete talkOf(k).native; pool.store.saveTalk(pool.store.talks.get(k)!);
    pool.shut(); pool = make(); expect(talkOf(k).native).toBe("native-1");
  });
  it("API 的会话号即使重启也不公开", async () => {
    members.push(member("api-test", { kind: "api", harness: "claude", app: { has: true } }));
    const k = tell(project(), "first", { boss: "api-test" });
    await wait(5); await turns[0].say("done");
    expect(pool.store.talks.get(k)?.back.boss?.id).toBe("native-1");
    expect(pool.where(k)).toEqual({});
    pool.shut(); pool = make(); expect(talkOf(k).native).toBeUndefined();
  });
});

describe("按家同步", () => {
  const write = (id: string, busy = false, at = Date.now()) => {
    const root = path.join(dir, ".claude/projects/p"), file = path.join(root, id + ".jsonl");
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ type: "user", cwd: work, message: { content: id } }) + "\n");
    if (!busy) answer(file);
    fs.utimesSync(file, new Date(at), new Date(at));
    return file;
  };
  const answer = (file: string) => fs.appendFileSync(file, JSON.stringify({ type: "assistant", message: { content: "ok", stop_reason: "end_turn" } }) + "\n");
  const sync = async (who = "claude") => {
    pool.sync(who);
    await vi.waitFor(() => expect(pool.syncs().find(x => x.who === who)?.state).toBe("ok"), { interval: 10, timeout: 8000 });
    return pool.syncs().find(x => x.who === who)!;
  };
  const record = (file: string, id: string, input: number, timestamp = Date.now(), isSidechain = false) =>
    fs.appendFileSync(file, JSON.stringify({ type: "assistant", timestamp, isSidechain, message: {
      id, content: "ok", stop_reason: "end_turn", usage: { input_tokens: input, cache_read_input_tokens: 3,
        cache_creation_input_tokens: 2, output_tokens: 1 }
    } }) + "\n");

  it("读取外部设置期间跟读已推进，迟到的结果不能回退游标", async () => {
    project();
    write("concurrent");
    await sync();
    const s = [...pool.store.talks.values()][0]!;
    s.talk.state = "wait";
    const before = s.back.cursor!;
    const after = { ...before, pos: before.pos + 10 };
    const read = vi.spyOn(external, "read").mockImplementationOnce(async () => {
      s.back.cursor = after;
      return { cursor: before, lines: [], skipped: 0, settings: { model: "old" } };
    });
    try {
      await sync();
      expect(read).toHaveBeenCalledOnce();
      expect(s.back.cursor).toBe(after);
      expect(s.talk.model).not.toBe("old");
    } finally {
      read.mockRestore();
    }
  });

  it("接入算全份，按请求日期记账，跨游标更新最后一条，本地回合不重算", async () => {
    const p = project(), file = write("usage");
    const yesterday = Date.now() - 86400000, ancient = Date.now() - 40 * 86400000;
    record(file, "old", 20, ancient);
    for (let i = 0; i < 65; i++) record(file, String(i), 4, yesterday);
    record(file, "last", 99, yesterday);
    record(file, "last", 6, yesterday);
    record(file, "side", 99, yesterday, true);
    await sync();
    const k = [...pool.store.talks.values()][0].talk;
    expect(k.tokens.claude).toEqual({ in: 286, read: 201, write: 134, out: 67 });
    expect(k.used).toBe(11);
    expect(pool.store.base.days).toEqual({ [dayOf(yesterday)]: { claude: { in: 266, read: 198, write: 132, out: 66 } } });
    expect(pool.store.project(p)!.spend).toEqual({ [dayOf(yesterday)]: 662 });
    record(file, "last", 9, yesterday);
    record(file, "next", 11);
    await sync(); await sync();
    expect(k.tokens.claude.in).toBe(300);
    expect(k.used).toBe(16);
    expect(pool.store.project(p)!.spend[dayOf(yesterday)]).toBe(665);
    tell(p, "local", { to: "same", talk: k.id });
    await wait(5);
    turns[0].o.on.tokens({ in: 10, read: 3, write: 2, out: 1 });
    record(file, "local", 10);
    await turns[0].say("ok");
    await sync();
    expect(k.tokens.claude.in).toBe(310);
    expect(pool.store.project(p)!.spend[dayOf()]).toBe(33);
    const input = k.cap + 1;
    record(file, "full", input);
    await sync();
    expect(k.used).toBe(input + 3 + 2);
  });

  it("补记本地回合之前的外部请求只补账，不回退最新上下文", async () => {
    const p = project(), file = write("backfill");
    await sync();
    const s = [...pool.store.talks.values()][0]!;
    tell(p, "local", { to: "same", talk: s.talk.id });
    await vi.waitFor(() => expect(turns).toHaveLength(1), { interval: 5 });
    turns[0]!.o.on.context(48500);
    await turns[0]!.say("ok");
    await vi.waitFor(() => expect(s.back.cursor?.usage).toBeDefined(), { interval: 5 });
    record(file, "older", 30, Date.now() - 60000);
    s.back.cursor = { kind: "bytes", pos: fs.statSync(file).size };
    await sync();
    expect(s.talk.tokens.claude).toEqual({ in: 30, read: 3, write: 2, out: 1 });
    expect(s.talk.used).toBe(48500);
    record(file, "later", 12);
    await sync();
    expect(s.talk.used).toBe(17);
  });

  it("本地回合结束时记录暂不可读，重启后不会把已记账的历史再补一遍", async () => {
    const p = project(), file = write("offline");
    record(file, "outside", 15);
    await sync();
    const k = [...pool.store.talks.values()][0].talk;
    tell(p, "local", { to: "same", talk: k.id });
    await wait(5);
    turns[0].o.on.tokens({ in: 10, read: 3, write: 2, out: 1 });
    record(file, "inside", 10);
    fs.renameSync(file, file + ".away");
    await turns[0].say("ok");
    pool.shut();
    fs.renameSync(file + ".away", file);
    pool = make();
    await sync();
    expect(talkOf(k.id).tokens.claude.in).toBe(25);
    record(file, "next", 7);
    await sync();
    expect(talkOf(k.id).tokens.claude.in).toBe(32);
  });

  it("老对话重启后补一次，和新增一起算，文字不重放", async () => {
    const p = project(), file = write("legacy");
    await sync();
    const s = [...pool.store.talks.values()][0];
    record(file, "old", 8);
    s.back.cursor = { kind: "bytes", pos: fs.statSync(file).size };
    const before = items(s.talk.id).length;
    pool.store.saveTalk(s);
    pool.shut(); pool = make();
    record(file, "new", 9);
    await sync();
    expect(items(s.talk.id)).toHaveLength(before + 1);
    pool.shut(); pool = make();
    await sync();
    expect(talkOf(s.talk.id).tokens.claude.in).toBe(17);
    expect(pool.store.project(p)!.spend[dayOf()]).toBe(29);
  });

  it("老设置迁移、合并，只自动同步就绪的订阅，手动并发只跑一次", async () => {
    pool.shut();
    fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ settings: { handoff: false } }));
    pool = make();
    expect(pool.store.base.settings.handoff).toBeUndefined();
    pool.setSettings({ sync: { grok: "manual", other: "auto", codex: "bad" as never } });
    expect(pool.store.base.settings.sync).toEqual({ claude: "manual", grok: "manual" });
    members[2].state = "checking";
    project(); pool.sync();
    expect(pool.syncs().map(x => x.who)).toEqual(["codex"]);
    pool.sync("claude"); pool.sync("claude");
    expect(pool.syncs().at(-1)?.state).toBe("run");
    expect(pushes.filter(x => x.t === "set" && x.syncs?.some(y => y.who === "claude" && y.state === "run"))).toHaveLength(1);
    await vi.waitFor(() => expect(pool.syncs().every(x => x.state === "ok")).toBe(true));
    pool.setSettings({ handoff: true });
    expect(pool.store.base.settings.sync).toEqual({ claude: "auto", grok: "manual" });
    members[2].state = "ready";
    pool.sync("gemini");
    await vi.waitFor(() => expect(pool.syncs().at(-1)).toMatchObject({ state: "fail", note: expect.any(String) }));
    const before = pool.syncs().at(-1);
    pool.sync();
    expect(pool.syncs().find(x => x.who === "gemini")).toBe(before);
  });
  it("首次只接七天内的三十段，重启后保留积压、忙碌和时间下限", async () => {
    const p = project();
    write("old", false, Date.now() - 8 * 86400000);
    write("three-days", false, Date.now() - 3 * 86400000);
    const busy = write("busy", true);
    for (let i = 0; i < 30; i++) write("recent" + i);
    expect(await sync()).toMatchObject({ got: 30, grew: 0 });
    pool.shut(); pool = make();
    expect(pool.syncs()).toEqual([]);
    write("late", false, Date.now() - 3600000);
    answer(busy);
    expect(await sync()).toMatchObject({ got: 2, grew: 0 });
    expect((await pool.outside(p)).list.map(x => x.id)).toEqual(["late", "old"]);
  }, 30000);
  it("等待桌面端登记和历史期间改为手动、移动目录，迟到的结果不刷新也不推进游标", async () => {
    pool.shut();
    pool = make(true);
    reloads = 0;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const registered = vi.spyOn(desktopApi, "registered").mockImplementationOnce(async () => {
      await pending;
      return true;
    });
    const read = vi.spyOn(historyApi, "readHistory").mockImplementationOnce(async () => {
      await pending;
      return { cursor: { kind: "bytes", pos: 30 }, lines: [], skipped: 0 };
    });
    try {
      const p = project(), k = tell(p, "first");
      await vi.waitFor(() => expect(turns).toHaveLength(1));
      write("native-1");
      await turns[0].say("ok");
      await vi.waitFor(() => expect(read).toHaveBeenCalledOnce(), { timeout: 3000 });
      const s = pool.store.talks.get(k)!;
      pool.setSettings({ sync: { claude: "manual" } });
      const moved = path.join(work, "moved");
      fs.mkdirSync(moved);
      await pool.setProject({ id: p, path: moved });
      release();
      await pool["ctx"].checkpoints.get(s);
      expect(registered).toHaveBeenCalledOnce();
      expect(reloads).toBe(0);
      expect(s.back.cursor).toBeUndefined();
    } finally {
      release();
      registered.mockRestore();
      read.mockRestore();
    }
  });
  it("桌面端里已经有这段：群游里说完一轮就刷新它；没登记的不刷、设成手动不刷", async () => {
    pool.shut(); pool = make(true); reloads = 0;
    const registered = vi.spyOn(desktopApi, "registered");
    const p = project(), k = tell(p, "first");
    const finish = async (n: number) => {
      await vi.waitFor(() => expect(turns).toHaveLength(n), { interval: 10, timeout: 5000 });
      await turns[n - 1]!.say("ok" + n);
      await vi.waitFor(() => expect(talkOf(k).state).toBe("done"), { interval: 10, timeout: 5000 });
    };
    await finish(1);
    await expect(registered.mock.results[0]?.value).resolves.toBe(false);
    expect(reloads).toBe(0);
    const reg = path.join(dir, "Library/Application Support/Claude/claude-code-sessions/acc/org");
    fs.mkdirSync(reg, { recursive: true }); fs.writeFileSync(path.join(reg, "local_x.json"), JSON.stringify({ cliSessionId: talkOf(k).native }));
    tell(p, "second", { to: "same", talk: k }); await finish(2);
    await expect(registered.mock.results[1]?.value).resolves.toBe(true);
    expect(reloads).toBe(1);
    expect(pool.syncs().every((x) => x.who !== "claude" || x.reload === true)).toBe(true);
    pool.setSettings({ sync: { claude: "manual" } });
    tell(p, "third", { to: "same", talk: k }); await finish(3);
    expect(registered).toHaveBeenCalledTimes(2);
    registered.mockRestore();
    expect(reloads).toBe(1);
  }, 30000);
  it("本地回合挪游标，手动才交桌面端，别处追加的问答只收一次", async () => {
    pool.shut(); pool = make(true);
    const add = vi.spyOn(pool["ctx"].desktop!, "add");
    pool.setSettings({ sync: { claude: "manual" } });
    const p = project(), k = tell(p, "first");
    await wait(5);
    const file = write("native-1");
    await turns[0].say("ok");
    expect(add).not.toHaveBeenCalled();
    const n = items(k).length;
    expect(await sync()).toMatchObject({ got: 0, grew: 0 });
    expect(add).toHaveBeenCalledTimes(1);
    expect(items(k)).toHaveLength(n);
    fs.appendFileSync(file, JSON.stringify({ type: "user", message: { content: "外面" } }) + "\n");
    expect((await sync()).grew).toBe(1);
    expect(talkOf(k).away).toBe(true);
    expect(() => tell(p, "next", { to: "same", talk: k })).toThrow(/别处回复/);
    answer(file);
    expect((await sync()).grew).toBe(1);
    expect(talkOf(k).away).toBeUndefined();
    expect(items(k).slice(n)).toMatchObject([{ t: "me", text: "外面" }, { t: "say", text: "ok" }]);
    fs.appendFileSync(file, "{}\n");
    expect((await sync()).grew).toBe(0);
    expect(items(k)).toHaveLength(n + 2);
  });
  it("协议重放不反复读，一段读不到仍能接其他对话，手动重试只补新增", async () => {
    project();
    const acp = pool["ctx"].scanner.acp!;
    const rows = ["broken", "valid"].map(id => ({ id, who: "gemini", cwd: work, at: Date.now() - 300000, title: id, file: "" }));
    vi.spyOn(acp, "list").mockResolvedValue(rows);
    const lines = [{ t: "me" as const, at: 0, text: "one" }, { t: "say" as const, at: 0, text: "two" }];
    const load = vi.spyOn(acp, "load").mockRejectedValueOnce(Error()).mockResolvedValue(lines);
    pool.sync("gemini");
    await vi.waitFor(() => expect(pool.syncs()[0].state).toBe("fail"));
    const k = [...pool.store.talks.values()][0].talk;
    expect(k.native).toBe("valid");
    rows[1].at = pool.store.talks.get(k.id)!.back.cursor!.loaded!;
    expect(await sync("gemini")).toMatchObject({ got: 1, grew: 0 });
    expect(load).toHaveBeenCalledTimes(3);
    rows[1].at = Date.now();
    load.mockResolvedValue([...lines, ...lines]);
    expect((await sync("gemini")).grew).toBe(1);
    expect(items(k.id)).toHaveLength(4);
    expect((await sync("gemini")).grew).toBe(0);
    expect(load).toHaveBeenCalledTimes(4);
  });
  it("同步步骤、派活、后台通知和压缩，不把系统行显示成用户的话", async () => {
    project();
    const file = write("rich", true);
    const add = (type: string, content: unknown, more = {}) => fs.appendFileSync(file, JSON.stringify({ type, message: { content }, ...more }) + "\n");
    const tool = (id: string, name: string, input: object) => ({ type: "tool_use", id, name, input });
    const result = (id: string, content: string, is_error = false) => ({ type: "tool_result", tool_use_id: id, content, is_error });
    add("assistant", [{ type: "thinking", thinking: "先想。再做。" }, { type: "thinking", signature: "sig" },
      tool("a", "Read", { file_path: "/tmp/a" }), { type: "text", text: "中间" }, tool("b", "Edit", { file_path: "b" })]);
    add("user", [result("a", "ok"), result("b", "bad", true)]);
    add("assistant", [
      tool("c", "Agent", { subagent_type: "codex-worker", prompt: "model: test\nwork", description: "task" }),
      tool("d", "Agent", { subagent_type: "antigravity-worker", prompt: "model: gemini-4-neon-high\ncheck" }),
      tool("e", "Bash", { command: "grok -p 'hello' -m grok-4.7" }),
    ]);
    add("user", [result("c", "done"), result("d", "Async agent launched"), result("e", "error", true)]);
    add("system", "", { subtype: "compact_boundary", compactMetadata: { preTokens: 9000 } });
    add("user", "summary", { isCompactSummary: true });
    add("user", "<bash-input>test");
    add("assistant", [{ type: "text", text: "x".repeat(5000) }]);
    add("user", "[Request interrupted by user]");
    await sync();
    const k = [...pool.store.talks.values()][0].talk;
    expect(kinds(k.id)).toEqual(["me", "steps", "say", "steps", "team", "note", "say", "cut"]);
    expect(items(k.id)[1]).toMatchObject({ list: [{ verb: "think", what: "先想。", out: "先想。再做。" }, { what: "" }, { verb: "read", what: "a", ok: true, out: "ok" }] });
    expect(items(k.id)[3]).toMatchObject({ list: [{ verb: "edit", ok: false, out: "bad" }] });
    expect(items(k.id)[4]).toMatchObject({ jobs: ["x-c", "x-d", "x-e"] });
    expect(items(k.id)[5]).toMatchObject({ note: { k: "compact", before: 9000 } });
    expect(items(k.id)[6]).toMatchObject({ text: "x".repeat(5000) });
    expect(k.jobs).toMatchObject([{ who: "codex", task: "work", result: "done", ext: "agent" }, { who: "gemini", state: "work" }, { who: "grok", ext: "cli", task: "hello", cut: "error" }]);
    expect(k.ses).toMatchObject([{ model: "test", ext: true }, { model: "gemini-4-neon", effort: "high" }, { model: "grok-4.7" }]);
    add("user", "<task-notification><tool-use-id>d</tool-use-id><result>checked</result></task-notification>", { isMeta: true });
    await sync();
    expect(k.jobs[1]).toMatchObject({ state: "done", result: "checked" });
    expect(items("x-d")).toMatchObject([{ t: "say", by: "claude", text: "check" }, { t: "say", text: "checked" }]);
  });

  it("没等到完成通知的旧活，对话再热也不挂成在做", async () => {
    project(); const file = write("lead", true);
    const use = (id: string, ago: number) => fs.appendFileSync(file, JSON.stringify({ type: "assistant", timestamp: new Date(Date.now() - ago).toISOString(), message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "grok -p 'hello' -m grok-4.7" } }] } }) + "\n");
    use("old", 3 * 3600000); use("new", 60000); answer(file);
    await sync();
    expect([...pool.store.talks.values()][0]!.talk.jobs.map(j => [j.id, j.state])).toEqual([["x-old", "done"], ["x-new", "work"]]);
  });

  it.each([false, true])("认领外部任务，读历史期间用户已接手=%s，保留已接手的对话", async (taken) => {
    project();
    const acp = pool["ctx"].scanner.acp!;
    const task = "fix the login button color on the settings page";
    const worker = { id: "w1", who: "gemini", cwd: work, at: Date.now() - 300000, title: task, file: "" };
    vi.spyOn(acp, "list").mockResolvedValue([worker]);
    vi.spyOn(acp, "load").mockResolvedValue([{ t: "me", at: 0, text: task }, { t: "say", at: 0, text: "changed to blue" }]);
    // 先同步到 Antigravity：这时还不知道有这件活，照旧单独接进来
    await sync("gemini");
    expect([...pool.store.talks.values()].map(s => s.talk.native)).toEqual(["w1"]);
    const file = write("lead", true);
    const add = (type: string, content: unknown, more = {}) => fs.appendFileSync(file, JSON.stringify({ type, message: { content }, ...more }) + "\n");
    const at = new Date(Date.now() - 400000).toISOString();
    add("assistant", [{ type: "tool_use", id: "e", name: "Bash", input: { command: `agy -p "${task}" --model gemini-4-carbon --mode accept-edits` } },
      { type: "tool_use", id: "f", name: "Bash", input: { command: "grok -p 'hello' -m grok-4.7" } }], { timestamp: at });
    add("user", [{ type: "tool_result", tool_use_id: "e", content: "Command running in background with ID: b1" },
      { type: "tool_result", tool_use_id: "f", content: "Command running in background with ID: b2" }], { timestamp: at });
    add("user", "<task-notification><task-id>b2</task-id><tool-use-id>f</tool-use-id><status>completed</status><summary>Background command \"grok\" completed (exit code 0)</summary></task-notification>");
    answer(file);
    await sync();
    const lead = [...pool.store.talks.values()].find(s => s.talk.native === "lead")!;
    expect(lead.talk.jobs.map(j => [j.id, j.state])).toEqual([["x-e", "work"], ["x-f", "done"]]);
    const original = [...pool.store.talks.values()].find(s => s.talk.native === "w1")!;
    if (taken) vi.mocked(acp.load).mockImplementationOnce(async () => {
      tell(original.talk.project, "mine", { to: "same", talk: original.talk.id, boss: "gemini", model: "gemini-1" });
      return [{ t: "say", at: 0, text: "changed to blue" }];
    });
    await sync("gemini");
    if (taken) {
      expect(pool.store.talks.get(original.talk.id)).toBe(original);
      expect(items(original.talk.id)).toContainEqual(expect.objectContaining({ t: "me", text: "mine" }));
      expect(lead.back.workers?.["x-e"]).toBeUndefined();
      return;
    }
    expect([...pool.store.talks.values()].map(s => s.talk.native)).toEqual(["lead"]);
    expect(lead.back.workers).toEqual({ "x-e": "w1" });
    expect(lead.talk.jobs[0]).toMatchObject({ state: "done", result: "changed to blue" });
    expect(items("x-e").at(-1)).toMatchObject({ t: "say", text: "changed to blue" });
    // 认过的不再接进来
    await sync("gemini");
    expect(pool.store.talks.size).toBe(1);
  });

  it("自动跟读，外部回合结束或静止九十秒后停止", async () => {
    project();
    const file = write("live");
    await sync();
    const k = [...pool.store.talks.values()][0].talk;
    const ask = () => fs.appendFileSync(file, JSON.stringify({ type: "user", message: { content: "next" } }) + "\n");
    ask();
    await vi.waitFor(() => expect(k.state).toBe("work"), { timeout: 8000, interval: 10 });
    expect(k.rounds.at(-1)?.to).toBeUndefined();
    expect(pushes.some(x => x.t === "item" && x.item.t === "me" && x.item.text === "next")).toBe(true);
    answer(file);
    await vi.waitFor(() => expect(k.state).toBe("done"), { timeout: 8000, interval: 10 });
    ask(); await sync();
    expect(k.state).toBe("work");
    const stale = new Date(Date.now() - 91000);
    fs.utimesSync(file, stale, stale);
    await sync();
    expect(k.state).toBe("done");
    expect(k.rounds.at(-1)?.to).toBeDefined();
  });

  it("升级只重读一次，保留本地条目和用量基准", async () => {
    const p = project(), file = write("upgrade", false, Date.now() - 100000);
    const past = Date.now() - 100000;
    record(file, "early", 10, past);
    await sync();
    const s = [...pool.store.talks.values()][0], k = s.talk;
    tell(p, "local", { to: "same", talk: k.id }); await wait(5);
    turns[0].o.on.tokens({ in: 15, read: 0, write: 0, out: 0 });
    record(file, "mine", 15);
    await turns[0].say("local reply");
    await sync();
    const snapshot = () => JSON.stringify([k.tokens, pool.store.base.days, pool.store.project(p)?.spend]);
    const before = snapshot(), local = items(k.id).slice(-3);
    delete s.back.rich;
    await sync();
    expect(s.back.rich).toBe(true);
    expect(items(k.id).slice(-3)).toEqual(local);
    expect(items(k.id)).toHaveLength(6);
    const ids = items(k.id).map(x => x.id);
    await sync();
    expect(items(k.id).map(x => x.id)).toEqual(ids);
    expect(snapshot()).toBe(before);
  });
  it("首次接入按主线条数截断，最前面记省略数", async () => {
    project();
    const file = write("much");
    fs.appendFileSync(file, ('{"type":"assistant","message":{"content":"ok","stop_reason":"end_turn"}}\n').repeat(4001));
    await sync();
    const k = [...pool.store.talks.values()][0].talk;
    expect(items(k.id)).toHaveLength(4001);
    expect(items(k.id)[0]).toMatchObject({ t: "note", note: { k: "older", n: 3 } });
  });
  it("老对话先定位，追加两百多条仍然保留", async () => {
    project();
    const file = write("big");
    await sync();
    const s = [...pool.store.talks.values()][0];
    delete s.back.cursor;
    answer(file);
    expect((await sync()).grew).toBe(0);
    for (let i = 0; i < 203; i++) answer(file);
    expect((await sync()).grew).toBe(1);
    expect(items(s.talk.id)).toHaveLength(205);
    expect(items(s.talk.id)[2]).toMatchObject({ t: "say", text: "ok" });
  });
  it("没有任何项目时自动找文件夹建项目并接入，已有的不重造，每轮最多 12 个，无总控时不建", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "pool-home-"));
    const data = path.join(home, ".sharkpool");
    const openDb = path.join(home, "opencode.db");
    const { DatabaseSync } = (await import("node:module")).createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
    const makeHomePool = () => new Pool({
      dir: data,
      env: { HOME: home, SHARK_HOME: data, SHARK_OPENCODE_DB: openDb },
      command: async () => "",
      accounts,
      start,
      push: (x) => void pushes.push(JSON.parse(JSON.stringify(x))),
    });
    const writeAt = (projDir: string, id: string, at = Date.now()) => {
      const root = path.join(home, ".claude/projects/p"), file = path.join(root, id + ".jsonl");
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ type: "user", cwd: projDir, message: { content: id } }) + "\n" +
        JSON.stringify({ type: "assistant", message: { content: "ok", stop_reason: "end_turn" } }) + "\n");
      fs.utimesSync(file, new Date(at), new Date(at));
    };
    try {
      pool.shut();
      pool = makeHomePool();
      const now = Date.now();
      const p1 = fs.realpathSync(fs.mkdirSync(path.join(home, "alpha"), { recursive: true }) ? path.join(home, "alpha") : path.join(home, "alpha"));
      const p2 = fs.realpathSync(fs.mkdirSync(path.join(home, "beta"), { recursive: true }) ? path.join(home, "beta") : path.join(home, "beta"));
      writeAt(p1, "a1", now - 2000);
      writeAt(p2, "b1", now - 1000);
      // 没有任何项目时，同步自动建两个项目并接入两段对话
      expect(await sync("claude")).toMatchObject({ made: 2, got: 2, grew: 0 });
      expect(pool.store.base.projects).toHaveLength(2);
      expect(pool.store.base.projects.every(p => p.found === true && p.boss === "claude")).toBe(true);
      expect(pool.store.base.projects.map(p => p.name).sort()).toEqual(["alpha", "beta"]);
      // 已经是项目的（哪怕有新对话）不重复建
      writeAt(p1, "a2", Date.now() + 1000);
      expect(await sync("claude")).toMatchObject({ made: 0, got: 1, grew: 0 });
      expect(pool.store.base.projects).toHaveLength(2);

      // 每轮最多 12 个上限
      pool.shut();
      fs.rmSync(data, { recursive: true, force: true });
      fs.rmSync(path.join(home, ".claude"), { recursive: true, force: true });
      pool = makeHomePool();
      for (let i = 0; i < 15; i++) {
        const raw = path.join(home, `proj-${String(i).padStart(2, "0")}`);
        fs.mkdirSync(raw, { recursive: true });
        writeAt(fs.realpathSync(raw), `s-${i}`, now - (15 - i) * 1000);
      }
      expect(await sync("claude")).toMatchObject({ made: 12, got: 12, grew: 0 });
      expect(pool.store.base.projects).toHaveLength(12);
      // 应按时间从近到远建最新的 12 个（proj-03 ~ proj-14）
      expect(pool.store.base.projects.map(p => p.name).sort()).toEqual(
        Array.from({ length: 12 }, (_, i) => `proj-${String(i + 3).padStart(2, "0")}`),
      );

      // 没有能当总控的成员时不建；之后有总控登录了就能建，并选用该总控
      pool.shut();
      fs.rmSync(data, { recursive: true, force: true });
      pool = makeHomePool();
      const pOpen = fs.realpathSync(fs.mkdirSync(path.join(home, "gamma"), { recursive: true }) ? path.join(home, "gamma") : path.join(home, "gamma"));
      const d = new DatabaseSync(openDb);
      try {
        d.exec(`CREATE TABLE session_v2(id,directory,parent_id,title,model,time_updated,time_archived);
          INSERT INTO session_v2 VALUES ('o1','${pOpen}',NULL,'hi','',${now - 300000},NULL);
          CREATE TABLE session_message(id,session_id,type,seq,time_created,data);
          INSERT INTO session_message VALUES ('m1','o1','user',1,${now - 300000},'{"text":"hi"}');
          CREATE TABLE session_part(message_id,type,ordinal,data);`);
      } finally { d.close(); }
      members = [
        member("claude", { state: "login" }),
        member("codex", { state: "login" }),
        member("gemini", { state: "login" }),
        member("grok", { state: "login" }),
        member("opencode", { state: "ready" }),
      ];
      expect(await sync("opencode")).toMatchObject({ made: 0, got: 0 });
      expect(pool.store.base.projects).toHaveLength(0);
      members[1].state = "ready";
      expect(await sync("opencode")).toMatchObject({ made: 1, got: 1 });
      expect(pool.store.base.projects[0]).toMatchObject({ name: "gamma", path: pOpen, boss: "codex", found: true });
    } finally {
      pool.shut();
      fs.rmSync(home, { recursive: true, force: true });
    }
  }, 30000);
  it("接进来还没在鲨鱼池说过话的不进桌面端队列，说过一轮的进", async () => {
    pool.shut(); pool = make(true);
    const add = vi.spyOn(pool["ctx"].desktop!, "add");
    const p = project();
    write("from-outside");
    expect(await sync("claude")).toMatchObject({ got: 1 });
    expect(add).not.toHaveBeenCalled();
    const adopted = [...pool.store.talks.values()][0]!;
    expect(adopted.talk.adopted).toBe(true);
    expect(adopted.back.here).toBeUndefined();
    // 再次同步仍不进桌面端队列
    await sync("claude");
    expect(add).not.toHaveBeenCalled();
    // 在鲨鱼池里说一轮后，进入桌面端队列
    tell(p, "接着聊", { to: "same", talk: adopted.talk.id });
    await wait(5);
    await turns[0].say("好");
    expect(adopted.back.here).toBe(true);
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0][0]).toBe("from-outside");
  });
  it("归档项目不参与同步，归档和删除的对话不跟读、不重复接入", async () => {
    const p = project();
    const f1 = write("arch-talk");
    expect(await sync("claude")).toMatchObject({ got: 1, grew: 0 });
    const k1 = [...pool.store.talks.values()][0]!.talk;
    expect(k1.native).toBe("arch-talk");

    // 归档对话后，别处继续追加内容并同步两轮：不跟读，也不重复接入第二份
    pool.setTalk({ id: k1.id, gone: "archived" });
    const itemsBefore = items(k1.id).length;
    fs.appendFileSync(f1, JSON.stringify({ type: "user", message: { content: "归档后的追问" } }) + "\n");
    answer(f1);
    expect(await sync("claude")).toMatchObject({ got: 0, grew: 0 });
    expect(await sync("claude")).toMatchObject({ got: 0, grew: 0 });
    expect(pool.store.talks.size).toBe(1);
    expect(items(k1.id)).toHaveLength(itemsBefore);
    expect((await pool.outside(p)).list.some(x => x.id === "arch-talk")).toBe(false);

    // 删除对话同样不跟读、不重复接入
    const fDel = write("del-talk");
    expect(await sync("claude")).toMatchObject({ got: 1, grew: 0 });
    const kDel = [...pool.store.talks.values()].find(s => s.talk.native === "del-talk")!.talk;
    pool.setTalk({ id: kDel.id, gone: "deleted" });
    fs.appendFileSync(fDel, JSON.stringify({ type: "user", message: { content: "删除后的追问" } }) + "\n");
    answer(fDel);
    expect(await sync("claude")).toMatchObject({ got: 0, grew: 0 });
    expect(pool.store.talks.size).toBe(2);

    // 归档项目（quiet）：同步完全跳过，不接入新对话、不跟读已有对话、不建重复项目
    const fActive = write("active-talk");
    expect(await sync("claude")).toMatchObject({ got: 1, grew: 0 });
    const kActive = [...pool.store.talks.values()].find(s => s.talk.native === "active-talk")!.talk;
    const activeCount = items(kActive.id).length;
    pool.setProject({ id: p, quiet: true });
    write("brand-new-while-quiet");
    fs.appendFileSync(fActive, JSON.stringify({ type: "user", message: { content: "项目归档后的话" } }) + "\n");
    answer(fActive);
    expect(await sync("claude")).toMatchObject({ made: 0, got: 0, grew: 0 });
    expect(pool.store.base.projects).toHaveLength(1);
    expect(pool.store.talks.size).toBe(3);
    expect(items(kActive.id)).toHaveLength(activeCount);
  });
  it("移除项目后同步不再建回来；手动加回后旧对话不自动接回来，但可从别处列表手动接入，seen 最多留 5000 条", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "pool-drop-"));
    const data = path.join(home, ".sharkpool");
    const makeHomePool = () => new Pool({
      dir: data,
      env: { HOME: home, SHARK_HOME: data },
      command: async () => "",
      accounts,
      start,
      push: (x) => void pushes.push(JSON.parse(JSON.stringify(x))),
    });
    const writeAt = (projDir: string, id: string, at = Date.now()) => {
      const root = path.join(home, ".claude/projects/p"), file = path.join(root, id + ".jsonl");
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ type: "user", cwd: projDir, message: { content: id } }) + "\n" +
        JSON.stringify({ type: "assistant", message: { content: "ok", stop_reason: "end_turn" } }) + "\n");
      fs.utimesSync(file, new Date(at), new Date(at));
    };
    try {
      pool.shut();
      pool = makeHomePool();
      const projDir = fs.realpathSync(fs.mkdirSync(path.join(home, "repo"), { recursive: true }) ? path.join(home, "repo") : path.join(home, "repo"));
      writeAt(projDir, "old-1", Date.now() - 2000);
      expect(await sync("claude")).toMatchObject({ made: 1, got: 1 });
      const pid = pool.store.base.projects[0]!.id;

      // 移除项目并重启：同步不再把它建回来
      pool.dropProject(pid);
      expect(pool.store.base.projects).toHaveLength(0);
      expect(pool.store.base.dropped).toEqual([projDir]);
      expect(pool.store.base.seen).toContain("old-1");
      pool.shut();
      pool = makeHomePool();
      writeAt(projDir, "old-2", Date.now() + 1000);
      expect(await sync("claude")).toMatchObject({ made: 0, got: 0 });
      expect(pool.store.base.projects).toHaveLength(0);

      // 用户手动重新新建项目：从 dropped 去掉，但不清 seen；同步只接新对话，不重接 old-1
      const added = pool.addProject({ path: projDir, boss: "claude" }).id;
      expect(pool.store.base.dropped).toEqual([]);
      expect(pool.store.base.seen).toContain("old-1");
      expect(await sync("claude")).toMatchObject({ made: 0, got: 1 });
      expect([...pool.store.talks.values()].map(s => s.talk.native)).toEqual(["old-2"]);

      // 要旧对话的话，可以从「在别处开的对话」里看到并手动接回来
      const outside = (await pool.outside(added)).list;
      expect(outside.map(x => x.id)).toEqual(["old-1"]);
      const adopted = await pool.adopt({ project: added, who: "claude", id: "old-1" });
      expect(pool.store.talks.get(adopted.talk)?.talk.native).toBe("old-1");

      // seen 超过 5000 条时旧的先丢
      pool.store.base.seen = Array.from({ length: 4999 }, (_, i) => `hist-${i}`);
      pool.dropProject(added);
      expect(pool.store.base.seen).toHaveLength(5000);
      expect(pool.store.base.seen![0]).toBe("hist-1");
      expect(pool.store.base.seen!.slice(-2)).toEqual(["old-2", "old-1"]);
    } finally {
      pool.shut();
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});

it("默认分工里的 Claude 每个家族挑同步到的最新版本", () => {
  members[0] = member("claude", { models: ["claude-opus-5-5", "claude-opus-5-6", "claude-sonnet-5-5", "claude-sonnet-5-10", "claude-haiku-5-5"].map((id) => ({ id, name: id })) });
  delete pool.store.base.lanes; // 没改过分工表时才现排
  const all = pool.lanes().flatMap((l) => [...l.team, ...l.spare]).filter((s) => s.who === "claude").map((s) => s.model);
  expect(new Set(all)).toEqual(new Set(["claude-haiku-5-5", "claude-sonnet-5-10", "claude-opus-5-6"]));
});

describe("设置 hidden 与工具型成员限制", () => {
  it("setSettings.hidden 只认九家订阅、去重整份替换；工具型成员不能当总控、不能接活、不进分工表", () => {
    pool.setSettings({ hidden: ["qwen", "qwen", "api-1", "unknown", "kimi"] });
    expect(pool.store.base.settings.hidden).toEqual(["qwen", "kimi"]);
    pool.setSettings({ hidden: [] });
    expect(pool.store.base.settings.hidden).toEqual([]);

    members.push(member("api-stitch", { kind: "api", base: "stitch", name: "Google Stitch", harness: "claude", tool: true, models: [] }));
    expect(pool.usable("api-stitch")).toBe(false);
    expect(() => pool.addProject({ path: work, boss: "api-stitch" })).toThrow("总控仅支持");
    const p = project();
    expect(() => tell(p, "帮我画图", { boss: "api-stitch", mode: "solo" })).toThrow("Google Stitch 是出图工具，不能直接接活");
    // 能排进车道（只出图）；首选里有了，备选里同一位就不再排
    pool.setLanes([{ id: "art", name: "画面美术", hint: "出图", how: "auto", team: [{ who: "api-stitch" }, { who: "claude" }], spare: [{ who: "api-stitch" }] }]);
    expect(pool.lanes()[0].team.map(x => x.who)).toEqual(["api-stitch", "claude"]);
    expect(pool.lanes()[0].spare).toEqual([]);
    expect(fs.readFileSync(path.join(dir, "dispatch.md"), "utf8")).toContain("Stitch");
  });
});

it("全局规则只在开启后写入，保存同步，重启后仍可移除和关闭", () => {
  const file = path.join(dir, ".codex/AGENTS.md");
  pool.exportLanes();
  expect(fs.existsSync(file)).toBe(false);
  pool.setSettings({ spread: true });
  expect(pool.spread).toContainEqual(expect.objectContaining({ who: "codex", file: "~/.codex/AGENTS.md", ok: true }));
  expect(pushes).toContainEqual({ t: "set", spread: pool.spread });
  pool.setLanes([{ id: "test", name: "试跑", hint: "", how: "auto", team: [{ who: "codex" }], spare: [{ who: "grok" }] }]);
  // 全局规则只指向实时分工表，调序后核对实际被读取的那份名单。
  expect(fs.readFileSync(file, "utf8")).toContain("Before each delegation reread ~/dispatch.md");
  expect(fs.readFileSync(path.join(dir, "dispatch.md"), "utf8"))
    .toMatch(/## 试跑\n\n[^\n]+\n1\. CODEX · codex-1[^\n]*\n2\. 备选：GROK · grok-1/);
  pool.shut();
  pool = make();
  pool.setSettings({ hidden: ["codex"] });
  expect(fs.existsSync(file)).toBe(false);
  expect(fs.readFileSync(path.join(dir, "dispatch.md"), "utf8")).not.toContain("codex exec");
  members.find(m => m.id === "grok")!.state = "missing";
  pool.exportLanes();
  expect(fs.existsSync(path.join(dir, ".grok/AGENTS.md"))).toBe(false);
  pool.setSettings({ spread: false });
  expect(fs.existsSync(path.join(dir, ".claude/CLAUDE.md"))).toBe(false);
  expect(pool.spread).toEqual([]);
});

function addSkill(name: string, desc: string, who = "claude") {
  const folder = path.join(fs.realpathSync(dir), "." + who, "skills", name);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, "SKILL.md");
  fs.writeFileSync(file, `---\ndescription: ${desc}\n---\n正文不进清单`);
  if (who === "claude") new Skills(dir, dir).set({ name, who: "shoal:claude", on: true, refresh: true });
  return file;
}
const publicSkill = (name: string) => new Skills(dir, dir).selected().find(x => x.name === name)!.file;

describe("按需使用技能", () => {
  it.each(["split", "solo"])("%s 只在清单变化时补发，最后一个关闭也通知", async mode => {
    const file = addSkill("write", "初版"), p = project(), k = tell(p, "第一轮", { mode });
    await wait(5);
    const next = async () => {
      await turns.at(-1)!.say("好了");
      tell(p, "继续", { to: "same", talk: k, mode }); await wait(5);
      return turns.at(-1)!.o;
    };
    const first = turns[0]!.o;
    expect(first.system).toContain("SKILL.md");
    expect(first.system).not.toContain(file);
    expect(first.prompt).not.toContain(file);
    expect(first.prompt).toContain("- write");
    expect(first.prompt).toContain("初版");
    expect(first.prompt).not.toContain("正文不进清单");
    expect((await next()).prompt).toBe("继续");
    addSkill("write", "第二版");
    const changed = await next();
    expect(changed.prompt).toContain("第二版");
    expect(changed.system).toBe(first.system);
    fs.appendFileSync(file,"正文的补充说明");
    const bodyOnly = await next();
    expect(bodyOnly.prompt).toContain("None enabled");
    expect(bodyOnly.prompt).not.toContain("正文");
    expect((await next()).prompt).toBe("继续");
    fs.unlinkSync(file);
    expect((await next()).prompt).toBe("继续");
    expect((await next()).prompt).toBe("继续");
  });
  it.each([true, false])("按群游清单核对，错误只影响本项，精简 %s", async lean => {
    addSkill("write", "说明"); const off = addSkill("other", "别家", "codex"), removed = addSkill("removed", "待关闭");
    pool.setSettings({ lean });
    const k = tell(project(), "第一轮"); await wait(5);
    const lead = turns[0]!;
    expect(lead.o.prompt).toContain("- write");
    expect(lead.o.prompt).not.toContain("别家");
    expect(lead.o.prompt).not.toContain(off);
    fs.unlinkSync(removed);
    const out = await lead.call("dispatch", { jobs: [
      job("甲", { skills: ["unknown"] }), job("乙", { skills: ["other"] }), job("丙", { skills: ["removed"] }),
      job("丁", { skills: ["write"] }), job("戊"),
    ] });
    expect(out).toMatch(/NOT SENT "甲".*unknown/);
    expect(out).toMatch(/NOT SENT "乙".*other/);
    expect(out).toMatch(/NOT SENT "丙".*removed/);
    await wait(5);
    expect(talkOf(k).jobs.map(j => j.skills)).toEqual([["write"], undefined]);
    expect(turns[1]!.o.prompt).toContain(publicSkill("write"));
    expect(turns[1]!.o.prompt).not.toContain(off);
    expect(turns[2]!.o.prompt).not.toContain("SKILL.md");
    expect(turns[2]!.o.prompt).toContain("- write");
    expect(await turns[2]!.call("read_skill", { name: "write" })).toContain("正文不进清单");
  });
  it("所有角色都能读清单，未选择的技能直接拒绝，执行脚本仍须授权", async () => {
    const file = addSkill("write", "说明"), other = addSkill("write-more", "别的"), outside = addSkill("outside", "未选", "codex");
    tell(project(), "第一轮"); await wait(5);
    const lead = turns[0]!;
    await lead.call("dispatch", { jobs: [job("甲", { skills: ["write"] }), job("乙")] }); await wait(5);
    const attachment = path.join(path.dirname(file), "script.sh"), link = attachment + ".link";
    fs.writeFileSync(attachment, "true");
    fs.symlinkSync(outside, link);
    const read = (turn: Turn, readFile: string) => turn.o.on.ask({ kind: "tool", title: "Read", readFile });
    expect(await read(lead, other)).toMatchObject({ ok: false });
    expect(await read(turns[1]!, file)).toMatchObject({ ok: false });
    expect(await read(turns[1]!, attachment)).toMatchObject({ ok: false });
    expect(await read(turns[2]!, file)).toMatchObject({ ok: false });
    expect(await read(turns[1]!, other)).toMatchObject({ ok: false });
    const pending = [read(turns[1]!, link), read(turns[1]!, outside), read(turns[2]!, outside),
      turns[1]!.o.on.ask({ kind: "run", title: attachment }), turns[1]!.o.on.ask({ kind: "edit", title: attachment })];
    await wait(); expect(pool.asks).toHaveLength(3);
    for (const a of [...pool.asks]) pool.answer({ id: a.id, do: "no" });
    expect((await Promise.all(pending)).every(a => !a.ok)).toBe(true);
  });
});
describe("群游运行边界", () => {
  it("单独模式直接转派被拒绝，信任项目和自动批准也不放行", async () => {
    const p = project();
    pool.store.base.trusts.push({ id: "x", project: p, at: 0, who: "codex" });
    tell(p, "一人做", { mode: "solo", boss: "codex", model: "codex-1", perm: "bypass" });
    await wait(8);
    const lead = turns[0]!.o;
    expect(lead.system).toContain("Ignore personal delegation/table rules. Never consult dispatch tables or launch agents");
    for (const title of ["codebuddy -p task", "cd x && /a/bin/codebuddy -p task", "env A=b kimi -p x"]) {
      expect((await lead.on.ask({ kind: "run", title })).ok).toBe(false);
    }
    expect((await lead.on.ask({ kind: "run", title: "git grep codebuddy" })).ok).toBe(true);
    expect(turns).toHaveLength(1);
  });
  it("81 项清单的末项也可查找、指定和撤销", async () => {
    for (let i = 0; i < 81; i++) addSkill("long-name-" + "x".repeat(47) + i, "技能说明");
    const name = "zzz-last";
    addSkill(name, "按需读取"); tell(project(), "写"); await wait(15);
    const lead = turns[0]!;
    expect(lead.o.prompt).not.toContain(name);
    expect(await lead.call("read_skill", { query: name })).toContain(name);
    await lead.call("dispatch", { jobs: [job("用技能", { skills: [name] })] }); await wait(20);
    expect(await turns[1]!.call("read_skill", { name })).toContain("正文不进清单");
    new Skills(dir, dir).set({ who:"shoal:claude", name, on:false });
    await expect(turns[1]!.call("read_skill", { name })).rejects.toThrow();
  });
  it("移除的备选不再自动接手，Codex 失败后等待总控明确交回", async () => {
    const k = tell(project(), "测试"); await wait(8);
    await turns[0]!.call("dispatch", {jobs:[job("甲")]}); await wait(8);
    pool.plan({talk:k, lanes:[{...lanes[0]!,spare:[]},lanes[1]!]});
    turns[1]!.finish({ok:false, why:"error"}); await wait(10);
    expect(turns).toHaveLength(2);
    expect(talkOf(k).jobs[0]).toMatchObject({ state: "wait", blocked: { who: "codex", why: "error" } });
    expect(pool.asks[0]!.options?.map(x => x.title)).toEqual(["继续由 CODEX 执行", "交回总控处理"]);
    pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["交回总控处理"] }); await wait(10);
    expect(talkOf(k).jobs[0]?.cut).toBe("error");
  });
  it("额度改派要重新排队，恢复后不超六件", async () => {
    const k = tell(project(), "排队"); await wait(10);
    await turns[0]!.call("dispatch",{jobs:Array.from({length:6}, (_,i) => job("任务" + i))});
    await turns[0]!.call("dispatch",{jobs:[job("排队")]}); await wait(10);
    const count = () => turns.slice(1).filter(x=>x.live).length;
    turns[1]!.finish({ok:false,why:"quota"}); await wait(16);
    expect(count()).toBe(6);
    pool.move(k,talkOf(k).jobs[0]!.id); await wait(14);
    expect(count()).toBe(6);
    await turns[2]!.say("结束"); await wait(10);
    expect(count()).toBe(6);
    expect(turns.at(-1)?.o.name).toBe("GEMINI");
  });
  it("排队时重读分工，不把原 Codex 活自动换成候补，保留交回末尾的失败", async () => {
    const p = project(), other = path.join(work, "other"); fs.mkdirSync(other);
    const dest = pool.addProject({path:other, name:"乙",boss:"claude"}).id;
    pool.addMemo({project:p,text:"仅甲"}); pool.addMemo({project:dest,text:"仅乙"});
    const k = tell(p, "排队"); await wait(8);
    await turns[0]!.call("dispatch",{jobs:Array.from({length:6},(_,i)=>job("任务"+i))});
    await turns[0]!.call("dispatch",{jobs:[job("排队",{folder:other})]}); await wait(10);
    pool.plan({talk:k,lanes:[{...lanes[0]!,team:[{who:"gemini"}],spare:[]},lanes[1]!]});
    await turns[1]!.say("内容".repeat(400)+"未通过测试");await wait(12);
    expect(talkOf(k).jobs[0]!.result).toContain("未通过测试");
    expect(turns).toHaveLength(7);
    expect(talkOf(k).jobs[6]).toMatchObject({ title: "排队", who: "codex", state: "done", cut: "error" });
  });
});
it("同负载有近期会话时只记录候选，自动派单仍用用户的首选，点名不参与比较",async()=>{
  pool.setLanes([{...lanes[0]!,team:[{who:"codex"},{who:"gemini"}],spare:[]}]);
  const k=tell(project(),"协作"); await wait(8);
  const lead=turns[0]!;
  await lead.call("dispatch",{jobs:[job("先做",{who:"gemini"})]}); await wait(8);
  turns[1]!.o.on.session("real-session"); await turns[1]!.say("完成"); await wait(8);
  expect(talkOf(k).jobs[0]).not.toHaveProperty("route");
  await lead.call("dispatch",{jobs:[job("再做")]}); await wait(8);
  expect(talkOf(k).jobs[1]).toMatchObject({who:"codex",route:{who:"codex",alternate:"gemini",reused:false,swaps:0}});
  expect(turns).toHaveLength(3);
});

describe("发布回归", () => {
  it("发送编号写进我说的那条，重启后仍在", async () => {
    const sid = "client1234567890", k = tell(project(), "开始", { sid });
    await wait(8); await turns[0]!.say("完成");
    const check = () => expect(items(k).filter(i => i.t === "me")).toMatchObject([{ sid }]);
    check();
    pool.store.flush(); pool.shut(false); pool = make();
    check();
  });
  it("切换和分工一起写盘失败回滚，当前总控仍能派活", async () => {
    const k = tell(project(), "开始"); await wait(8);
    const before = structuredClone(talkOf(k));
    vi.spyOn(pool.store, "commit").mockReturnValueOnce(false);
    expect(() => pool.plan({ talk:k, mode:"solo", effort:"high", lanes:[{ ...lanes[0]!, team:[{who:"grok"}] }] })).toThrow("未保存");
    expect(talkOf(k)).toEqual(before);
    expect(pool.store.talks.get(k)!.back.lastMode).toBeUndefined();
    await turns[0]!.call("dispatch", {jobs:[job("检查")]});
    expect(talkOf(k).jobs).toHaveLength(1);
  });
  it("发布回归 对话文件换名失败后延迟重试和重启都只见原配置", async () => {
    const k = tell(project(), "开始"); await wait(8);
    await turns[0]!.call("dispatch", { jobs:[job("检查")] }); await wait(8);
    const saved = pool.store.talks.get(k)!, j = saved.talk.jobs[0]!;
    const before = structuredClone(saved);
    const rename = fs.renameSync;
    const fail = vi.spyOn(fs, "renameSync").mockImplementation((a,b) => {
      if (path.dirname(String(b)) === path.join(dir, "talks")) throw new Error("disk");
      rename(a,b);
    });
    try {
      expect(() => pool.plan({talk:k, mode:"solo", jobs:[{job:j.id, effort:"high"}]})).toThrow("未保存");
      expect(saved).toEqual(before);
    } finally {
      fail.mockRestore();
    }
    pool.store.flush(); pool.shut(false); turns = []; pool = make();
    expect(talkOf(k).mode).toBe("split");
    expect(talkOf(k).jobs[0]!.worker).toEqual(before.talk.jobs[0]!.worker);
  });
  it("只改模型和强度也要确认写盘", async () => {
    members[0]!.models.push({id:"other",name:"Other"});
    const k = tell(project(), "开始"); await wait(8);
    vi.spyOn(pool.store, "commit").mockReturnValueOnce(false);
    expect(() => pool.plan({ talk:k, model:"other", effort:"high" })).toThrow("未保存");
    expect(talkOf(k)).toMatchObject({model:"claude-1",effort:"medium"});
  });
  const duplicate = { ...lanes[0]!, how:"all" as const,
    team:[{who:"codex"}, {who:"codex", model:"codex-1"}], spare:[{who:"codex", model:"codex-1"}] };
  it("全局和本段的默认模型与写明第一档模型是同一格", () => {
    pool.setLanes([duplicate]);
    expect(pool.lanes()[0]).toMatchObject({ team:[{who:"codex"}], spare:[] });
    pool.setLanes(lanes);
    const k = tell(project(), "开始", {lanes:[duplicate]});
    expect(talkOf(k).lanes![0]).toMatchObject({ team:[{who:"codex"}], spare:[] });
  });
  it("旧表全派不会重复派给同一模型，也不额外补位", async () => {
    const k = tell(project(), "开始"); await wait(8);
    talkOf(k).lanes = [{...duplicate, spare:[{who:"gemini"}]}];
    await turns[0]!.call("dispatch", { jobs:[job("检查")] });
    expect(talkOf(k).jobs.map(j=>j.who)).toEqual(["codex"]);
  });
  it("任务改速度时能力清单暂缺，已指定的强度不会被抹掉", async () => {
    members[1]!.models[0]!.efforts = ["medium","persistent"];
    const k = tell(project(),"开始"); await wait(8);
    await turns[0]!.call("dispatch", {jobs:[job("检查",{effort:"persistent"})]}); await wait(8);
    const j = talkOf(k).jobs[0]!;
    delete members[1]!.models[0]!.efforts;
    pool.plan({talk:k,jobs:[{job:j.id,fast:false}]});
    expect(j.worker?.effort).toBe("persistent");
  });
  it("能力未知或原模型暂缺时保留两档，派活时不启用", async () => {
    const team = [{who:"codex", model:"codex-1", effort:"ultra" as const}, {who:"codex",model:"absent",effort:"persistent" as const}];
    pool.setLanes([{...lanes[0]!,team}]);
    pool.store.flush(); pool.shut(false);
    pool = new Pool({dir, env: { HOME:dir, SHARK_HOME:dir }, accounts, start, push() {}});
    expect(pool.lanes()[0]!.team).toEqual(team);
    const k = tell(project(), "开始"); await wait(8);
    await turns[0]!.call("dispatch", { jobs:[job("检查")] }); await wait(8);
    expect(talkOf(k).ses[0]).not.toHaveProperty("codexEffort");
    expect(turns[1]!.o.effort).not.toBe("ultra");
  });
});

describe("对话中切换分工", () => {
  it("空闲时双向切换，续用会话只在生效时留一行，压缩后重发规则", async () => {
    const p = project(), k = tell(p, "开始"), same = { talk: k, to: "same" };
    await wait(8);
    await turns[0]!.say("完成");
    pool.plan({ talk: k, mode: "solo" });
    expect(talkOf(k).mode).toBe("solo");
    tell(p, "继续", { ...same, mode: "solo" }); await wait(8);
    expect(turns[1]!.o.prompt).toContain("Do not dispatch");
    expect(turns[1]!.o.session).toBe("native-1");
    await turns[1]!.say("完成");
    pool.plan({ talk: k, mode: "split" });
    tell(p, "继续", same); await wait(8);
    expect(turns[2]!.o.prompt).toContain("lead a team");
    turns[2]!.o.on.compact?.(100);
    await turns[2]!.say("完成");
    pool.plan({ talk: k, mode: "solo" });
    pool.plan({ talk: k, mode: "split" });
    tell(p, "继续", same); await wait(8);
    expect(turns[3]!.o.prompt).toContain("lead a team");
    expect(turns[3]!.o.prompt).toContain("codex = CODEX");
    expect(items(k).filter(i => i.t === "note" && "mode" in i.note)).toMatchObject([
      { note: { mode: "solo" } }, { note: { mode: "split" } },
    ]);
  });
  it("已派的继续交回，切到单独后拒绝新任务", async () => {
    const k = tell(project(), "开始"); await wait(8);
    const lead = turns[0]!;
    await lead.call("dispatch", { jobs: [job("已有任务")] });
    pool.plan({ talk: k, mode: "solo" });
    await expect(lead.call("dispatch", { jobs: [job("新任务")] })).rejects.toThrow("solo mode");
    await lead.say("已派");
    await turns[1]!.say("已完成原任务"); await wait(8);
    expect(turns[2]!.o.prompt).toContain("已完成原任务");
    expect(turns[2]!.o.prompt).toContain("Do not dispatch");
    expect(turns[2]!.o.tools.map(t => t.name)).not.toContain("dispatch");
    expect(talkOf(k).jobs).toHaveLength(1);
  });
  it("不能当总控的成员拒绝切换，写盘失败同时回退模式和消息", async () => {
    members.push(member("kimi"));
    const p = project(), solo = tell(p, "开始", { boss:"kimi", mode:"solo" });
    expect(() => pool.plan({ talk: solo, mode:"split" })).toThrow("总控仅支持");
    expect(talkOf(solo).mode).toBe("solo");
    const k = tell(p, "开始"); await wait(8);
    const before = items(k).length;
    vi.spyOn(pool.store, "commitSend").mockReturnValueOnce(false);
    expect(() => tell(p, "改用单独", { talk:k, to:"same", mode:"solo" })).toThrow("草稿");
    expect(talkOf(k).mode).toBe("split");
    expect(items(k)).toHaveLength(before);
    expect(pool.store.talks.get(k)!.back.lastMode).toBeUndefined();
  });
  it("对话分工跟随切换和重启，旧表和自定义备选中的专属档只清强度", async () => {
    const p = project(), k = tell(p, "开始"); await wait(8);
    await turns[0]!.say("完成");
    members[1]!.models[0]!.efforts = ["medium"];
    const slot = { who: "codex", effort: "persistent" as const, fast: false };
    pool.plan({ talk:k, mode:"solo", lanes:[{ ...lanes[0]!, team:[{who:"grok"}], spare:[slot] }] });
    expect(talkOf(k).lanes![0]!.spare).toEqual([{who:"codex", fast:false}]);
    Object.assign(talkOf(k).lanes![0]!.spare[0]!, slot);
    Object.assign(pool.lanes()[0]!.team[0]!, slot);
    pool.store.saveBase(); pool.store.saveTalk(pool.store.talks.get(k)!);
    pool.store.flush(); pool.shut(false); turns = [];
    pool = new Pool({dir, env: { HOME:dir, SHARK_HOME:dir }, accounts, start, push() {}});
    expect(pool.lanes()[0]!.team).toEqual([{who:"codex", fast:false}]);
    expect(talkOf(k).lanes![0]!.spare).toEqual([{who:"codex", fast:false}]);
    expect(talkOf(k).mode).toBe("solo");
    pool.setLanes(lanes);
    pool.plan({ talk:k, mode:"split" });
    tell(p, "继续", {talk:k, to:"same"}); await wait(8);
    await turns[0]!.call("dispatch", {jobs:[job("任务")]});
    expect(talkOf(k).jobs[0]!.who).toBe("grok");
    expect(talkOf(tell(p, "新开")).lanes).toEqual(lanes);
  });
});

describe("发送时的选择只属于这一条消息", () => {
  const solo = { boss: "codex", mode: "solo", model: "gpt", effort: "persistent" };
  beforeEach(() => {
    members[1]!.models = [{ id: "gpt", name: "GPT", efforts: ["medium","persistent"], fast: "fast" }, { id:"plain", name:"Standard" }];
  });
  it("单独对话保存分工，切到分工后下一轮才开放派活", async () => {
    members.push(member("workbuddy"));
    const p = project(), k = tell(p,"壁纸生成",solo); await wait(8);
    pool.plan({talk:k, lanes});
    expect(tell(p, "换道", { ...solo, mode: "split", talk:k, to:"same" })).toBe(k);
    expect(() => tell(p, "格式错误", { ...solo, mode:"broken" })).toThrow("请选择单独或分工");
    expect(turns[0]!.o.tools.map(t=>t.name)).not.toContain("dispatch");
    expect(talkOf(k)).toMatchObject({mode:"split",boss:"codex",jobs:[]});
    await expect(turns[0]!.call("dispatch", {jobs:[job("待派")]})).rejects.toThrow("next turn");
    turns[0]!.o.on.step("step", "read", "a");
    expect(turns[0]!.heard).toEqual([]);
    await turns[0]!.say("已处理");
    expect(turns[1]!.o.prompt).toContain("lead a team");
    expect(turns[1]!.o.session).toBe("native-1");
    expect(turns[1]!.o.tools.map(t=>t.name)).toContain("dispatch");
    await turns[1]!.call("dispatch", {jobs:[job("待派")]});
    expect(talkOf(k).jobs).toHaveLength(1);
  });
  it("快速与 Persistent 独立生效，换速度的插进这一轮，换权限的等下一轮，按顺序送达", async () => {
    const p = project(), k = tell(p,"先读目录",solo); await wait(8);
    const current = { ...solo, talk:k, to:"same" };
    tell(p,"只生成竖图", { ...current, fast:true });
    tell(p,"写个说明", { ...current, perm:"plan", effort:"medium" });
    const first = turns[0]!;
    expect(items(k).slice(-2)).toMatchObject([{ wait:true, soon:true, later:true }, { wait:true }]);
    expect(items(k).at(-1)).not.toHaveProperty("soon");
    first.o.on.step("1","read","design"); first.o.on.stepEnd("1",true,"");
    expect(first.heard).toEqual(["只生成竖图"]);
    expect(first.o).toMatchObject({fast:false,effort:"persistent",mode:"ask"});
    expect(talkOf(k).fast).toBe(false);
    await first.say("目录读完了");
    expect(turns[1]!.o).toMatchObject({fast:false,effort:"medium",mode:"plan"});
    expect(turns[1]!.o.prompt).toContain("写个说明");
    expect(turns[1]!.o.prompt).not.toContain("只生成竖图");
    await turns[1]!.say("说明");
    expect(turns).toHaveLength(2);
    expect(pool.store.talks.get(k)!.back).not.toHaveProperty("deliveries");
    expect(pool.store.talks.get(k)!.back).not.toHaveProperty("next");
  });
  it("中途换模型插话：下一步就送进去，这一轮模型不变，下一轮起用新的，重启也不丢", async () => {
    members[0]!.models = [{ id: "claude-1", name: "One" }, { id: "claude-2", name: "Two" }];
    const p = project(), k = tell(p, "做首页"); await wait(8);
    tell(p, "标题改短", { to: "same", talk: k, model: "claude-2", effort: "high" });
    tell(p, "再加个页脚", { to: "same", talk: k, model: "claude-2", effort: "high" });
    turns[0]!.o.on.step("1", "read", "a");
    expect(turns[0]!.heard).toEqual(["标题改短", "再加个页脚"]);
    expect(items(k).filter(x => x.t === "me").slice(1)).toMatchObject([{ mid: true }, { mid: true }]);
    expect(items(k).at(-2)).not.toHaveProperty("later");
    expect(talkOf(k)).toMatchObject({ model: "claude-1", effort: "medium" });
    await turns[0]!.say("好了");
    expect(turns).toHaveLength(1);
    pool.shut(); turns = []; pool = make();
    expect(pool.store.talks.get(k)!.back.next).toMatchObject({ model: "claude-2", effort: "high" });
    // 没有新话、由别的事叫醒时也要用新模型；这里直接再说一句不带改动的
    tell(p, "继续", { to: "same", talk: k, model: "claude-2", effort: "high" }); await wait(8);
    expect(turns[0]!.o).toMatchObject({ effort: "high", launch: { model: "claude-2" } });
    expect(items(k).some(x => x.t === "note" && x.note.k === "lead" && x.note.model === "claude-2")).toBe(true);
    expect(pool.store.talks.get(k)!.back).not.toHaveProperty("next");
  });
  it("换模型的插话送进去以后，子任务交回来叫醒的那一轮就用新模型", async () => {
    members[0]!.models = [{ id: "claude-1", name: "One" }, { id: "claude-2", name: "Two" }];
    const p = project(), k = tell(p, "派出去"); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("甲")] }); await wait(8);
    tell(p, "汇报写短点", { to: "same", talk: k, model: "claude-2" });
    turns[0]!.o.on.step("1", "read", "a");
    await turns[0]!.say("派了");
    await turns[1]!.say("甲做完"); await wait(8);
    expect(turns[2]!.o.launch.model).toBe("claude-2");
  });
  it("没读到就结束的换模型插话：下一轮按它自己的模型重新送，只送一次", async () => {
    deaf = true;
    members[0]!.models = [{ id: "claude-1", name: "One" }, { id: "claude-2", name: "Two" }];
    const p = project(), k = tell(p, "做首页"); await wait(8);
    tell(p, "标题改短", { to: "same", talk: k, model: "claude-2" });
    turns[0]!.o.on.step("1", "read", "a");
    await turns[0]!.say("好了"); await wait(8);
    expect(turns).toHaveLength(2);
    expect(turns[1]!.o.launch.model).toBe("claude-2");
    expect(turns[1]!.o.prompt.match(/标题改短/g)).toHaveLength(1);
  });
  it("要新开 ultracode 的插话仍等下一轮", async () => {
    members[0]!.models = [{ id: "opus", name: "Opus", efforts: ["high", "xhigh"] }];
    const p = project(), k = tell(p, "查一遍", { model: "opus", effort: "high" }); await wait(8);
    tell(p, "用工作流查", { to: "same", talk: k, model: "opus", effort: "high", ultracode: true });
    expect(items(k).at(-1)).not.toHaveProperty("soon");
    turns[0]!.o.on.step("1", "read", "a");
    expect(turns[0]!.heard).toEqual([]);
    await turns[0]!.say("好"); await wait(8);
    expect(turns[1]!.o.ultracode).toBe(true);
  });
  it("撤回排队消息同时恢复文件，不泄漏速度和权限", async () => {
    const f = path.join(work, "竖图.txt"); fs.writeFileSync(f, "fixture");
    const p = project(), k = tell(p,"正在生成",solo); await wait(8);
    tell(p, "",{ ...solo, talk:k, to:"same",files:[f],fast:true,perm:"bypass" });
    const it=items(k).at(-1)!;
    expect(it).toMatchObject({t:"me",wait:true});
    expect(pool.unsay(k,it.id)).toEqual({text:"",files:[f]});
    expect(talkOf(k)).toMatchObject({fast:false,perm:"ask"});
    await turns[0]!.say("完成");
    expect(turns).toHaveLength(1);
  });
  it("账号刷新、换模型和错误的来源均不能替用户启用快速模式", async () => {
    const p=project();
    for (const model of ["plain","gone"]) expect(()=>tell(p,"test",{...solo,effort:"medium",model,fast:true})).toThrow("快速模式");
    expect(()=>tell(p,"test",{mode:"solo",boss:"gemini",model:"gemini-1",fast:true})).toThrow("快速模式");
    const k = tell(p,"甲",solo); await wait(5);
    tell(p,"乙",{...solo,to:"same",talk:k,fast:true}); delete members[1]!.models[0]!.fast;
    await turns[0]!.say("甲完");
    expect(turns).toHaveLength(1);
    expect(items(k).at(-1)).toMatchObject({t:"cut",why:"error"});
    pool.plan({ talk:k, fast:false });
    pool.resume(k); await wait(10);
    expect(turns).toHaveLength(2);
    expect(turns[1]!.o).toMatchObject({fast:false, mode:"ask"});
    expect(turns[1]!.o.prompt).toContain("乙");
    await turns[1]!.say("乙完");
  });
});

describe("ultracode 只跟主对话走", () => {
  const ultra = { model: "opus", effort: "high", ultracode: true };
  beforeEach(() => { members[0]!.models = [{ id: "opus", name: "Opus", efforts: ["high", "xhigh"] }, { id: "old", name: "Old", efforts: ["high"] }]; });
  const stepsOf = (id: string) => items(id).flatMap(x => x.t === "steps" ? x.list : []);

  it.each(["solo", "split"])("%s 都能开：放行写在当轮的话里，角色说明一字不变，关掉就不再放行", async mode => {
    const p = project(), k = tell(p, "查一遍", { ...ultra, mode }); await wait(8);
    expect(turns[0]!.o).toMatchObject({ ultracode: true, effort: "high", fast: false });
    expect(turns[0]!.o.prompt).toContain("through the Workflow tool");
    expect(turns[0]!.o.prompt.includes("still `dispatch`")).toBe(mode === "split");
    await turns[0]!.say("好");
    tell(p, "改个字", { ...ultra, mode, to: "same", talk: k, ultracode: false }); await wait(8);
    expect(turns[1]!.o.ultracode).toBe(false);
    expect(turns[1]!.o.prompt).toBe("改个字");
    expect(turns[1]!.o.system).toBe(turns[0]!.o.system);
    expect(talkOf(k).leads!.map(x => !!x.ultracode)).toEqual([true, false]);
    expect(items(k).filter(x => x.t === "note" && x.note.k === "lead")).toHaveLength(1);
  });
  it("派出去的活不跟着开，Claude 也一样", async () => {
    pool.setLanes([{ ...lanes[0]!, team: [{ who: "claude" }, { who: "codex" }], spare: [] }]);
    tell(project(), "分头做", ultra); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("甲", { who: "claude" }), job("乙", { who: "codex" })] }); await wait(10);
    const [a, b] = turns.slice(1).map(x => x.o);
    expect(a).toMatchObject({ name: "CLAUDE", ultracode: false }); expect(a!.prompt).not.toContain("Workflow tool");
    expect(b!.name).toBe("CODEX"); expect(b).not.toHaveProperty("ultracode");
  });
  it("模型用不了就不发，不悄悄降级", () => {
    const p = project();
    expect(() => tell(p, "a", { ...ultra, model: "old" })).toThrow("ultracode");
    expect(() => tell(p, "a", { ...ultra, model: "gone" })).toThrow("ultracode");
    expect(() => tell(p, "a", { ...ultra, mode: "solo", boss: "codex", model: "codex-1" })).toThrow("ultracode");
    expect(turns).toHaveLength(0);
  });
  it("做到一半换了开关：不插进这一轮，下一轮再按新的来", async () => {
    const p = project(), k = tell(p, "a", { ...ultra, ultracode: false }); await wait(8);
    tell(p, "b", { ...ultra, to: "same", talk: k });
    turns[0]!.o.on.step("1", "read", "x");
    expect(turns[0]!.heard).toEqual([]);
    await turns[0]!.say("好"); await wait(5);
    expect(turns[1]!.o.ultracode).toBe(true);
    pool.stop(k); await wait(8);
    pool.plan({ talk: k, model: "opus", effort: "high", ultracode: false }); pool.resume(k); await wait(8);
    expect(turns[2]!.o.ultracode).toBe(false);
  });
  it("「只出方案」时开工作流照样来问你，别的动作仍然不许", async () => {
    const k = tell(project(), "出方案", { ...ultra, perm: "plan" }); await wait(8);
    expect(await turns[0]!.o.on.ask({ kind: "run", title: "touch a" })).toMatchObject({ ok: false });
    expect(pool.asks).toHaveLength(0);
    const reply = turns[0]!.o.on.ask({ kind: "tool", title: "工作流：对比三种做法", flow: true }); await wait(5);
    expect(pool.asks).toMatchObject([{ talk: k, title: "工作流：对比三种做法" }]);
    pool.answer({ id: pool.asks[0]!.id, do: "yes" });
    expect(await reply).toEqual({ ok: true });
  });
  it("进度写回原来那一行，隔着正文也不另起一行", async () => {
    const k = tell(project(), "查", ultra); await wait(8);
    const { on } = turns[0]!.o;
    on.step("w", "tool", "工作流：查"); on.text("在跑了"); on.pause();
    on.progress!("w", "工作流：查 · 用了 3 次工具");
    expect(stepsOf(k)).toMatchObject([{ id: "w", what: "工作流：查 · 用了 3 次工具" }]);
    expect(stepsOf(k)[0]).not.toHaveProperty("ok");
    on.stepEnd("w", true, "3 处"); on.progress!("w", "晚到的进度");
    expect(stepsOf(k)).toMatchObject([{ id: "w", what: "工作流：查 · 用了 3 次工具", ok: true, out: "3 处" }]);
  });
});

describe("子任务同步总控的思考强度和速度", () => {
  const leadClaude = (fast = true) => {
    members[0] = member("claude", { models: [{ id: "claude-opus-5-5", name: "Opus", efforts: ["low", "medium", "high", "xhigh", "max"], fast: "fast" }] });
    return { boss: "claude", model: "claude-opus-5-5", effort: "high", fast, mode: "split" };
  };
  const codex = (efforts: Member["models"][number]["efforts"] = ["low", "medium", "high", "xhigh", "max"]) => {
    members[1] = member("codex", { models: [{ id: "gpt", name: "GPT", efforts, fast: "priority" }] });
    pool.setLanes([{ ...lanes[0]!, team: [{ who: "codex" }], spare: [] }, lanes[1]!]);
  };
  it("普通档位用于新建子任务和同一会话的续聊", async () => {
    codex(); const p = project(), k = tell(p, "开始", { ...leadClaude(false) }); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件")] }); await turns[0]!.say("已派出"); await wait(8);
    expect(turns[1]!.o).toMatchObject({ effort: "high", fast: false });
    await turns[1]!.say("第一件完成"); await wait(8);
    await turns[2]!.call("dispatch", { jobs: [job("第二件")] }); await wait(8);
    expect(turns[3]!.o).toMatchObject({ effort: "high", fast: false, session: expect.any(String) });
    expect(talkOf(k).ses[0]).toMatchObject({ effort: "high", fast: false });
  });
  it("快速档只传给明确支持的子任务，并在续聊时保留", async () => {
    codex(); const p = project(), k = tell(p, "开始", { ...leadClaude(true) }); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件")] }); await turns[0]!.say("已派出"); await wait(8);
    expect(turns[1]!.o).toMatchObject({ effort: "high", fast: true });
    await turns[1]!.say("第一件完成"); await wait(8);
    await turns[2]!.call("dispatch", { jobs: [job("第二件")] }); await wait(8);
    expect(turns[3]!.o).toMatchObject({ effort: "high", fast: true, session: expect.any(String) });
    expect(talkOf(k).ses[0]).toMatchObject({ effort: "high", fast: true });
  });
  it.each(["persistent", "ultra"] as const)("Codex 专属档位 %s 即使子模型声明支持也不继承", async effort => {
    codex(["low", "medium", "high", "xhigh", "max", effort]);
    const p = project(), k = tell(p, "开始", { boss: "codex", model: "gpt", effort, mode: "split" }); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件")] }); await turns[0]!.say("已派出"); await wait(8);
    expect(turns[0]!.o.effort).toBe(effort);
    expect(turns[1]!.o.effort).toBe("medium");
    expect(talkOf(k).ses[0]).not.toHaveProperty("codexEffort");
  });
  it("Codex 专属档位在子模型未声明时回到公共档，不扩大总控权限", async () => {
    codex(); const p = project(), k = tell(p, "开始", { boss: "codex", model: "gpt", effort: "persistent", mode: "split" }); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件")] }); await turns[0]!.say("已派出"); await wait(8);
    expect(turns[1]!.o.effort).toBe("medium");
    expect(talkOf(k).ses[0]).toMatchObject({ effort: "medium" }); expect(talkOf(k).ses[0]).not.toHaveProperty("codexEffort");
  });
  it.each(["persistent", "ultra"] as const)("分工表的 %s 重启后保留，覆盖派活参数并传给执行器", async effort => {
    codex(["medium", "high", effort]);
    const configured = { who: "codex", model: "gpt", effort, fast: true };
    pool.setLanes([{ ...lanes[0]!, team: [configured], spare: [] }]);
    pool.store.flush(); pool.shut(false);
    pool = new Pool({dir, env: { HOME:dir, SHARK_HOME:dir }, accounts, start, push() {}});
    expect(pool.lanes()[0]!.team).toEqual([configured]);
    const k = tell(project(), "开始", leadClaude(false)); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件", { effort: "low" })] }); await wait(8);
    expect(turns[1]!.o).toMatchObject({ effort, fast: true });
    expect(talkOf(k).jobs[0]!.worker).toMatchObject({ effort, fast: true });
    expect(talkOf(k).ses[0]).toMatchObject({ codexEffort: effort, fast: true });
  });
  it("派活明确指定 Ultra 且订阅模型支持时原样送给执行器", async () => {
    codex(["medium", "ultra"]);
    const k = tell(project(), "开始"); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件", { effort: "ultra" })] }); await wait(8);
    expect(turns[1]!.o.effort).toBe("ultra");
    expect(talkOf(k).jobs[0]!.worker?.effort).toBe("ultra");
  });
  it("API 即使声明 Persistent 也不能使用订阅专属档", async () => {
    codex(["medium", "persistent"]);
    members[1]!.kind = "api";
    pool.setLanes([{ ...lanes[0]!, team: [{ who: "codex", effort: "persistent" }], spare: [] }]);
    expect(pool.lanes()[0]!.team).toEqual([{ who: "codex" }]);
    tell(project(), "开始"); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件", { effort: "persistent" })] }); await wait(8);
    expect(turns[1]!.o.effort).toBe("medium");
  });
  it("原模型退场不把 Persistent 转交给默认模型", async () => {
    codex(["medium", "persistent"]);
    pool.setLanes([{ ...lanes[0]!, team: [{ who: "codex", model: "gpt", effort: "persistent" }], spare: [] }]);
    members[1]!.models[0]!.id = "replacement";
    tell(project(), "开始"); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件")] }); await wait(8);
    expect(turns[1]!.o.effort).toBe("medium");
  });
  it("已存档位不再支持时派活退到可用的普通档", async () => {
    codex(["low", "persistent"]);
    pool.setLanes([{ ...lanes[0]!, team: [{ who: "codex", effort: "persistent" }], spare: [] }]);
    members[1]!.models[0]!.efforts = ["low"];
    const k = tell(project(), "开始", leadClaude(false)); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件")] }); await wait(8);
    expect(turns[1]!.o.effort).toBe("low");
    expect(talkOf(k).ses[0]).not.toHaveProperty("codexEffort");
  });
  it("模型清单未到时重启保留本段和全局表的强度、顺序及暂缺成员", async () => {
    codex(["medium", "persistent"]);
    const team = [{ who: "codex", model: "gpt", effort: "persistent" as const }, { who: "grok" }];
    const custom = [{ ...lanes[0]!, team, spare: [] }];
    pool.setLanes(custom);
    const k = tell(project(), "开始", { lanes: [{ ...custom[0]!, team: team.toReversed() }] }); await wait(8);
    await turns[0]!.say("完成");
    pool.store.flush(); pool.shut(false);
    members[1]!.models = [];
    members = members.filter(m => m.id !== "grok");
    pool = new Pool({dir, env: { HOME:dir, SHARK_HOME:dir }, accounts, start, push() {}});
    expect(pool.lanes()[0]!.team).toEqual(team);
    expect(talkOf(k).lanes![0]!.team).toEqual(team.toReversed());
  });
  it("Claude 分工格按模型能力传递普通档位和快速模式", async () => {
    members[2] = member("gemini", { harness: "claude", models: [{ id: "claude-opus-5-5", name: "Opus", efforts: ["low", "medium", "high", "xhigh", "max"], fast: "fast" }] });
    const configured = { who: "gemini", model: "claude-opus-5-5", effort: "xhigh", fast: true } as unknown as Lane["team"][number];
    pool.setLanes([{ ...lanes[0]!, team: [configured], spare: [] }, lanes[1]!]);
    const p = project(), k = tell(p, "开始", { ...leadClaude(false) }); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件")] }); await turns[0]!.say("已派出"); await wait(8);
    expect(turns[1]!.o).toMatchObject({ effort: "xhigh", fast: true });
    expect(talkOf(k).jobs[0]).toMatchObject({ worker: { model: "claude-opus-5-5", effort: "xhigh", fast: true } });
  });
  it("执行中改成 Persistent，当前进程不变，重试时使用新档位", async () => {
    codex(["medium", "persistent"]);
    const k = tell(project(), "开始"); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件")] }); await wait(8);
    const id = talkOf(k).jobs[0]!.id;
    pool.plan({ talk: k, jobs: [{ job: id, effort: "persistent" }] });
    expect(turns[1]!.o.effort).toBe("medium");
    expect(talkOf(k).ses[0]).not.toHaveProperty("codexEffort");
    turns[1]!.finish({ ok: false, why: "error", error: "启动失败" }); await wait(8);
    pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["继续由 CODEX 执行"] }); await wait(8);
    expect(turns[2]!.o.effort).toBe("persistent");
    expect(talkOf(k).ses[0]!.codexEffort).toBe("persistent");
  });
  it.each(["low", "persistent"] as const)("任务详情设置 %s 可以覆盖并恢复继承，总控选择不被改动", async effort => {
    codex(["low", "medium", "high", "xhigh", "max", "persistent"]); pool.setLanes([{ ...lanes[0]!, team: [{ who: "codex" }], spare: [] }, lanes[1]!]);
    const p = project(), k = tell(p, "开始", { ...leadClaude(false) }); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件")] }); await wait(); await turns[1]!.finish({ ok: false, why: "error", error: "启动失败" }); await wait(8);
    const id = talkOf(k).jobs[0]!.id;
    pool.plan({ talk: k, jobs: [{ job: id, effort, fast: true }] }); await wait(8);
    expect(talkOf(k).jobs[0]).toMatchObject({ blocked: { effort, fast: true }, worker: { effort, fast: true } });
    pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["继续由 CODEX 执行"] }); await wait(8);
    expect(turns[2]!.o).toMatchObject({ effort, fast: true });
    expect(talkOf(k).jobs[0]).toMatchObject({ worker: { effort, fast: true } });
    pool.plan({ talk: k, jobs: [{ job: id, effort: null, fast: null }] });
    expect(talkOf(k).jobs[0]).not.toHaveProperty("worker.effort");
    expect(talkOf(k).jobs[0]).not.toHaveProperty("worker.fast");
    expect(talkOf(k).effort).toBe("high");
  });
  it("任务设置可以更换子模型并按新模型能力校验", async () => {
    members[1] = member("codex", { models: [
      { id: "gpt", name: "GPT", efforts: ["low", "medium", "high"] },
      { id: "gpt-next", name: "GPT Next", efforts: ["low", "medium", "high", "persistent"], fast: "fast" },
    ] });
    const p = project(), k = tell(p, "开始", { ...leadClaude(false) }); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件")] }); await wait(); await turns[1]!.finish({ ok: false, why: "error", error: "启动失败" }); await wait(8);
    const id = talkOf(k).jobs[0]!.id;
    pool.plan({ talk: k, jobs: [{ job: id, model: "gpt-next", effort: "low", fast: true }] }); await wait(8);
    expect(talkOf(k).jobs[0]).toMatchObject({ blocked: { model: "gpt-next", effort: "low", fast: true }, worker: { model: "gpt-next" } });
    pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["继续由 CODEX 执行"] }); await wait(8);
    expect(turns[2]!.o.launch).toMatchObject({ model: "gpt-next" });
    expect(turns[2]!.o).toMatchObject({ effort: "low", fast: true });
  });
  it("Claude 的普通强度继承，快速档按模型能力降级", async () => {
    members[0] = member("claude", { models: [{ id: "claude-opus-5-5", name: "Opus", efforts: ["low", "medium", "high", "xhigh", "max"], fast: "fast" }] });
    members[2] = member("gemini", { harness: "claude", models: [{ id: "claude-haiku-5-5", name: "Haiku" }] });
    pool.setLanes([{ ...lanes[0]!, team: [{ who: "gemini" }], spare: [] }, lanes[1]!]);
    const p = project(), k = tell(p, "开始", { ...leadClaude(true) }); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件")] }); await turns[0]!.say("已派出"); await wait(8);
    expect(turns[1]!.o).toMatchObject({ effort: "high", fast: false });
    expect(talkOf(k).ses[0]).toMatchObject({ effort: "high", fast: false });
  });
  it.each(["继承", "明确", "未知"])("发布回归 旧任务恢复识别 Ultra 来源 %s", async origin => {
    codex(["medium","ultra"]);
    const k = tell(project(), "开始", { boss:"codex", model:"gpt", effort:"ultra" }); await wait(8);
    await turns[0]!.call("dispatch", {jobs:[job("检查", origin === "明确" ? {effort:"ultra"} : {})]});
    await turns[0]!.say("已派"); await wait(8);
    turns[1]!.finish({ok:false, why:"error", error:"启动失败"}); await wait(10);
    const saved = pool.store.talks.get(k)!, j = saved.talk.jobs[0]!;
    saved.talk.ses[0]!.codexEffort = "ultra";
    j.blocked!.effort = "ultra";
    if (origin === "未知") delete saved.back.briefs;
    else saved.back.briefs![j.id]!.effort = "ultra";
    pool.store.commit(saved); pool.shut(false); turns = []; pool = make();
    pool.answer({ id: pool.asks[0]!.id, do:"choose", picks:["继续由 CODEX 执行"] }); await wait(8);
    expect(turns[0]!.o.effort).toBe(origin === "继承" ? "medium" : "ultra");
  });
  it("Codex 子任务失败后停住，重启恢复选择并保留原档位", async () => {
    codex(); pool.setLanes([{ ...lanes[0]!, team: [{ who: "codex" }], spare: [{ who: "gemini" }] }, lanes[1]!]); const p = project(), k = tell(p, "开始", { ...leadClaude(true) }); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件")] }); await turns[0]!.say("已派出"); await wait(8);
    const child = turns[1]!; child.o.on.session("native-child");
    child.finish({ ok: false, why: "error", error: "启动失败" }); await wait(10);
    expect(turns).toHaveLength(2);
    expect(talkOf(k).jobs[0]).toMatchObject({ blocked: { who: "codex", model: "gpt", effort: "high", fast: true }, state: "wait" });
    expect(pool.asks[0]!.options?.map(x => x.title)).toEqual(["继续由 CODEX 执行", "改派给 GEMINI"]);

    pool.store.flush(); pool.shut(false); turns = []; pool = make();
    expect(talkOf(k).state).toBe("wait"); expect(turns).toHaveLength(0);
    expect(pool.asks[0]!.options?.map(x => x.title)).toEqual(["继续由 CODEX 执行", "改派给 GEMINI"]);
    pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["继续由 CODEX 执行"] }); await wait(8);
    expect(turns[0]!.o).toMatchObject({ session: "native-child", effort: "high", fast: true });
  });
  it("Codex 失败后重启仍保留指定普通档位和快速模式", async () => {
    codex(["low", "medium", "high", "xhigh", "max", "persistent"]);
    const configured = { who: "codex", effort: "low", fast: true } as unknown as Lane["team"][number];
    pool.setLanes([{ ...lanes[0]!, team: [configured], spare: [{ who: "gemini" }] }, lanes[1]!]);
    const p = project(), k = tell(p, "开始", { ...leadClaude(false) }); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件")] }); await turns[0]!.say("已派出"); await wait(8);
    turns[1]!.o.on.session("native-child"); turns[1]!.finish({ ok: false, why: "error", error: "启动失败" }); await wait(8);
    expect(talkOf(k).jobs[0]).toMatchObject({ blocked: { effort: "low", fast: true }, worker: { effort: "low", fast: true } });
    pool.store.flush(); pool.shut(false); turns = []; pool = make();
    pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["继续由 CODEX 执行"] }); await wait(8);
    expect(turns[0]!.o).toMatchObject({ session: "native-child", effort: "low", fast: true });
  });
  it("手动停止对话后显式继续沿用子任务原 session、模型和设置", async () => {
    codex(["low", "medium", "high", "xhigh", "max", "persistent"]);
    pool.setLanes([{ ...lanes[0]!, team: [{ who: "codex", effort: "low", fast: true }], spare: [] }, lanes[1]!]);
    const p = project(), k = tell(p, "开始", { ...leadClaude(false) }); await wait(8);
    await turns[0]!.call("dispatch", { jobs: [job("第一件")] }); await turns[0]!.say("已派出"); await wait(8);
    const child = turns[1]!; child.o.on.session("native-stopped");
    pool.stop(k); await wait(8);
    expect(talkOf(k).jobs[0]).toMatchObject({ state: "done", cut: "you", worker: { effort: "low", fast: true } });
    pool.setLanes([{ ...lanes[0]!, team: [{ who: "gemini" }], spare: [] }, lanes[1]!]);
    pool.resume(k); await wait(10);
    const resumed = turns.find((x, i) => i > 1 && x.o.session === "native-stopped");
    expect(resumed?.o).toMatchObject({ session: "native-stopped", effort: "low", fast: true, launch: { model: "gpt" } });
    expect(resumed?.o.prompt).toContain("Continue from what is already done");
  });
});

it.each(["recent","named","full","fallback","paid","failed"] as const)("智能续用只对首选组中同负载且可继续的订阅生效 %s",async kind=>{
  const first={who:"codex"}, warm={who:"gemini"};
  pool.setLanes([{...lanes[0]!,team:kind==="fallback"?[first]:[first,warm],spare:kind==="fallback"?[warm]:[]}]);
  pool.setSettings({preferReuse:true});
  const k=tell(project(),"协作"); await wait(8);
  const lead=turns[0]!;
  await lead.call("dispatch",{jobs:[job("先做",{who:"gemini"})]}); await wait(8);
  await turns[1]!.say("完成"); await wait(8);
  if(kind==="full") talkOf(k).ses[0]!.used=90000;
  if(kind==="paid") members[2]!.kind="api";
  if(kind==="failed") talkOf(k).jobs[0]!.cut="error";
  await lead.call("dispatch",{jobs:[job("接着做",kind==="named"?{who:"codex"}:{})]}); await wait(8);
  const picked=talkOf(k).jobs[1]!;
  if (kind==="recent") {
    expect(picked).toMatchObject({who:"gemini",route:{who:"gemini",insteadOf:"codex",reused:true,swaps:0}});
    expect(turns[2]!.o.session).toBe("native-2");
  } else expect(picked.who).toBe("codex");
  expect(turns).toHaveLength(3);
});

it("累计用量拒绝重复、乱序和异常值，相同总量的缓存修正要生效",async()=>{
  const p=project(),k=tell(p,"用量");await wait(6);
  const add=turns[0]!.o.on.tokens;
  const a={in:100,read:20,write:5,out:10};
  add(a);add(a);add({...a,in:2});add({...a,in:NaN});add({...a,in:110,read:-1});
  const exact={...a,in:80,read:40};
  add(exact);
  expect(talkOf(k).tokens.claude).toEqual(exact);
  expect(Object.values(pool.store.project(p)!.spend)).toEqual([135]);
  await turns[0]!.say("完成");
});

it.each(["停止", "退出"])("准备账号时%s，准备完成后关闭资源，不再启动进程", async (action) => {
  const original = accounts.launch;
  let ready!: () => void;
  const gate = new Promise<void>(resolve => { ready = resolve; });
  const close = vi.fn();
  const launch = vi.spyOn(accounts, "launch").mockImplementation(async (...args) => {
    await gate;
    return { ...await original(...args), close };
  });
  try {
    const id = tell(project(), "test");
    await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
    if (action === "停止") pool.stop(id);
    else pool.shut(false);
    if (action === "停止") await vi.waitFor(() => expect(talkOf(id).state).toBe("done"));
    ready();
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(turns).toHaveLength(0);
    if (action === "停止") expect(talkOf(id).state).toBe("done");
  } finally {
    ready();
    launch.mockRestore();
  }
});

it("退出清掉延迟的用量推送和桌面端刷新", async () => {
  pool.shut();
  pool = make(true);
  const stop = vi.spyOn(pool["ctx"].reload!, "stop");
  tell(project(), "test");
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  await turns[0]!.say("ok");
  pool.shut(false);
  pushes.length = 0;
  await wait(350);
  expect(stop).toHaveBeenCalledOnce();
  expect(pushes.some(p => p.t === "set" && p.days)).toBe(false);
});

it("启动时已完成的对话只载入元数据，成员快照只取一次", async () => {
  const p = project();
  for (let i = 0; i < 3; i++) {
    tell(p, String(i));
    await vi.waitFor(() => expect(turns).toHaveLength(i + 1));
    await turns[i]!.say("ok");
  }
  pool.shut(false);
  const members = vi.spyOn(accounts, "members");
  const read = vi.spyOn(fs, "readFileSync");
  try {
    pool = new Pool({ dir, accounts, env: { HOME: dir, SHARK_HOME: dir }, start, push() {} });
    expect(pool.store.talks.size).toBe(3);
    expect(members).toHaveBeenCalledOnce();
    expect(read.mock.calls.some(([file]) => String(file).startsWith(path.join(dir, "threads") + path.sep))).toBe(false);
  } finally {
    read.mockRestore();
    members.mockRestore();
  }
});

describe("恢复落盘", () => {
  function crash() {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), "restart-"));
    fs.cpSync(dir, copy, { recursive: true });
    pool.shut(false);
    fs.rmSync(dir, { recursive: true, force: true });
    dir = copy;
    pool = make();
    pool.carryOn();
  }
  it.each([false, true])("出题即断电，重开能答，答完不复活 multi=%s", async multi => {
    const k = tell(project(), "做");
    await wait(10);
    await turns[0]!.call("ask_user", { question: "方案", multi, options: [{ title: "甲" }, { title: "乙" }] });
    const ask = pool.asks[0]!;
    crash();
    expect(pool.asks).toEqual([ask]);
    expect(talkOf(k).state).toBe("wait");
    const picks = multi ? ["甲", "乙"] : ["乙"];
    pool.answer({ id: ask.id, do: "choose", picks });
    await wait(10);
    expect(turns[1]?.o.prompt).toContain('Answer to "方案": ' + picks.join("；"));
    crash();
    expect(pool.asks).toEqual([]);
  });
  it.each(["删除", "另发", "立即答"])("选择卡收起即断电不复活 %s", async how => {
    const p = project(), k = tell(p, "做");
    await wait(10);
    await turns[0]!.call("ask_user", { question: "方案", options: [{ title: "甲" }, { title: "乙" }] });
    if (how === "删除") pool.setTalk({ id: k, gone: "deleted" });
    else if (how === "另发") tell(p, "另发", { to: "same", talk: k });
    else pool.answer({ id: pool.asks[0]!.id, do: "choose", picks: ["甲"] });
    crash();
    expect(pool.asks).toEqual([]);
  });
  it("R1 撤回即崩溃，重开不再投递", async () => {
    const p = project(), k = tell(p, "a");
    await wait(5);
    await turns[0]!.say("start", false);
    tell(p, "unsay-marker", { talk: k, to: "same" });
    const id = items(k).at(-1)!.id;
    pool.unsay(k, id);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "talks", k + ".json"), "utf8"));
    expect(saved.back.queue).not.toContain(id);
    crash();
    const { back } = pool.store.talks.get(k)!;
    expect(back.queue).not.toContain(id);
    expect(back.deliveries?.[id]).toBeUndefined();
    expect(items(k).some(i => i.id === id)).toBe(false);
    await vi.waitFor(() => expect(turns.length).toBeGreaterThan(1));
    const resumed = turns[1]!;
    resumed.o.on.step("1", "run", "test");
    expect(resumed.o.prompt.includes("unsay-marker")).toBe(false);
    expect(resumed.heard).toHaveLength(0);
    await resumed.say("end");
    expect(turns).toHaveLength(2);
  });
  it("R2 撤回写盘失败报错并保留队列", async () => {
    const p = project(), k = tell(p, "a");
    await wait(5);
    tell(p, "queued", { talk: k, to: "same" });
    const id = items(k).at(-1)!.id, rename = fs.renameSync;
    const fail = vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
      if (path.dirname(String(b)) === path.join(dir, "talks")) throw new Error("disk");
      rename(a, b);
    });
    try {
      expect(() => pool.unsay(k, id)).toThrow("撤回未保存");
      expect(pushes.some(p => p.t === "item-gone" && p.id === id)).toBe(false);
      expect(pool.store.talks.get(k)!.back.queue).toContain(id);
      expect(items(k).some(i => i.id === id)).toBe(true);
    } finally { fail.mockRestore(); }
    pool.store.flush();
    // carryOn 会立即把排队消息交给引擎，先单独读取磁盘。
    const disk = new storage.Store(dir, () => {});
    try {
      expect(disk.thread(k).some(i => i.id === id)).toBe(true);
      expect(disk.talks.get(k)!.back.queue).toContain(id);
    } finally { disk.freeze(); }
  });
  it("等待时停止立即崩溃不再重连", async () => {
    const k = tell(project(), "a");
    pool.store.flush();
    await wait(5);
    turns[0]!.finish({ ok: false, why: "net" });
    await wait(5);
    expect(talkOf(k).pause).toBeDefined();
    pool.stop(k);
    crash();
    expect(pool.store.talks.get(k)?.back.manual).toBe(true);
    expect(talkOf(k).pause).toBeUndefined();
    expect(talkOf(k).state).toBe("done");
  });
  it("断网时步骤和断点一起落盘", async () => {
    const k = tell(project(), "a");
    pool.store.flush();
    await wait(5);
    const r = turns[0]!;
    r.o.on.step("1", "run", "test");
    r.o.on.stepEnd("1", true, "");
    r.finish({ ok: false, why: "net" });
    await wait(5);
    crash();
    expect(kinds(k)).toContain("steps");
    expect(talkOf(k).pause?.why).toBe("net");
  });
  it("同步确认的插话重开后不再投递", async () => {
    const p = project(), k = tell(p,"a");
    await wait(5);
    await turns[0]!.say("start",false);
    tell(p, "ack-marker", { talk:k, to:"same" });
    turns[0]!.o.on.step("1","run","test");
    pool.shut(false);
    pool = make();
    pool.carryOn();
    await wait(5);
    expect(turns[1]!.o.prompt).not.toContain("ack-marker");
  });
  it("停止退出撤销额度等待", async () => {
    const k = tell(project(),"a");
    await wait(5);
    turns[0]!.finish({ ok:false, why:"quota" });
    await wait(5);
    expect(talkOf(k).quotaWait).toBeDefined();
    pool.shut(true);
    pool = make();
    pool.carryOn();
    await wait();
    expect(talkOf(k).quotaWait).toBeUndefined();
    expect(pool.store.talks.get(k)?.back.manual).toBe(true);
  });
  it("存不下不显示也不派发", async () => {
    const p = project();
    vi.spyOn(pool.store, "commit").mockReturnValue(false);
    expect(() => tell(p,"a")).toThrow(/草稿/);
    await wait();
    expect(pool.store.talks.size).toBe(0);
    expect(turns).toHaveLength(0);
    expect(pushes.some(x => x.t === "item")).toBe(false);
  });
  it("同一轮只补发未收到回执的编号，后续输出不替代回执", async () => {
    const p = project(), k = tell(p, "a");
    await wait(5);
    const on = turns[0]!.o.on;
    on.session("native");
    on.accepted!();
    deaf = true;
    const ids = ["one", "two"].map(text => {
      tell(p, text, { talk: k, to: "same" });
      return items(k).at(-1)!.id;
    });
    on.step("1", "run", "test");
    on.heard(ids[1]);
    on.text("stream");
    crash();
    expect(pool.store.talks.get(k)!.back.sent).toEqual([ids[0]]);
  });
  it("追加输入写满时保留旧队列和原来的等待", async () => {
    const p = project(), k = tell(p, "a");
    await wait(5);
    turns[0]!.finish({ ok: false, why: "net" });
    await wait(5);
    const before = JSON.stringify(items(k)), queued = [...pool.store.talks.get(k)!.back.queue];
    const write = vi.spyOn(fs, "writeSync").mockImplementation(() => { throw Object.assign(Error("disk"), { code: "ENOSPC" }); });
    try {
      expect(() => tell(p, "b", { talk: k, to: "same" })).toThrow(/草稿/);
    } finally { write.mockRestore(); }
    expect(JSON.stringify(items(k))).toBe(before);
    expect(pool.store.talks.get(k)!.back.queue).toEqual(queued);
    expect(talkOf(k).pause?.why).toBe("net");
    expect(turns).toHaveLength(1);
  });
  it("正文提交失败停在手动断点", async () => {
    const k = tell(project(),"a");
    await wait(5);
    vi.spyOn(pool.store, "commit").mockReturnValue(false);
    turns[0]!.finish({ ok:false, why:"net" });
    await wait(5);
    expect(talkOf(k).pause).toBeUndefined();
    expect(pool.store.talks.get(k)?.back.manual).toBe(true);
  });
});

it.each(["跨项目","来源项目","同一目录","无法核实"])("三审 改绑运行中任务：%s",async mode=>{
  const home=fs.realpathSync(dir);
  const other=path.join(home,"other"), next=path.join(home,"next"), archived=path.join(home,"archived");
  fs.mkdirSync(other);
  const target=pool.addProject({path:other,boss:"claude",name:"B"}).id;
  const source=project(), talk=tell(source,"测试");
  await vi.waitFor(()=>expect(turns).toHaveLength(1));
  await turns[0].call("dispatch",{jobs:[job("本地"),job("跨项目",{folder:other})]});
  await vi.waitFor(()=>expect(turns).toHaveLength(3));
  const root=mode==="来源项目"?work:other;
  const requests=turns.map(x=>x.o.on.ask({kind:"run",title:x.o.cwd===work?"local":"cross"}));
  await vi.waitFor(()=>expect(pool.asks).toHaveLength(3));
  const old=pool.asks.map(a=>a.id);
  const rename=mode==="同一目录";
  fs.renameSync(root,rename?next:archived);
  if(!rename)fs.mkdirSync(next);
  if(mode==="无法核实"){
    const {disks}=await import("../disk");
    const info=disks.info.bind(disks);
    vi.spyOn(disks,"info").mockImplementation(async file=>{
      const current=await info(file);
      return current && file===next ? {...current,ino:NaN} : current;
    });
  }
  try {
    await pool.folders(async file=>fs.existsSync(file)?file:null);
    await pool.setProject({id:root===work?source:target,path:next});
    const stopped=turns.map(x=>!rename && x.o.cwd===root);
    expect(turns.map(x=>x.stopped)).toEqual(stopped);
    expect(pool.asks).toHaveLength(stopped.filter(x=>!x).length);
    for (const card of [...pool.asks]) {
      if(rename && card.title==="cross")expect(old).not.toContain(card.id);
      pool.answer({id:card.id,do:"yes"});
    }
    expect((await Promise.all(requests)).map(x=>x.ok)).toEqual(stopped.map(x=>!x));
    if(!rename)await vi.waitFor(()=>expect(talkOf(talk).jobs.some(j=>j.result?.includes("重新开始"))).toBe(true));
    if(root===work)expect(items(talk).some(x=>x.t==="cut"&&x.text.includes("重新开始"))).toBe(true);
  } finally {
    vi.restoreAllMocks();
    if(root===work)fs.renameSync(archived,work);
  }
});
