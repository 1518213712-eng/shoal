import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import type { Lane, Member } from "../../../product/contract";
import { syncRules } from "./index";
import { start, end, rules } from "../pool/dispatch";
import { update } from "./files";

const home = () => fs.mkdtempSync(path.join(os.tmpdir(), "rules-"));
let root = "";
afterEach(() => { if (root) fs.rmSync(root, { recursive: true, force: true }); });
const block = start + "\n## 派活\n" + end;

it("软链接保留，备份一次，替换不重复，撤销逐字节还原百工镇和用户偏好", () => {
  root = home();
  const file = path.join(root, "AGENTS.md"), real = file + ".real", bak = file + ".sharkpool.bak";
  const old = Buffer.from("\ufeff<!-- 百工镇：开始 -->\r\n偏好\r\n<!-- 百工镇：结束 -->\n\n");
  fs.writeFileSync(real, old);
  fs.chmodSync(real, 0o640);
  fs.symlinkSync(real, file);
  const created = new Set<string>();
  update(file, block, created);
  expect(fs.readFileSync(real, "utf8")).toBe(old + "\n\n" + block);
  const inode = fs.statSync(real).ino;
  update(file, block, created);
  expect(fs.statSync(real).ino).toBe(inode);
  const changed = block.replace("派活", "改派");
  update(file, changed, created);
  expect(fs.readFileSync(real, "utf8")).toBe(old + "\n\n" + changed);
  fs.appendFileSync(real, "\n后加的内容");
  update(file, "", created);
  expect(fs.readFileSync(real)).toEqual(Buffer.concat([old, Buffer.from("\n后加的内容")]));
  expect(fs.readFileSync(bak)).toEqual(old);
  expect(fs.lstatSync(file).isSymbolicLink()).toBe(true);
  expect(fs.statSync(real).mode & 0o777).toBe(0o640);
});

it("保留原有空文件，删除自建文件，标记残缺不覆盖", () => {
  root = home();
  const file = path.join(root, "empty"), created = new Set<string>();
  fs.writeFileSync(file, "");
  update(file, block, created);
  update(file, "", created);
  expect(fs.readFileSync(file).length).toBe(0);
  fs.unlinkSync(file);
  update(file, block, created);
  update(file, "", created);
  expect(fs.existsSync(file)).toBe(false);
  fs.writeFileSync(file, start);
  expect(() => update(file, "", created)).toThrow();
  expect(fs.readFileSync(file, "utf8")).toBe(start);
});

it("二十类也在二十五行内，按默认路径写入 Kimi 和 MiniMax", () => {
  root = home();
  const m: Member = { id: "kimi", base: "kimi", name: "Kimi", kind: "sub", harness: "kimi", state: "login", models: [] };
  const l: Lane = { name: "测试", id: "a", hint: "", how: "auto", team: [{ who: m.id }], spare: [] };
  const text = rules("claude", Array(20).fill(l), [m], "~/.sharkpool/dispatch.md");
  expect(text.split("\n").length).toBeLessThanOrEqual(25);
  expect(text.match(/Kimi（现在用不了）/g)).toHaveLength(1);
  expect(text).toContain("codex-worker");
  const rows = syncRules(root, root, true, [l], [m, { ...m, id: "minimax", harness: "minimax" }], new Set());
  expect(rows.map(r => r.file)).toEqual(["~/.kimi-code/AGENTS.md", "~/.minimax/AGENTS.md"]);
  for (const r of rows) expect(fs.readFileSync(path.join(root, r.file.slice(2)), "utf8")).toContain("从命令行派");
});

it("单家标记损坏不影响别家，缺命令行的不创建，用户后来新写的内容保留", () => {
  root = home();
  const members = (["codex", "claude", "qwen"] as const).map((id): Member => ({
    id, base: id, name: id, kind: "sub", harness: id, state: "ready", cli: { has: id !== "qwen" }, models: [],
  }));
  fs.mkdirSync(path.join(root, ".codex"));
  fs.writeFileSync(path.join(root, ".codex/AGENTS.md"), start);
  const created = new Set<string>(), sync = (on: boolean) => syncRules(root, root, on, [], members, created);
  const rows = sync(true);
  expect(rows.find(r => r.who === "codex")?.ok).toBe(false);
  expect(rows.find(r => r.who === "claude")?.ok).toBe(true);
  expect(fs.existsSync(path.join(root, ".qwen"))).toBe(false);
  const file = path.join(root, ".claude/CLAUDE.md");
  fs.appendFileSync(file, "\n自己的规则");
  sync(false);
  expect(fs.readFileSync(file, "utf8")).toBe("\n自己的规则");
});

it("改名前写进去的旧标记那段：认出来，整段换成新名字的，前后用户写的不动", () => {
  root = home();
  const file = path.join(root, "CLAUDE.md");
  const before = "# 我的规则\n\n", after = "\n\n结尾\n";
  fs.writeFileSync(file, before + "<!-- 鲨鱼池分工表：开始（旧） -->\n## 旧的\n<!-- 鲨鱼池分工表：结束 -->" + after);
  const created = new Set<string>();
  update(file, block, created);
  expect(fs.readFileSync(file, "utf8")).toBe(before + block + after);
  update(file, "", created);
  expect(fs.readFileSync(file, "utf8")).toBe(before.trimEnd() + after);
});
