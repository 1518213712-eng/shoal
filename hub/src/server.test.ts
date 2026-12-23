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
    hire: vi.fn(() => {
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
