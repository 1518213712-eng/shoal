// 剪贴板自动对。真的剪贴板一次都不碰：要么是内存里的假板，要么是随机编号的私有剪贴板，用完释放。
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Copied } from "../../../product/far";
import { ClipAuto, clipOn, clipPeer, type Given, type Near } from "./auto";
import { access, invoke, thumbnail, type Board, type Policy, type Reply, type Request } from "./clip";
import { copied, FarClips } from "./far";
import { IMAGE_MAX, Link, TEXT_MAX, type Fresh } from "./link";

const bin = process.env.IDLE_CLIP_BIN || path.resolve("native/clip/dist/sp-clip");
const native = it.runIf(process.platform === "darwin" && fs.existsSync(bin));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const sum = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");
const rest = (ms: number) => new Promise(r => setTimeout(r, ms));

/** 内存里的剪贴板，规矩照 native/clip/main.swift。 */
class Fake {
  count = 100; body?: { text: string } | { image: Buffer } | { fault: NonNullable<Reply["error"]> };
  policy: Policy = "alwaysAllow"; reads = 0; prompts = 0; after?: Policy; refuse = false;
  private told = new Set<(n: number) => void>();
  copy(body: Fake["body"]) { this.body = body; this.count++; for (const fn of this.told) fn(this.count); }
  get value() { return this.body && ("text" in this.body ? this.body.text : "image" in this.body ? this.body.image.toString("hex") : this.body.fault); }
  watch = (_: Board, told: (n: number, boot?: string) => void) => {
    const fn = (n: number) => told(n);
    told(this.count, "boot");
    this.told.add(fn);
    return () => { this.told.delete(fn); };
  };
  invoke = async (_: Board, q: Request, _s?: AbortSignal, fd?: number): Promise<Reply> => {
    if (q.op === "status") return { status: this.policy };
    if (q.op === "text") { this.copy({ text: q.text }); return { count: this.count, sum: sum(q.text) }; }
    if (q.op === "image") { const image = fs.readFileSync(fd!); this.copy({ image }); return { count: this.count, sum: sum(image) }; }
    if (q.op !== "get") return {};
    const { count, body } = this;
    if (q.known === count) return { error: "same", count };
    if (this.policy === "alwaysDeny") return { error: "denied", count };
    if (this.policy === "ask" && q.prompt < 2) return { error: "ask", count };
    if (this.policy === "default" && q.prompt < 1) return { error: "unasked", count };
    if (!body) return { error: "empty", count };
    if ("fault" in body) return { error: body.fault, count };
    this.reads++;
    if (this.policy === "default" || this.policy === "ask") { this.prompts++; if (this.after) this.policy = this.after; if (this.refuse) return { error: "denied", count }; }
    const data = "text" in body ? Buffer.from(body.text) : body.image;
    if (data.length > ("text" in body ? q.text : q.image)) return { error: "large", count };
    fs.writeFileSync(q.output, data);
    return { kind: "text" in body ? "text" : "image", count, sum: sum(data) };
  };
}

let home: string, board: Fake, peer: Near | undefined, out: Given[], kept: string[], logs: string[], now: number;
const open: { close(): Promise<void> }[] = [];
function auto(more: Partial<ConstructorParameters<typeof ClipAuto>[0]> = {}) {
  const a = new ClipAuto({
    home, board: { bin: "", privateName: "x" }, invoke: board.invoke, watch: board.watch, settle: 0, now: () => now,
    peer: () => peer, deliver: c => { if (peer?.state !== "front") return false; out.push(c); return true; },
    rescue: held => { kept.push("text" in held ? held.text : fs.readFileSync(held.image).toString("hex")); }, log: l => logs.push(l), ...more,
  });
  a.peerChanged(more.peer ? more.peer() : peer);
  open.push(a);
  return a;
}
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "clip-auto-"));
  board = new Fake(); peer = { state: "front", kind: "phone" }; out = []; kept = []; logs = []; now = 1_000_000;
});
afterEach(async () => {
  for (const x of open.splice(0)) await x.close();
  fs.rmSync(home, { recursive: true, force: true });
});

it("复制了就推，手机放进来的不推回去；编号一样说明是同一份", async () => {
  const a = auto();
  await a.current();
  board.copy({ text: "电脑" });
  await vi.waitFor(() => expect(out).toHaveLength(1));
  expect(out[0]).toEqual({ stamp: expect.stringMatching(/^[\w-]{22}$/), ago: 0, text: "电脑" });
  now += 500;
  expect(await a.current()).toEqual({ ...out[0], ago: 500 });
  const { stamp } = await a.put({ text: "手机" });
  expect(board.value).toBe("手机");
  await rest(20);
  expect(out).toHaveLength(1);
  expect(stamp).not.toBe(out[0]!.stamp);
  expect(await a.current()).toMatchObject({ stamp, text: "手机" });
});

it("没有设备在前台就不读内容，只记时刻；网页写不了剪贴板，也不为它读", async () => {
  const a = auto();
  for (const who of [undefined, { state: "back", kind: "phone" }, { state: "front", kind: "web" }] as const) {
    peer = who;
    board.copy({ text: "x" + who?.kind });
    await rest(15);
  }
  expect(board.reads).toBe(0);
  now += 42_000;
  peer = { state: "back", kind: "phone" };
  expect(await a.current()).toEqual({ stamp: "" });
  peer = { state: "front", kind: "phone" };
  expect(await a.current()).toMatchObject({ text: "xweb", ago: 42_000 });
  expect(out).toEqual([]);
});

it("保密的、文件、过大的只说变了；空的是空串；后台没看着时说不准多久", async () => {
  const a = auto();
  expect(await a.current()).toEqual({ stamp: "" });
  for (const [fault, none] of [["protected", "secret"], ["unsupported", "other"], ["large", "large"], ["denied", "denied"]] as const) {
    board.copy({ fault });
    expect(await a.current()).toEqual({ stamp: expect.any(String), ago: 0, none });
  }
  board.copy({ text: "长".repeat(TEXT_MAX / 2) });
  expect(await a.current()).toMatchObject({ none: "large" });
  board.copy({ text: "\u0001".repeat(60_000) }); // 转义以后一帧装不下
  expect(await a.current()).toMatchObject({ none: "large" });
  board.copy({ image: Buffer.alloc(20 * 1024 ** 2 + 1) });
  expect(await a.current()).toMatchObject({ none: "large" });
  await a.close();
  const b = auto();
  board.body = { text: "早就在" };
  expect(Object.keys(await b.current()).sort()).toEqual(["stamp", "text"]);
});

it("后台重启以后，同一份还是同一个编号", async () => {
  const a = auto();
  board.copy({ text: "x" });
  const { stamp } = await a.current();
  await a.close();
  expect((await auto().current()).stamp).toBe(stamp);
});

it("手机放进来时，电脑没给过的那份进中转站；给过的、对方放的、内容一样的不进", async () => {
  const a = auto();
  peer = { state: "back", kind: "phone" };
  board.copy({ text: "没给过" });
  peer = { state: "front", kind: "phone" };
  await a.put({ text: "一" });
  expect(kept).toEqual(["没给过"]);
  await a.put({ text: "二" });
  board.copy({ text: "推过" });
  await vi.waitFor(() => expect(out).toHaveLength(1));
  await a.put({ text: "三" });
  expect(kept).toHaveLength(1);
  // 刚问过就放自己的：两边都有新的，设备选了它那份
  peer = { state: "back", kind: "phone" };
  board.copy({ image: png });
  peer = { state: "front", kind: "phone" };
  await a.current();
  await a.put({ text: "四" });
  expect(kept[1]).toBe(png.toString("hex"));
  // 问过很久了，早用上了
  peer = { state: "back", kind: "phone" };
  board.copy({ text: "用上了" });
  peer = { state: "front", kind: "phone" };
  await a.current();
  now += 60_000;
  await a.current();
  await a.put({ text: "五" });
  expect(kept).toHaveLength(2);
  const count = board.count;
  await a.put({ text: "五" });
  expect(board.count).toBe(count);
});

it("开关存得住，关了不读不写不推；存坏了当成关的", async () => {
  const a = auto();
  expect(await a.state()).toEqual({ on: true, access: "ok" });
  expect(await a.auto(false)).toEqual({ on: false, access: "ok" });
  board.copy({ text: "x" });
  await rest(15);
  expect(await a.current()).toEqual({ stamp: "" });
  await expect(a.put({ text: "y" })).rejects.toThrow("关掉了");
  expect([board.reads, out.length, board.value]).toEqual([0, 0, "x"]);
  await a.close();
  expect(clipOn(home)).toBe(false);
  const b = auto();
  expect((await b.state()).on).toBe(false);
  await b.auto(true);
  expect(clipOn(home)).toBe(true);
  expect(fs.statSync(path.join(home, "clip.json")).mode & 0o777).toBe(0o600);
  fs.writeFileSync(path.join(home, "clip.json"), "{");
  expect(clipOn(home)).toBe(false);
});

it("系统每次都问：后台一次都不去读；人点开关时读一次", async () => {
  board.policy = "ask"; board.body = { text: "x" };
  const a = auto();
  for (let i = 0; i < 5; i++) board.copy({ text: "n" + i });
  await rest(20);
  expect(await a.current()).toMatchObject({ none: "denied" });
  await a.put({ text: "手机" });
  expect(board.prompts).toBe(0);
  board.copy({ text: "z" });
  expect(await a.auto(true)).toEqual({ on: true, access: "ask" });
  expect(board.prompts).toBe(1);
  expect(await a.current()).toMatchObject({ none: "denied" });
});

it("从没问过：头一回用到时问掉这一次；被拦下就不再碰，允许了就照常", async () => {
  board.policy = "default"; board.after = "ask"; board.refuse = true;
  const a = auto();
  expect((await a.state()).access).toBe("unknown");
  board.copy({ text: "1" });
  await vi.waitFor(() => expect(board.prompts).toBe(1));
  for (let i = 0; i < 4; i++) { board.copy({ text: "n" + i }); await rest(5); }
  expect(board.prompts).toBe(1);
  expect((await a.state()).access).toBe("ask");
  await a.close();
  // 这一版系统其实不拦：读过一次还是 default
  fs.rmSync(path.join(home, "clip.json"));
  board = new Fake(); board.policy = "default"; board.body = { text: "ok" };
  const b = auto();
  expect(await b.current()).toMatchObject({ text: "ok" });
  expect((await b.state()).access).toBe("ok");
});

it("access 对得上系统的几种说法", () => {
  expect((["alwaysAllow", "alwaysDeny", "ask", "default", "unknown"] as const).map(p => access(p))).toEqual(["ok", "denied", "ask", "unknown", "ok"]);
  expect([access("default", "ok"), access("default", "no"), access("ask", "ok")]).toEqual(["ok", "ask", "ask"]);
});

it("日志只有方向和长度", async () => {
  const a = auto();
  await a.current();
  board.copy({ text: "绝密内容" });
  await vi.waitFor(() => expect(out).toHaveLength(1));
  await a.put({ text: "也是绝密" });
  expect(logs).toEqual(["clip out 12", "clip in 12"]);
});

it("助手一时没答上来，过一会儿再试；一直不答就停，走开了也不再试", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    let down = 1, gets = 0;
    const a = auto({ invoke: (b, q, signal, fd) => q.op === "get" && (gets++, down-- > 0) ? Promise.reject(new Error("clip")) : board.invoke(b, q, signal, fd) });
    await a.link.ready;
    board.copy({ text: "忙的时候复制的" });
    await vi.advanceTimersByTimeAsync(900);
    expect(out).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(out.map(c => c.text)).toEqual(["忙的时候复制的"]);
    down = 99; gets = 0;
    board.copy({ text: "一直不答" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(gets).toBe(4);
    gets = 0;
    board.copy({ text: "走开了" });
    await vi.advanceTimersByTimeAsync(10);
    expect(gets).toBe(1);
    a.peerChanged(peer = { state: "back", kind: "phone" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(gets).toBe(1);
  } finally { vi.useRealTimers(); }
});

it.each([0, 3])("复制后接入的窗口收不到旧内容，原窗口照收（失败 %i 次）", async failures => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const clips = new FarClips({ home, ...fake(board), invoke: (b, q, s, fd) =>
      q.op === "get" && failures-- > 0 ? Promise.reject(new Error("clip")) : board.invoke(b, q, s, fd) });
    open.push(clips);
    const first = vi.fn(), later = vi.fn(), again = vi.fn();
    clips.join("a", first);
    clips.join("b", again);
    await vi.advanceTimersByTimeAsync(0);
    board.copy({ text: "a" });
    if (failures) await vi.advanceTimersByTimeAsync(3200);
    clips.join("c", later);
    clips.leave("b");
    clips.join("b", again);
    await vi.advanceTimersByTimeAsync(8000);
    const counts = () => [first, later, again].map(fn => fn.mock.calls.length);
    expect(counts()).toEqual([1, 0, 0]);
    board.copy({ text: "b" });
    await vi.advanceTimersByTimeAsync(151);
    expect(counts()).toEqual([2, 1, 1]);
  } finally { vi.useRealTimers(); }
});

it.each([0, 1])("复制后换手机不补推，仍可主动取当前内容（失败 %i 次）", async failures => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const a = auto({ settle: 150, invoke: (b, q, s, fd) =>
      q.op === "get" && failures-- > 0 ? Promise.reject(new Error("clip")) : board.invoke(b, q, s, fd) });
    await a.link.ready;
    board.copy({ text: "a" });
    await vi.advanceTimersByTimeAsync(failures ? 200 : 100);
    clipPeer(home, peer = { state: "front", kind: "phone" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(out.length).toBe(0);
    expect((await a.current()).stamp).toBeTruthy();
    board.copy({ text: "b" });
    await vi.advanceTimersByTimeAsync(151);
    expect(out.length).toBe(1);
  } finally { vi.useRealTimers(); }
});

// ---------- 几台一起 ----------
type Wire = Pick<Fake, "invoke"> & { watch?: Fake["watch"]; board: Board };
/** 一台电脑：后台管连着它的那台设备，外壳管它去连的那台。send 是外壳那头接着谁。 */
function machine(name: string, wire: Wire, settle: number) {
  const m = { hub: undefined as never as ClipAuto, shell: undefined as never as Link, push: (_: Given) => {}, send: undefined as ((f: Fresh) => Promise<void>) | undefined, moves: 0 };
  fs.mkdirSync(path.join(home, name), { recursive: true });
  m.hub = auto({ ...wire, home: path.join(home, name), settle, peer: () => ({ state: "front", kind: "mac" }), deliver: c => { m.moves++; m.push(c); return true; }, rescue: () => {} });
  m.shell = new Link({ ...wire, dir: path.join(home, name, "far"), settle, capture: () => () => {
    return m.shell.read().then(async h => { if ("text" in h && !h.mine && m.send) { m.moves++; await m.send({ text: h.text }); } });
  } });
  m.shell.start();
  open.push(m.shell);
  return m;
}
const fake = (f: Fake): Wire => ({ invoke: f.invoke, watch: f.watch, board: { bin: "", privateName: "x" } });

/** 手机连着这台，这台的窗口连着另一台。 */
async function chain(one: Wire, two: Wire, settle: number) {
  const phone = { value: "" }, pc = machine("pc", one, settle), mac = machine("mac", two, settle);
  pc.push = c => { if (c.text !== undefined) phone.value = c.text; };
  pc.send = async f => { await mac.hub.put(f); };
  mac.push = c => { if (c.text !== undefined) void pc.shell.write({ text: c.text }); };
  await Promise.all([pc.shell.ready, mac.shell.ready, pc.hub.link.ready, mac.hub.link.ready]);
  return { phone, moves: () => pc.moves + mac.moves, copy: async (text: string) => { phone.value = text; await pc.hub.put({ text }); } };
}

it("手机、这台、另一台来回复制 200 次，不倒灌，每次三处都一样", async () => {
  // 压力测试覆盖数百次传递，繁忙机器上每次给同一个手机查询期限。
  const other = new Fake(), r = await chain(fake(board), fake(other), 0);
  for (let i = 0; i < 200; i++) {
    const text = "第 " + i + " 次", before = [board.count, other.count, r.moves()];
    if (i % 3 === 0) board.copy({ text }); else if (i % 3 === 1) other.copy({ text }); else await r.copy(text);
    await vi.waitFor(() => expect([board.value, other.value, r.phone.value]).toEqual([text, text, text]), { interval: 1, timeout: 4500 });
    await rest(3);
    // 每块板各写一次就停，多出来的就是倒灌。
    expect([board.count - before[0]!, other.count - before[1]!]).toEqual([1, 1]);
    expect(r.moves() - before[2]!).toBeLessThanOrEqual(2);
  }
  // 三处一起抢着复制，也停得下来，停下来是一样的
  for (let i = 0; i < 20; i++) { board.copy({ text: "甲" + i }); other.copy({ text: "乙" + i }); await r.copy("丙" + i); }
  // 同一瞬间复制的，谁赢都行，但只能有一个赢家。
  await vi.waitFor(async () => {
    const before = r.moves();
    await rest(40);
    expect(r.moves()).toBe(before);
    expect([other.value, r.phone.value]).toEqual([board.value, board.value]);
  }, { timeout: 5000 });
  const quiet = [board.count, other.count, r.moves()];
  await rest(50);
  expect([board.count, other.count, r.moves()]).toEqual(quiet);
}, 120_000);

it("两台 Mac 互相开着对方的窗口，连成一圈也不会转个不停", async () => {
  const other = new Fake(), a = machine("a", fake(board), 0), b = machine("b", fake(other), 0);
  a.send = async f => { await b.hub.put(f); };
  b.send = async f => { await a.hub.put(f); };
  a.push = c => { if (c.text !== undefined) void b.shell.write({ text: c.text }); };
  b.push = c => { if (c.text !== undefined) void a.shell.write({ text: c.text }); };
  await Promise.all([a.shell.ready, b.shell.ready, a.hub.link.ready, b.hub.link.ready]);
  for (let i = 0; i < 100; i++) {
    const text = "圈 " + i, before = [board.count, other.count];
    (i % 2 ? board : other).copy({ text });
    await vi.waitFor(() => expect([board.value, other.value]).toEqual([text, text]), { interval: 1, timeout: 4500 });
    await rest(8);
    // 去的两条路可能都写到，但停得住。
    expect(board.count - before[0]! + other.count - before[1]!).toBeLessThanOrEqual(3);
  }
  const quiet = [board.count, other.count, a.moves, b.moves];
  await rest(60);
  expect([board.count, other.count, a.moves, b.moves]).toEqual(quiet);
}, 120_000);

it("刚复制、还没盯到的那一份，也不会被盖掉", async () => {
  // 盯梢的一直没说话：靠每次核对编号
  const a = auto({ watch: (_, told) => { told(board.count, "boot"); return () => {}; } });
  board.copy({ text: "旧" });
  expect(await a.current()).toMatchObject({ text: "旧" });
  now += 60_000;
  board.copy({ text: "半秒前复制的" });
  await a.put({ text: "手机" });
  expect(kept).toEqual(["半秒前复制的"]);
});

// ---------- 真的助手，私有剪贴板 ----------
const boards: Board[] = [];
const private_ = (): Board => { const b = { bin, privateName: randomUUID(), every: 20 }; boards.push(b); return b; };
afterEach(async () => { for (const b of boards.splice(0)) await invoke(b, { op: "release" }).catch(() => {}); });

native("真助手：文字、图片逐字节，保密、文件、通用剪贴板、过大的都不给", async () => {
  const b = private_(), a = auto({ board: b, invoke, watch: undefined, settle: 20 });
  expect((await a.state()).access).toBe("ok");
  const text = "中🌊e\u0301\n\r\t\"ab";
  await invoke(b, { op: "text", text });
  await vi.waitFor(() => expect(out).toHaveLength(1), { timeout: 5000 });
  expect(out[0]!.text).toBe(text);
  const file = path.join(home, "p.png");
  fs.writeFileSync(file, png);
  await a.put({ image: file });
  const got = await a.current();
  expect(fs.readFileSync(got.image!.file).equals(png)).toBe(true);
  await rest(150);
  expect(out).toHaveLength(1);
  for (const [type, none] of [["org.nspasteboard.ConcealedType", "secret"], ["org.nspasteboard.TransientType", "secret"], ["org.nspasteboard.AutoGeneratedType", "secret"],
    ["com.agilebits.onepassword", "secret"], ["com.apple.is-remote-clipboard", "other"]] as const) {
    await invoke(b, { op: "marker", type });
    expect(await a.current(), type).toMatchObject({ none });
  }
  await invoke(b, { op: "files", files: [file] });
  expect(await a.current()).toMatchObject({ none: "other" });
  await invoke(b, { op: "text", text: "a".repeat(TEXT_MAX + 1) });
  expect(await a.current()).toMatchObject({ none: "large" });
  fs.writeFileSync(file, "不是图片");
  await expect(a.put({ image: file })).rejects.toThrow("没能放进");
  expect(await a.current()).toMatchObject({ none: "large" }); // 坏图不能把原来的清掉
}, 30_000);

native("真助手：两块私有剪贴板和手机来回 30 次", async () => {
  const one = private_(), two = private_(), r = await chain({ board: one, invoke, watch: undefined }, { board: two, invoke, watch: undefined }, 10);
  const get = async (b: Board) => {
    const output = path.join(home, randomUUID()), { count } = await invoke(b, { op: "get", output, prompt: 0, text: 1e6, image: 1e6 });
    return { count, text: fs.existsSync(output) ? fs.readFileSync(output, "utf8") : "" };
  };
  for (let i = 0; i < 30; i++) {
    const text = "真 " + i;
    if (i % 3 === 0) await invoke(one, { op: "text", text }); else if (i % 3 === 1) await invoke(two, { op: "text", text }); else await r.copy(text);
    await vi.waitFor(async () => expect([(await get(one)).text, (await get(two)).text, r.phone.value]).toEqual([text, text, text]), { timeout: 8000, interval: 30 });
  }
  const before = [(await get(one)).count, (await get(two)).count];
  await rest(400);
  expect([(await get(one)).count, (await get(two)).count]).toEqual(before);
}, 90_000);

native("小图：长边 320 的 JPEG，竖的转正，透明的铺白，坏图不崩也不挡着后面的", async () => {
  const file = path.join(home, "x"), shot = async () => { const fd = fs.openSync(file, "r"); try { return await thumbnail(bin, fd); } finally { fs.closeSync(fd); } };
  fs.writeFileSync(file, png);
  execFileSync("/usr/bin/sips", ["-z", "300", "900", file, "--out", file + ".png"], { stdio: "ignore" });
  fs.copyFileSync(file + ".png", file);
  const jpg = Buffer.from((await shot())!, "base64");
  expect(jpg.readUInt16BE(0)).toBe(0xffd8);
  fs.writeFileSync(file + ".jpg", jpg);
  const info = String(execFileSync("/usr/bin/sips", ["-g", "pixelWidth", "-g", "pixelHeight", file + ".jpg"]));
  expect(info).toMatch(/pixelWidth: 320[\s\S]*pixelHeight: 10[67]/);
  const wide = fs.readFileSync(file + ".png");
  const huge = Buffer.from(png); huge.writeUInt32BE(100_000, 16); huge.writeUInt32BE(100_000, 20); // 声明十亿像素
  const bad = [Buffer.alloc(0), Buffer.from("GIF89a"), wide.subarray(0, 60), huge, Buffer.concat([wide.subarray(0, 40), Buffer.alloc(4000, 255)]), Buffer.from("%PDF-1.4"), Buffer.from("<svg/>")];
  for (const b of bad) { fs.writeFileSync(file, b); expect(await shot()).toBeUndefined(); }
  // 随手改坏的，出不出得来都行，不许崩（崩了 code 不是 0，回话解析不出，也是 undefined，所以直接看退出码）
  for (let i = 0; i < 12; i++) {
    const b = Buffer.from(jpg);
    for (let j = 0; j < 20; j++) b[2 + (i * 7919 + j * 104729) % (b.length - 2)] = (i * 31 + j * 17) & 255;
    fs.writeFileSync(file, b);
    const fd = fs.openSync(file, "r");
    try { expect(() => execFileSync(bin, ["--thumb"], { stdio: ["ignore", "pipe", "ignore", fd] })).not.toThrow(); } finally { fs.closeSync(fd); }
  }
}, 60_000);

// 外壳里连着另一台 Mac 的窗口
function windows(on = board, at = home) {
  const clips = new FarClips({ home: at, board: { bin: "", privateName: "x" }, invoke: on.invoke, watch: on.watch, settle: 0 });
  open.push(clips);
  return clips;
}
const flat = (c: Copied) => "text" in c ? c.text : Buffer.from(c.image).toString("hex");

it("另一台 Mac 的窗口：连着时新复制的给它，它给的写进来不倒回；断了、关了开关都停", async () => {
  const clips = windows(), a: string[] = [], b: string[] = [];
  board.copy({ text: "连上以前的" });
  expect(await clips.write("a", { text: "没连上" })).toBe(false);
  clips.join("a", c => a.push(flat(c)));
  clips.join("b", c => b.push(flat(c)));
  await rest(30);
  expect([a, b]).toEqual([[], []]);
  board.copy({ text: "一" });
  await vi.waitFor(() => expect([a, b]).toEqual([["一"], ["一"]]));
  board.copy({ image: png });
  await vi.waitFor(() => expect(a.at(-1)).toBe(png.toString("hex")));
  for (const fault of ["protected", "unsupported", "large", "denied"] as const) board.copy({ fault });
  expect(await clips.write("a", { text: "从 a 来" })).toBe(true);
  await rest(30);
  expect(board.value).toBe("从 a 来");
  expect([a.length, b.at(-1), b.length]).toEqual([2, "从 a 来", 3]);
  // 同样的再来一次：不写，也不再转
  const count = board.count;
  expect(await clips.write("b", { text: "从 a 来" })).toBe(true);
  expect([board.count, a.length]).toEqual([count, 2]);
  expect(await clips.write("a", { image: new Uint8Array(png) })).toBe(true);
  expect(board.value).toBe(png.toString("hex"));
  fs.writeFileSync(path.join(home, "clip.json"), JSON.stringify({ on: false }));
  const reads = board.reads;
  board.copy({ text: "关着" });
  await rest(30);
  expect(clips.on).toBe(false);
  expect(await clips.write("a", { text: "x" })).toBe(false);
  expect([board.reads, a.length, board.value]).toEqual([reads, 2, "关着"]);
  fs.writeFileSync(path.join(home, "clip.json"), JSON.stringify({ on: true }));
  clips.leave("a"); clips.leave("b");
  board.copy({ text: "都走了" });
  await rest(30);
  expect([board.reads, a.length]).toEqual([reads, 2]);
  await clips.close();
  expect(fs.readdirSync(home).filter(n => n.startsWith("clip-far"))).toEqual([]);
});

it("窗口给的东西逐项认：空的、过大的、多带的都不写", () => {
  for (const bad of [null, "x", [], {}, { text: "" }, { text: 1 }, { text: "x", image: new Uint8Array(1) }, { text: "字".repeat(TEXT_MAX / 3 + 1) },
    { image: "x" }, { image: [1] }, { image: new Uint8Array() }, { image: new Uint8Array(IMAGE_MAX + 1) }, { files: ["/etc/passwd"] }]) expect(copied(bad)).toBeUndefined();
  expect(copied({ text: "x" })).toEqual({ text: "x" });
});

it("三台 Mac 用窗口连成一圈，轮流复制 60 次，都停得下来，最后一样", async () => {
  const boards = [board, new Fake(), new Fake()], homes = boards.map((_, i) => path.join(home, "mac" + i));
  for (const h of homes) fs.mkdirSync(h);
  const macs = boards.map((b, i) => windows(b, homes[i]));
  let sent = 0;
  // 每一对之间一条线，两头都会往对面给。
  for (const [i, j] of [[0, 1], [1, 2], [2, 0]] as const) {
    macs[i]!.join("to" + j, c => { sent++; void macs[j]!.write("to" + i, c); });
    macs[j]!.join("to" + i, c => { sent++; void macs[i]!.write("to" + j, c); });
  }
  for (let n = 0; n < 60; n++) {
    boards[n % 3]!.copy({ text: "第 " + n });
    await vi.waitFor(() => expect(boards.map(b => b.value)).toEqual(Array(3).fill("第 " + n)));
  }
  await rest(100);
  const quiet = sent, counts = boards.map(b => b.count);
  await rest(150);
  expect([sent, boards.map(b => b.count)]).toEqual([quiet, counts]);
  expect(sent).toBeLessThan(60 * 7);
});

it("前台设备才启动监听，离开后清掉防抖和首包等待", async () => {
  const watch = vi.fn(board.watch);
  peer = undefined;
  const a = auto({ watch });
  expect(watch).not.toHaveBeenCalled();
  clipPeer(home, { state: "front", kind: "web" });
  expect(watch).not.toHaveBeenCalled();
  clipPeer(home, peer = { state: "front", kind: "phone" });
  await a.link.ready;
  expect(watch).toHaveBeenCalledTimes(1);
  clipPeer(home, peer = { state: "gone", kind: "phone" });
  board.copy({ text: "x" });
  clipPeer(home, peer = { state: "front", kind: "phone" });
  expect(await a.current()).toMatchObject({ text: "x" });
  expect(await a.current()).not.toHaveProperty("ago");
  expect(watch).toHaveBeenCalledTimes(2);
});

it("同时问十次只查一次，开关和新编号作废缓存", async () => {
  const invoke = vi.fn(board.invoke), a = auto({ invoke });
  board.body = { text: "x" };
  await Promise.all(Array.from({ length: 10 }, () => a.current()));
  expect(invoke).toHaveBeenCalledTimes(1);
  await a.current();
  expect(board.reads).toBe(1);
  expect(invoke.mock.calls.at(-1)?.[1]).toMatchObject({ known: board.count });
  await Promise.all([a.state(), a.state()]);
  await a.state();
  expect(invoke).toHaveBeenCalledTimes(3);
  board.copy({ text: "y" });
  expect(await a.current()).toMatchObject({ text: "y" });
  expect(invoke).toHaveBeenCalledTimes(4);
});

it("权限状态被前一个读写阻塞时，四秒半内保留开关并返回未知", async () => {
  vi.useFakeTimers();
  let finish!: (r: Reply) => void;
  const a = auto({ invoke: (_, q) => q.op === "get" ? new Promise(resolve => { finish = resolve; }) : board.invoke(_, q) });
  try {
    const read = a.link.read();
    const answer = vi.fn();
    const state = a.state().then(answer);
    try {
      await vi.advanceTimersByTimeAsync(4500);
      expect(answer).toHaveBeenCalledWith({ on: true, access: "unknown" });
    } finally {
      finish({ error: "denied" });
      await Promise.all([read, state]);
    }
  } finally { vi.useRealTimers(); }
});

it("助手无应答，手机四秒半内收到明确原因，迟到的内容不交给下台设备", async () => {
  vi.useFakeTimers();
  let finish!: (r: Reply) => void;
  const a = auto({ invoke: () => new Promise(resolve => { finish = resolve; }) });
  try {
    const result = a.current().catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(4500);
    expect(await result).toContain("超时");
    clipPeer(home, { state: "gone", kind: "phone" });
    finish({ error: "denied" });
    await a.close();
    expect(out).toHaveLength(0);
  } finally { vi.useRealTimers(); }
});

native("常驻助手接管只读查询，不再起单次进程", async () => {
  const b = private_(), fallback = vi.fn(invoke);
  await invoke(b, { op: "text", text: "x" });
  const a = auto({ board: b, invoke: fallback, watch: undefined });
  await a.link.ready;
  expect(await a.current()).toMatchObject({ text: "x" });
  expect((await a.state()).access).toBe("ok");
  expect(fallback).not.toHaveBeenCalled();
}, 15000);

it("抢救旧内容期间关掉同步，不再把等待中的写入放到剪贴板", async () => {
  let release!: () => void, rescued!: () => void;
  const entered = new Promise<void>(resolve => { rescued = resolve; });
  const a = auto({ rescue: () => new Promise<void>(resolve => { release = resolve; rescued(); }) });
  board.body = { text: "before" };
  const pending = a.put({ text: "after" });
  await entered;
  const stopped = a.auto(false);
  release();
  await expect(pending).rejects.toThrow("没能放进");
  await stopped;
  expect(board.value).toBe("before");
});
it("写图片不在主线程同步读整张图", async () => {
  const image = path.join(home, "test.png");
  fs.writeFileSync(image, png);
  const a = auto();
  board.body = { text: "old" };
  const read = vi.spyOn(fs, "readFileSync");
  try {
    await a.put({ image });
    expect(read.mock.calls.some(([file]) => file === image)).toBe(false);
    expect(board.value).toBe(png.toString("hex"));
  } finally { read.mockRestore(); }
});

native("即使带着相同编号，也先重新检查保密标记", async () => {
  const b = private_(), output = path.join(home, "private-test");
  const { count } = await invoke(b, { op: "marker", type: "org.nspasteboard.ConcealedType" });
  expect(count).toBeTypeOf("number");
  const r = await invoke(b, { op: "get", output, prompt: 0, known: count, text: TEXT_MAX, image: IMAGE_MAX });
  expect(r.error).toBe("protected");
  expect(fs.existsSync(output)).toBe(false);
});
