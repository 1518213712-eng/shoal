// ZCode 会话读取：用按官方建表语句（schema.baseline.sql）造的假库和旧版 JSON，不碰真的 ~/.zcode。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it } from "vitest";
import { terminal } from "./desktop";
import { identify } from "./dispatch";
import { readHistory } from "./history";
import { Scanner } from "./scan";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

let home: string, file: string;
const cwd = "/weather";
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), "zcode-")); file = path.join(home, ".zcode/cli/db/db.sqlite"); fs.mkdirSync(path.dirname(file), { recursive: true }); });
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

// 只建读取用到的三张表和用到的列，名字和类型照官方基线建表语句
function seed(sql: string) {
  const d = new DatabaseSync(file);
  try {
    d.exec(`CREATE TABLE session (id text primary key, project_id text not null, parent_id text, slug text not null default '', directory text not null, title text not null,
        version text not null default '1', time_created integer not null, time_updated integer not null, time_archived integer,
        task_type text not null default 'interactive', title_source text not null default 'first_input', time_deleted integer);
      CREATE TABLE message (id text primary key, session_id text not null, time_created integer not null, time_updated integer not null, data text not null, sequence integer);
      CREATE TABLE part (id text primary key, message_id text not null, session_id text not null, time_created integer not null, time_updated integer not null, data text not null, sequence integer);`);
    d.exec(sql);
  } finally { d.close(); }
}
const update = (sql: string) => { const d = new DatabaseSync(file); try { d.exec(sql); } finally { d.close(); } };
const scan = () => new Scanner({ HOME: home }, async () => "").scan(cwd, true, "zcode");

it("按项目目录列会话：不列子会话、删除的、归档的、后台任务，占位标题用第一句话", async () => {
  seed(`INSERT INTO session (id,project_id,parent_id,directory,title,time_created,time_updated,time_archived,task_type,title_source,time_deleted) VALUES
    ('s1','p',NULL,'/weather','修天气接口',1,1800000002000,NULL,'interactive','custom',NULL),
    ('s2','p',NULL,'/weather','New session',1,1800000003000,NULL,'interactive','default',NULL),
    ('kid','p','s1','/weather','子',1,4000,NULL,'interactive','custom',NULL),
    ('gone','p',NULL,'/weather','删了',1,4000,NULL,'interactive','custom',9),
    ('old','p',NULL,'/weather','归档',1,4000,5,'interactive','custom',NULL),
    ('job','p',NULL,'/weather','后台',1,4000,NULL,'automation','custom',NULL),
    ('else','p',NULL,'/other','别处',1,4000,NULL,'interactive','custom',NULL);
    INSERT INTO message VALUES ('m1','s2',10,10,'{"role":"user"}',0),('m2','s2',20,20,'{"role":"assistant","modelID":"glm-5.1"}',1);
    INSERT INTO part VALUES ('p1','m1','s2',10,10,'{"type":"text","text":"帮我查  一下\\n天气"}',0);`);
  const rows = await scan();
  expect(rows.map(r => [r.who, r.id, r.title, r.model, r.file])).toEqual([
    ["zcode", "s2", "帮我查 一下 天气", "glm-5.1", file],
    ["zcode", "s1", "修天气接口", "", file],
  ]);
  expect(rows[0].at).toBe(1800000003000);
});

it("读用户和回复的文字、工具步骤，推理算思考；游标按最后更新时间接着，工具跑完会补上结果", async () => {
  seed(`INSERT INTO session (id,project_id,directory,title,time_created,time_updated) VALUES ('s','p','/weather','t',1,100);
    INSERT INTO message VALUES ('u','s',10,10,'{"role":"user"}',0),('a','s',20,20,'{"role":"assistant"}',1);
    INSERT INTO part VALUES
      ('p1','u','s',10,10,'{"type":"text","text":"查天气"}',0),
      ('p0','u','s',10,10,'{"type":"text","text":"注入的背景","synthetic":true}',1),
      ('p2','a','s',20,20,'{"type":"reasoning","text":"想一想"}',0),
      ('p3','a','s',21,21,'{"type":"tool","tool":"bash","callID":"c1","state":{"status":"running","input":{"command":"curl x"}}}',1),
      ('p4','a','s',22,22,'{"type":"text","text":"好了"}',2);`);
  const first = await readHistory("zcode", file, "s");
  expect(first.lines.map(l => [l.t, l.text])).toEqual([["me", "查天气"], ["think", "想一想"], ["call", "curl x"], ["say", "好了"]]);
  expect(first.cursor).toMatchObject({ kind: "time", pos: 22 });
  // 没有新内容：不重复
  expect((await readHistory("zcode", file, "s", first.cursor)).lines).toEqual([]);
  // 工具跑完原地改了那一条：只补一个调用和一个结果
  update(`UPDATE part SET time_updated=30, data='{"type":"tool","tool":"bash","callID":"c1","state":{"status":"completed","input":{"command":"curl x"},"output":"晴"}}' WHERE id='p3'`);
  const next = await readHistory("zcode", file, "s", first.cursor);
  expect(next.lines.map(l => [l.t, l.text])).toEqual([["call", "curl x"], ["result", "晴"]]);
  expect(next.cursor).toMatchObject({ pos: 30 });
  // 只取游标终点，不读文字
  const end = await readHistory("zcode", file, "s", undefined, true);
  expect(end.lines).toEqual([]);
  expect(end.cursor).toMatchObject({ kind: "time", pos: 30 });
});

it("旧版 ~/.zcode/agent/sessions/*.json：目录对得上才列，空会话不列，会话库里已有的不重复", async () => {
  const dir = path.join(home, ".zcode/agent/sessions");
  fs.mkdirSync(dir, { recursive: true });
  const w = (id: string, o: object) => fs.writeFileSync(path.join(dir, id + ".json"), JSON.stringify(o));
  w("old1", { cwd, model: "glm-4.6", updatedAt: "2026-04-20T10:00:00Z", messages: [{ role: "user", content: "旧的问题" }, { role: "assistant", content: [{ type: "text", text: "旧的回答" }] }] });
  w("empty", { cwd, messages: [], updatedAt: "2026-04-20T10:00:00Z" });
  w("elsewhere", { cwd: "/other", messages: [{ role: "user", content: "x" }] });
  fs.writeFileSync(path.join(dir, "old1.memory.md"), "x");
  seed(`INSERT INTO session (id,project_id,directory,title,time_created,time_updated) VALUES ('old1','p','/weather','库里的',1,5000)`);
  const rows = await scan();
  expect(rows.map(r => [r.id, r.title])).toEqual([["old1", "库里的"]]);
  fs.rmSync(file);
  const legacy = await scan();
  expect(legacy.map(r => [r.id, r.title, r.model])).toEqual([["old1", "旧的问题", "glm-4.6"]]);
  expect(legacy[0].at).toBe(Date.parse("2026-04-20T10:00:00Z"));
  const got = await readHistory("zcode", legacy[0].file, "old1");
  expect(got.lines.map(l => [l.t, l.text])).toEqual([["me", "旧的问题"], ["say", "旧的回答"]]);
  expect((await readHistory("zcode", legacy[0].file, "old1", got.cursor)).lines).toEqual([]);
});

it("会话库不存在、表结构不对：不报错，只是不列", async () => {
  expect(await scan()).toEqual([]);
  fs.writeFileSync(file, "not a database");
  expect(await scan()).toEqual([]);
});

it("在终端里接着说用 zcode --resume；派活命令认得 zcode --prompt，任务里不带 --cwd、--mode", () => {
  expect(terminal("/p", "zcode", "sess_1")).toBe("cd '/p' && zcode --resume sess_1");
  const a = identify("call1", "Bash", { command: 'cd /p && zcode --prompt "改一下文案" --cwd /p --mode plan --json --no-color' })!;
  expect(a).toMatchObject({ who: "zcode", ext: "cli", task: "改一下文案" });
});
