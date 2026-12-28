import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import zlib from "node:zlib";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Desktop, terminal, type RunCommand } from "./desktop";
import { Protocol } from "./protocol";
import { history, limit, readHistory } from "./history";
import { grokAnchor } from "./grok";
import { Scanner } from "./scan";

let home: string;
const cwd = "/weather", old = Date.now() - 300000;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), "outside-")); });
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));
function write(file: string, ...rows: object[]) {
  const p = path.join(home, file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, rows.map(r => JSON.stringify(r)).join("\n"));
  fs.utimesSync(p, new Date(old), new Date(old));
  return p;
}
function db(file: string, sql: string) {
  const d = new DatabaseSync(path.join(home, file));
  try { d.exec(sql); } finally { d.close(); }
}
it("四家只列同目录的主对话，读取文字、过滤工具，缓存十秒内的结果", async () => {
  const claude = (id: string, more = {}) => write(".claude/projects/p/" + id + ".jsonl",
    { cwd, type: "user", message: { content: "hello" }, ...more },
    { type: "assistant", message: { model: "sonnet", content: [{ type: "tool_use", text: "tool" }, { type: "text", text: "yes" }] } });
  claude("one"); claude("two"); claude("sub", { isSidechain: true });
  // 桌面端开着没动的那种：进程带着会话号，但最后一句已经说完，不算正在回复
  write(".claude/projects/p/rest.jsonl", { cwd, type: "user", message: { content: "hello" } }, { type: "assistant", message: { model: "sonnet", stop_reason: "end_turn", content: [{ type: "text", text: "yes" }] } }, { type: "cost-state" }); claude("print", { entrypoint: "sdk-cli" }); claude("nested", { cwd: cwd + "/child" });
  fs.writeFileSync(write(".claude/projects/p/bad.jsonl"), "{");
  const id = "00000000-1111-2222-3333-444444444444";
  for (const n of [0, 1, 2]) {
    const dir = ".grok/sessions/p/" + id.slice(0, -1) + n;
    write(dir + "/summary.json", { info: { cwd }, generated_title: "g", session_kind: n === 2 ? "sub" : null, last_active_at: Date.now() });
    write(dir + "/prompt_context.json", { is_non_interactive: n === 1 });
    write(dir + "/updates.jsonl", { params: { update: { sessionUpdate: "user_message_chunk", content: { text: "g" } } } });
  }
  const file = write(".codex/sessions/rollout-c.jsonl", { type: "session_meta", payload: { id: "c", cwd } },
    { type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", content: [{ text: "question" }] } } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "question" }] } });
  // 压过的：盘上是 .jsonl.zst，索引里的路径还是 .jsonl。gone：索引还在，文件已经没了，不列。
  const packed = path.join(home, ".codex/sessions/rollout-z.jsonl");
  fs.writeFileSync(packed + ".zst", zlib.zstdCompressSync(JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "packed" } })));
  db(".codex/state_5.sqlite", `CREATE TABLE threads(id,title,cwd,updated_at,source,rollout_path);
    INSERT INTO threads VALUES ('c','index','/weather',${old / 1000},'cli','${file}'),('exec','','/weather',0,'exec',''),
      ('z','zipped','/weather',${old / 1000},'vscode','${packed}'),('gone','lost','/weather',${old / 1000},'vscode','${path.join(home, ".codex/sessions/rollout-gone.jsonl")}');`);
  db("open.db", `CREATE TABLE session_v2(id,directory,parent_id,title,model,time_updated,time_archived);
    INSERT INTO session_v2 VALUES ('o','/weather',NULL,'open','{"id":"actual"}',${old},NULL),('child','/weather','o','','',0,NULL),('filed','/weather',NULL,'archived job','',${old},${old});
    CREATE TABLE session_message(id,session_id,type,seq,time_created,data);
    INSERT INTO session_message VALUES ('u','o','user',1,100,'{"text":"ask"}'),('a','o','assistant',2,200,'{}');
    CREATE TABLE session_part(message_id,type,ordinal,data);
    INSERT INTO session_part VALUES ('a','text',1,'{"text":"answer"}'),('a','tool',2,'{"text":"tool"}');`);
  const run = vi.fn(async () => "claude --resume=one\nclaude --session-id two\nclaude --resume=rest");
  const scanner = new Scanner({ HOME: home, SHARK_OPENCODE_DB: path.join(home, "open.db") }, run);
  const rows = await scanner.scan(cwd);
  expect(rows.map(x => x.id).sort()).toEqual([id.slice(0, -1) + "0", "c", "o", "one", "rest", "two", "z"]);
  expect(rows.filter(x => x.busy).map(x => x.who)).toEqual(["grok", "claude", "claude"]);
  expect(rows.find(x => x.id === "rest")?.busy).toBeUndefined();
  expect(rows.find(x => x.id === "c")?.title).toBe("index");
  expect(rows.find(x => x.id === "o")?.model).toBe("actual");
  const expected = { claude: ["hello", "yes"], codex: ["question"], opencode: ["ask", "answer"], grok: ["g"] };
  for (const row of rows) expect((await history(row.who, row.file, row.id)).map(x => x.text)).toEqual(row.id === "z" ? ["packed"] : expected[row.who as keyof typeof expected]);
  const firstOpen = await readHistory("opencode", path.join(home, "open.db"), "o");
  expect(firstOpen.cursor.pos).toBe(200);
  db("open.db", `INSERT INTO session_message VALUES ('next','o','user',3,300,'{"text":"next"}')`);
  expect((await readHistory("opencode", path.join(home, "open.db"), "o", firstOpen.cursor)).lines).toMatchObject([{ text: "next" }]);
  const compressed = await readHistory("codex", packed + ".zst", "z");
  expect(compressed.cursor).toMatchObject({ kind: "bytes", pos: zlib.zstdDecompressSync(fs.readFileSync(packed + ".zst")).length });
  const pack = (message: string) => JSON.stringify({ type: "event_msg", payload: { type: "user_message", message } });
  fs.writeFileSync(packed + ".zst", zlib.zstdCompressSync(pack("packed") + "\n" + pack("again")));
  fs.utimesSync(packed + ".zst", new Date(old), new Date(old));
  expect((await readHistory("codex", packed + ".zst", "z", compressed.cursor)).lines).toMatchObject([{ text: "again" }]);
  await scanner.scan(cwd); expect(run).toHaveBeenCalledTimes(1);
  fs.writeFileSync(path.join(home, ".codex/state_5.sqlite"), "bad");
  expect((await scanner.scan(cwd, true)).find(x => x.id === "c")?.title).toBe("question");
});
it("历史保留最近四千条，长回复保留四万字", () => {
  const lines = Array.from({ length: 4020 }, (_, at) => ({ t: "say" as const, at, text: "x" }));
  expect(limit(lines)[0].at).toBe(20);
  expect(limit([{ ...lines[0], text: "x".repeat(41000) }])[0].text).toHaveLength(40000);
});
it("终端命令转义路径，只给已知参数", () => {
  expect(terminal("/a'b $", "claude", "x")).toBe("cd '/a'\\''b $' && claude --resume x");
  expect(terminal("/p", "codex", "x")).toBe("cd '/p' && codex resume x");
  expect(terminal("/p", "opencode", "x")).toBe("cd '/p' && opencode --session x");
  for (const [who, cmd] of Object.entries({ grok: "grok --resume", kimi: "kimi --session", qwen: "qwen --resume", workbuddy: "codebuddy --resume" })) {
    expect(terminal("/p", who, "x")).toBe("cd '/p' && " + cmd + " x");
  }
  expect(terminal("/p", "gemini", "x")).toBe("cd '/p' && agy --conversation x");
  expect(terminal("/p", "minimax", "x")).toBe("cd '/p' && mcode --session x");
  expect(terminal("/p", "claude", "x;pwd")).toBeUndefined();
});
it("等桌面端启动和停手，已登记就停止，失败只试三次", async () => {
  let running = false, idle = 0, front = "com.test", opened = 0, restored = 0, done = 0;
  const claude = "com.anthropic.claudefordesktop";
  const run: RunCommand = async (file, args) => {
    if (args[0] === "find") return running ? "ASN" : "";
    if (args[0] === "front") return "ASN";
    if (args[0] === "info") return 'bundleID="' + front + '"';
    if (file.endsWith("ioreg")) return '"HIDIdleTime" = ' + idle * 1e9;
    if (args[0] === "-b") { restored++; front = args[1]; return ""; }
    opened++; front = claude;
    return undefined;
  };
  const d = new Desktop(home, run, 5);
  const wait = () => new Promise(r => setTimeout(r, 35));
  try {
    d.add("a", () => true, () => done++);
    await wait(); expect(opened).toBe(0);
    running = true; idle = 2; await wait(); expect(opened).toBe(0);
    idle = 5; front = claude; await wait(); expect(opened).toBe(0);
    front = "com.test";
    await vi.waitFor(() => expect(done).toBe(1));
    expect([opened, restored]).toEqual([3, 3]);
    write("account/org/local_alias.json", { cliSessionId: "b" });
    d.add("b", () => true, () => done++);
    await vi.waitFor(() => expect(done).toBe(2));
    expect(opened).toBe(3);
  } finally { d.stop(); }
});

it("取消登记后，迟到的前台查询不能切走当前窗口", async () => {
  const restored = vi.fn();
  let opened = false;
  const run: RunCommand = async (file, args) => {
    if (args[0] === "find" || args[0] === "front") return "ASN";
    if (args[0] === "info") {
      if (!opened) return 'bundleID="com.test"';
      d.stop();
      return 'bundleID="com.anthropic.claudefordesktop"';
    }
    if (file.endsWith("ioreg")) return '"HIDIdleTime" = 3000000000';
    if (args[0] === "-b") restored();
    else opened = true;
    return undefined;
  };
  const d = new Desktop(home, run, 60000);
  try {
    d.add("test", () => true, () => {});
    await d["tick"]();
    expect(opened).toBe(true);
    expect(restored).not.toHaveBeenCalled();
  } finally { d.stop(); }
});

it("同一段重复排队只发一次，确认登记后还回前台应用", async () => {
  const commands: string[][] = [];
  let front = "com.test";
  const run: RunCommand = async (file, args) => {
    if (args[0] === "find" || args[0] === "front") return "ASN";
    if (args[0] === "info") return 'bundleID="' + front + '"';
    if (file.endsWith("ioreg")) return '"HIDIdleTime" = 3000000000';
    commands.push(args);
    if (args[0] !== "-b") {
      front = "com.anthropic.claudefordesktop";
      write("fake/org/local_test.json", {});
    }
    return "";
  };
  const d = new Desktop(home, run, 5), done = vi.fn();
  try {
    d.add("test", () => true, done); d.add("test", () => true, done);
    await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(commands).toEqual([["claude://resume?session=test"], ["-b", "com.test"]]);
  } finally { d.stop(); }
});

it("WorkBuddy 按行内目录匹配，跳过提醒，从字节游标接着读", async () => {
  const row = (text: string, role = "user") => ({ type: "message", cwd, sessionId: "wb", timestamp: old, role,
    content: [{ type: role === "user" ? "input_text" : "output_text", text }] });
  const file = write("wb/random/wb.jsonl", { type: "session-meta" }, row("<system-reminder>"), row("问题"), row("回答", "assistant"));
  const scanner = new Scanner({ HOME: home, SHARK_CODEBUDDY_ROOT: path.join(home, "wb") }, async () => "");
  expect(await scanner.scan(cwd + "/child")).toEqual([]);
  expect(await scanner.scan(cwd)).toMatchObject([{ title: "问题", who: "workbuddy", id: "wb" }]);
  const first = await readHistory("workbuddy", file, "wb");
  expect(first.lines.map(x => x.text)).toEqual(["问题", "回答"]);
  expect(first.cursor.pos).toBe(fs.statSync(file).size);
  const bytes = Buffer.from(JSON.stringify(row("下一轮")));
  const split = bytes.indexOf("下") + 1;
  fs.appendFileSync(file, "\n");
  fs.appendFileSync(file, bytes.subarray(0, split));
  const partial = await readHistory("workbuddy", file, "wb", first.cursor);
  expect(partial.lines).toEqual([]);
  fs.appendFileSync(file, bytes.subarray(split));
  expect((await readHistory("workbuddy", file, "wb", partial.cursor)).lines).toMatchObject([{ text: "下一轮" }]);
});

it.each(["kimi", "qwen", "minimax", "gemini"])("%s 分页、拒绝工具请求、重放文字并缓存列表", async who => {
  const bin = path.join(home, "fake"), close = vi.fn();
  fs.writeFileSync(bin, `#!${process.execPath}
const send = value => console.log(JSON.stringify(value));
const entry = {cwd: ${JSON.stringify(home)}, updatedAt: new Date(Date.now()-300000).toISOString()};
let auth = false, loading;
require("node:readline").createInterface({input:process.stdin}).on("line", raw => {
  const {method,params,id,error} = JSON.parse(raw);
  if (process.argv[2] !== (process.env.WHO === "gemini" ? "acp" : "fake-arg")) process.exit(2);
  if (method === "initialize") return send({id,result:{agentCapabilities:{loadSession:true,sessionCapabilities:{list:{}}}}});
  if (method === "authenticate" && params.methodId === "cached") { auth=true; return send({id,result:{}}); }
  if (!auth && process.env.WHO !== "gemini") process.exit(3);
  if (method === "session/list") return send({id,result:params.cursor==="two"
    ? {sessions:[{...entry,sessionId:"second",title:"second"}]}
    : {sessions:[{...entry,sessionId:"first",title:{}},{...entry,sessionId:"other",cwd:"/wrong"}],nextCursor:"two"}});
  if (method === "session/load" && params.cwd === entry.cwd && params.sessionId === "first" && params.mcpServers.length === 0) {
    loading = id;
    for (const [sessionUpdate,text] of [["user_message_chunk","he"],["user_message_chunk","llo"],["agent_thought_chunk","hidden"],["tool_call","ignored"],["agent_message_chunk","yes"]])
      send({method:"session/update",params:{update:{sessionUpdate,content:{text}}}});
    send({method:"session/update",params:{update:{sessionUpdate:"tool_call",toolCallId:"run",kind:"execute",rawInput:{command:"pwd"}}}});
    send({method:"session/update",params:{update:{sessionUpdate:"tool_call_update",toolCallId:"run",status:"completed",rawOutput:"ok"}}});
    return send({id:99,method:"fs/read_text_file"});
  }
  if (id===99 && error.code===-32601) return send({id:loading,result:{}});
  process.exit(4);
});`, {mode:0o700});
  const launch = vi.fn(async () => ({ bin, harness: "kimi" as const, env: { HOME: home, WHO: who },
    flavor: { name: who, args: ["fake-arg"], cachedAuth: "cached" }, close }));
  const scanner = new Scanner({ HOME: home }, async () => "", new Protocol({launch}));
  const rows = await scanner.scan(home, false, who);
  expect(rows.map(x => x.title).sort()).toEqual(["hello", "second"]);
  expect(rows.find(x => x.id === "first")?.replay).toMatchObject([{ t: "me", text: "hello" }, { t: "think", text: "hidden" }, { t: "say", text: "yes" },
    { t: "call", verb: "run", text: "pwd" }, { t: "result", ok: true, text: "ok" }]);
  await scanner.scan(home, true, who);
  expect(launch).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledTimes(2);
});

it("folders 列出四家最近有交互式对话的文件夹，排除非交互和禁止目录", async () => {
  const now = Date.now(), since = now - 7 * 86400000;
  const shark = path.join(home, "shark-data");
  const mk = (...parts: string[]) => {
    const p = path.join(...parts);
    fs.mkdirSync(p, { recursive: true });
    return fs.realpathSync(p);
  };
  const pClaude = mk(home, "proj-claude"), pCodex = mk(home, "proj-codex"), pGrok = mk(home, "proj-grok"), pOpen = mk(home, "proj-open");
  const pDot = mk(home, ".hidden/sub"), pNestedDot = mk(home, "work/.secret"), pLib = mk(home, "Library/Caches/app"), pShark = mk(shark, "inside");
  const pFile = path.join(home, "plain.txt"); fs.writeFileSync(pFile, "x");
  const pLink = path.join(home, "link-claude"); fs.symlinkSync(pClaude, pLink);
  const pTmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "outside-excluded-")));
  const put = (file: string, at: number, ...rows: object[]) => {
    const p = write(file, ...rows);
    fs.utimesSync(p, new Date(at), new Date(at));
    return p;
  };
  try {
    // Claude：正常、符号链接合并且取最新时间、超过七天、sdk-cli、侧链、各类被排除目录
    put(".claude/projects/a/ok1.jsonl", now - 3000, { cwd: pClaude, type: "user", message: { content: "hi" } });
    put(".claude/projects/a/ok2.jsonl", now - 1000, { cwd: pLink, type: "user", message: { content: "hi2" } });
    put(".claude/projects/a/old.jsonl", since - 1000, { cwd: mk(home, "proj-old"), type: "user", message: { content: "old" } });
    put(".claude/projects/a/sdk.jsonl", now, { cwd: mk(home, "proj-sdk"), entrypoint: "sdk-cli", type: "user", message: { content: "x" } });
    put(".claude/projects/a/side.jsonl", now, { cwd: mk(home, "proj-side"), isSidechain: true, type: "user", message: { content: "x" } });
    for (const [i, bad] of [home, pDot, pNestedDot, pLib, pShark, pTmp, pFile, path.join(home, "missing")].entries()) {
      put(`.claude/projects/b/bad${i}.jsonl`, now, { cwd: bad, type: "user", message: { content: "x" } });
    }

    // Codex：交互式未归档、exec、archived=1、subagent、过期
    const pCodexExec = mk(home, "proj-codex-exec"), pCodexArch = mk(home, "proj-codex-arch");
    fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
    db(".codex/state_5.sqlite", `CREATE TABLE threads(id,title,cwd,updated_at,source,archived,parent_thread_id);
      INSERT INTO threads VALUES
        ('c1','ok','${pCodex}',${Math.floor((now - 2000) / 1000)},'cli',0,NULL),
        ('c2','exec','${pCodexExec}',${Math.floor(now / 1000)},'exec',0,NULL),
        ('c3','arch','${pCodexArch}',${Math.floor(now / 1000)},'cli',1,NULL),
        ('c4','sub','${pCodexExec}',${Math.floor(now / 1000)},'{"subagent":true}',0,NULL),
        ('c5','old','${pCodexArch}',${Math.floor((since - 5000) / 1000)},'cli',0,NULL),
        ('c6','tmp','${pTmp}',${Math.floor(now / 1000)},'cli',0,NULL);`);

    // Grok：交互式、非交互、sub、过期
    const gid = (n: number) => `00000000-1111-2222-3333-44444444444${n}`;
    const mkGrok = (n: number, dir: string, at: number, nonInt = false, kind: string | null = null) => {
      const base = `.grok/sessions/p/${gid(n)}`;
      put(base + "/summary.json", at, { info: { cwd: dir }, generated_title: "t", session_kind: kind, last_active_at: at });
      put(base + "/prompt_context.json", at, { is_non_interactive: nonInt });
      put(base + "/updates.jsonl", at, { params: { update: { sessionUpdate: "user_message_chunk", content: { text: "t" } } } });
    };
    mkGrok(0, pGrok, now - 4000);
    mkGrok(1, mk(home, "proj-grok-ni"), now, true);
    mkGrok(2, mk(home, "proj-grok-sub"), now, false, "sub");
    mkGrok(3, mk(home, "proj-grok-old"), since - 2000);
    mkGrok(4, pLib, now);

    // OpenCode：主会话未归档、子会话、归档、过期
    const pOpenChild = mk(home, "proj-open-child"), pOpenArch = mk(home, "proj-open-arch");
    db("open.db", `CREATE TABLE session_v2(id,directory,parent_id,title,model,time_updated,time_archived);
      INSERT INTO session_v2 VALUES
        ('o1','${pOpen}',NULL,'ok','',${now - 5000},NULL),
        ('o2','${pOpenChild}','o1','child','',${now},NULL),
        ('o3','${pOpenArch}',NULL,'arch','',${now},${now}),
        ('o4','${pOpenArch}',NULL,'old','',${since - 1000},NULL),
        ('o5','${pDot}',NULL,'dot','',${now},NULL);`);

    const scanner = new Scanner({ HOME: home, SHARK_HOME: shark, SHARK_OPENCODE_DB: path.join(home, "open.db") }, async () => "");
    const c = await scanner.folders("claude", since);
    expect(c).toHaveLength(1);
    expect(c[0].cwd).toBe(pClaude);
    expect(Math.abs(c[0].at - (now - 1000))).toBeLessThan(1000);
    expect((await scanner.folders("codex", since)).map(x => x.cwd)).toEqual([pCodex]);
    expect((await scanner.folders("grok", since)).map(x => x.cwd)).toEqual([pGrok]);
    expect((await scanner.folders("opencode", since)).map(x => x.cwd)).toEqual([pOpen]);
    for (const other of ["kimi", "qwen", "minimax", "gemini", "workbuddy"]) {
      expect(await scanner.folders(other, since)).toEqual([]);
    }
  } finally {
    fs.rmSync(pTmp, { recursive: true, force: true });
  }
});

it("Codex 缓存从输入扣掉，重复累计跨游标去重，压缩记录也只读新增", async () => {
  const event = (count: number) => ({ timestamp: old, payload: { type: "token_count", info: {
    total_token_usage: { total_tokens: count, input_tokens: count - 10, output_tokens: 10 },
    last_token_usage: { input_tokens: 12, cached_input_tokens: 5, output_tokens: 3 }
  } } });
  for (const packed of [false, true]) {
    const file = path.join(home, packed ? "rollout.jsonl.zst" : "rollout.jsonl");
    const save = (counts: number[]) => {
      const data = counts.map(x => JSON.stringify(event(x))).join("\n") + "\n";
      fs.writeFileSync(file, packed ? zlib.zstdCompressSync(data) : data);
    };
    save([100, 100]);
    fs.utimesSync(file, new Date(old), new Date(old));
    const batch = await readHistory("codex", file, "id");
    const request = { at: old, in: 7, read: 5, write: 0, out: 3 };
    expect(batch.usage).toEqual([request]);
    save([100, 100, 100, 115]);
    expect((await readHistory("codex", file, "id", batch.cursor)).usage).toEqual([request]);
  }
});

it("OpenCode 累计只取差额，推理计入输出，本地定位更新基准", async () => {
  db("usage.db", `CREATE TABLE session_v2(id,time_updated,tokens_input,tokens_cache_read,tokens_cache_write,tokens_output,tokens_reasoning);
    INSERT INTO session_v2 VALUES ('o',${old},10,3,4,5,6);
    CREATE TABLE session_message(id,session_id,type,time_created,data,seq);
    CREATE TABLE session_part(message_id,type,data,ordinal);`);
  const file = path.join(home, "usage.db");
  const first = await readHistory("opencode", file, "o");
  expect(first.usage).toEqual([{ at: old, in: 10, read: 3, write: 4, out: 11 }]);
  db("usage.db", "UPDATE session_v2 SET tokens_input=50");
  const local = await readHistory("opencode", file, "o", first.cursor, true);
  db("usage.db", "UPDATE session_v2 SET tokens_input=55,tokens_reasoning=8");
  const next = await readHistory("opencode", file, "o", local.cursor);
  expect(next.usage).toEqual([{ at: old, in: 5, read: 0, write: 0, out: 2 }]);
  expect((await readHistory("opencode", file, "o", next.cursor)).usage).toEqual([]);
});

it("超过 64 MiB 的单行跳过，后续正常用量和文字仍能读到", async () => {
  const file = write("large.jsonl");
  fs.truncateSync(file, 64 * 1024 * 1024 + 1);
  fs.appendFileSync(file, "\n" + JSON.stringify({ type: "assistant", timestamp: old,
    message: { content: "ok", usage: { input_tokens: 8 } } }) + "\n");
  const batch = await readHistory("claude", file, "large");
  expect(batch.usage).toEqual([{ at: old, in: 8, read: 0, write: 0, out: 0 }]);
  expect(batch.lines).toHaveLength(1);
  expect(batch.cursor.pos).toBe(fs.statSync(file).size);
});

it("Codex 调用、修改、推理、压缩和回合结束", async () => {
  const row = (type: string, more = {}) => ({ type: "response_item", payload: { type, ...more } });
  const file = write("rollout.jsonl",
    row("function_call", { call_id: "a", name: "exec_command", arguments: '{"cmd":"pwd"}' }),
    row("function_call_output", { call_id: "a", output: "ok" }),
    row("custom_tool_call", { call_id: "b", name: "apply_patch", input: "*** Update File: x" }),
    row("custom_tool_call_output", { call_id: "b", output: "bad", is_error: true }),
    row("reasoning", { summary: [{ text: "think" }] }), { type: "compacted" },
    { type: "event_msg", payload: { type: "context_compacted" } });
  const b = await readHistory("codex", file, "id");
  expect(b.lines).toMatchObject([{ verb: "run", text: "pwd" }, { ok: true }, { verb: "edit", text: "x" }, { ok: false }, { t: "think" }, { t: "compact" }]);
  expect(b.cursor.open).toBe(true);
  fs.appendFileSync(file, '\n{"type":"event_msg","payload":{"type":"task_complete"}}\n');
  expect((await readHistory("codex", file, "id", b.cursor)).cursor.open).toBe(false);
});

it("从 Codex 和 Claude 会话记录保留模型、推理强度和速度", async () => {
  const codex = write("codex-settings.jsonl",
    { type: "turn_context", payload: { model: "gpt-6.3-astra", effort: "persistent" } },
    { type: "event_msg", payload: { type: "thread_settings_applied", thread_settings: { model: "gpt-6.3-astra", reasoning_effort: "persistent", service_tier: "priority" } } });
  expect((await readHistory("codex", codex, "id")).settings).toEqual({ model: "gpt-6.3-astra", effort: "persistent", fast: true });
  const claude = write("claude-settings.jsonl",
    { type: "api-request", params: { model: "claude-opus-5-5", output_config: { effort: "max" } } },
    { type: "assistant", message: { model: "claude-opus-5-5", usage: { speed: "fast" }, content: [{ type: "text", text: "answer" }] }, effort: "max" });
  expect((await readHistory("claude", claude, "id")).settings).toEqual({ model: "claude-opus-5-5", effort: "max", fast: true });
});

it("OpenCode 原地更新工具结果，读出思考和压缩", async () => {
  db("parts.db", `CREATE TABLE session_message(id,session_id,type,seq,time_created,data);
    CREATE TABLE session_part(message_id,type,ordinal,data,time_updated);
    INSERT INTO session_message VALUES ('a','o','assistant',1,100,'{}');
    INSERT INTO session_part VALUES ('a','reasoning',1,'{"text":"consider"}',101),
      ('a','tool',2,'{"name":"bash","id":"x","state":{"status":"running","input":{"command":"pwd"}}}',102),
      ('a','compaction',3,'{}',103);`);
  const file = path.join(home, "parts.db");
  const first = await readHistory("opencode", file, "o");
  expect(first.lines).toMatchObject([{ t: "think" }, { verb: "run", text: "pwd" }, { t: "compact" }]);
  db("parts.db", `UPDATE session_part SET time_updated=105,data='{"name":"bash","id":"x","state":{"status":"completed","content":[{"text":"ok"}]}}' WHERE ordinal=2`);
  const second = await readHistory("opencode", file, "o", first.cursor);
  expect(second.lines).toMatchObject([{ id: "x" }, { t: "result", id: "x", ok: true, text: "ok" }]);
  expect((await readHistory("opencode", file, "o", second.cursor)).lines).toEqual([]);
});

it("Codex 同一句跨两次落盘只读一次", async () => {
  const file = write("dup.jsonl", { type: "event_msg", payload: { type: "agent_message", message: "one" } });
  const first = await readHistory("codex", file, "o");
  fs.appendFileSync(file, '\n{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"one"}]}}\n');
  expect((await readHistory("codex", file, "o", first.cursor)).lines).toEqual([]);
});

it("Grok 双目录按记录写入时间去重，新格式只扫匹配的主记录，不反推项目", async () => {
  const scanner = new Scanner({ HOME: home, SHARK_GROK_AGENT_HOST: path.join(home, "custom") }, vi.fn());
  const id = "00000000-1111-2222-3333-444444444444";
  const dir = "custom/projects/work-main-app/agent-transcripts/" + id;
  const user = { role: "user", message: { content: [{ type: "text", text: "<user_query>新问题</user_query>" }] } };
  const file = write(dir + "/" + id + ".jsonl", user);
  write(dir + "/subagents/helper/helper.jsonl", user);
  write(dir + "/other.jsonl", user);
  write("custom/projects/work-main-app/agent-transcripts/subagents/subagents.jsonl", user);
  write("custom/projects/work-main-app2/agent-transcripts/no/no.jsonl", user);
  const project = "/work///main...app/";
  write("custom/sessions/" + id + "/meta.json", { sessionId: id, workspacePaths: [project] });
  const scan = () => scanner.scan(project, true, "grok");
  expect(await scan()).toMatchObject([{ id, title: "新问题", file }]);
  expect(await scanner.scan("/work/main", true, "grok")).toEqual([]);
  expect(await scanner.folders("grok", 0)).toEqual([]);
  const base = ".grok/sessions/p/" + id;
  write(base + "/summary.json", { info: { cwd: project }, generated_title: "旧标题", last_active_at: Date.now() });
  write(base + "/prompt_context.json", { is_non_interactive: false });
  const updates = write(base + "/updates.jsonl", { params: { update: { sessionUpdate: "user_message_chunk", content: { text: "旧问题" } } } });
  fs.utimesSync(updates, new Date(old + 1000), new Date(old + 1000));
  expect(await scan()).toMatchObject([{ id, title: "旧标题", file: updates }]);
  fs.utimesSync(file, new Date(old + 2000), new Date(old + 2000));
  expect(await scan()).toMatchObject([{ id, title: "新问题", file }]);
  fs.unlinkSync(file);
  expect(await scan()).toMatchObject([{ id, file: updates }]);
});

it("Grok 长路径、坏行、无编号调用、跨批次补结果和只定位末尾", async () => {
  const root = path.join(home, "g");
  const scanner = new Scanner({ SHARK_GROK_HOME: root }, vi.fn());
  const project = "/work/" + "a".repeat(70);
  const prefix = "work-" + "a".repeat(45);
  const user = (content: unknown) => ({ role: "user", message: { content } });
  const assistant = (content: unknown) => ({ role: "assistant", message: { content } });
  const rows = [
    user("<user_info>ignore"), user("<system-reminder>ignore</system-reminder>"),
    { role: "user", message: { synthetic_reason: "auto", content: "ignore" } },
    user([{ type: "text", text: "<user_query>查一下</user_query>" }]),
    assistant([{ type: "thinking", thinking: "先看" }, { type: "text", text: "开始\n[REDACTED]" },
      { type: "tool_use", name: "Shell", input: { command: "pwd" } },
      { type: "tool_use", name: "StrReplace", id: "edit", input: '{"path":"src/a.ts"}' }])
  ];
  const base = "g/agent-host/projects/" + prefix;
  write(base + "-000000g/agent-transcripts/no/no.jsonl", ...rows);
  write("g/agent-host/sessions/one/meta.json", { workspacePaths: [project], createdAtMs: old - 60000 });
  const file = write(base + "-0abc123/agent-transcripts/one/one.jsonl", ...rows);
  fs.writeFileSync(file, "broken\nnull\n" + fs.readFileSync(file, "utf8") + "\n");
  expect(await scanner.scan(project, true, "grok")).toMatchObject([{ title: "查一下", file }]);
  const first = await readHistory("grok", file, "one");
  expect(first.lines).toMatchObject([{ t: "me", text: "查一下" }, { t: "think" }, { t: "say", text: "开始" },
    { t: "call", verb: "run", text: "pwd" }, { t: "call", verb: "edit", text: "a.ts" }]);
  expect(first.lines.every((x, i) => x.at > (first.lines[i - 1]?.at ?? 0))).toBe(true);
  const step = first.lines[3];
  if (step.t !== "call") throw Error();
  expect(step.id).toBeTruthy();
  const checkpoint = await readHistory("grok", file, "one", undefined, true);
  expect(checkpoint.lines).toEqual([]);
  fs.appendFileSync(file, JSON.stringify(assistant("继续")) + "\n");
  const next = await readHistory("grok", file, "one", first.cursor);
  expect(next.lines).toMatchObject([{ t: "result", id: step.id }, { t: "result", id: "edit" }, { t: "say", text: "继续" }]);
  expect(next.lines[0].at).toBeGreaterThan(first.lines.at(-1)!.at);
  const content = ({ at, ...line }: typeof first.lines[number]) => line;
  expect((await history("grok", file, "one")).slice(0, first.lines.length).map(content)).toEqual(first.lines.map(content));
  expect((await readHistory("grok", file, "one", checkpoint.cursor)).lines.map(x => x.text)).toEqual(["继续"]);
  fs.appendFileSync(file, JSON.stringify(user([{ type: "tool_result", tool_use_id: "edit", content: "oops", is_error: true }])) + "\n");
  const last = await readHistory("grok", file, "one", next.cursor);
  expect(last.lines).toMatchObject([{ t: "result", id: "edit", text: "oops", ok: false }]);
  expect((await readHistory("grok", file, "one", last.cursor)).lines).toEqual([]);
});

it("Grok 同名目录只按真实路径匹配，推荐项目与交互式对话使用相同过滤", async () => {
  const scanner = new Scanner({ HOME: home }, vi.fn());
  const parent = path.join(home, "work"), a = path.join(parent, "记账"), b = path.join(parent, "天气");
  const alias = path.join(home, "alias");
  fs.mkdirSync(a, { recursive: true });
  fs.mkdirSync(b);
  fs.symlinkSync(a, alias);
  const root = ".grok/agent-host/";
  function create(id: string, paths?: unknown, extra = {}) {
    write(root + "projects/work/agent-transcripts/" + id + "/" + id + ".jsonl", { role: "user", message: { content: "第一句" } });
    if (paths) write(root + "sessions/" + id + "/meta.json", { sessionId: id, workspacePaths: paths, ...extra });
  }
  create("one", [alias], { title: "元数据标题" });
  create("two", [b]);
  create("three", [parent]);
  create("missing");
  create("bad", [null, "relative"]);
  create("headless", [a, path.join(home, "script")]);
  write(root + "sessions/headless/grok-headless");
  create("archived", [a, path.join(home, "archive")], { isArchived: true });
  for (const dir of ["script", "archive"]) fs.mkdirSync(path.join(home, dir));
  const scan = (dir: string) => scanner.scan(dir, true, "grok");
  expect(await scan(parent)).toMatchObject([{ id: "three" }]);
  expect(await scan(a)).toMatchObject([{ id: "one", title: "元数据标题" }]);
  expect(await scan(alias)).toMatchObject([{ id: "one" }]);
  expect(await scan(b)).toMatchObject([{ id: "two", title: "第一句" }]);
  const owned = new Set(["missing", "bad", "archived", "headless", "two"]);
  expect((await scanner.scan(a, false, "grok", { owned })).map(x => x.id).sort())
    .toEqual(["archived", "bad", "headless", "missing", "one"]);
  expect((await scanner.folders("grok", 0)).map(x => x.cwd).sort()).toEqual([parent, a, b].map(d => fs.realpathSync(d)).sort());
  expect(await scanner.folders("grok", old + 1000)).toEqual([]);
});

it("Grok 换文件按摘要定位完整历史或纯增量，旧游标用已导入的提问补齐", async () => {
  const chunk = (role: string, text: string) => ({ params: { update: { sessionUpdate: role + "_message_chunk", content: { text } } } });
  const file = write("old/updates.jsonl", chunk("user", "旧问题"), chunk("agent", "旧回复"));
  const first = await readHistory("grok", file, "id");
  const checkpoint = await readHistory("grok", file, "id", undefined, true);
  expect(JSON.stringify(first.cursor)).not.toContain("旧问题");
  const bare = { kind: "bytes" as const, pos: first.cursor.pos };
  const legacy = { ...bare, grok: grokAnchor(first.lines, { time: old, pending: [] }) };
  const turn = (prefix: string) => [
    { role: "user", message: { content: "<user_query>" + prefix + "问题</user_query>" } },
    { role: "assistant", message: { content: prefix + "回复" } },
  ];
  for (const full of [true, false]) {
    const next = write("new/id.jsonl", ...full ? turn("旧") : [], ...turn("新"));
    for (const cursor of [first.cursor, checkpoint.cursor, legacy]) {
      const batch = await readHistory("grok", next, "id", cursor);
      expect(batch.lines.map(x => x.text)).toEqual(["新问题", "新回复"]);
      expect((await readHistory("grok", next, "id", batch.cursor)).lines).toEqual([]);
    }
  }
  fs.appendFileSync(file, "\n" + JSON.stringify(chunk("user", "追加")));
  expect((await readHistory("grok", file, "id", bare)).lines.map(x => x.text)).toEqual(["追加"]);
});

it("Grok 初次导入覆盖创建至修改时间，五小时后追加按这次修改时间倒排", async () => {
  const created = old - 60000;
  write("host/sessions/id/meta.json", { sessionId: "id", createdAtMs: created });
  const pair = [{ role: "user", message: { content: "问" } }, { role: "assistant", message: { content: "答" } }];
  const file = write("host/projects/p/agent-transcripts/id/id.jsonl", ...pair, ...pair);
  const first = await readHistory("grok", file, "id");
  expect(first.lines[0].at).toBe(created);
  expect(first.lines.at(-1)!.at).toBe(Math.floor(fs.statSync(file).mtimeMs));
  expect(first.lines.every((x, i) => x.at > (first.lines[i - 1]?.at ?? 0))).toBe(true);
  fs.appendFileSync(file, "\n" + pair.map(x => JSON.stringify(x)).join("\n"));
  const later = new Date(old + 5 * 3600000);
  fs.utimesSync(file, later, later);
  const next = await readHistory("grok", file, "id", first.cursor);
  const end = Math.floor(fs.statSync(file).mtimeMs);
  expect(next.lines.map(x => x.at)).toEqual([end - 1, end]);
  expect(next.lines[0].at).toBeGreaterThan(first.lines.at(-1)!.at);
});

it("Codex 新旧游标跨多次压缩和解压，只取新消息与用量，原地不重复解压", async () => {
  const unpack = vi.spyOn(zlib, "createZstdDecompress");
  try {
    for (const mode of ["bytes", "count", "bare", "new"]) {
      const file = path.join(home, mode + ".jsonl");
      let data = "";
      const append = (n: number, packed: boolean) => {
        const usage = (i: number) => ({ timestamp: old + i, payload: { type: "token_count", info: {
          total_token_usage: { total_tokens: i * 20, input_tokens: i * 15, cached_input_tokens: i * 4, output_tokens: i * 5 }
        } } });
        const rows = [{ type: "event_msg", payload: { type: "user_message", message: "问" + n } },
          { type: "event_msg", payload: { type: "agent_message", message: "答" + n } }, usage(n - 1), usage(n)];
        data += rows.map(x => JSON.stringify(x)).join("\n") + "\n";
        const dest = packed ? file + ".zst" : file;
        fs.rmSync(packed ? file : file + ".zst", { force: true });
        fs.writeFileSync(dest, packed ? zlib.zstdCompressSync(data) : data);
        return dest;
      };
      const first = await readHistory("codex", append(1, mode !== "bytes"), "x");
      let cursor = first.cursor;
      if (mode === "count" || mode === "bare") cursor = { kind: "count", pos: 2, at: cursor.at, usage: mode === "count" ? cursor.usage : undefined };
      if (mode === "bytes") cursor = { kind: "bytes", pos: Buffer.byteLength(data), usage: cursor.usage };
      for (let n = 2; n <= 6; n++) {
        const packed = mode === "bytes" ? n % 2 === 0 : n % 2 === 1;
        const dest = append(n, packed);
        const batch = await readHistory("codex", dest, "x", cursor);
        expect(batch.lines.map(x => x.text)).toEqual(["问" + n, "答" + n]);
        const request = { at: old + n, in: 11, read: 4, out: 5, write: 0 };
        // 没有用量游标的老会话要补算第一轮，但文字不重放。
        expect(batch.usage).toEqual(mode === "bare" && n === 2 ? [{ ...request, at: old + 1 }, request] : [request]);
        cursor = batch.cursor;
        expect(cursor).toMatchObject({ kind: "bytes", pos: Buffer.byteLength(data), usage: { pos: Buffer.byteLength(data) } });
        unpack.mockClear();
        const same = await readHistory("codex", dest, "x", cursor);
        expect(same.lines).toEqual([]);
        expect(same.usage ?? []).toEqual([]);
        expect(unpack).not.toHaveBeenCalled();
      }
    }
  } finally { unpack.mockRestore(); }
});

it("Codex 从旧计数游标接到普通文件，跨边界的同一句只保留一次，半行等补齐", async () => {
  const first = JSON.stringify({ type: "event_msg", payload: { type: "agent_message", message: "前一句" } }) + "\n";
  const paired = JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", content: "前一句" } }) + "\n";
  const tail = Buffer.from(JSON.stringify({ type: "event_msg", payload: { type: "agent_message", message: "下一句" } }));
  const file = write("switch.jsonl");
  fs.writeFileSync(file, Buffer.concat([Buffer.from(first + paired), tail.subarray(0, -5)]));
  const batch = await readHistory("codex", file, "x", { kind: "count", pos: 1, usage: { pos: Buffer.byteLength(first) } });
  expect(batch.lines).toEqual([]);
  expect(batch.cursor.pos).toBe(Buffer.byteLength(first + paired));
  const data = Buffer.concat([fs.readFileSync(file), tail.subarray(-5)]);
  fs.writeFileSync(file + ".zst", zlib.zstdCompressSync(data));
  const next = await readHistory("codex", file + ".zst", "x", batch.cursor);
  expect(next.lines).toMatchObject([{ text: "下一句" }]);
  expect(next.cursor.pos).toBe(data.length);
});
