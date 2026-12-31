import { expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { gateway } from "./gateway";
import { Remote, type Who } from "./remote";
import type { DeskSession } from "./desk";
import { register } from "./near";
import { once } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import WebSocket, { WebSocketServer } from "ws";
import { b64, Channel, ephemeral, openHello, sealHello, text, unb64, utf8 } from "../../../shared/secure";
import { FRAME } from "../../../shared/remote";
import { KEY_HEADER, type Member } from "../../../product/contract";
import { OPEN, FRAME_MAX, type BackMsg, type RemoteCalls } from "../../../product/desk";
import type { ToPhone, ToCapture } from "../../../product/phone";
import { commit, half as newHalf, settle, type PairDown } from "../../../product/pair";
import type { RunOpts, RunEnd } from "../engine/types";
import type { Accounts } from "../accounts/accounts";
import { CHUNK } from "../carry/files";
import type { serve as Serve } from "../server";
import { phone } from "./validate";

function keys(file: string, name: string) {
  const source = fs.readFileSync(file, "utf8").split("export interface " + name + " ")[1].split("\n}")[0];
  return [...source.matchAll(/^  "([^"]+)":/gm)].map(m => m[1]);
}
it("逐个核对所有本机调用和远程调用的白名单", async () => {
  const { methods } = await import("./desk");
  const all = new Set([...keys("shared/contract.ts", "Calls"), ...keys("product/contract.ts", "Calls"), ...keys("product/tray.ts", "TrayLocal")]);
  const allowed = new Set<string>([...OPEN, ...keys("product/desk.ts", "DeskCalls"),
    ...["CarryCalls", "NotifyCalls"].flatMap(name => keys("product/extras.ts", name)), ...["TrayCalls", "ClipCalls"].flatMap(name => keys("product/tray.ts", name))]);
  expect(all.size).toBeGreaterThan(50);
  for (const name of all) expect(methods.has(name), name).toBe(allowed.has(name));
  expect(methods).toEqual(allowed);
  for (const arg of [null, [], "x"]) expect(phone({ t: "call", do: "desk.open", n: 1, arg })).toBe(false);
  expect(phone({ t: "call", do: "desk.open", n: 1, arg: {}, extra: true })).toBe(false);
});

const until = (ok: () => boolean) => vi.waitFor(() => expect(ok()).toBe(true), { timeout: 10000, interval: 10 });
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const origin = "https://wire.example.com";
async function connect(base: string, device: { id?: string; key: string }, sockets: WebSocket[], client: "web-0.1" | "ios-0.1" | "desk" = "desk", from = origin, kind?: "app" | "mac", hidden = false, token?: string, onto?: WebSocket) {
  const ws = onto ?? new WebSocket(base + "/p", { origin: from, headers: { Host: new URL(from).host } });
  if (!onto) sockets.push(ws);
  const mine = ephemeral(), psk = unb64(device.key)!;
  let channel: Channel, n = 0;
  const messages: ToPhone[] = [];
  const replies = new Map<number, (b: BackMsg) => void>();
  const send = (m: object) => ws.send(channel.seal(FRAME.json, utf8(JSON.stringify(m))));
  ws.on("message", (data: Buffer, binary) => {
    if (!binary) {
      const opened = openHello(psk, "mac", JSON.parse(data.toString()))!;
      channel = new Channel("phone", psk, mine, opened.key);
      return send({ t: "ping", at: Date.now(), point: client === "desk" || undefined });
    }
    const m: ToPhone = JSON.parse(text(channel.open(data)!.body));
    if (m.t === "ok" && hidden) send({ t: "eyes", on: false });
    if (m.t === "back") { replies.get(m.n)?.(m); replies.delete(m.n); }
    else messages.push(m);
  });
  if (!onto) await once(ws, "open");
  ws.send(JSON.stringify({ ...sealHello(psk, "phone", mine, { kind, token, name: client === "ios-0.1" ? "iPhone" : "Safari" }), d: device.id }));
  await until(() => messages.length > 0);
  const request = (op: string, arg: object) => new Promise<BackMsg>(resolve => {
    replies.set(++n, resolve);
    send({ t: "call", n, do: op, arg });
  });
  async function call<K extends keyof RemoteCalls>(op: K, a: RemoteCalls[K][0]): Promise<RemoteCalls[K][1]> {
    const b = await request(op, a);
    if (!b.ok) throw new Error(op + " " + b.error);
    return b.data as RemoteCalls[K][1];
  }
  return { messages, send, call, request, ws };
}

const PASS = "wire-login-password";
/** 假的输入助手。屏幕的样子放在 screen 这个文件里，改了它就会报；有 stuck 就什么都办不成，有 broken 就起不来。 */
const helperScript = (dir: string) => `#!${process.execPath}
const fs=require("fs"), d=${JSON.stringify(dir)}+"/";
if(fs.existsSync(d+"broken")) { fs.appendFileSync(d+"falls","x"); process.exit(1); }
const out=v=>process.stdout.write(JSON.stringify(v)+"\\n"), now=()=>JSON.parse(fs.readFileSync(d+"screen","utf8"));
const set=s=>{ fs.writeFileSync(d+"own.tmp",JSON.stringify({...now(),...s})); fs.renameSync(d+"own.tmp",d+"screen"); };
let last=""; const tell=()=>{ const s=fs.readFileSync(d+"screen","utf8"); if(s!==last) { last=s; out({k:"mac",...JSON.parse(s)}); } };
fs.writeFileSync(d+"pid",String(process.pid));
tell(); setInterval(tell,10);
require("readline").createInterface({input:process.stdin}).on("line",l=>{
  const m=JSON.parse(l); fs.appendFileSync(d+"lines",m.k+"\\n");
  if(m.k==="text") fs.appendFileSync(d+"typed","1");
  if(m.k==="raw"||m.k==="release") fs.appendFileSync(d+"keyboard",l+"\\n");
  if(["display","fit","pace"].includes(m.k)) fs.appendFileSync(d+"frames",l+"\\n");
  if(m.k==="status") out({k:"status",input:true,screen:true,keys:true});
  if(m.k==="light") { if(fs.existsSync(d+"stuck")) return out({k:"lit",ok:false}); set({dark:false}); tell(); out({k:"lit",ok:true}); }
  if(m.k==="lock") { if(fs.existsSync(d+"stuck")) return out({k:"locked",ok:false}); set({locked:true}); tell(); out({k:"locked",ok:true}); }
  if(m.k==="unlock") { const ok=m.pass===${JSON.stringify(PASS)}; if(ok) set({dark:false,locked:false}); tell(); out({k:"unlocked",ok,...(ok?{}:{why:"wrong"})}); }
}).on("close",()=>process.exit(0));
`;
/** 手机没有钥匙时走的那几步，停在显示码。 */
async function codeOn(base: string, sockets: WebSocket[]) {
  const ws = new WebSocket(base + "/p", { origin, headers: { Host: new URL(origin).host } }), me = newHalf(), got: PairDown[] = [];
  sockets.push(ws);
  const listen = (d: Buffer) => { got.push(JSON.parse(d.toString())); };
  ws.on("message", listen);
  await once(ws, "open");
  ws.send(JSON.stringify({ pair: 1, c: commit(me.e.publicKey, me.n) }));
  await until(() => got.length === 1);
  ws.send(JSON.stringify({ pair: 1, e: b64(me.e.publicKey), n: b64(me.n) }));
  const mac = got[0] as { e: string; n: string }, { code, key } = settle("phone", me, { e: unb64(mac.e)!, n: unb64(mac.n)! });
  return { ws, code, key: b64(key), typed: async () => { await until(() => got.length === 2); expect(got[1]).toEqual({ pair: 1, ok: true }); ws.off("message", listen); } };
}

it("真实后台和加密网关，假外壳、引擎、电源、剪贴板与两台已配对设备", async () => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), "wire-")), sockets: WebSocket[] = [], logs: string[] = [];
  vi.stubEnv("SHARK_HOME", dir);
  vi.stubEnv("HOME", dir);
  let hub: Awaited<ReturnType<typeof Serve>> | undefined;
  // 用到时才载入：这份里别的测试不靠整个后台
  const { serve } = await import("../server");
  try {
    const key = b64(randomBytes(32));
    const devices = ["aaaaaaaaaaaa", "bbbbbbbbbbbb"].map(id => ({ name: id, id, added: 1, key: b64(randomBytes(32)) }));
    fs.writeFileSync(join(dir, "remote.json"), JSON.stringify({ devices, always: true, fixed: {
      tunnel: "11111111-2222-3333-4444-555555555555", cred: join(dir, "fake"), host: new URL(origin).host,
    } }));
    const file = (name: string, body: string) => {
      const f = join(dir, name);
      fs.mkdirSync(join(f, ".."), { recursive: true });
      fs.writeFileSync(f, body, { mode: 0o700 });
      return f;
    };
    const cf = file("cf", '#!/bin/sh\necho "$9" > "$SHARK_HOME/base"\necho "Registered tunnel connection" >&2\nexec sleep 120\n');
    file("phone/dist/sw.js", "void 0");
    fs.writeFileSync(join(dir, "screen"), '{"dark":false,"locked":false}');
    file("native/input/dist/sp-input", helperScript(dir));
    file("native/clip/dist/sp-clip", "#!/bin/sh\nexit 1\n");
    const member: Member = { id: "claude", base: "claude", harness: "claude", name: "C", kind: "sub", state: "ready", models: [{ id: "m", name: "M" }] };
    const accounts = {
      check: async () => {}, stop() {}, left: () => null, members: () => [member], vendors: () => [],
      setups: () => [], town: () => [], webSites: () => [], spent() {},
      launch: async () => ({ id: member.id, harness: "claude", bin: "/bin/false", env: {}, close() {} }),
    } as unknown as Accounts;
    const runs: { o: RunOpts; finish: (e: RunEnd) => void }[] = [];
    let allow = 0;
    const env = { HOME: dir, SHARK_HOME: dir, SHARK_LANG: "zh", SHARK_DESKTOP_AUTO: "0" };
    hub = await serve({ dir, root: dir, key, port: 0, env, log: s => logs.push(s), fake: {
      clip: { invoke: async () => ({ status: "alwaysAllow" as const }), watch: () => () => {} }, accounts: () => accounts, command: async () => "", tunnel: { network: async () => undefined, cloudflared: () => cf, reach: async () => true },
      start(o) {
        let finish!: (e: RunEnd) => void;
        const done = new Promise<RunEnd>(resolve => { finish = resolve; });
        runs.push({ o, finish });
        return { done, say: () => false, stop: () => finish({ ok: false, stopped: true, why: "you" }) };
      },
      power: {
        timer: () => false, send: async () => {}, hold: () => () => {},
        run: async (bin, args) => {
          if (args.includes("displaysleepnow")) fs.writeFileSync(join(dir, "screen"), '{"dark":true,"locked":true}');
          if (args.join().includes("shut down")) throw Error();
          if (args.includes("batt")) return "Now drawing from 'AC Power'\n-InternalBattery-0 88%; charging";
          if (args.includes("kern.boottime")) return "sec = 123";
          if (bin.endsWith("/fdesetup")) return "FileVault is On.";
          if (bin.endsWith("/osascript") && args[1].includes("version")) allow++;
          return "";
        },
      },
    } });
    await hub.shell({ t: "power", ac: true, locked: false, why: "start" });
    await hub.carryOn();
    const root = join(dir, "project");
    file("project/note.txt", "wire-private-text");
    const project = hub.pool.addProject({ path: root, name: "Test", boss: member.id }).id;
    const args = { project, mode: "solo", boss: member.id, effort: "medium", model: "m", perm: "ask", text: "wire-private-text" } as const;
    const { talk } = hub.pool.send({ ...args, to: "new" });
    await until(() => !!runs.length);
    runs[0].finish({ ok: true });
    await until(() => hub!.pool.store.talks.get(talk)!.talk.state === "done");
    for (let i = 0; i < 45; i++) hub.pool.store.item(talk, { id: "i-" + i, at: Date.now(), t: "me", text: "x" });
    const eye = new WebSocket("ws://127.0.0.1:" + hub.port + "/capture", ["shark", "key." + key]);
    sockets.push(eye);
    const frames: Extract<ToCapture, { t: "start" }>[] = [];
    let stops = 0, startAt = 0;
    eye.on("message", d => {
      const m = JSON.parse(d.toString());
      if (m.t === "stop") stops++;
      if (m.t === "start") { startAt = performance.now(); frames.push(m); }
    });
    await once(eye, "open");
    eye.send(JSON.stringify({ t: "ready", displays: [{ id: "1", name: "Test", w: 1200, h: 800 }, { id: "2", name: "Other", w: 800, h: 600 }] }));
    await until(() => fs.existsSync(join(dir, "base")));
    const base = fs.readFileSync(join(dir, "base"), "utf8").trim();
    const sw = await fetch(base + "/sw.js");
    expect(await sw.text()).toBe("void 0");
    expect(sw.headers.get("content-security-policy")).toContain("worker-src 'self'");
    let a = await connect(base, devices[0], sockets, "desk", origin, undefined, true);
    await until(() => stops > 0);
    await new Promise(resolve => setTimeout(resolve, 160));
    expect(frames).toHaveLength(0);
    expect((await connect(base, devices[1], sockets)).messages[0]).toMatchObject({ t: "no", why: "busy" });
    a.send({ t: "eyes", on: true });
    await until(() => frames.length === 1);
    expect(a.messages.find(m => m.t === "ok")?.can).toEqual(expect.arrayContaining(["desk", "tray", "power", "unlock", "wake", "notify", "keys"]));
    const keyboard = () => fs.readFileSync(join(dir, "keyboard"), "utf8").trim().split("\n").map(line => JSON.parse(line));
    const releases = () => keyboard().filter(e => e.k === "release").length;
    const raw = (down: boolean, again?: true) => a.send({ t: "input", e: { k: "raw", code: "KeyA", down, again } });
    await until(() => fs.existsSync(join(dir, "keyboard")) && releases() === 1);
    // 回音丢了，切到中转以后重发同一个编号。用下一个有序的按键作栅栏。
    for (const id of [1, 1, 2, 1, 2]) a.send({ t: "input", id, e: { k: "text", s: "a" } });
    raw(true);
    for (let i = 0; i < 420; i++) raw(true, true);
    raw(false);
    await until(() => keyboard().some(e => e.down === false));
    expect(fs.readFileSync(join(dir, "typed"), "utf8")).toBe("11");
    const repeated = keyboard().filter(e => e.again);
    expect(repeated.length).toBeGreaterThanOrEqual(40);
    expect(repeated.length).toBeLessThan(420);
    for (const display of ["2", "1"]) {
      const before = releases();
      raw(true);
      a.send({ t: "look", display });
      await until(() => releases() > before && frames.at(-1)?.display === display);
    }
    const desk = await a.call("desk.open", { lang: "en" });
    expect(desk.font).toBe("serif");
    expect((await a.call("desk.jobs", { talk })).jobs).toHaveLength(0);
    hub.pool.setSettings({ font: "system" });
    await until(() => a.messages.some(m => m.t === "push" && m.p.t === "desk" && m.p.font === "system"));
    expect(desk.lang).toBe("zh");
    expect(desk.talks.some(k => k.id === talk)).toBe(true);
    const first = await a.call("desk.thread", { id: talk });
    expect(first.more).toBe(true);
    expect((await a.call("desk.thread", { id: talk, before: first.items[0].id })).items.length).toBeGreaterThan(0);
    await a.call("talk.send", { ...args, talk, to: "same" });
    await until(() => !!runs[1]);
    const { on } = runs[1].o;
    on.session("example");
    on.text("wire-private-text");
    on.pause();
    on.step("e", "edit", "note.txt");
    on.stepEnd("e", true, "+line");
    await until(() => a.messages.some(m => m.t === "push" && m.p.t === "item" && m.p.item.t === "say"));
    await a.call("talk.stop", { talk });
    expect((await a.call("desk.file", { talk, path: "note.txt", want: "text" })).text === args.text).toBe(true);
    expect((await a.call("desk.file", { talk, path: "note.txt", want: "diff" })).text).toContain("+line");
    expect((await a.request("desk.file", { talk, path: "../remote.json", want: "text" })).ok).toBe(false);
    for (const op of ["power.clean", "power.allow"]) expect((await a.request(op, {})).ok).toBe(false);
    expect(await a.request("power.do", { do: "off" })).toMatchObject({ ok: false, error: expect.stringMatching(/Allow Shoal/) });
    expect(allow).toBe(0);
    const local = async (op: string, arg: object) => (await fetch("http://127.0.0.1:" + hub!.port + "/api/" + op, { method: "POST", headers: { [KEY_HEADER]: key }, body: JSON.stringify(arg) })).json();
    expect(await local("power.allow", {})).toEqual({ ok: true });
    expect(allow).toBe(1);
    expect((await a.call("power.state", {})).allowed).toBe(true);
    const mac = () => a.messages.flatMap(m => m.t === "push" && m.p.t === "mac" ? [m.p] : []).at(-1);
    await a.call("power.do", { do: "lock" });
    await until(() => mac()?.locked === true);
    // 熄屏、点亮、解锁：从手机一路走到助手，密码错了说得清
    await a.call("power.do", { do: "dark" });
    await until(() => mac()?.dark === true);
    await a.call("power.do", { do: "light" });
    await until(() => mac()?.dark === false);
    expect((await a.request("power.unlock", { pass: PASS + "x" })).ok).toBe(false);
    await a.call("power.unlock", { pass: PASS });
    await until(() => mac()?.locked === false);
    // 一秒最多 20 次调用，前面已经用得差不多
    await sleep(1000);
    const listed = await a.call("desk.files", { talk });
    expect(listed.files).toEqual([{ path: "note.txt" }]);
    for (const entry of listed.files) {
      const arg = { talk, path: entry.path };
      await a.call("desk.file", { ...arg, want: "text" });
      await a.call("file.pick", arg);
    }
    const size = 20 * 1024 * 1024, data = randomBytes(size);
    const put = (from: number) => a.call("desk.put", { id: "photo", name: "sample.bin", size, from,
      data: data.subarray(from, from + CHUNK).toString("base64"), last: from + CHUNK >= size ? true : undefined });
    let path = "", uploadSum = "";
    const half = Math.floor(size / CHUNK / 2) * CHUNK;
    for (let start = 0; start < half; start += CHUNK) await put(start);
    const disconnected = releases();
    raw(true);
    a.ws.close();
    await once(a.ws, "close");
    await until(() => releases() > disconnected);
    const outsider = await connect(base, devices[1], sockets);
    expect(await outsider.call("desk.put.at", { id: "photo" })).toEqual({ at: 0 });
    await outsider.call("desk.put.drop", { id: "photo" });
    outsider.send({ t: "rest" });
    // 卡上的派发人和任务名按 ask 的 job 取，从真后台一路送到手机
    const saved = hub.pool.store.talks.get(talk)!.talk;
    const asked = { project, talk, who: member.id, at: 1, kind: "run", title: "ls" } as const;
    saved.jobs = ["one", "two"].map(id => ({ id, who: member.id, title: "task " + id, ses: "", state: "done", files: [], from: 1 })) as unknown as typeof saved.jobs;
    hub.pool.asks.push({ ...asked, id: "q1", job: "one", by: member.id }, { ...asked, id: "q2" });
    a = await connect(base, devices[0], sockets);
    await until(() => a.messages.some(m => m.t === "asks" && m.list.length === 2));
    const cards = a.messages.flatMap(m => m.t === "asks" ? [m.list] : []).at(-1)!;
    expect(cards[0]).toMatchObject({ who: "C", face: "claude", by: { name: "C", face: "claude" }, task: "task one" });
    expect(cards[1]).toMatchObject({ who: "C", face: "claude" });
    for (const field of ["by", "task"]) expect(cards[1]).not.toHaveProperty(field);
    hub.pool.asks.splice(0);
    saved.jobs = [];
    await a.call("desk.open", { lang: "en" });
    expect(await a.call("desk.put.at", { id: "photo" })).toEqual({ at: half });
    for (let start = half; start < size; start += 4 * CHUNK) {
      const batch = [0, 1, 2, 3].map(n => start + n * CHUNK).filter(n => n < size);
      const final = (await Promise.all(batch.map(put))).at(-1);
      path = final?.path ?? "";
      uploadSum = final?.sum ?? "";
    }
    expect(!!path).toBe(true);
    expect(uploadSum).toBe(hash(data));
    const { id: kept } = await a.call("tray.add", { path });
    await a.call("tray.add", { text: "wire-private-clipboard" });
    const parcel = await a.call("tray.take", { id: kept });
    expect(parcel.size).toBe(size);
    const digest = createHash("sha256");
    let sum: string | undefined;
    for (let start = 0; start < size; start += 4 * CHUNK) {
      const batch = [0, 1, 2, 3].map(n => start + n * CHUNK).filter(n => n < size);
      for (const part of await Promise.all(batch.map(from => a.call("file.get", { ref: parcel.ref, from })))) {
        digest.update(Buffer.from(part.data, "base64"));
        sum = part.sum;
      }
    }
    expect(digest.digest("hex")).toBe(hash(data));
    expect(sum).toBe(hash(data));
    // 同一设备改走另一条连接，原连接没有先发 rest。
    const previous = a, takeover = releases(), shown = frames.length;
    raw(true);
    await until(() => keyboard().at(-1)?.down === true);
    a = await connect(base, devices[0], sockets);
    await until(() => releases() > takeover && previous.messages.some(m => m.t === "no" && m.why === "moved"));
    await a.call("desk.open", { lang: "en" });
    // 新连接 120 毫秒后会自己开一次画面，等它开了再数。
    await until(() => frames.length > shown);
    for (let i = 0; i < 3; i++) {
      const before = stops, n = frames.length, hidden = releases();
      raw(true);
      a.send({ t: "eyes", on: false });
      await until(() => stops > before && releases() > hidden);
      a.send({ t: "ping", at: 55 + i });
      await until(() => a.messages.some(m => m.t === "pong" && m.at === 55 + i));
      expect(frames).toHaveLength(n);
      const sent = performance.now();
      a.send({ t: "eyes", on: true });
      await until(() => frames.length > n);
      expect(startAt - sent).toBeLessThanOrEqual(50);
      console.log("eyes -> start ms", (startAt - sent).toFixed(2));
    }
    expect((await a.request("power.do", { do: "off" })).ok).toBe(false);
    const away = a.messages.flatMap(m => m.t === "push" && m.p.t === "away" ? [!!m.p.undo] : []);
    expect(away).toEqual([false, true]);
    const busy = await connect(base, devices[1], sockets);
    expect(busy.messages[0]).toMatchObject({ t: "no", why: "busy" });
    const background = releases();
    raw(true);
    a.send({ t: "rest" });
    const b = await connect(base, devices[1], sockets);
    await until(() => releases() > background);
    await until(() => a.messages.some(m => m.t === "no" && m.why === "moved"));
    expect((await b.request("file.get", { ref: parcel.ref, from: 0 })).ok).toBe(false);
    // 中转站各台看到的是同一份
    expect((await b.call("tray.list", {})).items.map(x => x.id)).toContain(kept);
    await b.call("desk.open", { lang: "zh" });
    expect((await b.call("notify.state", {})).on).toEqual(["ask", "done", "cut"]);
    expect(await b.request("power.allow", {})).toMatchObject({ ok: false, error: "操作失败，请重试" });
    b.send({ t: "rest" });
    for (const client of ["web-0.1", "ios-0.1"] as const) {
      const legacy = await connect(base, devices[0], sockets, client);
      await until(() => legacy.messages.some(m => m.t === "board"));
      legacy.send({ t: "watch", talk });
      legacy.send({ t: "ping", at: 9 });
      await until(() => legacy.messages.some(m => m.t === "pong" && m.at === 9) && legacy.messages.some(m => m.t === "detail"));
      legacy.send({ t: "rest" });
      const other = await connect(base, devices[1], sockets, client);
      // 没用过 desk.open 的听不懂 moved，悄悄断开
      await until(() => legacy.ws.readyState === WebSocket.CLOSED);
      expect(legacy.messages.some(m => m.t === "no")).toBe(false);
      expect(legacy.messages.some(m => m.t === "back" || m.t === "push" && m.p.t !== "mac")).toBe(false);
      other.send({ t: "rest" });
    }
    // 没有钥匙的手机：显示码，在电脑上输进去，接着就能用对话
    const fresh = await codeOn(base, sockets);
    const names = local("remote.pair", { code: fresh.code });
    await fresh.typed();
    const paired = await connect(base, { key: fresh.key }, sockets, "desk", origin, undefined, true, undefined, fresh.ws);
    const made = paired.messages.find(m => m.t === "ok")!;
    expect(await names).toEqual({ name: "Safari" });
    expect(paired.messages.some(m => m.t === "wait")).toBe(false);
    const sidebar = await paired.call("desk.open", { lang: "zh" });
    expect(sidebar.talks.some(k => k.id === talk)).toBe(true);
    expect(sidebar.quota).toBe(true);
    expect(sidebar.members[0].kind).toBe("sub");
    expect(sidebar.members[0].days).toHaveLength(7);
    expect(await paired.call("member.check", { id: member.id })).toEqual({});
    // 桌面读到一半时经手机网关搜同一条，两个入口不能共享取消标记。
    const store = hub.pool.store, peek = store.peek.bind(store);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const read = vi.spyOn(store, "peek").mockImplementationOnce(async id => { await gate; return peek(id); });
    const desktop = local("talk.find", { q: args.text });
    try {
      await until(() => read.mock.calls.length > 0);
      const phone = await paired.call("talk.find", { q: args.text });
      release();
      expect(phone.hits.some(h => h.talk === talk)).toBe(true);
      expect(await desktop).toEqual(phone);
    } finally { release(); read.mockRestore(); }
    expect((await paired.call("desk.thread", { id: talk })).items.length).toBeGreaterThan(0);
    paired.ws.close();
    const later = await connect(base, made.keep!, sockets);
    expect(later.messages[0]!.t).toBe("ok");
    later.send({ t: "rest" });
    expect([args.text, PASS, fresh.code, fresh.key, "wire-private-clipboard", path, dir, key, ...devices.map(d => d.key)].some(s => logs.join("").includes(s))).toBe(false);
    const last = await connect(base, devices[0], sockets);
    const edge = { t: "call", do: "desk.open", n: 1, arg: { lang: "" } };
    edge.arg.lang = "x".repeat(FRAME_MAX - Buffer.byteLength(JSON.stringify(edge)));
    last.send(edge);
    last.send({ t: "ping", at: 99 });
    await until(() => last.messages.some(m => m.t === "pong" && m.at === 99));
    const tooBig = { t: "call", do: "desk.open", n: 1, arg: { lang: "x".repeat(FRAME_MAX) } };
    last.send(tooBig);
    await once(last.ws, "close");
  } finally {
    sockets.forEach(s => s.terminate());
    await hub?.close();
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 120000);

// ---------- 画面断了，连接不断。真的 WebSocket 客户端，假的助手、采集窗口和隧道 ----------

interface Screen { dark: boolean; locked: boolean }
async function stand(o: { now?: () => number } = {}) {
  let pushDesk: (msg: import("../../../product/desk").PushMsg) => void;
  const dir = fs.mkdtempSync(join(os.tmpdir(), "stay-")), path = (s: string) => join(dir, s);
  const sockets: WebSocket[] = [], logs: string[] = [], helped: string[] = [], who: Who[] = [];
  const read = (s: string) => fs.existsSync(path(s)) ? fs.readFileSync(path(s), "utf8") : "";
  const exe = (s: string, body: string) => { fs.writeFileSync(path(s), body, { mode: 0o700 }); return path(s); };
  const cf = exe("cf", `#!/bin/sh\necho "$9" > "${dir}/base"\necho $$ > "${dir}/tunnel"\necho "Registered tunnel connection" >&2\nexec sleep 120\n`);
  const show = (s: Partial<Screen>) => {
    const next = { ...(JSON.parse(read("screen") || '{"dark":false,"locked":false}') as Screen), ...s };
    fs.writeFileSync(path("screen.tmp"), JSON.stringify(next));
    fs.renameSync(path("screen.tmp"), path("screen"));
  };
  show({});
  const helper = exe("helper", helperScript(dir));
  const devices = ["aaaaaaaaaaaa", "bbbbbbbbbbbb"].map(id => ({ name: id, id, added: 1, key: b64(randomBytes(32)) }));
  fs.writeFileSync(path("remote.json"), JSON.stringify({ devices, always: true, fixed: {
    tunnel: "11111111-2222-3333-4444-555555555555", cred: path("fake"), host: new URL(origin).host,
  } }));
  const r = new Remote({
    dir, home: dir, helper, phoneDir: dir, now: o.now, lang: () => "zh", log: s => logs.push(s), cloudflared: () => cf,
    addresses: () => [], network: async () => undefined, reach: async () => true,
    // 只答两样：平常的调用，和点熄屏
    desk: send => { pushDesk = send; return {
      opened: true, close: async () => {}, local: <T>(fn: () => T) => fn(),
      call: async (m: { n: number; do: string; arg: { do?: string } }) => {
        helped.push(m.do);
        if (m.arg.do === "dark") show({ dark: true });
        return { t: "back", n: m.n, ok: true, data: { did: m.do } };
      },
    } as unknown as DeskSession; },
  });
  r.onPeer(w => who.push(w));
  // 采集窗口：平时一叫就出画面，bad 时每次都说采不到
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(wss, "listening");
  wss.on("connection", ws => r.attachHost(ws));
  const eye = { bad: false, starts: 0, stops: 0, ws: undefined as WebSocket | undefined };
  const screens = [{ id: "1", name: "Test", w: 1200, h: 800 }];
  const watch = async () => {
    const ws = eye.ws = new WebSocket("ws://127.0.0.1:" + (wss.address() as { port: number }).port);
    sockets.push(ws);
    ws.on("message", d => {
      const m: ToCapture = JSON.parse(d.toString());
      if (m.t === "stop") eye.stops++;
      if (m.t !== "start") return;
      eye.starts++;
      ws.send(JSON.stringify(eye.bad ? { t: "failed", why: "stream-failed", epoch: m.epoch } : { t: "look", display: m.display, w: 1200, h: 800, link: "relay", epoch: m.epoch }));
    });
    await once(ws, "open");
    ws.send(JSON.stringify({ t: "ready", displays: screens }));
  };
  r.boot();
  await until(() => r.state().stage === "standby");
  await watch();
  type Phone = Awaited<ReturnType<typeof connect>>;
  return {
    r, dir, eye, watch, show, devices, logs, who, helped, sockets, screens,
    event: () => pushDesk({ t: "push", p: { t: "talk-gone", id: "a" } }),
    base: () => read("base").trim(), pid: (s: "pid" | "tunnel" = "pid") => Number(read(s)), lines: () => read("lines").trim().split("\n"),
    falls: () => read("falls").length, touch: (s: string) => fs.writeFileSync(path(s), ""), rm: (s: string) => fs.rmSync(path(s), { force: true }),
    phone: (i = 0, hidden = false) => connect(read("base").trim(), devices[i]!, sockets, "desk", origin, "app", hidden),
    macs: (p: Phone) => p.messages.flatMap(m => m.t === "push" && m.p.t === "mac" ? [m.p] : []),
    nos: (p: Phone) => p.messages.filter(m => m.t === "no"),
    async close() {
      vi.useRealTimers();
      sockets.forEach(s => s.terminate());
      wss.close();
      await r.shutdown();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    },
  };
}
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

it("按键保护只记结果和数量，手机断开后仍记下助手最后的撤除回话", async () => {
  const s = await stand();
  try {
    fs.writeFileSync(join(s.dir, "helper"), `#!${process.execPath}
const tell = (state, taps) => console.log(JSON.stringify({k:"keyGuard", state, taps, app:"private-app", key:"private-key"}));
tell("failed", 3);
tell("on private-app", 2);
for (const n of [1, 2.5, "2 private-key", null]) tell("on", n);
tell("on", 2);
process.stdin.resume().on("end", () => tell("off", 2));
`);
    const p = await s.phone();
    const lines = () => s.logs.filter(line => line.includes("key guard"));
    await until(() => lines().includes("remote: key guard on taps 2"));
    p.ws.close();
    await until(() => lines().includes("remote: key guard off taps 2"));
    expect(lines()).toEqual(["remote: key guard failed taps 3", "remote: key guard on taps 2", "remote: key guard off taps 2"]);
    expect(s.logs.join("")).not.toMatch(/private-app|private-key/);
  } finally { await s.close(); }
});

it("采集窗口断开、连报五次采不到、助手被杀、屏幕黑了又亮：始终是同一条连接，画面自己回来", async () => {
  const s = await stand();
  try {
    const p = await s.phone(), looks = () => p.messages.filter(m => m.t === "look").length;
    const alive = async () => {
      expect(p.ws.readyState).toBe(WebSocket.OPEN);
      expect(await p.call("talk.stop", { talk: "x" })).toEqual({ did: "talk.stop" });
      expect(s.nos(p)).toEqual([]);
    };
    const back = async (n: number) => {
      await until(() => looks() > n && !s.macs(p).at(-1)?.picture);
      await alive();
    };
    await until(() => looks() === 1 && s.macs(p).length === 1);
    expect(s.macs(p)).toEqual([{ t: "mac", dark: false, locked: false }]);

    let n = looks();
    s.eye.ws!.terminate();
    await until(() => s.macs(p).at(-1)?.picture === "lost");
    await alive();
    await s.watch();
    await back(n);

    n = looks();
    s.eye.bad = true;
    const starts = s.eye.starts;
    for (let i = 0; i < 5; i++) s.eye.ws!.send(JSON.stringify({ t: "failed", why: "stream-ended" }));
    await until(() => s.macs(p).at(-1)?.picture === "lost");
    await alive();
    // 五次连着报只算断了一次，一秒以后才试
    await sleep(500);
    expect(s.eye.starts).toBe(starts);
    await until(() => s.eye.starts === starts + 1);
    s.eye.bad = false;
    await back(n);

    n = looks();
    const old = s.pid();
    process.kill(old, "SIGKILL");
    await until(() => s.pid() !== old);
    await back(n);
    expect(s.r.state().perms.input).toBe(true);

    n = looks();
    const stops = s.eye.stops;
    s.show({ dark: true });
    await until(() => s.macs(p).at(-1)?.dark === true && s.eye.stops > stops);
    expect(s.macs(p).at(-1)).not.toHaveProperty("picture");
    const dark = s.eye.starts;
    s.eye.ws!.send(JSON.stringify({ t: "failed", why: "stream-ended" }));
    s.eye.ws!.send(JSON.stringify({ t: "ready", displays: [] }));
    await sleep(1200);
    expect(s.eye.starts).toBe(dark);
    await alive();
    s.show({ dark: false });
    await back(n);

    // 只看对话的时候不去试
    p.send({ t: "eyes", on: false });
    await alive();
    const quiet = s.eye.starts;
    s.eye.ws!.send(JSON.stringify({ t: "failed", why: "stream-ended" }));
    await sleep(1200);
    expect(s.eye.starts).toBe(quiet);
    expect(s.who.map(w => w.state)).toEqual(["front"]);
  } finally { await s.close(); }
}, 60000);

it("重试隔 1、2、5、10 秒，之后每 15 秒；解锁了立刻再试", async () => {
  const s = await stand();
  try {
    s.show({ locked: true });
    const p = await s.phone();
    await until(() => p.messages.some(m => m.t === "look"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    s.eye.bad = true;
    const tick = () => new Promise(resolve => setImmediate(resolve));
    const settle = async (n: number) => { for (let i = 0; i < 400 && s.eye.starts < n; i++) await tick(); for (let i = 0; i < 60; i++) await tick(); };
    let n = s.eye.starts;
    s.eye.ws!.send(JSON.stringify({ t: "failed", why: "stream-ended" }));
    await settle(n + 1);
    for (const wait of [1000, 2000, 5000, 10000, 15000, 15000]) {
      vi.advanceTimersByTime(wait - 1);
      await settle(n + 1);
      expect(s.eye.starts, String(wait)).toBe(n);
      vi.advanceTimersByTime(1);
      await settle(++n);
      expect(s.eye.starts, String(wait)).toBe(n);
    }
    vi.useRealTimers();
    s.eye.bad = false;
    s.show({ locked: false });
    await until(() => s.eye.starts === n + 1 && !s.macs(p).at(-1)?.picture && s.macs(p).at(-1)?.locked === false);
    expect(s.nos(p)).toEqual([]);
  } finally { await s.close(); }
}, 30000);

it("助手一直起不来：一分钟只试五次，报没有输入权限，连接留着；写满管道也不断", async () => {
  const s = await stand();
  try {
    const p = await s.phone();
    await until(() => p.messages.some(m => m.t === "look"));
    process.kill(s.pid(), "SIGSTOP");
    for (let i = 0; i < 300; i++) p.send({ t: "input", e: { k: "text", s: "x".repeat(2000) } });
    p.send({ t: "ping", at: 5 });
    await until(() => p.messages.some(m => m.t === "pong" && m.at === 5));
    for (let i = 0; i < 20; i++) p.send({ t: "input", e: { k: "move", dx: .1, dy: .1 } });
    p.send({ t: "input", e: { k: "key", key: "Enter" } });
    p.send({ t: "ping", at: 6 });
    await until(() => p.messages.some(m => m.t === "pong" && m.at === 6));
    process.kill(s.pid(), "SIGCONT");
    await until(() => s.lines().includes("key"));
    expect(s.lines().filter(k => k === "text")).toHaveLength(300);
    expect(s.lines()).not.toContain("move");

    s.touch("broken");
    process.kill(s.pid(), "SIGKILL");
    await until(() => p.messages.some(m => m.t === "perms" && !m.input));
    expect(s.falls()).toBe(5);
    expect(await p.call("talk.stop", { talk: "x" })).toEqual({ did: "talk.stop" });
    expect(s.nos(p)).toEqual([]);
    expect(s.r.connected).toBe(true);
  } finally { await s.close(); }
}, 30000);

it("只看对话不点亮；要看画面才点亮；手机上熄了屏就等人来点", async () => {
  const s = await stand();
  try {
    s.show({ dark: true });
    let p = await s.phone(0, true);
    await until(() => s.macs(p).at(-1)?.dark === true);
    await sleep(300);
    expect(s.lines()).not.toContain("light");
    p.send({ t: "eyes", on: true });
    await until(() => s.macs(p).at(-1)?.dark === false && p.messages.some(m => m.t === "look"));
    const lights = () => s.lines().filter(k => k === "light").length;
    expect(lights()).toBe(1);

    await p.call("power.do", { do: "dark" });
    await until(() => s.macs(p).at(-1)?.dark === true);
    // 换个页再回来、刚离开的手指、断线重连，都不算要点亮
    const starts = s.eye.starts;
    p.send({ t: "input", e: { k: "move", dx: .1, dy: .1 } });
    p.send({ t: "eyes", on: false });
    p.send({ t: "eyes", on: true });
    await sleep(200);
    // 黑着也不去采
    p.send({ t: "look", display: "1" });
    await p.call("talk.stop", { talk: "x" });
    expect(s.eye.starts).toBe(starts);
    p.ws.terminate();
    await until(() => s.r.state().stage === "standby");
    p = await s.phone();
    await until(() => s.macs(p).at(-1)?.dark === true);
    await sleep(400);
    expect(lights()).toBe(1);
    // 抬手不算，点一下才亮，这一下不传给电脑
    p.send({ t: "input", e: { k: "up", b: "left" } });
    p.send({ t: "input", e: { k: "click", b: "left" } });
    await until(() => s.macs(p).at(-1)?.dark === false && p.messages.some(m => m.t === "look"));
    expect(lights()).toBe(2);
    expect(s.lines()).not.toContain("click");
    // 点亮过以后，电脑自己熄的屏又会跟着看画面点亮
    s.show({ dark: true });
    await until(() => s.macs(p).at(-1)?.dark === true);
    p.send({ t: "eyes", on: false });
    p.send({ t: "eyes", on: true });
    await until(() => s.macs(p).at(-1)?.dark === false);
    expect(lights()).toBe(3);
  } finally { await s.close(); }
}, 30000);

it("点亮、锁屏、解锁的回话；没人连着时临时起一个助手；密码哪儿都搜不到", async () => {
  const s = await stand();
  try {
    s.show({ dark: true, locked: true });
    expect(await s.r.light()).toBe(true);
    expect(await s.r.unlock("wrong-" + PASS)).toEqual({ ok: false, why: "wrong" });
    expect(await s.r.unlock(PASS)).toEqual({ ok: true });
    await s.r.lock();
    const p = await s.phone();
    await until(() => s.macs(p).at(-1)?.locked === true);
    expect(await s.r.unlock(PASS)).toEqual({ ok: true });
    await until(() => s.macs(p).at(-1)?.locked === false);
    s.touch("stuck");
    expect(await s.r.light()).toBe(false);
    const failed = await s.r.lock().catch((e: Error) => e);
    expect(failed).toBeInstanceOf(Error);
    // 正打着密码助手没了
    process.kill(s.pid(), "SIGSTOP");
    const half = s.r.unlock(PASS);
    process.kill(s.pid(), "SIGKILL");
    expect(await half).toEqual({ ok: false, why: "failed" });
    s.touch("broken");
    p.ws.terminate();
    await until(() => !s.r.connected);
    expect(await s.r.unlock(PASS)).toEqual({ ok: false, why: "failed" });
    expect(await s.r.light()).toBe(false);
    const said = [...s.logs, String(failed), (failed as Error).stack, JSON.stringify(s.r.state()), JSON.stringify(p.messages)].join("\n");
    expect(said.includes(PASS)).toBe(false);
    for (const f of fs.readdirSync(s.dir)) if (f !== "helper" && fs.statSync(join(s.dir, f)).isFile())
      expect(fs.readFileSync(join(s.dir, f), "utf8").includes(PASS), f).toBe(false);
  } finally { await s.close(); }
}, 30000);

it("退到后台停掉对话订阅的推送，第二次 rest 能撤回提醒", async () => {
  const s = await stand();
  try {
    const p = await s.phone();
    const events = () => p.messages.filter(m => m.t === "push" && m.p.t === "talk-gone").length;
    s.event();
    await until(() => events() === 1);
    p.send({ t: "rest", tell: true });
    await until(() => !!s.r.state().phone?.idle);
    s.event();
    p.send({ t: "rest" });
    p.send({ t: "ping", at: 123 });
    await until(() => p.messages.some(m => m.t === "pong" && m.at === 123));
    expect(events()).toBe(1);
    expect(await s.r.note(s.devices[0]!.id, { t: "note", id: "n", kind: "done", title: "a", body: "b" })).toBe(false);
    p.send({ t: "look" });
    await until(() => !s.r.state().phone?.idle);
    s.event();
    await until(() => events() === 2);
  } finally { await s.close(); }
});

it("后台等提醒的过了十分钟还在，不等的收掉但能立刻回来；别的设备要用就让给它", async () => {
  const s = await stand();
  try {
    let p = await s.phone();
    expect(s.r.peer()).toEqual({ device: s.devices[0]!.id, name: "aaaaaaaaaaaa", kind: "phone", state: "front" });
    expect(s.r.push({ t: "mac", dark: false })).toBe(true);
    const note = { t: "note", id: "n", kind: "done", title: "a", body: "b" } as const;
    expect(await s.r.note(s.devices[0]!.id, note)).toBe(false);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const idle = async () => { while (!s.r.state().phone?.idle) await new Promise(resolve => setImmediate(resolve)); };
    const beats = vi.spyOn(globalThis, "setInterval");
    p.send({ t: "rest", tell: true });
    await idle();
    expect(beats.mock.calls.map(c => c[1])).toEqual([60000]);
    beats.mockRestore();
    vi.advanceTimersByTime(3600_000);
    vi.useRealTimers();
    expect(s.r.connected).toBe(true);
    expect(s.r.push({ t: "mac", dark: false })).toBe(false);
    expect(await s.r.note(s.devices[1]!.id, note)).toBe(false);
    expect(await s.r.note(s.devices[0]!.id, note)).toBe(true);
    await until(() => p.messages.some(m => m.t === "push" && m.p.t === "note" && m.p.id === "n"));
    // 另一台要用：后台这台悄悄断开
    const other = await s.phone(1);
    expect(other.messages[0]!.t).toBe("ok");
    await until(() => p.ws.readyState === WebSocket.CLOSED);
    expect(s.nos(p)).toEqual([]);
    expect(await s.r.note(s.devices[0]!.id, note)).toBe(false);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    other.send({ t: "rest" });
    await idle();
    vi.advanceTimersByTime(600_000);
    vi.useRealTimers();
    expect(s.r.state().stage).toBe("standby");
    expect(s.r.standing).toBe(true);
    await until(() => other.ws.readyState === WebSocket.CLOSED);
    expect(s.nos(other)).toEqual([]);
    p = await s.phone(1);
    expect(p.messages[0]!.t).toBe("ok");
    expect(s.who.map(w => w.state)).toEqual(["front", "back", "gone", "front", "back", "gone", "front"]);
    s.r.stop();
    await until(() => p.messages.some(m => m.t === "no" && m.why === "closed"));
    expect(s.r.peer()).toBeUndefined();
  } finally { await s.close(); }
}, 30000);

it("只连这一次的：别的设备用过、隧道断过，口令照样认；电脑上点了断开才不认", async () => {
  const s = await stand();
  try {
    await s.r.start("fixed");
    const key = new URL(s.r.state().url!).hash.slice(1);
    const guest = (token?: string) => connect(s.base(), { key }, s.sockets, "desk", origin, undefined, false, token);
    const g = await guest();
    expect(g.messages[0]!.t).toBe("wait");
    await s.r.decide(true);
    await until(() => g.messages.some(m => m.t === "ok"));
    const { token } = g.messages.find(m => m.t === "ok")!;
    g.ws.terminate();
    await until(() => s.r.state().stage === "ready");
    expect(s.r.standing).toBe(true);
    const mine = await s.phone();
    expect(mine.messages[0]!.t).toBe("ok");
    expect((await guest(token)).messages[0]).toEqual({ t: "no", why: "busy" });
    mine.ws.terminate();
    await until(() => s.r.state().stage === "ready");
    // 有这张旧码也没用，没有 token 就进不来
    expect((await guest()).messages[0]).toEqual({ t: "no", why: "used" });
    const again = await guest(token);
    expect(again.messages[0]!.t).toBe("ok");
    const tunnel = s.pid("tunnel");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    process.kill(tunnel, "SIGKILL");
    while (s.r.connected) await new Promise(resolve => setImmediate(resolve));
    vi.advanceTimersByTime(20_000);
    vi.useRealTimers();
    await until(() => s.pid("tunnel") !== tunnel);
    expect(s.nos(again)).toEqual([]);
    const third = await guest(token);
    expect(third.messages[0]!.t).toBe("ok");
    s.r.stop();
    await until(() => third.messages.some(m => m.t === "no" && m.why === "closed"));
    expect(s.r.state().stage).toBe("standby");
    const late = new WebSocket(s.base() + "/p", { origin, headers: { Host: new URL(origin).host } });
    s.sockets.push(late);
    await once(late, "open");
    late.send(JSON.stringify(sealHello(unb64(key)!, "phone", ephemeral(), { name: "x", token })));
    await once(late, "close");
  } finally { await s.close(); }
}, 30000);

it("局域网记住、换网关和地址、与固定入口互让，拒绝未授权请求并撤销登记", async () => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), "near-")), sockets: WebSocket[] = [];
  vi.stubEnv("SHARK_HOME", dir);
  vi.stubEnv("HOME", dir);
  const path = (s: string) => join(dir, s);
  const script = (s: string, body: string) => {
    fs.writeFileSync(path(s), "#!/bin/sh\n" + body + "\nexec sleep 120\n", { mode: 0o700 });
    return path(s);
  };
  const cf = script("fake-cf", 'echo "$9" > "$SHARK_HOME/base"; echo "Registered tunnel connection" >&2');
  const dns = script("fake-dns", 'echo "$$ $*" > "$SHARK_HOME/dns"');
  fs.writeFileSync(path("index.html"), "private-page");
  const fixed = { name: "Safari", id: b64(randomBytes(8)), key: b64(randomBytes(32)), added: 1 };
  fs.writeFileSync(path("remote.json"), JSON.stringify({ devices: [fixed], fixed: {
    tunnel: "11111111-2222-3333-4444-555555555555", cred: path("fake"), host: new URL(origin).host,
  } }));
  let address = "192.168.72.3", mac = "02:00:00:00:00:01", now = Date.now();
  const local = (port: number) => "http://127.0.0.1:" + port;
  const source = (port: number) => "http://" + address + ":" + port;
  const make = () => new Remote({
    dir, home: dir, helper: "", phoneDir: dir, now: () => now, lang: () => "zh", log() {},
    cloudflared: () => cf, addresses: () => [address], network: async () => mac ? { mac, address } : undefined,
    listen: (d, _address, hooks) => gateway(d, "127.0.0.1", hooks),
    register: (id, port, failed) => register(id, port, failed, dns),
  });
  let r = make();
  const pair = async (kind?: "app" | "mac") => {
    await r.start("lan");
    const u = new URL(r.state().url!);
    const p = await connect(local(+u.port), { key: u.hash.slice(1) }, sockets, "desk", u.origin, kind);
    expect(p.messages[0].t).toBe("wait");
    expect(r.state().phone?.keepable).toBe(kind ? true : undefined);
    r.decide(true, true);
    await until(() => p.messages.some(m => m.t === "ok"));
    return p.messages.find(m => m.t === "ok")!;
  };
  const alive = (pid: number) => {
    try { process.kill(pid, 0); return true; } catch { return false; }
  };
  const registration = async (id: string) => {
    // 换了网络以后，文件里先还是上一个进程写的那行，等新的写进来
    const read = () => fs.existsSync(path("dns")) ? fs.readFileSync(path("dns"), "utf8").trim().split(" ") : [];
    await until(() => !!r.state().near?.open && !!read()[0] && alive(+read()[0]));
    const [pid, ...args] = read();
    const port = Number(args[4]);
    expect(args).toEqual(["-R", id, "_shoal._tcp", "local.", String(port), "id=" + id, "v=1"]);
    return { pid: +pid, port };
  };
  const gone = async ({ pid, port }: { pid: number; port: number }) => {
    await until(() => !alive(pid));
    await expect(fetch(local(port))).rejects.toThrow();
    fs.rmSync(path("dns"), { force: true });
  };
  const blocker = createServer();
  try {
    r.boot();
    const web = await pair();
    expect(web.keep).toBeUndefined();
    expect(web.near).toBeUndefined();
    expect(r.state().near).toEqual({ here: false, open: false });
    r.stop();
    const app = await pair("app");
    expect(!!app.keep).toBe(true);
    expect(r.state().devices.find(d => d.id === app.keep!.id)?.kind).toBe("app");
    expect(r.state().devices.find(d => d.id === fixed.id)).not.toHaveProperty("kind");
    expect(app.near).toMatch(/^[a-f0-9]{32}$/);
    const device = app.keep!, id = app.near!;
    let service = await registration(id);
    const port = service.port;
    expect(fs.readFileSync(path("near.json"), "utf8").includes(mac)).toBe(false);
    r.stop();
    await until(() => r.state().stage === "standby");
    const base = fs.readFileSync(path("base"), "utf8").trim();
    address = "10.0.1.34";
    await r.network(false);
    await until(() => !alive(service.pid));
    service = await registration(id);
    expect(service.port).toBe(port);
    const reconnect = () => connect(local(service.port), device, sockets, "desk", source(service.port), "app");
    const a = await reconnect();
    expect(a.messages.find(m => m.t === "ok")?.near).toBe(id);
    expect(r.state().via).toBe("lan");
    expect((await connect(base, fixed, sockets)).messages[0]).toEqual({ t: "no", why: "busy" });
    a.send({ t: "rest" });
    await until(() => !!r.state().phone?.idle);
    const b = await connect(base, fixed, sockets);
    expect(b.messages[0].t).toBe("ok");
    expect(r.state().via).toBe("fixed");
    expect((await reconnect()).messages[0]).toEqual({ t: "no", why: "busy" });
    b.send({ t: "rest" });
    await until(() => !!r.state().phone?.idle);
    const c = await reconnect();
    expect(c.messages[0].t).toBe("ok");
    const old = mac;
    mac = "02:00:00:00:00:02";
    await r.network(false);
    await gone(service);
    await until(() => c.ws.readyState === WebSocket.CLOSED);
    expect(r.state().near).toEqual({ here: false, open: false });
    mac = old;
    blocker.listen(port, "127.0.0.1");
    await once(blocker, "listening");
    await r.network(false);
    service = await registration(id);
    expect(service.port).not.toBe(port);
    blocker.close();
    const own = source(service.port), host = new URL(own).host, url = local(service.port);
    const res = await fetch(url);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("");
    expect(res.headers.has("server")).toBe(false);
    const rejected = async (from: string, header: string, first?: string) => {
      const ws = new WebSocket(url + "/p", { origin: from, headers: { Host: header } });
      sockets.push(ws);
      let body = "", status = 0, opened = false;
      ws.on("open", () => { opened = true; if (first) ws.send(first); });
      ws.on("message", data => { body += data.toString(); });
      ws.on("unexpected-response", (_, res) => {
        status = res.statusCode!;
        res.on("data", data => { body += data; });
        res.on("end", () => ws.terminate());
      });
      ws.on("error", () => {});
      await new Promise(resolve => ws.once("close", resolve));
      expect(opened).toBe(!!first);
      if (!first) expect(status).toBe(404);
      expect(body.length).toBe(0);
    };
    await rejected(own, "example.org");
    await rejected("http://example.org", host);
    const bad = (d: string, key = randomBytes(32)) => JSON.stringify({
      ...sealHello(key, "phone", ephemeral(), { kind: "app", name: "app" }), d,
    });
    await rejected(own, host, bad("unknown-device"));
    await rejected(own, host, bad(device.id));
    await rejected(own, host, bad(fixed.id, Buffer.from(unb64(fixed.key)!)));
    await rejected(own, host, "x".repeat(8193));
    for (let i = 0; i < 18; i++) await rejected(own, host, bad(device.id));
    await rejected(own, host);
    now += 61000;
    expect((await reconnect()).messages[0].t).toBe("ok");
    await r.setNear(false);
    await gone(service);
    expect(r.state().near).toEqual({ here: false, open: false });
    await r.setNear(true);
    service = await registration(id);
    await r.shutdown();
    await gone(service);
    r = make();
    r.boot();
    expect((await registration(id)).port).toBe(service.port);
    await until(() => r.state().stage === "standby");
    expect((await reconnect()).messages[0].t).toBe("ok");
    service = await registration(id);
    r.forget(device.id);
    await gone(service);
    expect(r.state().phone).toBeUndefined();
    expect(r.state().devices.map(d => d.id)).toEqual([fixed.id]);
    const other = await pair("mac");
    expect(!!other.keep).toBe(true);
    service = await registration(id);
    r.network(true);
    await gone(service);
    await r.network(false);
    service = await registration(id);
    mac = "";
    await r.network(false);
    await gone(service);
    expect(r.state().near).toBeUndefined();
  } finally {
    if (blocker.listening) blocker.close();
    sockets.forEach(s => s.terminate());
    await r.shutdown();
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 45000);

it("手机说要多细的画面：不重开采集；每块屏、每台设备各记各的，停了再看还在；老客户端照旧", async () => {
  const s = await stand();
  try {
    const told: ToCapture[] = [];
    s.eye.ws!.on("message", d => told.push(JSON.parse(d.toString())));
    const last = () => { const m = told.filter(m => m.t === "start" || m.t === "fit").at(-1) as { t: string; still?: number; quality: string; display?: string }; return [m.t, m.quality, m.still]; };
    const helper = () => { const m = fs.readFileSync(join(s.dir, "frames"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(m => m.k !== "pace").at(-1); return [m.k, m.quality, m.still]; };
    const both = (...want: unknown[]) => until(() => JSON.stringify(last()) === JSON.stringify(want) && JSON.stringify(helper()) === JSON.stringify([want[0] === "start" ? "display" : "fit", ...want.slice(1)]));
    s.eye.ws!.send(JSON.stringify({ t: "ready", displays: [...s.screens, { id: "2", name: "Two", w: 1000, h: 600 }] }));
    let p = await s.phone();
    await until(() => p.messages.some(m => m.t === "look"));
    expect((p.messages.find(m => m.t === "ok") as { can: string[] }).can).toEqual(expect.arrayContaining(["point", "crisp"]));
    // 没说过 fit：采集窗口收到的和从前一字不差
    expect(told.find(m => m.t === "start")).toEqual({ t: "start", display: "1", quality: "auto", ice: expect.anything(), epoch: expect.any(Number) });
    await vi.waitFor(() => expect(helper()).toEqual(["display", "auto", 1920]));

    const starts = s.eye.starts, looks = p.messages.filter(m => m.t === "look").length, epoch = (told.find(m => m.t === "start") as { epoch: number }).epoch;
    expect(p.messages.find(m => m.t === "look")).toMatchObject({ order: epoch });
    p.send({ t: "input", epoch, id: 1, e: { k: "raw", code: "ShiftLeft", down: true } });
    await until(() => p.messages.some(m => m.t === "applied" && m.epoch === epoch && m.id === 1));
    p.send({ t: "fit", px: 2556 });
    await both("fit", "auto", 3200);
    for (const [px, still] of [[320, 1280], [1024, 1280], [1025, 1344], [1536, 1920], [3276, 4096], [16384, 4096]]) { p.send({ t: "fit", px }); await both("fit", "auto", still); }
    p.send({ t: "fit", quality: "sharp" }); await both("fit", "sharp", 4096);
    p.send({ t: "fit", quality: "smooth" }); await both("fit", "smooth", 1280);
    p.send({ t: "fit", px: 2000, quality: "auto" }); await both("fit", "auto", 2560);
    // 认不得的整句丢掉，一样的不用再说一遍
    const n = told.length;
    for (const bad of [{ px: 319 }, { px: 16385 }, { px: 1000.5 }, { px: "2000" }, { px: null }, { quality: "best" }, { px: 900, epoch }, { px: 2000 }]) p.send({ t: "fit", ...bad });
    await p.call("talk.stop", { talk: "x" });
    expect(told.length).toBe(n);
    expect([s.eye.starts, p.messages.filter(m => m.t === "look").length]).toEqual([starts, looks]);
    // 正按着的键没被松开，坐标还是这一轮的
    expect(fs.readFileSync(join(s.dir, "keyboard"), "utf8").trim().split("\n").at(-1)).toContain("ShiftLeft");
    expect(fs.readFileSync(join(s.dir, "frames"), "utf8").trim().split("\n").map(l => JSON.parse(l)).every(m => m.epoch === epoch || m.k === "display")).toBe(true);

    // 换屏：还没说过的先用刚才那个，说了就各是各的
    p.send({ t: "look", display: "2" }); await both("start", "auto", 2560);
    await until(() => p.messages.some(m => m.t === "look" && m.display === "2" && m.order === epoch + 1));
    p.send({ t: "input", epoch, id: 2, e: { k: "text", s: "a" } });
    p.send({ t: "input", epoch: epoch + 1, id: 1, e: { k: "text", s: "b" } });
    await until(() => p.messages.some(m => m.t === "applied" && m.epoch === epoch + 1 && m.id === 1));
    p.send({ t: "fit", px: 1200 }); await both("fit", "auto", 1536);
    expect(fs.readFileSync(join(s.dir, "keyboard"), "utf8").trim().split("\n").at(-1)).toContain("release");
    expect(fs.readFileSync(join(s.dir, "typed"), "utf8")).toBe("1");
    p.send({ t: "look", display: "1" }); await both("start", "auto", 2560);
    p.send({ t: "look", display: "2" }); await both("start", "auto", 1536);

    // 不看的时候说的先记着，不去吵采集窗口；回来看一起带上
    p.send({ t: "eyes", on: false }); await until(() => told.at(-1)!.t === "stop");
    p.send({ t: "fit", px: 1600, quality: "auto" });
    await p.call("talk.stop", { talk: "x" });
    expect(told.at(-1)!.t).toBe("stop");
    p.send({ t: "eyes", on: true }); await both("start", "auto", 2048);
    p.send({ t: "rest", tell: true }); await until(() => told.at(-1)!.t === "stop");
    p.send({ t: "look" }); await both("start", "auto", 2048);

    // 换一台来：它没说过，就还是老样子
    p.send({ t: "rest", tell: true }); await until(() => told.at(-1)!.t === "stop");
    p = await s.phone(1);
    await until(() => p.messages.some(m => m.t === "look"));
    await until(() => told.at(-1)!.t === "start" && helper()[0] === "display");
    expect(told.filter(m => m.t === "start").at(-1)).not.toHaveProperty("still");
    await vi.waitFor(() => expect(helper()[2]).toBe(1920));
  } finally { await s.close(); }
}, 30000);
