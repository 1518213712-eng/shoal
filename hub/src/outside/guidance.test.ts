import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { dispatchNow, dispatchNudge, ultraNote } from "../pool/prompts";
import { counted, message, readHistory } from "./history";
import { Scanner } from "./scan";

const old = "<note>Last round you did 12 steps yourself and handed out nothing. If this request includes changes, hand out whatever would cost you more to do yourself than to describe and check.</note>";
const note = dispatchNudge(5);
const input = (text: string) => [{ type: "input_text", text }];
const formats = [
  ["claude", (text: string) => ({ type: "user", message: { content: text } })],
  ["claude", (text: string) => ({ type: "attachment", attachment: { type: "queued_command", commandMode: "prompt", prompt: text } })],
  ["codex", (text: string) => ({ type: "event_msg", payload: { type: "user_message", message: text } })],
  ["codex", (text: string) => ({ type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", content: input(text) } } })],
  ["codex", (text: string) => ({ type: "response_item", payload: { type: "message", role: "user", content: input(text) } })],
  ["workbuddy", (text: string) => ({ type: "message", role: "user", content: input(text) })],
  ["grok", (text: string) => ({ params: { update: { sessionUpdate: "user_message_chunk", content: { text } } } })],
] as const;

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "guidance-")); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it.each(formats)("%s 导入和摘要只去掉完整的新旧派活提示（%#）", async (who, row) => {
  const meta = "<lanes>team</lanes>\n\n<memory>keep</memory>";
  const body = ultraNote(false) + "\n\n<note>用户备注</note>\n\n正文";
  const rows = [row(note + "\n\n第一条"), row(meta + "\n\n" + old + "\n\n" + body), row("最后一条")];
  expect(message(who, rows[0])?.text).toBe("第一条");
  expect(message(who, rows[1])?.text).toBe(meta + "\n\n" + body);
  expect(message(who, row(dispatchNow(false)))).toBeUndefined();
  expect(message(who, row(dispatchNow(true)))).toBeUndefined();
  expect(message(who, row(old))).toBeUndefined();
  const file = path.join(dir, "test.jsonl");
  fs.writeFileSync(file, rows.map(r => JSON.stringify(r)).join("\n") + "\n");
  const batch = await readHistory(who, file, "test");
  expect(batch.lines.map(l => l.text)).toEqual(["第一条", meta + "\n\n" + body, "最后一条"]);
  expect((await readHistory(who, file, "test", batch.cursor)).lines).toEqual([]);
});

it("用户同名标签、行内引用、相似文案和助手原文保留", () => {
  const user = formats[0][1];
  for (const body of ["<note>用户备注</note>", "引用 " + note, note + " 是什么", note.replace("first.", "first?"),
    "<note>Last round you did 5 steps yourself and handed out nothing.</note>", "```xml\n" + note + "\n```"]) {
    expect(message("claude", user(body))?.text).toBe(body);
  }
  expect(message("claude", { type: "assistant", message: { content: note } })?.text).toBe(note);
  expect(message("claude", user(old + "\r\n\r\n正文"))?.text).toBe("正文");
});

it("按条数续读保留游标和原消息，跳过纯提醒", () => {
  const lines = [note, old + "\n\n正文"].map(text => ({ t: "me" as const, at: 1, text }));
  const batch = counted(lines);
  expect(batch.lines).toEqual([{ t: "me", at: 1, text: "正文" }]);
  expect(batch.cursor.pos).toBe(2);
  expect(counted(lines, batch.cursor).lines).toEqual([]);
  expect(lines[0].text).toBe(note);
});

it("原生记录把提醒拆成独立文本块时保留前后内容", async () => {
  const content = [...input("<project>keep</project>"), ...input(note), ...input("原始问题")];
  const row = { type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", content } } };
  const file = path.join(dir, "test.jsonl");
  fs.writeFileSync(file, JSON.stringify(row));
  const expected = "<project>keep</project>\n原始问题";
  expect(message("codex", row)?.text).toBe(expected);
  expect((await readHistory("codex", file, "test")).lines.map(x => x.text)).toEqual([expected]);
});

it("扫描首条消息生成标题也去掉提醒", async () => {
  const root = path.join(dir, "wb"), folder = path.join(root, "entry");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "wb.jsonl"), JSON.stringify({ cwd: dir, ...formats[5][1](note + "\n\n原始问题") }));
  const scanner = new Scanner({ HOME: dir, SHARK_CODEBUDDY_ROOT: root }, async () => "");
  expect(await scanner.scan(dir)).toMatchObject([{ title: "原始问题", who: "workbuddy" }]);
});
