import "./fixture-disk";
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Lane, Member } from "../../../product/contract";
import { Accounts } from "../accounts/accounts";
import { harnesses } from "../accounts/subscriptions";
import type { RunEnd, RunOpts } from "../engine/types";
import { rules } from "./dispatch";
import { Pool, type Members } from "./pool";

const key = "fake-secret-stitch-987", endpoint = "https://stitch.googleapis.com/mcp";
const png = "https://a.googleusercontent.com/p", html = "https://b.usercontent.google.com/h";
const screen = { screenshot: { downloadUrl: png }, htmlCode: { downloadUrl: html } };
const lead: Member = { id: "claude", kind: "sub", base: "claude", name: "Claude", harness: "claude", models: [], state: "ready" };
const calls: { url: string; headers: Headers; init: RequestInit; body: { id: number; method: string; params: { name: string; arguments: object } } }[] = [];
const generations = () => calls.filter(r => r.body?.params?.name === "generate_screen_from_text");
const turns: { o: RunOpts; finish(e: RunEnd): void }[] = [];
const log = vi.fn(), push = vi.fn();
let dir: string, work: string, pool: Pool, api: Accounts, project: string, who: string, lanes: Lane[];
let generate: (id: number, signal: AbortSignal) => Response | Promise<Response>;
let file: (url: string) => Response;
const json = (id: number, result: object) => Response.json({ jsonrpc: "2.0", id, result });
const design = (task = "手机首页") => ({ lane: "art", who, title: "首/页:*", task, writes: ["../outside"] });

beforeEach(async () => {
  dir = fs.mkdtempSync(join(os.tmpdir(), "stitch-"));
  work = join(dir, "work");
  fs.mkdirSync(work);
  const env: NodeJS.ProcessEnv = { HOME: dir, SHARK_HOME: dir, PATH: dir };
  for (const h of harnesses) env["SHARK_" + h.toUpperCase() + "_BIN"] = join(dir, "absent");
  file = url => new Response(url === png ? "picture" : "<html>");
  generate = id => json(id, { structuredContent: { outputComponents: [{ text: "说明" }, { design: { screens: [screen] } }] } });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = init.body && JSON.parse(String(init.body));
    calls.push({ url, headers: new Headers(init.headers), init, body });
    if (url !== endpoint) return file(url);
    const { id, method, params } = body;
    if (method === "initialize") return Response.json({ jsonrpc: "2.0", id, result: {} }, { headers: { "Mcp-Session-Id": "test-session" } });
    if (method === "notifications/initialized") return new Response(null, { status: 202 });
    if (params.name === "create_project") return json(id, { content: [{ text: JSON.stringify({ name: "projects/9876543210123456789" }) }] });
    return generate(id, init.signal!);
  });
  api = new Accounts({ dir, env, log, changed() {} });
  who = (await api.addApi({ vendor: "stitch", key })).id;
  calls.length = 0;
  const accounts: Members = {
    members: () => [lead, ...api.members().filter(m => m.kind === "api")], left: id => api.left(id), check: async () => {}, spent() {},
    launch: async id => id === "claude" ? { harness: "claude", bin: "fake", env: {}, close() {} } : api.launch(id),
    draw: api.draw.bind(api),
  };
  pool = new Pool({ dir, env, accounts, push, log, start(o) {
    let finish!: (v: RunEnd) => void;
    const done = new Promise<RunEnd>(resolve => { finish = resolve; });
    turns.push({ o, finish });
    return { done, stop: () => finish({ ok: false, stopped: true }), say: () => false };
  } });
  lanes = [{ id: "art", name: "设计", hint: "", how: "auto", team: [{ who }], spare: [] }];
  pool.store.base.lanes = lanes;
  project = pool.addProject({ path: work, name: "测试项目", boss: lead.id }).id;
});

afterEach(() => {
  pool.shut();
  api.stop();
  turns.length = calls.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fs.rmSync(dir, { recursive: true, force: true });
  expect(JSON.stringify([push.mock.calls, log.mock.calls])).not.toContain(key);
  push.mockClear();
  log.mockClear();
});

async function begin() {
  const { talk } = pool.send({ project, boss: lead.id, mode: "split", to: "new", model: "", effort: "medium", perm: "ask", text: "设计" });
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  return pool.store.talks.get(talk)!.talk;
}
const send = (...jobs: object[]) => turns[0].o.on.call("dispatch", { jobs });

it("明确派给 Stitch，解析 SSE 和 JSON，复用项目，不覆盖同名文件，交回完整路径和说明", async () => {
  const talk = await begin();
  expect(turns[0].o.prompt).toContain("Only generates UI designs");
  await expect(api.launch(who)).rejects.toThrow("出图工具");
  expect(await send({ ...design(), who: undefined, writes: [] })).toContain("NOT SENT");
  const long = "图".repeat(601);
  generate = id => {
    const data = { output_components: [{ text: key + long }, { screens: [screen] }] };
    const result = { content: [{ text: JSON.stringify(data) }], structuredContent: data };
    return new Response("event: message\r\ndata: {\"method\":\"progress\"}\r\n\r\ndata: " + JSON.stringify({ jsonrpc: "2.0", id, result }) + "\r\n\r\n", { headers: { "Content-Type": "text/event-stream" } });
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 19, 8, 9));
  expect(await send(design())).toContain("Google Stitch");
  await vi.waitFor(() => expect(talk.jobs[0].state).toBe("done"));
  const first = talk.jobs[0], path = "design/stitch/20261219-0809-首页/screen-1";
  expect(first).toMatchObject({ who, files: [path + ".png", path + ".html"] });
  expect(first.result).toContain("9876543210123456789");
  expect(first.result).toContain(path + ".html");
  expect(Array.from(first.result!.split("\n").at(-1)!)).toHaveLength(600);
  expect(first.result).not.toContain(key);
  const map = join(dir, "stitch.json");
  expect(fs.statSync(map).mode & 0o777).toBe(0o600);
  expect(JSON.parse(fs.readFileSync(map, "utf8"))).toEqual({ [project]: "9876543210123456789" });
  expect(fs.readFileSync(join(work, path + ".html"), "utf8")).toBe("<html>");
  file = () => new Response("second");
  await send(design("iPad"), design("网页"));
  turns[0].finish({ ok: true });
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  expect(turns[1].o.prompt).toContain(path + ".png");
  expect(fs.readFileSync(join(work, path + ".png"), "utf8")).toBe("picture");
  expect(fs.readdirSync(join(work, "design/stitch"))).toEqual(["20261219-0809-首页", "20261219-0809-首页-2", "20261219-0809-首页-3"]);
  expect(calls.filter(r => r.body?.params.name === "create_project").map(r => r.body.params.arguments)).toEqual([{ title: "测试项目" }]);
  expect(generations().map(r => r.body.params.arguments)).toEqual(["MOBILE", "TABLET", "DESKTOP"].map((deviceType, i) =>
    ({ deviceType, projectId: "9876543210123456789", prompt: talk.jobs[i].task })));
  expect(calls.slice(0, 4).map(r => r.body.method)).toEqual(["initialize", "notifications/initialized", "tools/call", "tools/call"]);
  for (const { url, headers, init, body } of calls) {
    expect(init.redirect).toBe("error");
    expect(headers.get("X-Goog-Api-Key")).toBe(url === endpoint ? key : null);
    expect(String(init.body) + url).not.toContain(key);
    if (url === endpoint && body.method !== "initialize") expect(headers.get("Mcp-Session-Id")).toBe("test-session");
  }
  expect(calls.filter(r => r.url !== endpoint)).toHaveLength(6);
});

it.each(["JSON-RPC", "工具执行失败", "连接断开", "没有返回可识别", "HTTP 302"])("生成失败中断，不泄漏正文、不重试：%s", async reason => {
  generate = id => {
    if (reason === "JSON-RPC") return Response.json({ id, error: { message: key } });
    if (reason === "工具执行失败") return json(id, { isError: true, content: [{ text: key }] });
    if (reason === "连接断开") throw new Error(key);
    if (reason === "HTTP 302") return Response.redirect("https://example.org");
    return json(id, {});
  };
  const talk = await begin();
  await send(design());
  await vi.waitFor(() => expect(talk.jobs[0].cut).toBe("error"));
  expect(talk.jobs[0].result).toContain(reason);
  expect(talk.jobs[0].result).toContain("Stitch 网页");
  expect(generations()).toHaveLength(1);
});

it.each(["http://stitch.googleapis.com/mcp", "https://stitch.googleapis.com.example.org", "https://example.org"])("不向错误地址发密钥 %s", async url => {
  await expect(api.addApi({ vendor: "stitch", key, url })).rejects.toThrow();
  expect(calls).toHaveLength(0);
});

it.each(["http://a.google.com/p", "https://a.google.com.example.org", "https://notgoogleapis.com", "echo", "302", "oversize"])("拒绝不安全或过大的下载 %s", async test => {
  if (test === "echo") test = png + "?q=" + key;
  const unsafe = test.includes("://");
  generate = id => json(id, { structuredContent: { screenshot: { downloadUrl: unsafe ? test : png } } });
  file = () => test === "302" ? Response.redirect("https://example.org") : new Response(new Uint8Array(20 * 1024 * 1024 + 1));
  const talk = await begin();
  await send(design());
  await vi.waitFor(() => expect(talk.jobs[0].cut).toBe("error"));
  expect(talk.jobs[0].files).toEqual([]);
  expect(calls.filter(r => r.url !== endpoint)).toHaveLength(unsafe ? 0 : 1);
  expect(talk.jobs[0].result).toContain(unsafe ? "不安全" : test === "302" ? "302" : "20 MB");
});

it("并发只建一次项目，出图不占命令行名额，停止会中止全部请求", async () => {
  generate = (_, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  lanes[0].spare.push({ who: lead.id });
  const talk = await begin();
  await send(...Array.from({ length: 6 }, () => design()));
  await vi.waitFor(() => expect(generations()).toHaveLength(6));
  expect(calls.filter(r => r.body.params.name === "create_project")).toHaveLength(1);
  await send({ ...design(), who: lead.id, writes: ["a.ts"] });
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  pool.stop(talk.id);
  await vi.waitFor(() => expect(talk.jobs.every(j => j.cut === "you")).toBe(true));
  expect(generations().every(r => r.init.signal?.aborted)).toBe(true);
});

it("外部分工表和规则标明只出图、需要本地 MCP", () => {
  pool.exportLanes();
  const doc = fs.readFileSync(join(dir, "dispatch.md"), "utf8");
  for (const text of [doc, rules("codex", lanes, api.members(), "dispatch.md")]) {
    expect(text).toContain("Google Stitch · 只出界面设计图（截图和网页代码），不写代码：用你那边接好的 Stitch MCP 工具（create_project、generate_screen_from_text）；没接 Stitch MCP 就跳过");
    expect(text).not.toContain("只能在群游里用");
    expect(text).not.toContain(key);
  }
});

it("下载期间换成外部软链接时不写入", async () => {
  const talk = await begin();
  file = () => {
    const root = join(work, "design/stitch"), path = join(root, fs.readdirSync(root)[0]);
    fs.rmdirSync(path);
    fs.symlinkSync(dir, path);
    return new Response("picture");
  };
  await send(design());
  await vi.waitFor(() => expect(talk.jobs[0].cut).toBe("error"));
  expect(talk.jobs[0].result).toContain("软链接");
  expect(fs.existsSync(join(dir, "screen-1.png"))).toBe(false);
});

it("多屏分别编号，支持只有截图的屏幕，项目已有文件保持原样", async () => {
  const talk = await begin();
  generate = id => json(id, { content: [{ text: JSON.stringify({ outputComponents: [
    { text: "页面说明" }, { screens: [screen, { screenshot: { downloadUrl: "https://storage.googleapis.com/b" } }] },
  ] }) }] });
  await send(design("tablet"));
  await vi.waitFor(() => expect(talk.jobs[0].state).toBe("done"));
  const job = talk.jobs[0];
  expect(job.files.map(f => f.split("/").at(-1))).toEqual(["screen-1.png", "screen-1.html", "screen-2.png"]);
  expect(job.result).toContain("页面说明");
  expect(job.result).toContain(job.files[2]);
});
