// server.ts 路由与推送接线测试：bench 状态、api.bench、settings.set(hidden)、remote.perm → tell({ perm })。
// 全部使用临时目录、随机端口（0）和假子进程，绝不打开真实系统设置或接触真实钥匙串。
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { KEY_HEADER, type Push } from "../../product/contract";

// 拦截 hire，避免 remote.askPermission 调用真实的 /usr/bin/open 打开系统设置。
vi.mock("./own", async (load) => {
  const actual = await load<typeof import("./own")>();
  return {
    ...actual,
    hire: vi.fn((...args: Parameters<typeof actual.hire>) => {
      if (args[3] === "disk") return actual.hire(...args);
      const fake = new EventEmitter();
      queueMicrotask(() => fake.emit("close", 0));
      return fake as never;
    }),
  };
});

import { Accounts } from "./accounts/accounts";
import { harnesses } from "./accounts/subscriptions";
import { Remote } from "./remote/remote";
import { pushAsks } from "./pool/parts/approval";
import { serve, shouldTellBoard } from "./server";

let dir: string;
let closeServer: (() => Promise<void>) | undefined;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "shark-server-test-"));
  vi.stubEnv("HOME", dir);
  vi.stubEnv("SHARK_HOME", dir);
});

afterEach(async () => {
  if (closeServer) {
    await closeServer();
    closeServer = undefined;
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

it("手机板在成员快照变化时重新计算，普通设置推送不触发", () => {
  expect(shouldTellBoard({ t: "set", members: [] })).toBe(true);
  expect(shouldTellBoard({ t: "set", asks: [] })).toBe(true);
  expect(shouldTellBoard({ t: "set" })).toBe(false);
  expect(shouldTellBoard({ t: "project-gone", id: "p" })).toBe(true);
});

it("state 和推送包含 bench，api.bench/settings.set(hidden)/remote.perm 接线正确", async () => {
  const env: NodeJS.ProcessEnv = { HOME: dir, SHARK_HOME: dir, PATH: dir };
  for (const h of harnesses) env["SHARK_" + h.toUpperCase() + "_BIN"] = path.join(dir, "absent");
  const key = "test-server-key-0123456789abcdef";
  const tells: unknown[] = [];

  const plist = `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>apiPool.v1</key><data>${Buffer.from(
    JSON.stringify({
      personal: [
        { id: "st-1", brand: "stitch", name: "Stitch Bench", baseURL: "https://stitch.googleapis.com/mcp", wire: "stitch" },
      ],
    }),
  ).toString("base64")}</data></dict></plist>`;

  const stitchSecret = "stitch-srv-secret-8888";
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://stitch.googleapis.com/mcp") return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), { status: 200 });
    return realFetch(input, init);
  });

  let refPool: { store: { base: { settings: { hidden?: string[] } } } } | undefined;
  const h = await serve({
    dir,
    port: 0,
    key,
    root: dir,
    env,
    log() {},
    tell: (m) => { tells.push(m); },
    fake: {
      start: () => { throw new Error("unused"); },
      accounts: (changed) => new Accounts({
        dir,
        env,
        log() {},
        changed,
        hidden: () => refPool?.store.base.settings.hidden ?? [],
        benchPlist: () => plist,
        exec: async (bin, args) => {
          if (bin === "/usr/bin/security" && args.includes("st-1")) return { ok: true, stdout: stitchSecret + "\n", stderr: "" };
          return { ok: false, stdout: "", stderr: "" };
        },
      }),
    },
  });
  refPool = h.pool;
  closeServer = h.close;

  const post = async (name: string, body: unknown) => {
    const res = await realFetch(`http://127.0.0.1:${h.port}/api/${name}`, {
      method: "POST",
      headers: { "content-type": "application/json", [KEY_HEADER]: key },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };

  fs.writeFileSync(path.join(dir,"only-here.png"), "fixture");
  const missing = await post("file.look",{ project: "removed", paths: ["only-here.png", path.join(dir,"only-here.png")] });
  expect(missing.json).toEqual({list: [null,null]});
  expect((await post("answer",{id:"expired",do:"always"})).status).toBe(400);

  // 建立 WebSocket，收到 hello，包含 bench
  const msgs: Push[] = [];
  const ws = new WebSocket(`ws://127.0.0.1:${h.port}/ws`, ["shark", `key.${key}`]);
  ws.on("message", (d) => msgs.push(JSON.parse(String(d)) as Push));
  await vi.waitFor(() => expect(msgs.some((m) => m.t === "hello")).toBe(true));
  const hello = msgs.find((m): m is Extract<Push, { t: "hello" }> => m.t === "hello")!;
  expect(hello.state.bench).toEqual([{ id: "st-1", name: "Stitch Bench" }]);
  expect(hello.state.members.some((m) => m.id === "qwen")).toBe(true);

  const second = new WebSocket(`ws://127.0.0.1:${h.port}/ws`, ["shark", `key.${key}`]);
  const received: { push: Push; binary: boolean }[] = [];
  second.on("message", (data, binary) => received.push({ push: JSON.parse(String(data)), binary }));
  await vi.waitFor(() => expect(received.some(x => x.push.t === "hello")).toBe(true));

  // settings.set 移出 qwen 后，马上推送不含 qwen 的成员清单
  msgs.length = 0;
  expect((await post("settings.set", { hidden: ["qwen"] })).status).toBe(200);
  await vi.waitFor(() => expect(msgs.some((m) => m.t === "set" && m.members && !m.members.some((x) => x.id === "qwen"))).toBe(true));

  const update = msgs.find(m => m.t === "set" && m.members && !m.members.some(x => x.id === "qwen"));
  await vi.waitFor(() => expect(received).toContainEqual({ push: update, binary: false }));
  second.close();

  // api.bench 导入 Stitch，返回 { added: 1, skipped: [] }，密钥不外泄
  const benchRes = await post("api.bench", { ids: ["st-1"] });
  expect(benchRes).toEqual({ status: 200, json: { added: 1, skipped: [] } });
  expect(JSON.stringify(benchRes)).not.toContain(stitchSecret);

  // remote.perm 触发 tell({ perm })，且不触发前不调
  expect(tells.filter((m) => typeof m === "object" && m !== null && "perm" in m)).toEqual([]);
  expect((await post("remote.perm", { what: "input" })).status).toBe(200);
  expect((await post("remote.perm", { what: "screen" })).status).toBe(200);
  expect(tells.filter((m) => typeof m === "object" && m !== null && "perm" in m)).toEqual([
    { perm: "input" },
    { perm: "screen" },
  ]);

  ws.close();
});

it("选择题也推给手机，手机选的按选项答回去", async () => {
  const env: NodeJS.ProcessEnv = { HOME: dir, SHARK_HOME: dir, PATH: dir };
  for (const h of harnesses) env["SHARK_" + h.toUpperCase() + "_BIN"] = path.join(dir, "absent");
  const told = vi.spyOn(Remote.prototype, "setAsks"), on = vi.spyOn(Remote.prototype, "onAnswer");
  const h = await serve({ dir, port: 0, key: "test-server-key-0123456789abcdef", root: dir, env, log() {}, fake: { start: () => { throw new Error("unused"); }, accounts: (changed) => new Accounts({ dir, env, log() {}, changed }) } });
  closeServer = h.close;
  const answer = vi.spyOn(h.pool, "answer").mockImplementation(() => {}), phone = on.mock.calls[0]![0];
  h.pool.asks.push({ id: "q", project: "p", talk: "t", who: "claude", at: 1, kind: "choice", title: "放哪儿", options: [{ title: "上面" }, { title: "下面" }] }, { id: "r", project: "p", talk: "t", who: "codex", at: 2, kind: "run", title: "npm test" });
  pushAsks(h.pool["ctx"]);
  expect(told.mock.lastCall![0].map((a) => [a.id, a.options?.length, a.desktopOnly])).toEqual([["q", 2, true], ["r", undefined, undefined]]);
  phone("q", true, ["下面"]); phone("q", false); phone("r", true); phone("r", false);
  expect(answer.mock.calls.map(([r]) => r)).toEqual([{ id: "q", do: "choose", picks: ["下面"] }, { id: "q", do: "no" }, { id: "r", do: "yes" }, { id: "r", do: "no" }]);
});

it("中转站、剪贴板、配对码、旧定时助手接到本机调用；多带字段的、删掉的都拒绝", async () => {
  const env: NodeJS.ProcessEnv = { HOME: dir, SHARK_HOME: dir, PATH: dir };
  for (const h of harnesses) env["SHARK_" + h.toUpperCase() + "_BIN"] = path.join(dir, "absent");
  const key = "test-server-key-0123456789abcdef", bin = path.join(dir, "native/clip/dist/sp-clip"), logs: string[] = [], ran: string[] = [], opened: string[][] = [];
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, "", { mode: 0o700 });
  const paired = vi.spyOn(Remote.prototype, "pair").mockResolvedValue({ name: "我的 iPhone" }), boards: object[] = [], ops: string[] = [];
  let stopped = 0;
  const h = await serve({ dir, port: 0, key, root: dir, env, log: l => logs.push(l), fake: {
    start: () => { throw new Error("unused"); }, accounts: (changed) => new Accounts({ dir, env, log() {}, changed }),
    open: async args => { opened.push(args); },
    clip: { invoke: async (board, q) => { boards.push(board); ops.push(q.op); return q.op === "status" ? { status: "alwaysAllow" } : { error: "empty", count: 1 }; }, watch: () => () => { stopped++; } },
    power: { run: async (b, args) => { ran.push(path.basename(b) + " " + args.join(" ")); return ""; }, timer: () => false, hold: () => () => {}, send: async () => {} },
  } });
  closeServer = h.close;
  const post = async (name: string, body: unknown = {}) => {
    const res = await fetch(`http://127.0.0.1:${h.port}/api/${name}`, { method: "POST", headers: { "content-type": "application/json", [KEY_HEADER]: key }, body: JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  const msgs: Push[] = [], ws = new WebSocket(`ws://127.0.0.1:${h.port}/ws`, ["shark", `key.${key}`]);
  ws.on("message", d => msgs.push(JSON.parse(String(d)) as Push));
  await vi.waitFor(() => expect(msgs.some(m => m.t === "hello")).toBe(true));

  expect((await post("tray.put", { text: "只在中转站里的字" })).status).toBe(200);
  const { items } = (await post("tray.list")).json;
  expect(items).toMatchObject([{ kind: "text", text: "只在中转站里的字", from: { id: "mac", kind: "mac" } }]);
  await vi.waitFor(() => expect(msgs.some(m => m.t === "tray")).toBe(true));
  expect((await post("tray.show", { id: items[0].id })).status).toBe(200);
  expect(opened).toEqual([["-R", items[0].path]]);
  expect((await post("tray.drop", { id: items[0].id })).status).toBe(200);
  await vi.waitFor(() => expect(msgs.some(m => m.t === "tray-gone")).toBe(true));

  expect((await post("clip.state")).json).toEqual({ on: true, access: "ok" });
  expect((await post("clip.auto", { on: false })).json).toMatchObject({ on: false });
  // 没有设备在看，就没盯过剪贴板
  expect(stopped).toBe(0);
  // 没说是真的在用，就只碰随机编号的私有剪贴板
  expect(boards.length).toBeGreaterThan(0);
  for (const b of boards) { expect(b).toHaveProperty("privateName"); expect(b).not.toHaveProperty("general"); }

  expect((await post("remote.pair", { code: "123456" })).json).toEqual({ name: "我的 iPhone" });
  for (const bad of [{}, { code: "12345" }, { code: 123456 }, { code: "123456", more: 1 }, { code: "１２３４５６" }]) expect((await post("remote.pair", bad)).status).toBe(400);
  expect(paired).toHaveBeenCalledTimes(1);
  expect((await post("power.clean")).status).toBeLessThan(500);
  expect((await post("power.clean")).status).not.toBe(404);
  for (const bad of [{ on: 1 }, {}, { on: true, more: 1 }]) expect((await post("clip.auto", bad)).status).toBe(400);
  // 这些只有手机那头的加密通道里才有，或者已经没有了
  for (const gone of ["windows.list", "windows.fit", "power.plan", "power.night", "power.timer", "power.unlock", "power.do", "clip.get", "clip.set", "clip.put", "notify.bark"]) expect((await post(gone)).status, gone).toBe(404);
  expect(logs.join("\n")).not.toMatch(/只在中转站里的字|123456/);
  ws.close();
});

it("member.check 立即应答并把指定账号交给后台，soft 不强刷", async () => {
  const env: NodeJS.ProcessEnv = { HOME: dir, SHARK_HOME: dir, PATH: dir };
  for (const h of harnesses) env["SHARK_" + h.toUpperCase() + "_BIN"] = path.join(dir, "absent");
  const key = "test-server-key-0123456789abcdef";
  const h = await serve({
    dir, port: 0, key, root: dir, env, log() {},
    fake: {
      start: () => { throw new Error("unused"); },
      accounts: changed => new Accounts({ dir, env, changed, log() {}, benchPlist: () => undefined }),
    },
  });
  closeServer = h.close;
  const post = (body: object) => fetch(`http://127.0.0.1:${h.port}/api/member.check`, {
    method: "POST", headers: { "content-type": "application/json", [KEY_HEADER]: key },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  let finish!: () => void;
  const pending = new Promise<void>(done => { finish = done; });
  const check = vi.spyOn(h.accounts, "check").mockReturnValue(pending);
  try {
    expect((await post({ id: "claude" })).status).toBe(200);
    expect(check).toHaveBeenLastCalledWith(true, "claude");
    expect((await post({ soft: true })).status).toBe(200);
    expect(check).toHaveBeenLastCalledWith(false, undefined);
  } finally { finish(); }
});

it("hello 不带派活全文，正文一次一页，状态再变只推变了的", async () => {
  const env: NodeJS.ProcessEnv = { HOME: dir, SHARK_HOME: dir, PATH: dir }, key = "page-key-0123456789abcdef0123456789abcdef";
  const h = await serve({ dir, port: 0, key, root: dir, env, log() {}, fake: { start: () => { throw new Error("unused"); }, accounts: (changed) => new Accounts({ dir, env, log() {}, changed, exec: async () => ({ ok: false, stdout: "", stderr: "" }) }) } });
  closeServer = h.close;
  const s = { talk: { id: "t", project: "p", title: "t", state: "done", boss: "claude", at: 1, touched: 1, used: 1, tokens: {}, ses: [], marks: [], rounds: [{ from: 1, to: 2 }], jobs: [{ id: "j", ses: "s", task: "派活全文", result: "结论", state: "done", files: ["a"], steps: 3 }] }, back: { ses: {}, queue: [], inbox: [], round: 0 } };
  h.pool.store.saveTalk(s as never);
  for (let i = 0; i < 300; i++) h.pool.store.item("t", { id: "i" + i, at: i, t: "say", text: "第" + i });
  const msgs: Push[] = [], ws = new WebSocket(`ws://127.0.0.1:${h.port}/ws`, ["shark", `key.${key}`], { headers: { origin: `http://127.0.0.1:${h.port}` } });
  ws.on("message", (b) => msgs.push(JSON.parse(String(b)) as Push));
  await vi.waitFor(() => expect(msgs.some((m) => m.t === "hello")).toBe(true), 5000);
  const hello = msgs.find((m) => m.t === "hello")!;
  expect(hello.t === "hello" && hello.state.talks[0]!.jobs[0]).toMatchObject({ id: "j", task: "", result: "结论", files: ["a"], steps: 3 }); expect(s.talk.jobs[0]!.task).toBe("派活全文");
  const page = async (body: object) => (await (await fetch(`http://127.0.0.1:${h.port}/api/thread`, { method: "POST", headers: { "content-type": "application/json", [KEY_HEADER]: key }, body: JSON.stringify(body) })).json()) as { items: { id: string }[]; more?: boolean };
  const one = await page({ id: "t" }), two = await page({ id: "t", before: one.items[0]!.id, limit: 500 });
  expect([one.items.length, one.items.at(-1)!.id, one.more, two.items.length, two.items[0]!.id, two.more]).toEqual([120, "i299", true, 180, "i0", undefined]);
  expect(await page({ id: "没有这段" })).toEqual({ items: [] });
  const talks = () => msgs.filter((m) => m.t === "talk" || m.t === "talk-part");
  s.talk.used = 2; h.pool.store.saveTalk(s as never); await vi.waitFor(() => expect(talks()).toMatchObject([{ t: "talk", talk: { used: 2, jobs: [{ task: "" }] } }]), 5000);
  s.talk.used = 3; h.pool.store.saveTalk(s as never); await vi.waitFor(() => expect(talks().at(-1)).toEqual({ t: "talk-part", id: "t", set: { used: 3 } }), 5000);
  ws.terminate();
});

it("同一前台连接的看屏需求单独去重，外壳回来补发，聚焦只走权限复查", async () => {
  const env = { HOME: dir, SHARK_HOME: dir, PATH: dir };
  const observed = vi.spyOn(Remote.prototype, "onChange");
  const focus = vi.spyOn(Remote.prototype, "focusPermissions");
  const ask = vi.spyOn(Remote.prototype, "askPermission");
  const notices: object[] = [];
  const h = await serve({
    dir, port: 0, root: dir, env, key: "test-server-key-0123456789abcdef", log() {},
    tell: m => { if ("stage" in m) notices.push(m); },
    fake: {
      start: () => { throw new Error("unused"); },
      tunnel: { cloudflared: () => undefined, addresses: () => [], network: async () => undefined },
      accounts: changed => {
        const accounts = new Accounts({ dir, env, log() {}, changed });
        vi.spyOn(accounts, "check").mockResolvedValue(undefined);
        return accounts;
      },
    },
  });
  closeServer = h.close;
  const remote = observed.mock.instances[0] as unknown as Remote;
  notices.length = 0;
  remote["s"].stage = "live";
  remote["s"].phone = { name: "test", since: 1 };
  remote["eyes"] = false;
  remote["emit"]();
  remote["receive"]({ t: "eyes", on: true });
  remote["emit"]();
  remote["receive"]({ t: "eyes", on: false });
  expect(notices).toEqual([false, true, false].map(capture => ({ stage: "live", idle: false, capture })));
  h.alone();
  expect(notices.at(-1)).toEqual({ stage: "off", idle: false, capture: false });
  notices.length = 0;
  h.back();
  expect(notices).toEqual([{ stage: "off", idle: false, capture: false }]);
  await h.shell({ t: "permission-focus" });
  expect(focus).toHaveBeenCalledTimes(1);
  expect(ask).not.toHaveBeenCalled();
});
