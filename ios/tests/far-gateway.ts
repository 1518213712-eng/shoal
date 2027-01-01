// 最小的一台假电脑，专门看断线：真的配对码、真的握手加密、真的对话读法（hub 的 DeskSession），画面是一张固定的图。
// 测试从 /ctl 指挥它：输配对码、断开、关机再开、推屏幕状态、提醒、剪贴板。只听本机随机端口。
// --crisp：报 crisp，收 fit，画面换成 crisp.ts 里那张测试图。
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { Store } from "../../hub/src/pool/store";
import { DeskSession, type DeskOptions } from "../../hub/src/remote/desk";
import { Uploads } from "../../hub/src/remote/desk-files";
import { Transfers } from "../../hub/src/carry/files";
import * as valid from "../../hub/src/remote/validate";
import { commit, half, other, settle } from "../../product/pair";
import type { CallMsg } from "../../product/desk";
import type { Item } from "../../product/contract";
import { Channel, b64, ephemeral, openHello, sealHello, text, unb64, utf8 } from "../../shared/secure";

type Msg = Record<string, any>;
const home = mkdtempSync(path.join(tmpdir(), "shoal-far-")), uploads = new Uploads(home), shot = readFileSync(path.join(import.meta.dirname, "screen.jpg"));
const near = randomBytes(16).toString("hex");
const at = Date.now() - 3600_000;
const line = (i: number): Item => ({ t: i % 4 ? "say" : "me", id: "m" + i, at: at + i * 1000, text: `第 ${i} 条。` + "七天的卡片排好了，日期也对得上。".repeat(1 + i % 3) }) as Item;
const rows: Record<string, Item[]> = { a: Array.from({ length: 60 }, (_, i) => line(i)), b: [line(1)] };
const talk = (id: string, title: string) => ({ id, project: "p", title, boss: "claude", mode: "solo", perm: "ask", touched: at, state: "done", jobs: [], ses: [], rounds: [], marks: [], tokens: {} });
const state = {
  projects: [{ id: "p", name: "天气小站", boss: "claude", memo: [] }, { id: "q", name: "读书笔记", boss: "claude", memo: [] }], asks: [], settings: { lang: "zh", theme: "dark" },
  members: ["claude", "codex"].map(id => ({ id, base: id, kind: "sub", harness: id, name: id === "claude" ? "Claude" : "Codex", state: "ready", models: [{ id: id + "-big", name: "大的", efforts: ["low", "medium", "high"] }, { id: id + "-small", name: "小的", efforts: ["low", "medium"] }] })),
  lanes: [{ id: "small", name: "简单改动", hint: "改一两处", how: "auto", team: [{ who: "claude", effort: "low" }], spare: [] }, { id: "find", name: "调研搜索", hint: "", how: "auto", team: [{ who: "codex" }], spare: [] }],
  talks: [talk("a", "首页改成能看七天的天气"), { ...talk("b", "雨天的图标换成新的"), mode: "split", model: "claude-big", effort: "medium" }],
} as unknown as ReturnType<DeskOptions["state"]>;

const store = new Store(home, () => {});
let history = false;
const pages: string[] = [];
const game = process.argv.includes("--game"), gameInputs: Msg[] = [];
let diagonal = false;
const s = {
  keep: undefined as { id: string; key: string } | undefined, token: b64(randomBytes(16)), down: false, connections: 0, rests: [] as unknown[], eyes: [] as unknown[],
  calls: [] as string[], wrong: [] as string[], dark: false, locked: false, lost: false, pass: "swordfish", stamp: 1, clip: "电脑上刚复制的", copied: at,
  /** 收得慢几毫秒；收了就说不行。给发送和换分工用。 */
  slow: 0, refuse: false, lag: 0, shut: false,
  /** 装成 0.3.4：桌面不带分工，说过的话不带编号，多收到一样不认识的就整句不收。 */
  old: false, sends: [] as Msg[], answers: [] as Msg[], took: new Map<string, string>(),
  tray: [] as { item: Msg; file?: string }[], looks: 0,
};
interface Conn { ws: WebSocket; send(m: unknown): void; image(): void; jpeg(b: Buffer): void }
let phone: Conn | undefined;
const desks = new Set<Parameters<DeskOptions["subscribe"]>[0]>();
const crisp = process.argv.includes("--crisp") ? await (await import("./crisp")).screen(m => phone?.send(m), b => phone?.jpeg(b)) : undefined;
/** 正显示着配对码、等人输的那条连接。 */
let waiting: { code: string; ok(): void } | undefined;
const push = (p: Msg) => phone?.send({ t: "push", p });
const mac = () => push({ t: "mac", ...(s.dark && { dark: true }), ...(s.locked && { locked: true }), ...(s.lost && { picture: "lost" }) });
const clip = () => ({ stamp: "c" + s.stamp, ago: Date.now() - s.copied, text: s.clip });

function connection(ws: WebSocket) {
  s.connections++;
  if (s.down) return ws.terminate();
  let ch: Channel | undefined, psk: Uint8Array | undefined, mine: ReturnType<typeof half> | undefined, said = "", confirmed = false, closed = false, device = false, body: Msg = {}, shots: NodeJS.Timeout | undefined;
  const files = new Transfers(), raw = (m: unknown) => ws.send(JSON.stringify(m));
  const send = (m: unknown) => { if (!closed && ch && ws.readyState === WebSocket.OPEN) ws.send(ch.seal(0, utf8(JSON.stringify(m, (k, v) => s.old && (k === "lanes" || k === "sid") ? undefined : v)))); };
  let fire: Parameters<DeskOptions["subscribe"]>[0] | undefined;
  const desk = new DeskSession({
    async tail(id, options) {
      if (history && id === "b") {
        const page = await store.tail(id, options);
        pages.push(page.items[0]!.id);
        fire?.({ t: "add", thread: id, id: "m122", from: pages.length, text: "流" });
        return page;
      }
      const list = rows[id] ?? [];
      const end = options.before ? list.findIndex(row => row.id === options.before) : list.length;
      const start = Math.max(0, end - (options.limit ?? end));
      return { items: list.slice(start, end), more: start > 0 };
    },
    state: () => state, thread: id => rows[id] ?? [], root: () => home, home, owner: "test", uploads,
    calls: {
      "talk.send": async (a: Msg) => {
        if (s.slow) await new Promise(ok => setTimeout(ok, s.slow));
        if (s.refuse) throw new Error("没收下");
        s.sends.push({ sid: a.sid, text: a.text, talk: a.talk, project: a.project, mode: a.mode, files: a.files?.length ?? 0 });
        const old = a.sid && s.took.get(a.sid);
        if (old) return { talk: old };
        const id = a.talk ?? "n" + s.took.size, item = { t: "me", id: "s" + s.took.size, at: Date.now(), text: a.text } as Item;
        let k = state.talks.find(k => k.id === id)!;
        if (!k) state.talks.push(k = { ...talk(id, a.text), project: a.project, mode: a.mode } as unknown as typeof k);
        k.mode = a.mode; k.touched = Date.now();
        (rows[id] ??= []).push(item);
        s.took.set(a.sid, id);
        fire?.({ t: "talk", talk: k }); fire?.({ t: "item", thread: id, item });
        return { talk: id };
      },
      "talk.set": (a: Msg) => {
        const k = state.talks.find(k => k.id === a.id)!;
        if (a.gone === null) delete k.gone; else if (a.gone) k.gone = a.gone;
        fire?.({ t: "talk", talk: k });
        return {};
      },
      "talk.plan": async (a: Msg) => {
        if (s.slow) await new Promise(ok => setTimeout(ok, s.slow));
        if (s.refuse) throw new Error("没存上");
        const k = state.talks.find(k => k.id === a.talk)!;
        if (a.mode) k.mode = a.mode;
        if (a.lanes === null) delete k.lanes; else if (a.lanes) k.lanes = a.lanes;
        fire?.({ t: "talk", talk: k });
        return {};
      },
    } as unknown as DeskOptions["calls"],
    mac: { name: "测试的 Mac", os: "mac", app: "test" }, log: (...a: unknown[]) => { if (process.env.SHOAL_LOG) console.error(...a); }, now: Date.now, subscribe(fn) { fire = fn; desks.add(fn); return () => { desks.delete(fn); fire = undefined; }; }, push: p => send(p),
  });
  const me: Conn = { ws, send, jpeg(b) { if (ch && ws.readyState === WebSocket.OPEN) ws.send(ch.seal(1, new Uint8Array(b))); }, image() {
    clearInterval(shots);
    if (crisp) return crisp.relay();
    if (s.dark || s.locked || s.lost) return;
    send({ t: "look", display: "1", w: 960, h: 600, link: "relay", epoch: 1, local: true });
    const one = () => { if (ch && ws.readyState === WebSocket.OPEN) ws.send(ch.seal(1, shot)); };
    one(); shots = setInterval(one, 2000);
  } };
  ws.on("close", () => { closed = true; clearInterval(shots); files.close(); void desk.close(); if (phone === me) { phone = undefined; crisp?.stop(); } if (waiting?.ok === match) waiting = undefined; });
  const match = () => { raw({ pair: 1, ok: true }); };
  ws.on("message", async (data, binary) => {
    if (closed) return;
    const bytes = new Uint8Array(data as Buffer);
    if (!ch) {
      const f = JSON.parse(text(bytes)) as Msg;
      if (f.pair === 1 && f.c) { said = f.c; mine = half(); return raw({ pair: 1, e: b64(mine.e.publicKey), n: b64(mine.n) }); }
      if (f.pair === 1) {
        const their = other(f);
        if (!their || !mine || commit(their.e, their.n) !== said) return ws.terminate();
        const got = settle("mac", mine, their);
        psk = got.key; waiting = { code: got.code, ok: match };
        return;
      }
      device = typeof f.d === "string";
      const key = device ? (f.d === s.keep?.id ? unb64(s.keep!.key) : undefined) : psk;
      if (!key) { raw({ no: "forgotten" }); return ws.close(); }
      const got = openHello<Msg>(key, "phone", f as never);
      if (!got || !valid.hello(got.body)) { s.wrong.push("hello"); return ws.terminate(); }
      body = got.body;
      const e = ephemeral();
      raw(sealHello(key, "mac", e, {}));
      ch = new Channel("mac", key, e, got.key);
      return;
    }
    const f = binary && ch.open(bytes);
    if (!f || f.kind !== 0) { s.wrong.push("解不开的帧"); return ws.terminate(); }
    const m = JSON.parse(text(f.body)) as Msg;
    if (!valid.phone(m as unknown)) s.wrong.push("不认识的消息 " + m.t);
    if (!confirmed) {
      confirmed = true;
      const old = phone; phone = me; old?.ws.terminate();
      const fresh = !device && !body.token;
      if (fresh) s.keep = { id: b64(randomBytes(8)), key: b64(randomBytes(32)) };
      send({ t: "ok", ...(game && { press: true }), token: s.token, mac: "测试的 Mac", lang: "zh", water: "abyss", display: "1", displays: [{ id: "1", name: "内建", ...(crisp ? { w: 1512, h: 982 } : { w: 960, h: 600 }) }], ice: [], near,
        can: ["desk", "files", "point", "power", "unlock", "tray", "notify", ...(crisp ? ["crisp"] : [])], ...(fresh && { keep: s.keep }) });
      mac();
    }
    if (game && m.t === "input") {
      gameInputs.push(m.e);
      if (m.e.k === "press" && m.e.code === "KeyD" && m.e.down && !diagonal && process.env.SHOAL_SHOTS) {
        diagonal = true;
        execFileSync("xcrun", ["simctl", "io", process.env.SHOAL_SIM!, "screenshot", "--type=png", path.join(process.env.SHOAL_SHOTS, "W+D.png")], { stdio: "ignore" });
      }
      return;
    }
    if (m.t === "ping") return send({ t: "pong", at: m.at });
    if (crisp) {
      if (m.t === "fit") return crisp.fit(m);
      if (m.t === "rtc") return crisp.rtc(m);
      if (m.t === "ack") { crisp.s.acked = m.n; return; }
      if (m.t === "input") { crisp.s.inputs.push({ via: "ws", ...m.e }); return; }
      if (m.t === "look") { if (m.quality) crisp.s.quality = m.quality; s.looks++; return crisp.start(); }
      if (m.t === "rest" || m.t === "eyes" && !m.on) crisp.stop();
      if (m.t === "eyes" && m.on) crisp.start();
    }
    if (m.t === "rest") { s.rests.push(m.tell ?? false); clearInterval(shots); return; }
    if (m.t === "eyes") { s.eyes.push(m.on); if (!m.on) clearInterval(shots); return; }
    if (m.t === "look") { s.looks++; return; }
    if (m.t === "answer") { s.answers.push(m); return send({ t: "asks", list: [] }); }
    if (m.t === "relay") return me.image();
    if (m.t !== "call") return;
    s.calls.push(m.do);
    const reply = (v: unknown) => send({ t: "back", n: m.n, ok: true, data: v }), fail = (error: string) => send({ t: "back", n: m.n, ok: false, error });
    const a = m.arg as Msg, row = s.tray.find(x => x.item.id === a.id);
    switch (m.do) {
      case "power.state": return reply({ laptop: true, ac: true, battery: { left: 86, charging: true }, up: at, vault: true, awake: true, allowed: true, nets: [], dark: s.dark, locked: s.locked });
      case "power.awake": return reply({});
      case "power.do":
        if (a.do === "light") s.dark = false; if (a.do === "dark") s.dark = true; if (a.do === "lock") s.locked = true;
        reply({}); mac(); return s.dark || s.locked ? undefined : me.image();
      case "power.unlock":
        if (a.pass !== s.pass) return fail("密码不对");
        s.dark = s.locked = false; reply({}); mac(); return me.image();
      case "tray.list": return reply({ items: s.tray.map(x => x.item) });
      case "tray.add": {
        const words = a.text as string | undefined, id = "t" + randomBytes(4).toString("hex");
        const name = words?.split("\n")[0]!.slice(0, 80) ?? path.basename(a.path).replace(/^[0-9a-f-]+-/, "");
        const item = { id, kind: words !== undefined ? "text" : /\.(png|jpe?g|heic)$/i.test(name) ? "image" : "file", name, ...(words !== undefined && { text: words }), size: words !== undefined ? Buffer.byteLength(words) : statSync(a.path).size, at: Date.now(), from: { id: s.keep?.id, name: "iPhone", kind: "phone" } };
        s.tray.unshift({ item, file: a.path }); push({ t: "tray", item }); return reply({ id });
      }
      case "tray.thumb": return reply(row?.item.kind === "image" ? { image: shot.toString("base64") } : {});
      case "tray.text": return reply({ text: row?.item.text ?? "" });
      case "tray.take": return row?.file ? reply(await files.add(row.file, { name: row.item.name })) : fail("文件已经不在了");
      case "tray.drop": s.tray = s.tray.filter(x => x !== row); push({ t: "tray-gone", id: a.id }); return reply({});
      case "file.get": return reply(await files.get({ ref: a.ref, from: a.from }));
      case "clip.now": return reply(clip());
      case "clip.put": s.clip = a.text ?? "图片"; s.copied = Date.now(); return reply({ stamp: "c" + ++s.stamp });
      case "notify.state": return reply({ key: "", on: ["ask", "done", "cut"], way: "app" });
      case "notify.app": case "notify.set": case "notify.test": case "notify.off": return reply({});
    }
    if (m.do === "desk.thread" && s.shut) return fail("操作失败，请重试");
    if (s.old && (m.do === "talk.send" || m.do === "talk.plan") && ("lanes" in a || m.do === "talk.plan" && "mode" in a)) { s.wrong.push("老电脑不认识 " + m.do); return fail("这条消息的格式不对"); }
    // 网关只收编号往上走的，所以先交给它，晚的只是回话。
    const back = await desk.call(m as CallMsg);
    // 测试看完了就提前放行，不用掐表。
    if (m.do === "desk.thread") for (const end = Date.now() + s.lag; s.lag && Date.now() < end;) await new Promise(ok => setTimeout(ok, 50));
    send(back);
  });
}

const server = http.createServer((req, res) => {
  const q = new URL(req.url!, "http://x").searchParams, on = (k: string) => q.get(k) === "1";
  let out: unknown = { ok: true };
  switch (q.get("do")) {
    case "code": if (waiting && waiting.code === q.get("v")) { const w = waiting; waiting = undefined; w.ok(); } else out = { ok: false }; break;
    case "drop": phone?.ws.terminate(); break;
    case "down": s.down = true; phone?.ws.terminate(); break;
    case "up": s.down = false; break;
    // 测试程序在后台写不了系统剪贴板，从模拟器外面放
    case "pb": execFileSync("xcrun", ["simctl", "pbcopy", process.env.SHOAL_SIM!], { input: q.get("text")! }); break;
    // 每条测试从头来：配过的、放过的都不算
    case "history": {
      pages.length = 0; history = true;
      writeFileSync(path.join(home, "threads/b.json"), JSON.stringify(Array.from({ length: 123 }, (_, i) =>
        ({ t: "say", id: "m" + i, at: at + i * 1000, text: i === 122 ? "始" : "编号 " + i, live: i === 122 }))));
      break;
    }
    case "new": gameInputs.length = 0; history = false; phone?.ws.terminate(); Object.assign(s, { keep: undefined, down: false, dark: false, locked: false, lost: false, tray: [], calls: [], wrong: [], rests: [], eyes: [], looks: 0, slow: 0, refuse: false, lag: 0, shut: false, sends: [], answers: [] }); if (crisp) Object.assign(crisp.s, { block: on("block"), px: 1206, quality: "auto", link: "", fits: [], relays: 0, starts: 0, inputs: [], sent: 0, acked: 0, big: 0 }); break;
    // 从模拟器外面拍，一个像素不差。没给放哪儿就不拍
    case "shot": if (process.env.SHOAL_SHOTS) execFileSync("xcrun", ["simctl", "io", process.env.SHOAL_SIM!, "screenshot", "--type=png", path.join(process.env.SHOAL_SHOTS, q.get("name") + ".png")], { stdio: "ignore" }); break;
    case "block": crisp!.s.block = on("on"); break;
    case "big": void crisp!.big(Number(q.get("n"))); break;
    case "forget": s.keep = undefined; phone?.ws.terminate(); break;
    case "close": phone?.send({ t: "no", why: "closed" }); phone?.ws.close(); break;
    case "mac": s.dark = on("dark"); s.locked = on("locked"); s.lost = on("lost"); mac(); if (!s.dark && !s.locked && !s.lost) phone?.image(); break;
    case "note": push({ t: "note", id: q.get("id") ?? randomBytes(6).toString("hex"), kind: q.get("kind") ?? "done", title: q.get("title") ?? "做完了", body: q.get("body") ?? "", ...(q.get("talk") && { talk: q.get("talk") }) }); break;
    // 收得慢、收了不认、翻开对话慢或者翻不开
    // 配对之前就要说好，所以 new 不清它
    case "old": s.old = on("on"); break;
    case "pace": s.slow = Number(q.get("slow") ?? 0); s.refuse = on("refuse"); s.lag = Number(q.get("lag") ?? 0); s.shut = on("shut"); break;
    case "state": { const k = state.talks.find(k => k.id === q.get("talk"))!; k.state = q.get("is") as typeof k.state; k.rounds = [{ from: Date.now() - 65_000 }] as typeof k.rounds; desks.forEach(f => f({ t: "talk", talk: k })); break; }
    case "ask": phone?.send({ t: "asks", list: q.get("id") ? [{ id: q.get("id"), who: "Codex", title: "请求运行此命令", detail: "npm install date-fns", talk: "a", project: "天气小站" }] : [] }); break;
    case "say": rows.a!.push({ ...line(rows.a!.length), text: q.get("text") } as Item); break;
    case "copy": s.clip = q.get("text")!; s.stamp++; s.copied = Date.now(); push({ t: "clip", clip: clip() }); break;
    case "tray": {
      const id = "t" + randomBytes(4).toString("hex"), name = q.get("name")!, file = path.join(home, id);
      writeFileSync(file, /\.jpg$/.test(name) ? shot : randomBytes(Number(q.get("size") ?? 2000)));
      const item = { id, kind: /\.jpg$/.test(name) ? "image" : "file", name, size: statSync(file).size, at: Date.now(), from: { id: "mac", name: "测试的 Mac", kind: "mac" } };
      s.tray.unshift({ item, file }); push({ t: "tray", item }); break;
    }
    default: out = { pages, ...(game && { inputs: gameInputs }), connections: s.connections, online: !!phone, code: !!waiting, rests: s.rests, eyes: s.eyes, sends: s.sends, answers: s.answers, modes: Object.fromEntries(state.talks.map(k => [k.id, k.mode])), calls: s.calls, wrong: s.wrong, clip: s.clip, dark: s.dark, locked: s.locked, tray: s.tray.map(x => x.item), looks: s.looks, ...crisp?.s };
  }
  res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(out));
});
new WebSocketServer({ server, path: "/p", maxPayload: 1 << 20 }).on("connection", connection);
server.listen(0, "127.0.0.1", () => console.log("http://127.0.0.1:" + (server.address() as { port: number }).port));
const quit = async () => { await crisp?.quit(); uploads.close(); rmSync(home, { recursive: true, force: true }); process.exit(0); };
process.stdin.resume().on("end", quit);
process.on("SIGTERM", quit);
