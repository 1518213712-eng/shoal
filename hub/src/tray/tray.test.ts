import { disks } from "../disk";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Push } from "../../../product/contract";
import { FRAME_MAX, type DeskPush } from "../../../product/desk";
import type { Parcel } from "../../../product/extras";
import type { TrayFrom, TrayItem } from "../../../product/tray";
import { CHUNK, MAX, SPARE } from "../carry/files";
import { DeskSession, type DeskOptions } from "../remote/desk";
import { Uploads } from "../remote/desk-files";
import { COUNT, DAYS, Tray, type TrayEvent } from "./index";
import { cleanName, Store } from "./store";

const bin = path.resolve("native/clip/dist/sp-clip"), here = process.platform === "darwin" && fs.existsSync(bin);
/** 名字也在同一帧里，块要留点余地。 */
const STEP = 180_000;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
let tmp: string, home: string, tray: Tray, events: TrayEvent[], opened: string[][], placed: unknown[], now: number;
const sessions: DeskSession[] = [], listeners = new Set<(p: Push) => void>();
const make = (helper = here ? bin : undefined) => new Tray({
  home, name: () => "书房的 Mac", bin: helper, now: () => now, log: () => {},
  changed: e => { events.push(e); for (const fn of listeners) fn(e); },
  open: async args => { opened.push(args); }, link: { place: async (q, fd) => { placed.push(fd === undefined ? q : { ...q, bytes: fs.fstatSync(fd).size }); } },
});
const phone: TrayFrom = { id: "dev-1", name: "我的 iPhone", kind: "phone" };
function session(from = phone, more: Partial<DeskOptions> = {}) {
  const pushes: DeskPush[] = [], logs: string[] = [];
  const s = new DeskSession({
    state: () => ({ talks: [], members: [], projects: [], asks: [], settings: { lang: "zh", theme: "dark" } }) as never, calls: {} as never,
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); }, thread: () => [], root: () => undefined,
    home, mac: { name: "", os: "", app: "" }, now: Date.now, log: l => logs.push(l), push: m => pushes.push(m.p),
    tray: { tray, from: () => from }, ...more,
  });
  sessions.push(s);
  let n = 0;
  const call = (op: string, arg: unknown = {}) => s.call({ t: "call", n: ++n, do: op, arg });
  const ok = async <T>(op: string, arg: unknown = {}) => { const r = await call(op, arg); if (!r.ok) throw new Error(op + " " + r.error); expect(Buffer.byteLength(JSON.stringify(r))).toBeLessThanOrEqual(FRAME_MAX); return r.data as T; };
  const no = async (op: string, arg: unknown = {}) => { const r = await call(op, arg); expect(r.ok, op + JSON.stringify(arg).slice(0, 90)).toBe(false); return (r as { error: string }).error; };
  const upload = async (name: string, data: Buffer, id = name) => {
    for (let at = 0; ; at += STEP) {
      const part = data.subarray(at, at + STEP), last = at + part.length === data.length;
      const r = await ok<{ path?: string; sum?: string }>("desk.put", { id, name, size: data.length, from: at, data: part.toString("base64"), ...(last ? { last } : {}) });
      if (last) { expect(r.sum).toBe(sha(data)); return r.path!; }
    }
  };
  const download = async (p: Parcel) => {
    const parts: Buffer[] = [];
    for (let at = 0; ;) {
      const r = await ok<{ data: string; last?: true; sum?: string }>("file.get", { ref: p.ref, from: at });
      parts.push(Buffer.from(r.data, "base64"));
      at += parts.at(-1)!.length;
      if (r.last) { const all = Buffer.concat(parts); expect(r.sum).toBe(sha(all)); return all; }
    }
  };
  return { s, call, ok, no, pushes, logs, upload, download };
}
const list = async () => (await tray.local["tray.list"]({})).items;
const file = (name: string, data: string | Buffer = "x") => { const f = path.join(tmp, name); fs.writeFileSync(f, data); return f; };

beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tray-")));
  home = path.join(tmp, "home"); fs.mkdirSync(home);
  events = []; opened = []; placed = []; now = Date.now(); tray = make();
});
afterEach(() => {
  for (const s of sessions.splice(0)) s.close();
  listeners.clear(); tray.close(); vi.restoreAllMocks();
  fs.rmSync(tmp, { recursive: true, force: true });
});

it("电脑上拖进来：复制一份，权限只给本人，重名不覆盖，新的在前，原件不动", async () => {
  const a = file("报告.pdf", "1");
  await tray.local["tray.put"]({ paths: [a] });
  fs.writeFileSync(a, "二");
  now++;
  await tray.local["tray.put"]({ paths: [a, file("图.PNG")] });
  const items = await list();
  expect(items.map(i => [i.name, i.kind, i.size, i.from])).toEqual([
    ["图.PNG", "image", 1, { id: "mac", name: "书房的 Mac", kind: "mac" }], ["报告.pdf", "file", 3, expect.anything()], ["报告.pdf", "file", 1, expect.anything()],
  ]);
  expect(fs.readFileSync(items[2]!.path!, "utf8")).toBe("1");
  expect(items[0]!.path).toBe(path.join(home, "tray", items[0]!.id, "图.PNG"));
  expect(fs.statSync(items[0]!.path!).mode & 0o777).toBe(0o600);
  for (const d of [path.join(home, "tray"), path.dirname(items[0]!.path!)]) expect(fs.statSync(d).mode & 0o777).toBe(0o700);
  expect(events.map(e => e.t)).toEqual(["tray", "tray", "tray"]);
  // 从中转站拖出来又放回去，不多一份
  await tray.local["tray.put"]({ paths: [items[0]!.path!] });
  expect(await list()).toHaveLength(3);
});

it.runIf(here)("大文件走克隆：几百兆一眨眼，也不多占地方", async () => {
  const big = file("big.bin"), fd = fs.openSync(big, "w"), block = randomBytes(1 << 20);
  for (let i = 0; i < 200; i++) fs.writeSync(fd, block);
  fs.fsyncSync(fd); // 不等它落盘，原件自己占的地方会算到后面去
  fs.closeSync(fd);
  const free = () => { const s = fs.statfsSync(home); return s.bavail * s.bsize; }, before = free(), start = performance.now();
  await tray.local["tray.put"]({ paths: [big] });
  // 真抄一遍要少掉 200 MB。别的程序也在写盘，留出余量。
  expect(before - free()).toBeLessThan(120 << 20);
  expect(performance.now() - start).toBeLessThan(1000);
  const item = (await list())[0]!;
  expect(item.size).toBe(200 << 20);
  expect(sha(fs.readFileSync(item.path!))).toBe(sha(fs.readFileSync(big)));
});

it.runIf(here)("锁定的、只读的原件放得进来，也清得掉", async () => {
  const a = file("锁定.txt", "a"), b = file("只读.txt", "b");
  execFileSync("/usr/bin/chflags", ["uchg", a]);
  execFileSync("/bin/chmod", ["+a", "everyone deny delete,write", b]);
  try {
    await tray.local["tray.put"]({ paths: [a, b] });
    expect((await list()).map(i => fs.readFileSync(i.path!, "utf8"))).toEqual(["b", "a"]);
    await tray.local["tray.clear"]({ ids: (await list()).map(r => r.id) });
    expect(fs.readdirSync(path.join(home, "tray")).filter(n => n !== "index.json")).toEqual([]);
  } finally {
    execFileSync("/usr/bin/chflags", ["nouchg", a]);
    execFileSync("/bin/chmod", ["-N", b]);
  }
});

it("软链接、文件夹、管道、不存在的、相对路径都不收；一批里其余的照放", async () => {
  fs.symlinkSync(file("真.txt"), path.join(tmp, "链接"));
  execFileSync("/usr/bin/mkfifo", [path.join(tmp, "管道")]);
  for (const bad of ["链接", "home", "管道", "没有"]) await expect(async () => tray.local["tray.put"]({ paths: [path.join(tmp, bad)] })).rejects.toThrow();
  await expect(async () => tray.local["tray.put"]({ paths: ["/dev/null"] })).rejects.toThrow("文件夹和替身先不收");
  await expect(async () => tray.local["tray.put"]({ paths: ["x"] })).rejects.toThrow();
  await expect(async () => tray.local["tray.put"]({ paths: [tmp, path.join(tmp, "真.txt")] })).rejects.toThrow("1 件没放进来：文件夹和替身先不收");
  expect((await list()).map(i => i.name)).toEqual(["真.txt"]);
  expect(fs.readdirSync(path.join(home, "tray")).filter(n => n.startsWith("."))).toEqual([]);
  for (const [op, a] of [["tray.put", { paths: [], text: "x" }], ["tray.put", { text: "x", more: 1 }], ["tray.drop", { id: "x", y: 1 }], ["tray.list", { a: 1 }], ["tray.clear", { all: true }]] as const) {
    await expect(async () => tray.local[op](a as never)).rejects.toThrow();
  }
});

it("文件名只留一段，控制字符、倒序显示的字符去掉，太长的保住扩展名", () => {
  expect(["../../etc/passwd", "a\\b\\c.txt", "..", ".env", "a\u0000\n\u202egpj.exe", "", "a:b", "e\u0301"].map(n => cleanName(n)))
    .toEqual(["passwd", "c.txt", "file", "env", "agpj.exe", "file", "ab", "\u00e9"]);
  const long = cleanName("长".repeat(300) + ".jpeg");
  expect(Buffer.byteLength(long)).toBeLessThanOrEqual(200);
  expect(long.endsWith(".jpeg")).toBe(true);
});

it("最多 200 件，超了从最旧的清；七天到点清掉；正在传的不清", async () => {
  await tray.text("最旧的", phone);
  const d = session(), [oldest] = await list();
  const parcel = await d.ok<Parcel>("tray.take", { id: oldest!.id });
  for (let i = 0; i < COUNT; i++) { now += 1; await tray.text("第" + i, phone); }
  let items = await list();
  expect(items).toHaveLength(COUNT);
  expect(items.at(-1)!.id).toBe(oldest!.id);
  expect(items.some(i => i.name === "第0")).toBe(false);
  now += DAYS;
  await tray.text("新的", phone);
  items = await list();
  expect(items.map(i => i.name)).toEqual(["新的", "最旧的"]);
  expect((await d.download(parcel)).toString()).toBe("最旧的");
  await d.s.close();
  await tray.text("再一件", phone);
  expect((await list()).map(i => i.name)).toEqual(["再一件", "新的"]);
}, 20_000);

it("总量不超过 10 GB；全在传、腾不出地方时说清楚", async () => {
  const d = session(), big = file("大.bin");
  fs.writeFileSync(big, "头"); fs.truncateSync(big, MAX); // 后面是空洞，不真占地方
  vi.spyOn(fs, "statfsSync").mockReturnValue({ bavail: 1e9, bsize: 4096 } as never);
  for (let i = 0; i < 10; i++) { now++; await tray.local["tray.put"]({ paths: [big] }); }
  const all = await list();
  expect(all).toHaveLength(10);
  for (const x of all) await d.ok("tray.take", { id: x.id });
  await expect(tray.text("x", phone)).rejects.toThrow("中转站满了");
  await d.s.close();
  now++;
  await tray.text("x", phone);
  expect((await list()).map(i => i.id)).toEqual([expect.any(String), ...all.slice(0, 9).map(i => i.id)]);
  fs.truncateSync(big, MAX + 1);
  await expect(async () => tray.local["tray.put"]({ paths: [big] })).rejects.toThrow("1 GB");
}, 60_000);

it("磁盘剩不到 2 GB 就拒收，上传一开始就说", async () => {
  vi.spyOn(fs, "statfsSync").mockReturnValue({ bavail: SPARE / 4096, bsize: 4096 } as never);
  const d = session();
  expect(await d.no("desk.put", { id: "a", name: "a", size: 1, from: 0, data: "YQ==", last: true })).toBe("电脑的磁盘剩不到 2 GB，先不收文件");
  expect(await d.no("tray.add", { text: "一段字" })).toContain("2 GB");
  expect(await d.no("desk.put", { id: "b", name: "a", size: MAX + 1, from: 0, data: "YQ==" })).toContain("1 GB");
});

it("手机传上来再挪进去：原名、谁放的都对，同一份不留两处，只认这次连接刚传完的", async () => {
  const a = session(), b = session({ name: "网页", kind: "web" }), data = randomBytes(CHUNK * 2 + 77);
  const name = "很长的名字".repeat(12) + ".HEIC", at = await a.upload(name, data);
  expect(await b.no("tray.add", { path: at })).toBe("请先用这台设备重新上传文件");
  const { id } = await a.ok<{ id: string }>("tray.add", { path: at });
  expect(fs.existsSync(at)).toBe(false);
  expect(await a.no("tray.add", { path: at })).toContain("重新上传");
  const [row] = await list();
  expect(row).toMatchObject({ id, kind: "image", from: phone, size: data.length });
  expect(row!.name.endsWith(".HEIC")).toBe(true);
  expect(sha(fs.readFileSync(row!.path!))).toBe(sha(data));
  for (const bad of ["/etc/passwd", row!.path!, path.join(home, "pasted", "../tray/index.json"), "../x"]) expect(await a.no("tray.add", { path: bad })).toContain("重新上传");
  // 取走，别的连接拿这个 ref 没用
  const parcel = await b.ok<Parcel>("tray.take", { id });
  expect(parcel).toEqual({ name: row!.name, size: data.length, ref: expect.stringMatching(/^[\w-]{32}$/) });
  expect(await a.no("file.get", { ref: parcel.ref, from: 0 })).toContain("失效");
  expect(await a.no("file.get", { ref: "A".repeat(32), from: 0 })).toContain("失效");
  expect((await b.download(parcel)).equals(data)).toBe(true);
});

it("取过一次清单才推，推的不带电脑上的位置；删掉、关掉以后不推", async () => {
  const a = session(), b = session();
  await tray.text("一", phone);
  await a.ok("desk.open").catch(() => {});
  expect(await a.ok("tray.list")).toMatchObject({ items: [{ kind: "text", text: "一", name: "一" }] });
  await tray.local["tray.put"]({ paths: [file("x.txt")] });
  const push = a.pushes.find(p => p.t === "tray") as Extract<DeskPush, { t: "tray" }>;
  expect(push.item).toMatchObject({ name: "x.txt", from: { kind: "mac" } });
  expect(JSON.stringify([a.pushes, await a.ok("tray.list")])).not.toContain(home);
  await a.ok("tray.drop", { id: push.item.id });
  expect(a.pushes.at(-1)).toEqual({ t: "tray-gone", id: push.item.id });
  expect(b.pushes).toEqual([]);
  await a.ok("desk.close");
  const n = a.pushes.length;
  await tray.text("二", phone);
  expect(a.pushes).toHaveLength(n);
});

it("一段字：短的给全文，长的给开头，全文另取；再长存成文件；刚放过一样的不重复放", async () => {
  const d = session(), long = "😀第一行\n" + "长".repeat(5000);
  await d.ok("tray.add", { text: "\n  \n 标题 \n内容" });
  const { id } = await d.ok<{ id: string }>("tray.add", { text: long });
  expect(await d.ok("tray.add", { text: "短" })).toEqual(await d.ok("tray.add", { text: "短" }));
  const { items } = await d.ok<{ items: TrayItem[] }>("tray.list");
  expect(items).toHaveLength(3);
  expect(items[2]).toMatchObject({ name: "标题", text: "\n  \n 标题 \n内容" });
  expect(items[1]).toMatchObject({ name: "😀第一行", cut: true });
  expect(items[1]!.text!.length).toBeLessThanOrEqual(4096);
  expect(await d.ok("tray.text", { id })).toEqual({ text: long });
  await tray.local["tray.put"]({ text: "a".repeat(200 * 1024) });
  expect((await list())[0]).toMatchObject({ kind: "file", name: "a".repeat(40) + ".txt" });
  expect(await d.no("tray.add", { text: " \n " })).toBe("这段字是空的");
  expect(await d.no("tray.text", { id: (await list())[0]!.id })).toBe("这件不是文字");
});

it("200 段长字也装得进一帧", async () => {
  for (let i = 0; i < COUNT; i++) { now++; await tray.text(i + "\"\\\n".repeat(1600), phone); }
  const d = session(), { items } = await d.ok<{ items: TrayItem[] }>("tray.list");
  expect(items).toHaveLength(COUNT);
  expect(items.every(i => i.cut)).toBe(true);
}, 20_000);

it("多一个字段、编号不对、两样都带、在电脑上才能做的，一律拒绝", async () => {
  const d = session();
  for (const [op, arg] of [["tray.list", { a: 1 }], ["tray.add", {}], ["tray.add", { text: 1 }], ["tray.add", { text: "x", path: "/x" }], ["tray.add", { path: "" }],
    ["tray.text", { id: "../index.json" }], ["tray.take", { id: "" }], ["tray.drop", { id: "x".repeat(200) }], ["tray.thumb", { id: "x", size: 1 }],
    ["tray.put", { paths: ["/etc/passwd"] }], ["tray.open", { id: "x" }], ["tray.copy", { id: "x" }], ["tray.clear", {}]] as const) await d.no(op, arg);
  const none = session(phone, { tray: undefined });
  expect(await none.no("tray.list")).toBe("这台电脑还不支持");
  expect(await none.no("clip.now")).toBe("这台电脑还不支持");
});

it("索引坏了从目录找回来；改成指向别处的、被换成链接的，不认", async () => {
  await tray.text("字", phone); now++;
  await tray.local["tray.put"]({ paths: [file("a.png"), file("b.txt", "bb")] });
  const before = await list(), index = path.join(home, "tray", "index.json");
  const again = () => { tray.close(); tray = make(); return list(); };
  for (const bad of ["{", "null", "[1,null,{}]", ""]) { fs.writeFileSync(index, bad); expect(await again()).toEqual(before); }
  fs.rmSync(index);
  expect(await again()).toEqual(before);
  // 指到外面去
  const secret = file("secret.txt", "SECRET"), rows = () => JSON.parse(fs.readFileSync(index, "utf8"));
  for (const change of [{ file: "../../../secret.txt" }, { file: secret }, { id: "../.." }, { file: ".item.json" }, { size: -1 }, { from: null }]) {
    fs.writeFileSync(index, JSON.stringify(rows().map((r: object) => ({ ...r, ...change }))));
    const items = await again();
    expect(items.map(i => i.id).sort()).toEqual(before.map(i => i.id).sort());
    expect(items.every(i => i.path!.startsWith(path.join(home, "tray") + path.sep))).toBe(true);
  }
  // 文件被换成链接
  const png = before.find(i => i.name === "a.png")!;
  fs.rmSync(png.path!); fs.symlinkSync(secret, png.path!);
  const d = session();
  expect(await d.no("tray.take", { id: png.id })).toBe("这件东西已经不在中转站了");
  expect(events.at(-1)).toEqual({ t: "tray-gone", id: png.id });
  // 旁边那份也没了：文件还在就认得回来，谁放的说不出
  const txt = before.find(i => i.name === "b.txt")!;
  fs.rmSync(path.join(path.dirname(txt.path!), ".item.json")); fs.writeFileSync(index, "x");
  fs.mkdirSync(path.join(home, "tray", ".new-half")); fs.mkdirSync(path.join(home, "tray", "别的"));
  const back = (await again()).find(i => i.id === txt.id)!;
  expect(back).toMatchObject({ name: "b.txt", size: 2, from: { name: "", kind: "mac" } });
  expect(fs.existsSync(path.join(home, "tray", ".new-half"))).toBe(false);
  expect(fs.existsSync(path.join(home, "tray", "别的"))).toBe(true);
  // 连 tray 本身都被换成链接：不起
  tray.close();
  fs.renameSync(path.join(home, "tray"), path.join(tmp, "moved")); fs.symlinkSync(path.join(tmp, "moved"), path.join(home, "tray"));
  expect(() => new Store(home, () => ({}) as never)).toThrow();
  fs.unlinkSync(path.join(home, "tray")); tray = make();
});

it("放到一半失败不留半件；索引写不了也不谎报", async () => {
  tray.close();
  tray = make("/usr/bin/false"); // 克隆不了，落到真抄
  vi.spyOn(disks, "copy").mockImplementation(async (_s, dest) => { fs.writeFileSync(dest, "半"); throw new Error("io"); });
  await expect(async () => tray.local["tray.put"]({ paths: [file("a.txt")] })).rejects.toThrow();
  expect(await list()).toEqual([]);
  expect(fs.readdirSync(path.join(home, "tray"))).toEqual(["index.json"]);
});

it("打开、在访达里显示、拷贝：双击就会跑的只指给他看", async () => {
  await tray.local["tray.put"]({ paths: [file("a.pdf"), file("跑.command"), file("p.png"), ] });
  await tray.text("字", phone);
  const by = Object.fromEntries((await list()).map(i => [i.name, i]));
  for (const n of ["a.pdf", "跑.command"]) await tray.local["tray.open"]({ id: by[n]!.id });
  await tray.local["tray.show"]({ id: by["a.pdf"]!.id });
  expect(opened).toEqual([[by["a.pdf"]!.path], ["-R", by["跑.command"]!.path], ["-R", by["a.pdf"]!.path]]);
  for (const n of ["a.pdf", "p.png", "字"]) await tray.local["tray.copy"]({ id: by[n]!.id });
  expect(placed).toEqual([{ op: "files", files: [by["a.pdf"]!.path] }, { op: "image", path: by["p.png"]!.path, bytes: 1 }, { op: "text", text: "字" }]);
  await tray.local["tray.clear"]({ ids: (await list()).map(r => r.id) });
  expect(await list()).toEqual([]);
  expect(fs.readdirSync(path.join(home, "tray"))).toEqual(["index.json"]);
  await expect(async () => tray.local["tray.open"]({ id: by["a.pdf"]!.id })).rejects.toThrow("不在中转站");
});

it.runIf(here)("小图：图片有，坏图和文件没有，一口气要一屏也不限流", async () => {
  await tray.local["tray.put"]({ paths: [file("好.png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64")), file("坏.png"), file("a.txt")] });
  const d = session(), items = await list();
  const got = await Promise.all([...items, ...Array(40).fill(items.at(-1))].map(i => d.ok<{ image?: string }>("tray.thumb", { id: i.id })));
  expect(got[0]).toEqual({});
  expect(got[1]).toEqual({});
  expect(Buffer.from(got[2]!.image!, "base64").readUInt16BE(0)).toBe(0xffd8);
}, 20_000);

it("锁定的文件也能收、能删", async () => {
  const f = file("锁.txt");
  execFileSync("/usr/bin/chflags", ["uchg", f]);
  try {
    await tray.local["tray.put"]({ paths: [f] });
    const [x] = await list();
    await tray.local["tray.drop"]({ id: x!.id });
    expect(fs.existsSync(path.dirname(x!.path!))).toBe(false);
  } finally { execFileSync("/usr/bin/chflags", ["nouchg", f]); }
});

it("300 MB 传上去再取下来：断一次接着传，校验一致，内存涨不过 60 MB", async () => {
  const size = 300 * 1024 ** 2, uploads = new Uploads(home), owner = "d:dev-1";
  // 每块内容按位置算出来，自己这边也不留整份
  const seed = randomBytes(CHUNK), part = (from: number) => { const b = Buffer.from(seed.subarray(0, Math.min(CHUNK, size - from))); b.writeUInt32LE(from / CHUNK, 0); return b; };
  let s = session(phone, { uploads, owner });
  const whole = createHash("sha256");
  for (let at = 0; at < size; at += CHUNK) whole.update(part(at));
  const sum = whole.digest("hex");
  globalThis.gc?.();
  const base = process.memoryUsage().rss;
  let peak = base, at = 0, file = "", cut = false;
  const look = () => { peak = Math.max(peak, process.memoryUsage().rss); };
  while (!file) {
    const data = part(at), last = at + data.length === size;
    const r = await s.ok<{ path?: string; sum?: string }>("desk.put", { id: "big", name: "视频.mov", size, from: at, data: data.toString("base64"), ...(last ? { last } : {}) });
    at += data.length;
    if (last) { file = r.path!; expect(r.sum).toBe(sum); }
    if (!cut && at > size / 2) {
      cut = true;
      await s.s.close();
      s = session(phone, { uploads, owner });
      expect(await s.ok("desk.put.at", { id: "big" })).toEqual({ at });
    }
    look();
  }
  const { id } = await s.ok<{ id: string }>("tray.add", { path: file });
  let parcel = await s.ok<Parcel>("tray.take", { id });
  const down = createHash("sha256");
  cut = false;
  for (at = 0; ;) {
    const r = await s.ok<{ data: string; last?: true; sum?: string }>("file.get", { ref: parcel.ref, from: at }), data = Buffer.from(r.data, "base64");
    down.update(data);
    at += data.length;
    look();
    if (r.last) { expect([r.sum, down.digest("hex"), at]).toEqual([sum, sum, size]); break; }
    if (!cut && at > size / 2) {
      // 断了重连，重新拿 ref，从原来的地方接着取
      cut = true;
      await s.s.close();
      s = session(phone, { uploads, owner });
      parcel = await s.ok<Parcel>("tray.take", { id });
    }
  }
  const grew = Math.round((peak - base) / 1024 ** 2);
  console.log("300 MB 来回，内存最多涨 " + grew + " MB");
  expect(grew).toBeLessThan(60);
  uploads.close();
}, 90_000);

it("剪贴板走会话：字直接给，图片给 ref 分块取；手机的图先传再写，用完就删；锁屏密码不进日志和回话", async () => {
  const image = randomBytes(300_000), file2 = file("clip.png", image), put: unknown[] = [];
  let now2: object = { stamp: "s1", ago: 5, text: "字" };
  const d = session(phone, {
    clip: { current: async () => now2 as never, put: async f => { put.push("text" in f ? f.text : sha(fs.readFileSync(f.image))); return { stamp: "s2" }; } },
    power: { "power.unlock": async ({ pass }: { pass: string }) => { throw new Error("helper said " + pass); } } as never,
  });
  expect(await d.ok("clip.now")).toEqual({ stamp: "s1", ago: 5, text: "字" });
  now2 = { stamp: "s3", none: "secret" };
  expect(await d.ok("clip.now")).toEqual(now2);
  now2 = { stamp: "s4", image: { file: file2, size: image.length } };
  const got = await d.ok<{ image: Parcel }>("clip.now");
  expect(JSON.stringify(got)).not.toContain(file2);
  expect(sha(await d.download(got.image))).toBe(sha(image));
  expect(await d.ok("clip.put", { text: "从手机来" })).toEqual({ stamp: "s2" });
  const path1 = await d.upload("照片.png", image);
  expect(await d.ok("clip.put", { path: path1 })).toEqual({ stamp: "s2" });
  expect(put).toEqual(["从手机来", sha(image)]);
  expect(fs.existsSync(path1)).toBe(false);
  // 用过的、别的连接传的、电脑上随便一个文件，都不行
  const other = await session({ id: "dev-2", name: "另一台", kind: "phone" }).upload("b.png", image);
  for (const p of [path1, other, file2, "/etc/passwd", "../x"]) await d.no("clip.put", { path: p });
  for (const bad of [{}, { text: 1 }, { text: "x", path: path1 }, { text: "x", more: 1 }]) await d.no("clip.put", bad);
  await d.no("clip.now", { a: 1 });
  for (const gone of ["clip.get", "clip.set", "windows.list", "windows.fit", "power.plan", "power.night", "notify.bark"]) await d.no(gone);
  const said = await d.no("power.unlock", { pass: "秘密 pa55" });
  expect(said + d.logs.join()).not.toMatch(/pa55|从手机来/);
});

it("重建索引不沿旁注链接读写", async () => {
  const id = await tray.text("恢复测试", phone);
  tray.close();
  const index = path.join(home, "tray", "index.json");
  const note = path.join(home, "tray", id, ".item.json"), outside = file("旁注.txt", "{}");
  fs.unlinkSync(note);
  fs.symlinkSync(outside, note);
  fs.unlinkSync(index);
  tray = make();
  expect(fs.readFileSync(outside, "utf8")).toBe("{}");
  expect(fs.lstatSync(note).isFile()).toBe(true);
  expect((await list())[0]?.id).toBe(id);
});

it("1 满件复制失败保留原件", async () => {
  tray.close(); tray = make("");
  for (let i = 0; i < COUNT; i++) { now++; await tray.text(String(i), phone); }
  const before = await list();
  events.length = 0;
  vi.spyOn(disks, "copy").mockRejectedValueOnce(new Error("EIO"));
  await expect(tray.copy(file("incoming"), phone)).rejects.toThrow("EIO");
  expect((await list()).length).toBe(COUNT);
  expect(events).toEqual([]);
  expect(fs.readdirSync(path.join(home, "tray")).sort()).toEqual(["index.json", ...before.map(r => r.id)].sort());
}, 20000);

it("1 满容量校验失败保留原件", async () => {
  tray.close(); tray = make("");
  const source = file("incoming");
  vi.spyOn(fs, "statfsSync").mockReturnValue({ bavail: 1e9, bsize: 4096 } as never);
  for (let i = 0; i < 10; i++) {
    const big = file("big" + i);
    fs.truncateSync(big, MAX);
    await tray.remote.add({ path: big }, { from: phone, uploaded: () => ({ name: "big" }), give: vi.fn() });
  }
  vi.spyOn(disks, "copy").mockImplementationOnce(async (_, dest) => { fs.writeFileSync(dest, ""); return true; });
  await expect(tray.copy(source, phone)).rejects.toThrow("文件已变动");
  expect(await list()).toHaveLength(10);
  expect(fs.readdirSync(path.join(home, "tray"))).toHaveLength(11);
});

it("1 索引写失败回滚新件", async () => {
  await tray.text("old", phone);
  const index = path.join(home, "tray", "index.json");
  fs.unlinkSync(index);
  fs.mkdirSync(index);
  const before = fs.readdirSync(path.join(home, "tray"));
  await expect(tray.text("new", phone)).rejects.toThrow();
  expect(fs.readdirSync(path.join(home, "tray"))).toEqual(before);
  expect((await list()).map(r => r.name)).toEqual(["old"]);
});

it("2 只清确认清单", async () => {
  const ids = [await tray.text("a", phone), await tray.text("b", phone)];
  const latest = await tray.text("c", phone);
  tray.drop(ids[0]!);
  await tray.local["tray.clear"]({ ids });
  expect((await list()).map(r => r.id)).toEqual([latest]);
  expect(() => tray.local["tray.clear"]({} as never)).toThrow();
  expect((await list()).map(r => r.id)).toEqual([latest]);
});

/** 让这几件的目录删不掉，像是正被别的程序占着。 */
const stuck = (...ids: string[]) => {
  const rm = fs.rmSync;
  return vi.spyOn(fs, "rmSync").mockImplementation((p, o) => {
    if (ids.some(id => String(p).endsWith(id))) throw new Error("EBUSY");
    return rm(p, o);
  });
};
const reopen = () => { tray.close(); tray = make(""); };
const names = async () => (await list()).map(r => r.name);

it.each(["EACCES", "EMFILE", "EIO"])("索引读取遇到 %s 时不重建，恢复后照待删名单清理", async code => {
  const old = await tray.text("a", phone), keep = await tray.text("b", phone);
  const root = path.join(home, "tray"), index = path.join(root, "index.json");
  const busy = stuck(old);
  tray.drop(old);
  busy.mockRestore();
  // 模拟刚写好待删名单、目录还没改名就退出。
  fs.renameSync(path.join(root, ".gone-" + old), path.join(root, old));
  const before = fs.readFileSync(index), open = fs.openSync;
  const fault = vi.spyOn(fs, "openSync").mockImplementation((p, flags, mode) => {
    if (p === index) throw Object.assign(new Error(code), { code });
    return open(p, flags, mode);
  });
  reopen();
  await expect(list()).rejects.toThrow("读不到中转站里的东西");
  await expect(tray.text("c", phone)).rejects.toThrow("读不到中转站里的东西");
  expect(() => tray.drop(keep)).toThrow("读不到中转站里的东西");
  expect(await session().no("tray.list")).toBe("读不到中转站里的东西");
  fault.mockRestore();
  expect(fs.readFileSync(index).equals(before)).toBe(true);
  expect(fs.existsSync(path.join(root, old))).toBe(true);
  expect((await list()).map(r => r.id)).toEqual([keep]);
  expect(fs.existsSync(path.join(root, old))).toBe(false);
  await tray.text("c", phone);
  expect(await names()).toEqual(["c", "b"]);
});

it("淘汰掉的目录没清掉，重启后不再出现，清得掉时补清", async () => {
  tray.close(); tray = make("");
  const first = await tray.text("0", phone);
  for (let i = 1; i < COUNT; i++) { now++; await tray.text(String(i), phone); }
  const left = () => fs.readdirSync(path.join(home, "tray")).some(x => x.endsWith(first)), busy = stuck(first);
  now++;
  const last = await tray.text("新来的", phone);
  expect(events).toContainEqual({ t: "tray-gone", id: first });
  // 腾出位置，免得靠件数上限挡住它
  tray.drop(last);
  reopen();
  expect(left()).toBe(true);
  expect(await list()).toHaveLength(COUNT - 1);
  expect(await names()).not.toContain("0");
  // 还占着时又写过索引，编号也不能丢
  now++; await tray.text("再放一件", phone);
  reopen();
  expect(await names()).not.toContain("0");
  busy.mockRestore();
  reopen();
  expect(left()).toBe(false);
  expect(await names()).not.toContain("0");
  expect(fs.readFileSync(path.join(home, "tray/index.json"), "utf8")).not.toContain(first);
}, 20000);

it("手动删的目录没清掉，重启后不再出现；没放成又撤不掉的新件也一样", async () => {
  const [a, b] = [await tray.text("a", phone), await tray.text("b", phone)];
  let busy = stuck(a);
  tray.drop(a);
  reopen();
  expect(await names()).toEqual(["b"]);
  busy.mockRestore();
  // 索引写不进去，新件的目录又删不掉
  const rename = fs.renameSync, rm = fs.rmSync;
  let fresh = "";
  const index = path.join(home, "tray/index.json");
  const full = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => { if (!String(from).includes(".tmp")) fresh = path.basename(String(to)); rename(from, to); });
  busy = vi.spyOn(fs, "rmSync").mockImplementation((p, o) => { if (fresh && String(p).endsWith(fresh)) throw new Error("EBUSY"); return rm(p, o); });
  fs.unlinkSync(index); fs.mkdirSync(index);
  await expect(tray.text("没放成", phone)).rejects.toThrow();
  expect(fs.readdirSync(path.join(home, "tray"))).toContain(fresh);
  full.mockRestore();
  fs.rmdirSync(index);
  await tray.text("c", phone);
  reopen();
  expect((await names()).sort()).toEqual(["b", "c"]);
  expect((await list()).map(r => r.id)).toContain(b);
});

it("索引坏了，其余文件照样找回；索引写不进去时仍能删东西腾地方", async () => {
  const [a, b] = [await tray.text("a", phone), await tray.text("b", phone)];
  const busy = stuck(a);
  tray.drop(a);
  const index = path.join(home, "tray/index.json");
  fs.writeFileSync(index, "[");
  reopen();
  expect(await names()).toEqual(["b"]);
  busy.mockRestore();
  now++; await tray.text("c", phone);
  fs.unlinkSync(index); fs.mkdirSync(index);
  tray.drop(b);
  expect(await names()).toEqual(["c"]);
  expect(fs.existsSync(path.join(home, "tray", b))).toBe(false);
  // 删不掉又记不下来，就老实说没删
  const c = (await list())[0]!.id;
  stuck(c);
  expect(() => tray.drop(c)).toThrow();
  expect(await names()).toEqual(["c"]);
});
