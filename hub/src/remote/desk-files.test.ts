import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { beforeEach, afterEach, it, expect } from "vitest";
import type { Item, Talk } from "../../../product/contract";
import { FRAME_MAX } from "../../../product/desk";
import { DeskFiles, Uploads } from "./desk-files";

let home: string, root: string, files: DeskFiles, k: Talk;
const write = (file: string, data: string | Buffer = "abc") => fs.writeFileSync(path.join(root, file), data);
const steps = (what: string, ok = true): Item[] => [{ t: "steps", id: "i", at: 1, list: [
  { id: "s", at: 1, verb: "edit", what, ok, out: "-old\n+new" },
] }];
const read = (p: string, want: "text" | "diff" | "image" = "text", items = steps(p)) =>
  files.read(root, k, { path: p, want, talk: k.id }, () => items);
const first = { id: "1", name: "../../恶意\\a<>.txt", size: 3, from: 0, data: "YQ==" };
const last = { ...first, from: 1, data: "YmM=", last: true as const };
beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "desk-")));
  root = path.join(home, "project");
  fs.mkdirSync(root);
  files = new DeskFiles(home);
  k = { id: "t", jobs: [], ses: [] } as unknown as Talk;
});
afterEach(() => { files.close(); fs.rmSync(home, { recursive: true, force: true }); });

it("完成的编辑、本项目子任务记录、话里提到的能看，失败、其他文件和外部任务均不能；改动只有改过的才有", async () => {
  write("a");
  expect(await read("a")).toEqual({ text: "abc" });
  expect(await read(path.join(root, "a"), "diff", steps("a"))).toEqual({ text: "-old\n+new" });
  for (const items of [steps("b"), steps("a", false)]) await expect(read("a", "text", items)).rejects.toThrow();
  const said: Item[] = [{ t: "say", id: "i", text: "见 a", at: 1 }];
  expect(await read("a", "text", said)).toEqual({ text: "abc" });
  await expect(read("a", "diff", said)).rejects.toThrow();
  k.jobs.push({ id: "j", state: "done", files: ["a"], ses: "sub" } as Talk["jobs"][number]);
  k.ses.push({ id: "sub" } as Talk["ses"][number]);
  expect(await read("a", "text", [])).toEqual({ text: "abc" });
  expect(await read("a", "diff", [])).toEqual({ text: "" });
  await expect(files.read(root, k, { talk: "t", path: "a", want: "text" }, id => id === "sub" ? steps("a", false) : [])).rejects.toThrow();
  expect(await files.read(root, k, { talk: "t", path: "a", want: "diff" }, id => id === "sub" ? steps("a") : [])).toEqual({ text: "-old\n+new" });
  k.jobs[0].dir = home;
  await expect(read("a", "text", [])).rejects.toThrow();
});

it("越界、折返、大小写别名、软硬链接、目录和凭据不读也不发", async () => {
  write("Exact");
  write("../private");
  fs.mkdirSync(path.join(root, "Dir"));
  write("Dir/a");
  fs.symlinkSync("Exact", path.join(root, "local"));
  fs.symlinkSync("..", path.join(root, "escape"));
  fs.symlinkSync("Dir", path.join(root, "alias"));
  fs.linkSync(path.join(home, "private"), path.join(root, "hard"));
  const secrets = [".env", ".env.prod", ".npmrc", "tokens.json", "id_ed25519", "credentials.json", "API-key.txt", "test.PEM", "auth.json", "client.p12", "channels.json", "service_account.json"];
  for (const name of secrets) write(name);
  for (const name of [...secrets, "local", "escape/private", "alias/a", "../private", "Dir/../Exact", "exact", "dir/a", "Dir", "hard", path.join(home, "private")]) {
    await expect(read(name)).rejects.toThrow();
    await expect(files.attachment(root, name)).rejects.toThrow();
  }
  expect(await files.attachment(root, "Dir/a")).toBe(path.join(root, "Dir/a"));
});

it("截短 UTF-8 文本保留完整字符和标记，拒绝二进制", async () => {
  write("text", "a" + "🐟".repeat(50000));
  const r = await read("text");
  expect(r.cut).toBe(true);
  expect(r.text).toBe("a" + "🐟".repeat(19999));
  write("binary", Buffer.from([0, 0xff]));
  await expect(read("binary")).rejects.toThrow("这种文件手机上看不了，可以存到手机");
});

it("乱序、重复块、大小或名字改变、错误结束标记、非法编码、超过 1 GB 都不能写", async () => {
  expect(() => files.put(last)).toThrow();
  for (const a of [{ size: 1024 ** 3 + 1 }, { size: -1 }, { from: 0.5 }, { data: "YQ@=" }, { data: "" }, { last: true as const }]) {
    expect(() => files.put({ ...first, ...a })).toThrow();
  }
  files.put(first);
  for (const a of [first, { ...last, size: 4 }, { ...last, name: "b" }, { ...last, last: undefined }, { ...last, from: 2 }]) {
    expect(() => files.put(a)).toThrow();
  }
  const file = files.put(last).path!;
  expect(path.dirname(file)).toBe(path.join(home, "pasted"));
  expect(path.basename(file)).toMatch(/-a__\.txt$/);
  expect(fs.readFileSync(file, "utf8")).toBe("abc");
  expect(await files.attachment(root, file)).toBe(file);
  files.put(first);
  const second = files.put(last).path!;
  expect(second).not.toBe(file);
  expect(fs.readFileSync(file, "utf8")).toBe("abc");
  fs.unlinkSync(file);
  fs.symlinkSync(second, file);
  await expect(files.attachment(root, file)).rejects.toThrow();
});

it("最多四份并行，断开只清理本连接没传完和没用上的", async () => {
  const other = new DeskFiles(home);
  other.put(first);
  for (const id of ["a", "b", "c", "d"]) files.put({ ...first, id, size: 1024 ** 3 });
  expect(() => files.put(first)).toThrow();
  files.close();
  expect(fs.readdirSync(path.join(home, "pasted"))).toHaveLength(1);
  const file = other.put(last).path!;
  await other.attachment(root, file);
  other.close();
  expect(fs.existsSync(file)).toBe(true);
  expect(() => files.put(first)).toThrow();
});

it("禁止把上传写到被替换为软链接的目录", () => {
  fs.symlinkSync(root, path.join(home, "pasted"));
  expect(() => files.put(first)).toThrow();
  expect(fs.readdirSync(root)).toEqual([]);
});

// 生成实心 PNG 供系统缩图，读 JPEG 的帧头验证真实尺寸。
function png(w: number, h: number) {
  const chunk = (type: string, data: Buffer) => {
    const buf = Buffer.alloc(12 + data.length);
    buf.writeUInt32BE(data.length);
    buf.write(type, 4);
    data.copy(buf, 8);
    buf.writeUInt32BE(crc32(buf.subarray(4, -4)), buf.length - 4);
    return buf;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head),
    chunk("IDAT", deflateSync(Buffer.alloc((w + 1) * h))), chunk("IEND", Buffer.alloc(0))]);
}
it.runIf(process.platform === "darwin")("系统实际缩图，最长边 1600 且整帧有余量", async () => {
  write("wide.png", png(3200, 160));
  const result = await read("wide.png", "image");
  expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(FRAME_MAX - 128);
  const jpg = Buffer.from(result.image!.split(",")[1], "base64");
  const i = jpg.indexOf(Buffer.from([255, 192]));
  expect(i).toBeGreaterThan(0);
  expect([jpg.readUInt16BE(i + 7), jpg.readUInt16BE(i + 5)]).toEqual([1600, 80]);
});

it("剪贴板只能用本连接传完且未改动的文件", () => {
  write("project.txt");
  expect(files.isUpload(path.join(root, "project.txt"))).toBe(false);
  files.put(first);
  const folder = path.join(home, "pasted");
  expect(files.isUpload(path.join(folder, fs.readdirSync(folder)[0]))).toBe(false);
  const file = files.put(last).path!;
  expect(files.isUpload(file)).toBe(true);
  expect(new DeskFiles(home).isUpload(file)).toBe(false);
  fs.writeFileSync(file, "different");
  expect(files.isUpload(file)).toBe(false);
});

it("同一配对续传，过期、放弃和重启都收得干净", () => {
  let now = 0;
  const uploads = new Uploads(home, () => now);
  const a = new DeskFiles(home, uploads, "p:first");
  a.put(first);
  a.close();
  now += 899999;
  const outsider = new DeskFiles(home, uploads, "p:other");
  expect(outsider.at(first.id)).toBe(0);
  outsider.drop(first.id);
  outsider.close();
  const b = new DeskFiles(home, uploads, "p:first");
  expect(b.at(first.id)).toBe(1);
  const final = b.put(last);
  expect(final.sum).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  b.put(first);
  b.drop(first.id);
  expect(b.at(first.id)).toBe(0);
  b.put(first);
  b.close();
  now += 900000;
  const c = new DeskFiles(home, uploads, "p:first");
  expect(c.at(first.id)).toBe(0);
  const folder = path.join(home, "pasted");
  // 同一个编号又传了一份，前一份算收下了，不删
  expect(fs.readdirSync(folder)).toEqual([path.basename(final.path!)]);
  c.put(first);
  c.close();
  expect(fs.readdirSync(folder)).toHaveLength(2);
  new Uploads(home).close();
  expect(fs.readdirSync(folder)).toEqual([path.basename(final.path!)]);
  uploads.close();
});

it("传好没发的附件，断线后同一台设备 15 分钟内还能发，别的设备拿不到", async () => {
  let now = 0;
  const uploads = new Uploads(home, () => now), folder = path.join(home, "pasted"), all = () => fs.readdirSync(folder).length;
  const send = (owner: string) => { const f = new DeskFiles(home, uploads, owner); f.put(first); return { f, file: f.put(last).path! }; };
  let { f, file } = send("d:one");
  f.close();
  now += 899999;
  const other = new DeskFiles(home, uploads, "d:two");
  expect(other.isUpload(file)).toBe(false);
  await expect(other.attachment(root, file)).rejects.toThrow();
  other.close();
  const back = new DeskFiles(home, uploads, "d:one");
  expect(await back.attachment(root, file)).toBe(file);
  // 发出去的归对话管，之后怎么断都不删
  back.close(true);
  expect(all()).toBe(1);
  ({ f, file } = send("d:one"));
  f.close(true);
  expect(all()).toBe(1); // 电脑前的人点了断开
  ({ f, file } = send("d:one"));
  f.close();
  expect(all()).toBe(2);
  uploads.drop("d:one"); // 不在线的时候被移除
  expect(all()).toBe(1);
  ({ f, file } = send("d:one"));
  f.close();
  now += 900000;
  expect(new DeskFiles(home, uploads, "d:one").isUpload(file)).toBe(false);
  expect(all()).toBe(1); // 过了 15 分钟
  uploads.close();
});

it("只列能取的改动，按最近时间去重，五百个后标明还有", async () => {
  const list = Array.from({ length: 501 }, (_, i) => {
    const what = i + ".txt";
    write(what);
    return { id: String(i), at: i, what, ok: true, verb: "edit" as const };
  });
  write(".env");
  write("shadow");
  fs.symlinkSync("0.txt", path.join(root, "link"));
  const items: Item[] = [{ t: "steps", at: 1, id: "s", list: [...list,
    ...["0.txt", ".env", "shadow", "link", "../a", "lost"].map(what => ({ ...list[0], at: 888, what })),
  ] }];
  const result = await files.list(root, k, () => items);
  expect(result.more).toBe(true);
  expect(result.files).toHaveLength(500);
  expect(result.files.slice(0, 2)).toEqual([{ path: "0.txt" }, { path: "500.txt" }]);
  expect(result.files[499].path).toBe("2.txt");
});

it("刚传完、校验值对不上的能删掉，用过的和别人的删不掉", async () => {
  const send = (id: string) => { files.put({ ...first, id }); return files.put({ ...last, id }).path!; };
  const bad = send("bad"), used = send("used");
  expect(files.use(used)).toBe(true);
  for (const id of ["used", "none", "bad", "bad"]) files.drop(id);
  expect(fs.existsSync(bad)).toBe(false);
  expect(fs.existsSync(used)).toBe(true);
  expect(files.use(bad)).toBe(false);
  await expect(files.attachment(root, bad)).rejects.toThrow();
  const kept = send("kept");
  const other = new DeskFiles(home);
  other.drop("kept");
  other.close();
  expect(await files.attachment(root, kept)).toBe(kept);
  files.drop("kept");
  expect(fs.existsSync(kept)).toBe(true);
  // 收完以后被换成链接，不跟着链接去删
  const swapped = send("swapped"), real = path.join(home, "real");
  fs.renameSync(swapped, real);
  fs.symlinkSync(real, swapped);
  files.drop("swapped");
  expect(fs.existsSync(real)).toBe(true);
});

const mine = (...list: string[]): Item[] => [{ t: "me", id: "m", at: 1, text: "", files: list }];
const seen = (p: string, items = mine(p)) => files.read(root, k, { path: p, want: "text", talk: k.id }, () => items);
function paste(name: string, data: string | Buffer = "abc") {
  const dir = path.join(home, "pasted"), file = path.join(dir, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, data);
  return file;
}

it("自己发的附件能看，没有改动可看", async () => {
  const file = paste("2026-12-24-a.txt");
  expect(await seen(file)).toEqual({ text: "abc" });
  await expect(files.read(root, k, { path: file, want: "diff", talk: k.id }, () => mine(file))).rejects.toThrow();
  if (process.platform !== "darwin") return;
  const photo = paste("photo.png", png(20, 10));
  expect((await files.read(root, k, { path: photo, want: "image", talk: k.id }, () => mine(photo))).image).toMatch(/^data:image\/jpeg/);
});

it("看不了的说人话；不准看的在不在都是同一句", async () => {
  const reason = (p: Promise<unknown>) => p.then(() => "看到了", (e: Error) => e.message);
  const gone = "文件已经不在了", odd = "这种文件手机上看不了，可以存到手机";
  write("latin", Buffer.from([0xe9, 0x20]));
  write("fake.png", "not a picture");
  write("huge.png", "");
  fs.truncateSync(path.join(root, "huge.png"), 25 * 1024 ** 2 + 1);
  expect(await reason(read("lost"))).toBe(gone);
  expect(await reason(read("dir/lost"))).toBe(gone);
  expect(await reason(seen(path.join(home, "pasted", "lost.png")))).toBe(gone);
  expect(await reason(read("latin"))).toBe(odd);
  for (const name of ["fake.png", "huge.png", "latin"]) expect(await reason(read(name, "image"))).toBe(odd);
  // 没提到过的、凭据、点开头的、项目外的：在和不在一个样，都说「只能取提到过的」
  write("there");
  write(".env");
  write("token.json");
  const other = paste("other.txt");
  const refused = [read("there", "text", []), read("nowhere", "text", []), read(".env"), read(".envx/a"), read("token.json"), read("token.txt"),
    seen(other, []), seen(other + "x", []), seen("/etc/hosts"), seen("/etc/nowhere"), seen("~/.ssh"), seen("~/.nowhere")];
  expect(new Set(await Promise.all(refused.map(reason)))).toEqual(new Set(["只能取这段对话提到或改过的项目普通文件，不能取凭据"]));
});

it("问在不在：一条不准看只空那一条，凭据、链接、项目外的和不在的分不出来", async () => {
  write("a");
  write(".env");
  write("shadow");
  fs.symlinkSync("/etc/hosts", path.join(root, "link"));
  fs.symlinkSync("/etc", path.join(root, "etc"));
  const bad = ["lost", ".env", "shadow", "link", "etc/hosts", "etc/nowhere", "/etc/hosts", "/etc/nowhere", "~/.ssh", "../a", paste("x.txt"),
    "a\0", "", 1, null, {}, "x".repeat(5000)];
  expect(await files.look(root, ["a", ...bad, path.join(root, "a")])).toEqual([path.join(root, "a"), ...bad.map(() => undefined), path.join(root, "a")]);
});
