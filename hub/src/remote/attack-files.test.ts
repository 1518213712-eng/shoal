import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { beforeEach, expect, it } from "vitest";
import type { Talk } from "../../../product/contract";
import { Carry } from "../carry/index";
import { Refusal } from "../carry/files";
import { DeskFiles } from "./desk-files";

const talk = { id: "t1", jobs: [], ses: [] } as unknown as Talk;
let root: string, home: string, outside: string, files: DeskFiles, carry: Carry;

beforeEach(() => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "attack-files-"));
  root = path.join(tmp, "proj");
  home = path.join(tmp, "home");
  outside = path.join(tmp, "outside.txt");
  fs.mkdirSync(path.join(root, "sub"), { recursive: true });
  fs.mkdirSync(path.join(home, "pasted"), { recursive: true });
  fs.writeFileSync(outside, "SECRET");
  fs.writeFileSync(path.join(home, "private.txt"), "SECRET");
  fs.writeFileSync(path.join(root, "readme.txt"), "hello from project\n");
  files = new DeskFiles(home);
  carry = new Carry({
    conversation: () => ({
      root, talk,
      thread: () => [{ t: "me", at: 1, id: "m", text: "see ../outside.txt and `/etc/passwd` and readme.txt" }],
    }),
  });
  return async () => {
    try { files.close(); await carry.close(); }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  };
});

function read(name: string) {
  // 模拟对话已编辑目标，防止仅因缺少编辑记录而拒绝。
  return files.read(root, talk, { talk: talk.id, path: name, want: "text" }, () => [{
    t: "steps", id: "s", at: 1,
    list: [{ id: "e", verb: "edit", what: path.resolve(root, name), ok: true, at: 1 }],
  }]);
}

const invalidPaths: [string, () => string][] = [
  ["上级目录", () => "../outside.txt"],
  ["深层穿越", () => "sub/../../outside.txt"],
  ["项目外绝对路径", () => outside],
  ["数据目录绝对路径", () => path.join(home, "private.txt")],
  ["反斜杠", () => "..\\outside.txt"],
  ["编码点号", () => "%2e%2e/outside.txt"],
  ["超长名", () => "a/".repeat(3000) + "x"],
  ["换行", () => "readme\n.txt"],
  ["NUL", () => "readme\x00.txt"],
];

it.each(invalidPaths)("desk.file 拒绝%s", async (_, name) => {
  await expect(read(name())).rejects.toThrow();
});

it.each(["readme.txt/", "./readme.txt", "readme.txt"])("desk.file 规范化 %s 后只读到项目文件", async name => {
  await expect(read(name)).resolves.toMatchObject({ text: "hello from project\n" });
});

it("desk.file 拒绝文件软链接逃逸", async () => {
  fs.symlinkSync(outside, path.join(root, "link.txt"));
  await expect(read("link.txt")).rejects.toThrow();
});

it("desk.file 拒绝目录软链接逃逸", async () => {
  fs.symlinkSync(path.dirname(outside), path.join(root, "dir"));
  await expect(read("dir/outside.txt")).rejects.toThrow();
});

it("desk.file 拒绝硬链接读取项目外文件", async () => {
  fs.linkSync(outside, path.join(root, "hard.txt"));
  await expect(read("hard.txt")).rejects.toThrow();
});

it("desk.file 拒绝 FIFO 且不阻塞", async () => {
  execFileSync("/usr/bin/mkfifo", [path.join(root, "pipe")]);
  await expect(read("pipe")).rejects.toThrow();
}, 1500);

function put(from: number, text: string, size = 10, last?: true, name = "x", id = "u") {
  return files.put({ id, name, size, from, data: Buffer.from(text).toString("base64"), last });
}

it.each([
  ["穿越", "../../../etc/evil"],
  ["绝对路径", "/etc/evil"],
  ["反斜杠", "..\\..\\evil"],
  ["子目录穿越", "sub/../../evil"],
  ["超长名", "a".repeat(5000)],
  ["换行", "名字\n换行"],
])("desk.put 清理%s后只写入 pasted", (_, name) => {
  const dest = put(0, "x", 1, true, name).path!;
  expect(path.dirname(fs.realpathSync.native(dest))).toBe(fs.realpathSync.native(path.join(home, "pasted")));
  expect(path.basename(dest)).not.toMatch(/[\\\n]/);
  expect(fs.readFileSync(dest, "utf8")).toBe("x");
});

it("desk.put 拒绝缺少结束标记及声明 5 字节写 10 字节", () => {
  expect(() => put(0, "A", 1)).toThrow();
  expect(() => put(0, "0123456789", 5, true)).toThrow();
  expect(() => put(0, "0123456789", 5)).toThrow();
});

it.each([["跳写", 7, "789"], ["重叠写", 2, "234"]] as const)("desk.put 拒绝%s", (_, offset, data) => {
  put(0, "01234");
  expect(() => put(offset, data)).toThrow();
  // 排除刚好到末尾却缺少 last 导致的拒绝。
  if (offset === 7) expect(() => put(offset, "78")).toThrow();
  expect(files.at("u")).toBe(5);
});

it("desk.put 同连接开 50 份只接受前四份", () => {
  for (let i = 0; i < 50; i++) {
    const open = () => put(0, "ab", 100, undefined, "x", "m" + i);
    if (i < 4) expect(open()).toEqual({});
    else expect(open).toThrow();
  }
});

it.each(["../outside.txt", "/etc/passwd"])("file.pick 对话提到 %s 也不给引用", async name => {
  await expect(carry.calls["file.pick"]({ talk: talk.id, path: name })).rejects.toThrow(Refusal);
});

it("file.pick 给对话提到的项目文件返回引用", async () => {
  const result = await carry.calls["file.pick"]({ talk: talk.id, path: "readme.txt" });
  expect(result.ref).toBeTruthy();
});

it("交给中转站的只认这次连接刚传完的：别处的路径、用过的、别的连接的、被动过的都不认", () => {
  const other = new DeskFiles(home);
  const mine = put(0, "x", 1, true, "照片.jpg").path!;
  expect(files.take(outside)).toBeUndefined();
  expect(files.take(path.join(home, "private.txt"))).toBeUndefined();
  expect(other.take(mine)).toBeUndefined();
  expect(files.take(mine)).toEqual({ name: "照片.jpg" });
  expect(files.take(mine)).toBeUndefined();
  const sent = put(0, "x", 1, true, "a", "v").path!;
  files.attachment(root, sent);
  expect(files.take(sent)).toBeUndefined();
  const touched = put(0, "x", 1, true, "b", "w").path!;
  fs.writeFileSync(touched, "换过");
  expect(files.take(touched)).toBeUndefined();
  other.close();
});

it("传完却没用上的，断开就删；发进对话的留着", () => {
  const idle = put(0, "x", 1, true, "a", "v").path!, sent = put(0, "x", 1, true, "b", "w").path!;
  files.attachment(root, sent);
  files.close();
  expect([fs.existsSync(idle), fs.existsSync(sent)]).toEqual([false, true]);
});
