import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { ASK, DISPATCH, READ_SKILL, REPORT, STOP } from "../pool/prompts";
import { Bridge, type Handler } from "./bridge";
import { APPROVE, claudeArgs, runClaude } from "./claude";
import { startRun } from "./engine";
import { claudeMcpVersion, codexMcpVersion, MCP_CHECK_MS } from "./strictMcp";
import type { RunOpts, Tool } from "./types";

const dispatch: Tool = { name: "dispatch", description: "Send", inputSchema: { type: "object" } };
const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

// 用真子进程模拟两种协议。只记录方法和断言标志，不记录参数、配置或正文。
const cli = String.raw`#!/usr/bin/env node
const fs = require("node:fs"), argv = process.argv.slice(2);
const { CASE: test, SERVER: name, THREAD: threadId } = process.env;
const log = event => fs.appendFileSync("events", event + "\n");
const send = x => {
  if (test === "tail" && x.response?.response?.mcpServers) {
    console.error("private-marker");
    process.stdout.write(JSON.stringify(x), () => process.exit(1));
  } else console.log(JSON.stringify(x));
};
const serverInfo = { name: "shark-pool", version: "1" };
const tool = JSON.parse(process.env.TOOL);
const roleTools = JSON.parse(process.env.ROLE_TOOLS || "null");
let reads = 0;
const claude = argv.includes("-p");
const file = claude && argv[argv.indexOf("--mcp-config") + 1];
if (claude) {
  fs.writeFileSync("file", file);
  if (argv.includes("--strict-mcp-config")) log("strict");
  if (argv.includes("--resume")) log("resume");
} else if (["apps","plugins","browser_use","computer_use"].every(f => argv.includes("features." + f + "=false"))) log("off");
const delayed = fn => {
  if (test === "wait") setTimeout(fn, 1000);
  else if (test === "late") setTimeout(fn, 80);
  else if (test === "exit") { console.error("private-marker"); process.exit(1); }
  else fn();
};
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const m = JSON.parse(line);
  const method = m.method || m.request?.subtype || m.type;
  log(method);
  if (claude) {
    const reply = response => send({ type:"control_response", response:{ subtype:"success", request_id:m.request_id, response } });
    if (method === "initialize") {
      if (roleTools) send({type:"system", subtype:"ui_invalidate", event:{}});
      reply({ claude_code_version: test === "old" ? "2.1.100" : test === "late" ? "2.1.296" : "2.1.352" });
    }
    if (method === "mcp_status") {
      const tools = [JSON.parse(process.env.APPROVE), ...(roleTools || [tool])];
      const row = { name, source:"dynamic", scope:"dynamic", transport:"stdio", status:"connected", serverInfo,
        config:{ type:"stdio", command:"local", args:["bridge"] }, tools };
      const mcpServers = [row];
      if (roleTools) row.tools = tools.map(({name}) => ({name,annotations:{}})).reverse();
      if (test === "wrongSource") row.scope = "project";
      if (test === "noSource") delete row.source;
      if (test === "transport") row.transport = "http";
      if (test === "description") tool.description = "wrong";
      if (test === "staleRole") row.tools.push({name:"dispatch"});
      if (test === "missing") tools.shift();
      if (test === "empty") tools.pop();
      if (test === "extra") tools.push({ name:"extra" });
      if (test === "fake") row.config.command = "other";
      if (test === "spoof") row.source = "managed";
      if (test === "pending" || (["warming","stale","switch"].includes(test) && !reads++)) {
        reply({mcpServers:[{...row,status:"pending",serverInfo:undefined,tools:undefined}]});
        if (test === "stale") setTimeout(() => reply({mcpServers}), 30);
        return;
      }
      if (test === "switch") row.source = "plugin";
      if (test === "duplicate") tools[0] = tool;
      if (test === "foreign") mcpServers.push(row);
      if (test === "unknown") return reply({ servers:mcpServers });
      if (test === "wrong") m.request_id = "wrong";
      if (test === "init") send({ type:"system", subtype:"init", session_id:"bad" });
      delayed(() => reply({ mcpServers }));
    }
    if (method === "user") send({ type:"result", subtype:"success", session_id:threadId });
    return;
  }
  const reply = result => send({ id:m.id, result });
  if (method === "initialize") reply({ userAgent: test === "old" || test === "empty-old"
    ? "codex_cli_rs/0.177.9 (test) shark-pool/1.0.0"
    : test === "late" ? "shark-pool/0.178.0 (test)" : "codex_cli_rs/0.184.1 (Mac OS; arm64) terminal/1.0" });
  if (method === "skills/list") {
    const enabled = test === "restart" && !argv.some(x => x.startsWith("skills.config="));
    reply({data:[{skills:[{path:"/skill",enabled}]}]});
  }
  if (method.startsWith("thread/")) reply({ thread:{id:test === "other" ? "other" : threadId}, approvalPolicy:"untrusted", sandbox:{type:"workspaceWrite"} });
  if (method === "mcpServerStatus/list") {
    if (m.params.threadId !== threadId || "serverName" in m.params) throw Error("scope");
    const row = { name, serverInfo, runtimeStatus:"connected", pluginId:null, httpOrigin:null, authStatus:"unsupported",
      serverCapabilities:{tools:{}}, tools:{dispatch:tool}, toolsError:null };
    if (roleTools) row.tools = Object.fromEntries(roleTools.map(t => [t.name,t]));
    if (test === "staleRole") row.tools.dispatch = tool;
    if (test === "description") delete tool.description;
    if (test === "missing") row.tools = {};
    if (test === "extra") row.tools.other = {...tool,name:"other"};
    if (test === "fake") tool.name = "other";
    if (test === "schema") tool.inputSchema = {};
    if (test === "spoof") row.pluginId = "plugin";
    if (test === "unauth") row.authStatus = "notLoggedIn";
    if (test === "cached") row.runtimeStatus = null;
    if (test === "info") serverInfo.name = "other";
    if (test === "discovery") row.toolsError = "private-marker";
    if (test === "unknown") return reply({ data: [row] });
    if (test === "wrong") return send({id:String(m.id),result:{data:[row],nextCursor:null}});
    if (test === "error") return send({id:m.id,error:{message:"private-marker"}});
    if (test === "early") send({method:"turn/started",params:{turn:{id:"bad"}}});
    if (test === "cycle") return reply({data:[], nextCursor:"again"});
    if (m.params.cursor === "more") return reply({data:["foreign","extraPending"].includes(test) ? [{...row,name:"foreign"}] : [],nextCursor:null});
    if (test === "pending" || (["warming","stale","switch","extraPending"].includes(test) && !reads++)) {
      reply({data:[{...row,runtimeStatus:"starting",serverInfo:null,serverCapabilities:null,tools:{}}],nextCursor:"more"});
      if (test === "stale") setTimeout(() => reply({data:[row],nextCursor:null}), 30);
      return;
    }
    if (test === "switch") row.httpOrigin = "https://example.invalid";
    delayed(() => reply({ data:test === "empty" || test === "empty-old" ? [] : [row], nextCursor:"more" }));
  }
  if (method === "turn/start") {
    reply({ turn:{id:"turn"} });
    send({method:"turn/completed",params:{turn:{id:"turn",status:"completed"}}});
  }
});
`;

function setup(harness: RunOpts["launch"]["harness"], test: string, resume = false, roleTools?: Tool[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "strict-mcp-"));
  dirs.push(root);
  const cwd = path.join(root, "empty"), bin = path.join(root, "fixture");
  fs.mkdirSync(cwd);
  fs.writeFileSync(bin, cli, { mode: 0o700 });
  const bridge = new Bridge(root, () => "http://127.0.0.1:0");
  const close = vi.fn(), session = vi.fn(), call = vi.fn(), plugClose = vi.fn();
  const env = {
    PATH: path.dirname(process.execPath) + ":/usr/bin:/bin", HOME: root, SHARK_HOME: root,
    CASE: test, SERVER: bridge.server, THREAD: resume ? "saved" : "new",
    TOOL: JSON.stringify(dispatch), APPROVE: JSON.stringify(APPROVE), ROLE_TOOLS: JSON.stringify(roleTools),
  };
  const o: RunOpts = {
    strictMcp: test !== "ordinary", cwd, session: resume ? "saved" : undefined,
    name: harness, mode: "ask", lean: false, prompt: "fixture", system: "", tools: roleTools ?? (test.startsWith("empty") ? [] : [dispatch]),
    launch: { harness, bin, env, close }, on: { session, call, pause() {} } as unknown as RunOpts["on"],
  };
  const events = () => fs.existsSync(path.join(cwd, "events")) ? fs.readFileSync(path.join(cwd, "events"), "utf8").trim().split("\n") : [];
  // Claude 协议在驱动层测试；系统隔离由 boundary.test.ts 独立验证。
  const run = () => harness === "claude"
    ? runClaude(o, { server: bridge.server, command: "local", args: ["bridge"], env: {}, close: plugClose })
    : startRun(o, bridge);
  const cleaned = () => {
    if (harness === "claude") {
      expect(plugClose).toHaveBeenCalledTimes(1);
      expect(fs.existsSync(fs.readFileSync(path.join(cwd, "file"), "utf8"))).toBe(false);
    } else expect(close).toHaveBeenCalledTimes(1);
  };
  return { run, o, bridge, session, call, events, cleaned };
}

it.each(["gemini","grok","opencode","kimi","qwen","minimax","workbuddy","zcode"] as const)("严格模式不为 %s 创建桥接或进程", async h => {
  const f = setup(h, "unsupported");
  const spy = vi.spyOn(f.bridge, "plug");
  const run = f.run();
  expect(await run.done).toMatchObject({ok:false, rejected:true});
  expect(run.say("more")).toBe(false);
  expect(spy).not.toHaveBeenCalled();
  expect(f.events()).toEqual([]);
  f.cleaned();
});

it.each(["restart","empty","late"])("Codex 核验完整线程清单后才发送 %s", async test => {
  const f = setup("codex", test, test === "late");
  const run = f.run();
  expect(run.say("more")).toBe(false);
  expect(await run.done).toEqual({ok:true});
  const boot = ["off","initialize","initialized","skills/list"];
  expect(f.events()).toEqual([...boot,...(test === "restart" ? boot : []),test === "late" ? "thread/resume" : "thread/start",
    "mcpServerStatus/list","mcpServerStatus/list","turn/start"]);
  f.cleaned();
});

it.each([true,false])("Claude 各角色强制严格配置，续聊 %s", async resume => {
  const f = setup("claude", "late", resume);
  for (const lean of [true,false]) for (const tools of [[],[dispatch]]) {
    expect(claudeArgs({...f.o,lean,tools},"file","local")).toContain("--strict-mcp-config");
  }
  const run = f.run();
  expect(run.say("more")).toBe(false);
  expect(await run.done).toEqual({ok:true});
  expect(f.events()).toEqual(["strict",...(resume ? ["resume"] : []),"initialize","mcp_status","user"]);
  f.cleaned();
});

it("按稳定版本的数字比较下限，不把客户端后缀误当 Codex 版本", () => {
  for (const version of ["2.1.296", "2.1.352", "2.1.1000", "2.2.0", "3.0.0"]) expect(claudeMcpVersion(version)).toBe(true);
  for (const version of [undefined, null, 352, "2.1.99", "2.1.295", "2.1.352-beta", "2.1.352x", "2.1.0352"])
    expect(claudeMcpVersion(version)).toBe(false);
  for (const ua of ["codex_cli_rs/0.178.0", "shark-pool/0.178.3 (test)", "codex/0.200.0", "codex_cli_rs/1.0.0 (test) client/2"])
    expect(codexMcpVersion(ua)).toBe(true);
  for (const ua of [undefined, "0.180.0", "codex/0.18.0", "codex/0.177.9 (test) other/1.0.0", "codex/0.178.0-alpha.1",
    "codex/0.182", "codex/0.182.0junk", " /0.182.0", "codex/0.180.0\ninvalid", "codex/0.99999999999999999999.0"])
    expect(codexMcpVersion(ua)).toBe(false);
});

for (const h of ["codex","claude"] as const) {
  const status = h === "codex" ? "mcpServerStatus/list" : "mcp_status";
  it.each([
    { role: "总控", tools: [DISPATCH, STOP, REPORT, ASK] },
    { role: "单独对话", tools: [ASK] },
    { role: "子任务", tools: [READ_SKILL] },
  ])(h + " 新版 $role 等待连接后从头核验，仅发送一次", async ({tools}) => {
    const f = setup(h, "warming", true, tools);
    const run = f.run();
    await vi.waitFor(() => expect(f.events()).toContain(status));
    expect(run.say("more")).toBe(false);
    expect(await run.done).toEqual({ok:true});
    const steps = h === "codex"
      ? ["off","initialize","initialized","skills/list","thread/resume",status,status,status,status,"turn/start"]
      : ["strict","resume","initialize",status,status,"user"];
    expect(f.events()).toEqual(steps);
    f.cleaned();
  });
  it(h + " 子任务拒绝上轮总控工具", async () => {
    const f = setup(h, "staleRole", true, [DISPATCH]);
    expect(await f.run().done).toMatchObject({ok:false,rejected:true});
    expect(f.events().at(-1)).toBe(status);
    f.cleaned();
  });
  const cases = ["old","missing","extra","fake","spoof","foreign","wrong","unknown","exit","description","switch","stale",
    ...(h === "codex" ? ["empty-old","empty-extra","schema","cycle","other","error","early","unauth","cached","info","discovery","extraPending"]
      : ["duplicate","init","tail","transport","wrongSource","noSource"])];
  it.each(cases)(h + " 核验失败拒发 %s", async test => {
    const f = setup(h,test,true);
    const result = await f.run().done;
    expect(result).toMatchObject({ok:false,rejected:true});
    expect(result.error).not.toContain("private-marker");
    expect(f.events()).toContain("initialize");
    expect(f.events().filter(x => ["turn/start","turn/steer","user"].includes(x))).toEqual([]);
    expect(f.session).not.toHaveBeenCalled();
    f.cleaned();
  });
  it.each(["stop","timeout","pending-stop","pending-timeout"])(h + " 等待期间不接受追加，%s 后不投递", async test => {
    const pending = test.startsWith("pending"), stop = test.endsWith("stop");
    const f = setup(h, pending ? "pending" : "wait");
    if (!stop) vi.useFakeTimers({toFake:["setTimeout","clearTimeout"]});
    const run = f.run();
    const count = pending ? (h === "codex" ? 4 : 2) : 1;
    await vi.waitFor(() => expect(f.events().filter(x => x === status).length).toBeGreaterThanOrEqual(count), {timeout: 2000});
    expect(run.say("more")).toBe(false);
    if (stop) run.stop();
    else vi.advanceTimersByTime(MCP_CHECK_MS);
    vi.useRealTimers();
    expect(await run.done).toMatchObject(stop ? {ok:false,stopped:true} : {ok:false,rejected:true});
    expect(f.events().at(-1)).toBe(status);
    expect(f.session).not.toHaveBeenCalled();
    f.cleaned();
  });
  it(h + " 普通模式不要求核验", async () => {
    const f = setup(h,"ordinary");
    expect(await f.run().done).toEqual({ok:true});
    expect(f.events()).not.toContain(status);
    expect(f.events()).not.toContain("strict");
    f.cleaned();
  });
}

it("Claude 空业务清单仍需核验批准工具", async () => {
  const f = setup("claude","empty");
  expect(await f.run().done).toEqual({ok:true});
  expect(f.events()).toEqual(["strict","initialize","mcp_status","user"]);
  f.cleaned();
});

it("核验期间禁止桥接工具调用", async () => {
  const f = setup("codex","wait");
  let handler!: Handler;
  const original = f.bridge.plug.bind(f.bridge);
  vi.spyOn(f.bridge,"plug").mockImplementation(h => original(handler = h));
  const run = f.run();
  await expect(handler.call("dispatch",{})).rejects.toThrow();
  expect(f.call).not.toHaveBeenCalled();
  run.stop();
  await run.done;
  f.cleaned();
});

it("Claude 启动异常时清理配置和隔离目录", async () => {
  const bad = setup("claude","bad");
  bad.o.fast = true;
  bad.o.launch.args = ["--settings","{}"];
  const created = vi.spyOn(fs,"mkdtempSync");
  try {
    expect(await startRun(bad.o,bad.bridge).done).toMatchObject({ok:false,rejected:true});
    expect(bad.o.launch.close).toHaveBeenCalledOnce();
    expect(created).toHaveBeenCalledTimes(2);
    for (const result of created.mock.results) expect(fs.existsSync(result.value)).toBe(false);
  } finally { created.mockRestore(); }
});
