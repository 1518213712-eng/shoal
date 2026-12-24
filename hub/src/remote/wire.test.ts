import { expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { gateway } from "./gateway";
import { Remote } from "./remote";
import { register } from "./near";
import { once } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import WebSocket from "ws";
import { b64, Channel, ephemeral, openHello, sealHello, text, unb64, utf8 } from "../../../shared/secure";
import { FRAME } from "../../../shared/remote";
import { KEY_HEADER, type Member } from "../../../product/contract";
import { OPEN, FRAME_MAX, type BackMsg, type RemoteCalls } from "../../../product/desk";
import type { ToPhone, ToCapture } from "../../../product/phone";
import type { RunOpts, RunEnd } from "../engine/types";
import type { Accounts } from "../accounts/accounts";
import type { Helper, Message } from "../windows/helper";
import { CHUNK } from "../carry/files";
import { serve } from "../server";
import { methods } from "./desk";
import { phone } from "./validate";

function keys(file: string, name: string) {
  const source = fs.readFileSync(file, "utf8").split("export interface " + name + " ")[1].split("\n}")[0];
  return [...source.matchAll(/^  "([^"]+)":/gm)].map(m => m[1]);
}
it("逐个核对所有本机调用和远程调用的白名单", () => {
  const all = new Set([...keys("shared/contract.ts", "Calls"), ...keys("product/contract.ts", "Calls")]);
  const allowed = new Set<string>([...OPEN, ...keys("product/desk.ts", "DeskCalls"),
    ...["WindowCalls", "NightCalls", "CarryCalls", "NotifyCalls"].flatMap(name => keys("product/extras.ts", name))]);
  expect(all.size).toBeGreaterThan(50);
  for (const name of all) expect(methods.has(name), name).toBe(allowed.has(name));
  expect(methods).toEqual(allowed);
  for (const arg of [null, [], "x"]) expect(phone({ t: "call", do: "desk.open", n: 1, arg })).toBe(false);
  expect(phone({ t: "call", do: "desk.open", n: 1, arg: {}, extra: true })).toBe(false);
});

const until = (ok: () => boolean) => vi.waitFor(() => expect(ok()).toBe(true), { timeout: 10000, interval: 10 });
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const origin = "https://wire.example.com";
async function connect(base: string, device: { id?: string; key: string }, sockets: WebSocket[], client: "web-0.1" | "ios-0.1" | "desk" = "desk", from = origin, kind?: "app" | "mac", hidden = false) {
  const ws = new WebSocket(base + "/p", { origin: from, headers: { Host: new URL(from).host } });
  sockets.push(ws);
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
  await once(ws, "open");
  ws.send(JSON.stringify({ ...sealHello(psk, "phone", mine, { kind, name: client === "ios-0.1" ? "iPhone" : "Safari" }), d: device.id }));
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

it("真实后台和加密网关，假外壳、引擎、窗口、电源、剪贴板与两台已配对设备", async () => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), "wire-")), sockets: WebSocket[] = [], logs: string[] = [];
  vi.stubEnv("SHARK_HOME", dir);
  vi.stubEnv("HOME", dir);
  let hub: Awaited<ReturnType<typeof serve>> | undefined;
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
    file("native/input/dist/sp-input", `#!/bin/sh
echo '{"k":"status","screen":true,"input":true,"keys":true}'
while IFS= read -r line; do
case "$line" in
  *'"raw"'*|*'"release"'*) echo "$line" >> "$SHARK_HOME/keyboard";;
  *'"lock"'*) echo '{"k":"locked","ok":true}';;
  *'"display"'*|*'"crop"'*)
    echo "$line" >> "$SHARK_HOME/frames"
    if [ -s "$SHARK_HOME/lose" ]; then cat "$SHARK_HOME/lose"; : > "$SHARK_HOME/lose"; fi;;
esac
done`);
    file("native/clip/dist/sp-clip", '#!' + process.execPath + '\n' + `
const fs=require("fs"), f=process.env.SHARK_HOME+"/clipboard", q=JSON.parse(fs.readFileSync(0,"utf8"));
if(q.op==="get") process.stdout.write(fs.readFileSync(f));
else { fs.writeFileSync(f, JSON.stringify({files:q.files,text:q.text})); process.stdout.write("{}"); }`);
    const rect = { x: 10, y: 20, w: 400, h: 500 };
    let watch = 0;
    const windows: Helper = {
      close() {},
      async request<T>(m: Message) {
        if (m.k === "watch") watch = m.watch!;
        return (m.k === "list" ? { list: [{ id: 7, app: "Test", title: "Window", display: "1", ...rect }] } :
          { token: "1:2:3", rect, screens: [{ id: "1", frame: { x: 0, y: 0, w: 1200, h: 800 } }], full: false }) as T;
      },
    };
    const member: Member = { id: "claude", base: "claude", harness: "claude", name: "C", kind: "sub", state: "ready", models: [{ id: "m", name: "M" }] };
    const accounts = {
      check: async () => {}, stop() {}, left: () => null, members: () => [member], vendors: () => [],
      setups: () => [], town: () => [], webSites: () => [], spent() {},
      launch: async () => ({ id: member.id, harness: "claude", bin: "/bin/false", env: {}, close() {} }),
    } as unknown as Accounts;
    const runs: { o: RunOpts; finish: (e: RunEnd) => void }[] = [];
    let plans: object[] = [], sleep = 0, allow = 0;
    const at = Math.ceil(Date.now() / 60000) * 60000 + 3600000;
    const env = { HOME: dir, SHARK_HOME: dir, SHARK_LANG: "zh", SHARK_DESKTOP_AUTO: "0" };
    hub = await serve({ dir, root: dir, key, port: 0, env, log: s => logs.push(s), fake: {
      windows, accounts: () => accounts, command: async () => "", tunnel: { network: async () => undefined, cloudflared: () => cf, reach: async () => true },
      start(o) {
        let finish!: (e: RunEnd) => void;
        const done = new Promise<RunEnd>(resolve => { finish = resolve; });
        runs.push({ o, finish });
        return { done, say: () => false, stop: () => finish({ ok: false, stopped: true, why: "you" }) };
      },
      power: {
        timer: () => true, send: async () => {}, hold: () => () => {},
        run: async (bin, args) => {
          if (args[0] === "plans") return JSON.stringify(plans);
          if (bin.endsWith("/sudo")) plans = args.includes("wake") ? [{ at, do: "wake" }] : [];
          if (args.includes("sleepnow")) { sleep++; await new Promise(resolve => setTimeout(resolve, 30)); throw Error(); }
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
    expect(a.messages.find(m => m.t === "ok")?.can).toEqual(expect.arrayContaining(["desk", "windows", "clip", "power", "night", "notify", "keys"]));
    const keyboard = () => fs.readFileSync(join(dir, "keyboard"), "utf8").trim().split("\n").map(line => JSON.parse(line));
    const releases = () => keyboard().filter(e => e.k === "release").length;
    const raw = (down: boolean, again?: true) => a.send({ t: "input", e: { k: "raw", code: "KeyA", down, again } });
    await until(() => fs.existsSync(join(dir, "keyboard")) && releases() === 1);
    raw(true);
    for (let i = 0; i < 420; i++) raw(true, true);
    raw(false);
    await until(() => keyboard().some(e => e.down === false));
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
    for (const op of ["power.timer", "power.allow"]) expect((await a.request(op, {})).ok).toBe(false);
    expect(await a.request("power.do", { do: "restart" })).toMatchObject({ ok: false, error: expect.stringMatching(/Allow Shoal/) });
    expect(allow).toBe(0);
    const res = await fetch("http://127.0.0.1:" + hub.port + "/api/power.allow", { method: "POST", headers: { [KEY_HEADER]: key }, body: "{}" });
    expect(await res.json()).toEqual({ ok: true });
    expect(allow).toBe(1);
    expect((await a.call("power.state", {})).allowed).toBe(true);
    await a.call("power.do", { do: "lock" });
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
    await a.call("clip.set", { text: "wire-private-clipboard" });
    await a.call("clip.set", { path });
    const parcel = (await a.call("clip.get", {})).files![0];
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
    const previous = a, takeover = releases();
    raw(true);
    await until(() => keyboard().at(-1)?.down === true);
    a = await connect(base, devices[0], sockets);
    await until(() => releases() > takeover && previous.messages.some(m => m.t === "no" && m.why === "moved"));
    await a.call("desk.open", { lang: "en" });
    await a.call("windows.focus", { id: 7 });
    await until(() => frames.at(-1)?.crop?.id === 7);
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
      expect(frames.at(-1)?.crop?.id).toBe(7);
    }
    const epoch = frames.at(-1)!.epoch!;
    windows.event?.({ event: "changed", watch, id: 7, rect: { ...rect, x: 40 } });
    await until(() => fs.readFileSync(join(dir, "frames"), "utf8").includes('"k":"crop"'));
    expect(frames.at(-1)?.epoch).toBe(epoch);
    windows.event?.({ event: "changed", watch, id: 7, rect: { ...rect, w: 420 } });
    await until(() => frames.at(-1)!.epoch! > epoch);
    const closedWindow = releases();
    raw(true);
    await until(() => keyboard().at(-1)?.down === true);
    windows.event?.({ event: "closed", watch, id: 7, rect });
    await until(() => releases() > closedWindow);
    await until(() => !frames.at(-1)?.crop && a.messages.some(m => m.t === "push" && m.p.t === "view" && !!m.p.gone));
    await a.call("windows.focus", { id: 7 });
    await until(() => !!frames.at(-1)?.crop);
    eye.send(JSON.stringify({ t: "failed", why: "crop" }));
    await until(() => !frames.at(-1)?.crop);
    file("lose", JSON.stringify({ k: "screenLost", epoch: frames.at(-1)!.epoch! + 1 }) + "\n");
    const count = frames.length;
    await a.call("windows.focus", { id: 7 });
    await until(() => frames.length >= count + 2 && !frames.at(-1)?.crop);
    await a.call("power.plan", { at, do: "wake" });
    expect((await a.call("power.state", {})).plan).toEqual({ at, do: "wake" });
    expect((await a.request("power.do", { do: "sleep" })).ok).toBe(false);
    expect(sleep).toBe(1);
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
    expect((await b.request("clip.set", { path })).ok).toBe(false);
    await b.call("desk.open", { lang: "zh" });
    expect((await b.call("notify.state", {})).on).toEqual(["ask", "done", "cut"]);
    expect((await b.call("power.night", {})).on).toBe(false);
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
      await until(() => legacy.messages.some(m => m.t === "no" && m.why === "closed"));
      expect(legacy.messages.some(m => m.t === "back" || m.t === "push")).toBe(false);
      other.send({ t: "rest" });
    }
    expect([args.text, "wire-private-clipboard", path, dir, key, ...devices.map(d => d.key)].some(s => logs.join("").includes(s))).toBe(false);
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
    await until(() => !!r.state().near?.open && fs.existsSync(path("dns")) && !!fs.statSync(path("dns")).size);
    const [pid, ...args] = fs.readFileSync(path("dns"), "utf8").trim().split(" ");
    const port = Number(args[4]);
    expect(args).toEqual(["-R", id, "_shoal._tcp", "local.", String(port), "id=" + id, "v=1"]);
    expect(alive(+pid)).toBe(true);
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
