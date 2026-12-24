import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Item } from "../../../product/contract";
import { FRAME_MAX } from "../../../product/desk";
import { hire, plainEnv } from "../own";
import { Carry, TEXT_MAX } from "./index";
import { CHUNK, MAX, TTL, Refusal } from "./files";
import { failure, invoke } from "./clip";
import type { Conversation } from "./project";

let dir: string, root: string, file: string, board: { bin: string; privateName: string };
let context: Conversation, items: Item[], carry: Carry, api: Carry["calls"];
const instances: Carry[] = [];
function session(uploaded = (_: string) => false) {
  const c = new Carry({ board, uploaded, conversation: id => id === "one" ? context : undefined });
  instances.push(c);
  return c;
}
const pick = (name = "x.bin") => api["file.pick"]({ talk: "one", path: name });
const get = (ref: string, from = 0) => api["file.get"]({ ref, from });
const sum = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function say(text: string): Item { return { id: "m", at: 1, t: "say", text }; }
function sized(size: number) { fs.truncateSync(file, size); }

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "carry-test-")));
  root = path.join(dir, "project");
  fs.mkdirSync(root);
  file = path.join(root, "x.bin");
  fs.writeFileSync(file, "");
  board = { bin: path.resolve("native/clip/dist/sp-clip"), privateName: randomUUID() };
  items = [say("见 [这里](x.bin)")];
  context = { root, talk: { id: "one", jobs: [], ses: [] }, thread: () => items };
  carry = session();
  api = carry.calls;
});
afterEach(async () => {
  for (const c of instances.splice(0)) await c.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

it.each([0, CHUNK, MAX])("完整传输 %i 字节，每帧含信封和摘要", async size => {
  sized(size);
  const parcel = await pick();
  expect(parcel).toEqual({ ref: expect.stringMatching(/^[A-Za-z0-9_-]{32}$/), name: "x.bin", size });
  const hash = createHash("sha256");
  let at = 0;
  do {
    const result = await get(parcel.ref, at);
    const frame = JSON.stringify({ t: "back", n: Number.MAX_SAFE_INTEGER, ok: true, data: result });
    expect(Buffer.byteLength(frame)).toBeLessThanOrEqual(FRAME_MAX);
    const data = Buffer.from(result.data, "base64");
    expect(data.length).toBe(Math.min(CHUNK, size - at));
    expect(data.every(b => b === 0)).toBe(true);
    hash.update(data);
    at += data.length;
    if (at === size) {
      expect(result.last).toBe(true);
      expect(result.sum).toBe(hash.digest("hex"));
    } else expect(Object.keys(result)).toEqual(["data"]);
  } while (at < size);
}, 30000);

it("超过上限一字节", async () => {
  sized(MAX + 1);
  await expect(pick()).rejects.toThrow("200 MB");
});

it("任意偏移、重复读取、续传和末尾空块都校验整份文件", async () => {
  const bytes = randomBytes(CHUNK * 3 + 9);
  fs.writeFileSync(file, bytes);
  const { ref } = await pick();
  for (const at of [13, 0, CHUNK, CHUNK, 2 * CHUNK + 10, bytes.length]) {
    const chunk = await get(ref, at);
    expect(Buffer.from(chunk.data, "base64").equals(bytes.subarray(at, at + CHUNK))).toBe(true);
    if (at + CHUNK >= bytes.length) expect(chunk.sum).toBe(sum(bytes));
  }
  expect((await get((await pick()).ref, bytes.length - 1)).sum).toBe(sum(bytes));
  for (const offset of [-1, 0.5, NaN, Infinity, bytes.length + 1]) {
    await expect(get(ref, offset)).rejects.toThrow(Refusal);
  }
});

it.each(["同长覆盖", "截短", "删除", "换为链接", "换为普通文件", "父目录换为链接"])("中途%s", async action => {
  sized(CHUNK + 16);
  const { ref } = await pick();
  await get(ref);
  if (action === "同长覆盖") fs.writeFileSync(file, Buffer.alloc(CHUNK + 16, 1));
  if (action === "截短") sized(1);
  if (action === "删除") fs.unlinkSync(file);
  if (action.startsWith("换为")) {
    fs.renameSync(file, file + ".other");
    if (action === "换为链接") fs.symlinkSync(file + ".other", file);
    else fs.copyFileSync(file + ".other", file);
  }
  if (action.startsWith("父目录")) {
    fs.renameSync(root, root + "-new");
    fs.symlinkSync(root + "-new", root);
  }
  await expect(get(ref, CHUNK)).rejects.toThrow("文件已变动");
  await expect(get(ref)).rejects.toThrow("已失效");
});

it("不同连接、伪造、到期、断开不可重用", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const { ref } = await pick();
  await expect(session().calls["file.get"]({ ref, from: 0 })).rejects.toThrow("失效");
  await expect(get("x")).rejects.toThrow("失效");
  vi.advanceTimersByTime(TTL);
  await expect(get(ref)).rejects.toThrow("失效");
  const next = await pick();
  await carry.close();
  await expect(get(next.ref)).rejects.toThrow("断开");
  await expect(pick()).rejects.toThrow("断开");
  await expect(session().calls["file.get"]({ ref: next.ref, from: 0 })).rejects.toThrow("失效");
});

it("补算过程中并发和断开，核对所有描述符", async () => {
  sized(CHUNK * 12);
  const spy = vi.spyOn(fs, "openSync");
  const first = await pick();
  await pick();
  const fds = spy.mock.results.map(r => r.value as number);
  expect(fds.length).toBe(2);
  const reading = get(first.ref, 2 * CHUNK);
  await expect(get(first.ref)).rejects.toThrow("正在传");
  await carry.close();
  for (const fd of fds) expect(() => fs.fstatSync(fd)).toThrow(/EBADF/);
  await expect(reading).rejects.toThrow("失效");
});

it("拒绝未提及、仅同名、失败编辑、别的对话、已删除对话", async () => {
  items = [say("dir/x.bin other-x.bin x.bin.bak")];
  await expect(pick()).rejects.toThrow(Refusal);
  items = [{ t: "steps", at: 1, id: "a", list: [{ id: "i", at: 1, verb: "edit", what: file, ok: false }] }];
  await expect(pick()).rejects.toThrow(Refusal);
  if (items[0].t === "steps") items[0].list[0].ok = true;
  expect((await pick()).size).toBe(0);
  await expect(api["file.pick"]({ talk: "two", path: file })).rejects.toThrow(Refusal);
  context.talk.id = "two";
  await expect(pick()).rejects.toThrow(Refusal);
  context.talk.id = "one";
  context.talk.gone = "deleted";
  await expect(pick()).rejects.toThrow(Refusal);
});

it("整路径、附件和带空格链接", async () => {
  items = [say("见 `" + file + "`")];
  await pick();
  items = [{ t: "me", text: "", files: [file], id: "m", at: 0 }];
  await pick();
  fs.renameSync(file, path.join(root, "a b.bin"));
  items = [say("[下载](a%20b.bin)")];
  expect((await pick("a b.bin")).name).toBe("a b.bin");
});

it("拒绝越界、父目录、链接、目录、管道、设备及非法路径", async () => {
  fs.writeFileSync(path.join(dir, "outside"), "");
  fs.mkdirSync(path.join(root, "folder"));
  fs.symlinkSync(file, path.join(root, "link"));
  fs.symlinkSync(dir, path.join(root, "alias"));
  fs.linkSync(file, path.join(root, "hard"));
  await new Promise<void>((resolve, reject) => {
    const child = hire("/usr/bin/mkfifo", [path.join(root, "fifo")], { stdio: "ignore", env: plainEnv() });
    child.on("error", reject).on("close", code => code === 0 ? resolve() : reject(new Error()));
  });
  for (const p of ["../outside", "folder/../x.bin", path.join(dir, "outside"), "alias/outside",
    "folder", "link", "hard", "fifo", "~", "\0", "x\\bin", "", "/dev/null"]) {
    items = [{ t: "me", text: "", files: [p], id: "m", at: 0 }];
    await expect(pick(p)).rejects.toThrow(Refusal);
  }
  context.root = "/dev";
  items = [say("null")];
  await expect(pick("null")).rejects.toThrow(Refusal);
});

it("拒绝凭据和隐藏目录", async () => {
  for (const p of [".env.local", ".ssh/id_rsa", "id_ed25519", "prod.PEM", "private-key.txt",
    "credentials.json", "secrets/data", "keychain.db", "token.json", "a.p12", "backup.kdbx", ".git/config"]) {
    fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
    fs.writeFileSync(path.join(root, p), "");
    items = [say(p)];
    await expect(pick(p)).rejects.toThrow("凭据");
  }
});

it("只准本次上传，拒绝混合字段、超长文字、额外参数及伪造路径", async () => {
  await expect(api["clip.set"]({ path: file })).rejects.toThrow("重新上传");
  await expect(api["clip.set"]({ path: file, text: "t" })).rejects.toThrow(Refusal);
  await expect(api["clip.set"]({ text: "猫".repeat(TEXT_MAX / 2) })).rejects.toThrow("128 KB");
  await expect(api["clip.get"]({ output: file })).rejects.toThrow(Refusal);
  await expect(session(() => { throw new Error(file); }).calls["clip.set"]({ path: file })).rejects.toThrow(/^无法使用电脑剪贴板/);
  fs.symlinkSync(file, file + "link");
  await expect(session(() => true).calls["clip.set"]({ path: file + "link" })).rejects.toThrow(Refusal);
  expect(failure("denied").message).toContain("系统设置");
});

// 原生测试须显式启用，避免未构建助手的常规测试环境接触任何剪贴板。
const native = it.runIf(process.env.SP_CLIP_TEST === "1" && process.platform === "darwin");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
async function privateTest(test: () => Promise<void>) {
  try { await test(); } finally { await invoke(board, { op: "release" }); }
}

native("私有剪贴板状态、文字逐字节、转义超帧、断开清理", () => privateTest(async () => {
  expect(await carry.status()).toBe("alwaysAllow");
  const text = "中🌊e\u0301\n\r\t\0ab";
  await api["clip.set"]({ text });
  expect((await api["clip.get"]({})).text === text).toBe(true);
  const long = "\u0001".repeat(TEXT_MAX);
  await api["clip.set"]({ text: long });
  const spy = vi.spyOn(fs, "mkdtempSync");
  const result = await api["clip.get"]({});
  const temp = spy.mock.results[0].value as string;
  expect(result.files?.[0].size).toBe(TEXT_MAX);
  const part = await get(result.files![0].ref);
  expect(Buffer.from(part.data, "base64").equals(Buffer.from(long))).toBe(true);
  await carry.close();
  expect(fs.existsSync(temp)).toBe(false);
}));

native("私有剪贴板 PNG 逐字节，图片上传同时带文件 URL", () => privateTest(async () => {
  const src = path.join(root, "image.png");
  fs.writeFileSync(src, png);
  const fd = fs.openSync(src, "r");
  try { await invoke(board, { op: "image" }, undefined, fd); } finally { fs.closeSync(fd); }
  const result = await api["clip.get"]({});
  expect(result.image?.name).toBe("clipboard.png");
  expect(Buffer.from((await get(result.image!.ref)).data, "base64").equals(png)).toBe(true);
  await session(p => p === src).calls["clip.set"]({ path: src });
  const again = await api["clip.get"]({});
  expect(Buffer.from((await get(again.files![0].ref)).data, "base64").equals(png)).toBe(true);
}));

native("私有剪贴板多个文件逐字节，拒绝文件夹", () => privateTest(async () => {
  const files = [file, path.join(dir, "二 #.bin")];
  const input = [randomBytes(47), randomBytes(49)];
  files.forEach((file, i) => fs.writeFileSync(file, input[i]));
  await session(p => p === file).calls["clip.set"]({ path: file });
  expect((await api["clip.get"]({})).files?.length).toBe(1);
  await invoke(board, { op: "files", files });
  const result = await api["clip.get"]({});
  expect(result.files?.length).toBe(2);
  for (const [i, parcel] of result.files!.entries()) {
    expect(parcel.name === path.basename(files[i])).toBe(true);
    expect(Buffer.from((await get(parcel.ref)).data, "base64").equals(input[i])).toBe(true);
  }
  await invoke(board, { op: "files", files: [file, root] });
  await expect(api["clip.get"]({})).rejects.toThrow("文件夹");
}));

native("私有剪贴板第二项的保密和临时标记阻止整批返回", () => privateTest(async () => {
  for (const type of ["org.nspasteboard.ConcealedType", "org.nspasteboard.TransientType", "com.agilebits.onepassword"]) {
    await invoke(board, { op: "marker", type });
    await expect(api["clip.get"]({})).rejects.toThrow("保密或临时");
  }
}));

it("只认本项目子任务已完成的编辑，失败及外部目录均拒绝", async () => {
  items = [];
  context.talk.ses = [{ id: "s", who: "a", n: 1, model: "", effort: "medium", used: 0, cap: 1, at: 0 }];
  context.talk.jobs = [{ id: "j", who: "a", lane: "", ses: "s", title: "", task: "", steps: 1,
    files: ["x.bin"], from: 0, state: "work", tokens: { in: 0, out: 0, read: 0, write: 0 } }];
  await expect(pick()).rejects.toThrow(Refusal);
  context.talk.jobs[0].state = "done";
  await pick();
  context.talk.ses[0].dir = dir;
  await expect(pick()).rejects.toThrow(Refusal);
  delete context.talk.ses[0].dir;
  context.thread = id => id === "s" ? [{ t: "steps", id: "n", at: 0,
    list: [{ id: "k", at: 0, verb: "edit", what: "x.bin", ok: false }] }] : [];
  await expect(pick()).rejects.toThrow(Refusal);
});

it("拒绝项目内的目录链接、项目根链接及凭据目录作为根", async () => {
  fs.symlinkSync(root, path.join(root, "alias"));
  items = [say("alias/x.bin")];
  await expect(pick("alias/x.bin")).rejects.toThrow(Refusal);
  items = [say("x.bin")];
  context.root = path.join(root, "alias");
  await expect(pick()).rejects.toThrow(Refusal);
  context.root = path.join(dir, ".aws");
  fs.renameSync(root, context.root);
  await expect(pick()).rejects.toThrow(Refusal);
});

it("单次连接限制未过期的句柄数", async () => {
  for (let i = 0; i < 64; ++i) await pick();
  await expect(pick()).rejects.toThrow("太多");
});

native("私有名称无效直接拒绝，重复读取和断开会取消助手", () => privateTest(async () => {
  await expect(invoke({ ...board, privateName: "" }, { op: "status" })).rejects.toThrow(Refusal);
  const temp = vi.spyOn(fs, "mkdtempSync");
  const pending = api["clip.get"]({});
  const rejected = expect(pending).rejects.toThrow(Refusal);
  await expect(api["clip.get"]({})).rejects.toThrow("正在使用");
  await carry.close();
  await rejected;
  expect(fs.existsSync(temp.mock.results[0].value as string)).toBe(false);
}));

native("私有剪贴板 GIF 转 PNG，拒绝无效图片", () => privateTest(async () => {
  for (const valid of [true, false]) {
    fs.writeFileSync(file, valid ? Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64") : Buffer.alloc(9));
    const fd = fs.openSync(file, "r");
    try {
      const write = invoke(board, { op: "image" }, undefined, fd);
      if (valid) await write;
      else await expect(write).rejects.toThrow(Refusal);
    } finally { fs.closeSync(fd); }
  }
  const res = await api["clip.get"]({});
  const part = await get(res.image!.ref);
  expect(Buffer.from(part.data, "base64").subarray(0, 8).equals(png.subarray(0, 8))).toBe(true);
}));

native("私有剪贴板文件数量、部分失败时释放已经打开的句柄", () => privateTest(async () => {
  await invoke(board, { op: "files", files: Array(65).fill(file) });
  await expect(api["clip.get"]({})).rejects.toThrow("64");
  await invoke(board, { op: "files", files: [file, root] });
  const opened = vi.spyOn(fs, "openSync");
  await expect(api["clip.get"]({})).rejects.toThrow("文件夹");
  const fd = opened.mock.results[0].value as number;
  expect(() => fs.fstatSync(fd)).toThrow(/EBADF/);
}));

it("日志只含操作、字节数和结果", async () => {
  const log = vi.fn();
  const c = new Carry({ board, uploaded: () => false, conversation: () => context, log });
  instances.push(c);
  sized(13);
  const { ref } = await c.calls["file.pick"]({ talk: "one", path: file });
  await c.calls["file.get"]({ ref, from: 2 });
  await expect(c.calls["clip.set"]({ path: file })).rejects.toThrow(Refusal);
  expect(log.mock.calls).toEqual([["file.pick", 13, true], ["file.get", 11, true], ["clip.set", undefined, false]]);
});

it("自己发的附件能取，名字像凭据也能；别的对话的、换写法的、链接、硬链接、目录、越界的都不能", async () => {
  const pasted = path.join(dir, "pasted"), at = (name: string) => path.join(pasted, name);
  fs.mkdirSync(path.join(pasted, "folder"), { recursive: true });
  for (const name of ["a.png", "other.png", "real.txt", ".hidden", "credentials.json"]) fs.writeFileSync(at(name), "abc");
  fs.writeFileSync(path.join(dir, "outside"), "abc");
  fs.symlinkSync(path.join(dir, "outside"), at("link.txt"));
  fs.symlinkSync(dir, at("up"));
  fs.linkSync(at("real.txt"), at("hard.txt"));
  context.pasted = pasted;
  const me = (...files: string[]): Item[] => [{ t: "me", text: "", files, id: "m", at: 0 }];
  items = me(at("a.png"));
  expect(await pick(at("a.png"))).toMatchObject({ name: "a.png", size: 3 });
  items = me(at("credentials.json"));
  expect(await pick(at("credentials.json"))).toMatchObject({ size: 3 });
  // 只在话里提到、或者写进回复的不算发过
  items = [...me(at("a.png")), say("见 `" + at("other.png") + "` 和 [这里](" + at("other.png") + ")")];
  const words = "只能取这段对话";
  for (const p of [at("other.png"), at("never.png"), at("x/../a.png").replace("a.png", "x/../a.png"), pasted + "//a.png", at("A.png")]) {
    await expect(pick(p), p).rejects.toThrow(words);
  }
  for (const p of [at("link.txt"), at("up/outside"), at("hard.txt"), at("real.txt"), at("folder"), at(".hidden"),
    pasted + "/../outside", path.join(dir, "outside"), "/etc/hosts", "/etc/nowhere", "~/.ssh", "~/.ssh/id_rsa", pasted]) {
    items = me(p);
    await expect(pick(p), p).rejects.toThrow(words);
  }
  // 附件目录整个换成链接
  items = me(at("a.png"));
  fs.renameSync(pasted, pasted + "-moved");
  fs.symlinkSync(pasted + "-moved", pasted);
  await expect(pick(at("a.png"))).rejects.toThrow(words);
});

it("准看却不在了的说不在了；项目把附件目录包在里面也拿不到别人的附件", async () => {
  fs.rmSync(file);
  await expect(pick()).rejects.toThrow("文件已经不在了");
  context.pasted = path.join(root, "pasted");
  fs.mkdirSync(context.pasted);
  fs.writeFileSync(path.join(context.pasted, "b.txt"), "");
  items = [say("见 pasted/b.txt 和 pasted/no.txt")];
  for (const p of ["pasted/b.txt", "pasted/no.txt"]) await expect(pick(p)).rejects.toThrow("只能取这段对话");
});
