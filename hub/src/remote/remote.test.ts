import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { get, Server } from "node:http";
import { getPriority, networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { duplexPair } from "node:stream";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { FRAME, type PhoneDetail } from "../../../shared/remote";
import { b64, Channel, ephemeral, newSecret, openHello, sealHello, text, unb64, utf8 } from "../../../shared/secure";
import { PARCEL, type FromPhone as PhoneMsg, type ToPhone } from "../../../product/phone";
import { Remote } from "./remote";
import { host, input, phone as phoneMsg } from "./validate";

vi.mock("node:os", async (load) => ({
  ...(await load<typeof import("node:os")>()),
  networkInterfaces: vi.fn(),
}));

const detail = vi.fn<(id: string) => PhoneDetail | undefined>();
let memory = false;
let server: Server;
let dir: string, remote: Remote, secret: Uint8Array, base: string, origin: string;
let now = 1000;
const phoneFiles = ["index.html", "phone.js", "phone.css", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png"];
const clients = new Set<WebSocket>();

beforeAll(async () => {
  const probe = new Server();
  try {
    probe.listen(0, "127.0.0.1");
    await once(probe, "listening");
    probe.close();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EPERM") throw e;
    memory = true;
    console.warn("EPERM: HTTP/WS tests using duplexPair");
  }
});

function transport() {
  if (!vi.isMockFunction(Server.prototype.listen)) return {};
  return {
    createConnection() {
      const [client, local] = duplexPair();
      client.on("close", () => local.destroy());
      local.on("close", () => client.destroy());
      server.emit("connection", local);
      return client;
    },
  };
}
function socket(path = "/p", from = origin) {
  const ws = new WebSocket(base + path, { ...transport(), origin: from, headers: { Host: new URL(origin).host } });
  clients.add(ws);
  ws.on("error", () => {});
  return ws;
}
function memoryListener() {
  // 沙箱不允许 bind，保留 HTTP 解析、升级和 ws 的分片处理。
  return vi.spyOn(Server.prototype, "listen").mockImplementation(function (this: Server, ...args: unknown[]) {
    server = this;
    vi.spyOn(this, "address").mockReturnValue({ address: String(args[1]), family: "IPv4", port: 55000 });
    queueMicrotask(args.at(-1) as () => void);
    return this;
  });
}
beforeEach(async () => {
  if (memory) memoryListener();
  now = 1000;
  detail.mockReset();
  dir = mkdtempSync(join(tmpdir(), "remote-"));
  vi.stubEnv("SHARK_HOME", dir);
  vi.stubEnv("TUNNEL_TEST", "remove");
  for (const name of phoneFiles) writeFileSync(join(dir, name), name);
  const bin = join(dir, "fake");
  writeFileSync(
    bin,
    `#!/bin/sh
[ -z "$TUNNEL_TEST" ] || exit 1
[ "$*" = "tunnel --config /dev/null --no-autoupdate --url $6" ] || exit 2
echo "$6" > "${dir}/base"
echo $$ > "${dir}/pid"
echo https://test.trycloudflare.com >&2
exec sleep 60
`,
    { mode: 0o700 },
  );
  const helper = join(dir, "helper");
  writeFileSync(
    helper,
    // 问鼠标在哪：头三次答同一个位置，之后换一个（看手机是不是只在挪了的时候才收到）
    `#!/bin/sh
echo '{"k":"status","screen":true,"input":true}'
echo $$ > "${dir}/input-pid"
: > "${dir}/events"
n=0
while IFS= read -r line; do
  printf '%s\n' "$line" >> "${dir}/events"
  case "$line" in *'"press"'*) echo press >> "${dir}/cycles";; *'"release"'*) echo release >> "${dir}/cycles";; esac
  case "$line" in *'"where"'*) n=$((n+1)); if [ $n -lt 4 ]; then echo '{"k":"at","x":0.25,"y":0.5}'; else echo '{"k":"at","x":0.75,"y":0.125}'; fi;; esac
done
`,
    { mode: 0o700 },
  );
  remote = new Remote({
    macVersion: "1.2.3",
    detail,
    phoneDir: dir,
    helper,
    cloudflared: () => bin,
    reach: async () => true,
    lang: () => "zh",
    now: () => now,
    log: () => {},
  });
  await remote.start("tunnel");
  // 探测和正式助手各自启动时都会清空记录。先等探测的两条命令写完，避免并行时混进正式输入。
  await vi.waitFor(() => expect(events().map(e => e.k)).toEqual(["status", "status"]), { interval: 10 });
  expect(remote.state().stage).toBe("ready");
  const url = new URL(remote.state().url!);
  origin = url.origin;
  secret = unb64(url.hash.slice(1))!;
  base = readFileSync(join(dir, "base"), "utf8").trim();
  expect(secret.length).toBe(16);
  expect(origin).toBe("https://test.trycloudflare.com");
});
afterEach(() => {
  remote?.shutdown();
  for (const ws of clients) ws.terminate();
  clients.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

/** dev：用记住的那把钥匙握手。 */
async function connect(token?: string, hi = true, dev?: { id: string; key: string }, point = false) {
  const ws = socket();
  const mine = ephemeral();
  const psk = dev ? unb64(dev.key)! : secret;
  const plain: string[] = [];
  let channel: Channel;
  const messages: ToPhone[] = [];
  let images = 0;
  const pieces: { n: number; at: number; size: number }[] = [];
  ws.on("message", (data: Buffer, binary) => {
    if (!binary) {
      const raw = JSON.parse(data.toString());
      if (raw.no) return void plain.push(raw.no);
      const opened = openHello(psk, "mac", raw)!;
      channel = new Channel("phone", psk, mine, opened.key);
      // 握手完马上发一帧：电脑收到它才算连上
      if (hi) ws.send(channel.seal(FRAME.json, utf8(JSON.stringify({ t: "ping", at: 1, ...(point ? {point:true} : {}) }))));
      return;
    }
    const frame = channel.open(data)!;
    if (frame.kind === FRAME.jpeg) images++;
    else if (frame.kind === PARCEL) { const b = Buffer.from(frame.body); pieces.push({ n: b.readUInt32BE(0), at: b.readUInt32BE(4), size: b.readUInt32BE(8) }); }
    else messages.push(JSON.parse(text(frame.body)));
  });
  await once(ws, "open");
  const first = JSON.stringify({ ...sealHello(psk, "phone", mine, { name: "Phone", token }), ...(dev ? { d: dev.id } : {}) });
  ws.send(first);
  async function wait<T extends ToPhone["t"]>(t: T) {
    await vi.waitFor(() => expect(messages.some((m) => m.t === t)).toBe(true), { interval: 5 });
    return messages.find((m) => m.t === t) as Extract<ToPhone, { t: T }>;
  }
  function send(msg: PhoneMsg) {
    const frame = channel.seal(FRAME.json, utf8(JSON.stringify(msg)));
    ws.send(frame);
    return frame;
  }
  if (hi) await vi.waitFor(() => expect(messages.length + plain.length).toBeGreaterThan(0), { interval: 5 });
  return { ws, wait, send, first, messages, plain, pieces, images: () => images };
}
function events() {
  return readFileSync(join(dir, "events"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}
/** 直接送给 receive，方便逐步核对定时器和采集状态。 */
function deliver(msg: PhoneMsg) {
  (remote as unknown as { receive(msg: PhoneMsg): void }).receive(msg);
}
async function live() {
  const p = await connect();
  await p.wait("wait");
  remote.decide(true);
  expect((await p.wait("ok")).macVersion).toBe("1.2.3");
  await p.wait("perms");
  return p;
}
it.runIf(process.platform === "darwin")("手机接通后隧道和输入助手保持后台原来的 nice", async () => {
  await live();
  for (const name of ["pid", "input-pid"]) {
    const pid = Number(readFileSync(join(dir, name), "utf8"));
    expect(getPriority(pid)).toBe(getPriority());
  }
});

it("旧助手不报 keys，也不转发 raw", async () => {
  const p = await live();
  const ok: ToPhone = await p.wait("ok");
  expect(ok.t === "ok" && ok.can?.includes("keys")).toBeFalsy();
  p.send({ t: "input", e: { k: "raw", code: "KeyA", down: true } });
  p.send({ t: "input", e: { k: "key", key: "a" } });
  await vi.waitFor(() => expect(events().some(e => e.k === "key")).toBe(true));
  expect(events().some(e => e.k === "raw")).toBe(false);
});

it("连着的时候把电脑上鼠标的真位置告诉手机，挪了才发；越界的不认", async () => {
  const p = await live();
  await vi.waitFor(() => expect(p.messages.filter((m) => m.t === "cursor").length).toBe(2), { timeout: 3000, interval: 20 });
  const got = p.messages.filter((m) => m.t === "cursor");
  expect(got).toEqual([{ t: "cursor", x: 0.25, y: 0.5 }, { t: "cursor", x: 0.75, y: 0.125 }]);
  await new Promise((r) => setTimeout(r, 400));
  expect(p.messages.filter((m) => m.t === "cursor").length).toBe(2);
  p.send({ t: "bye" });
  await vi.waitFor(() => expect(events().map((e) => e.k).at(-1)).toBe("release"));
  const asked = events().filter((e) => e.k === "where").length;
  await new Promise((r) => setTimeout(r, 300));
  expect(events().filter((e) => e.k === "where").length).toBe(asked);
});
it("握手后、首帧之前二维码已换，旧连接不能进入待允许", async () => {
  const p = await connect(undefined, false);
  await once(p.ws, "message");
  (remote as unknown as { gate: { offer(): string } }).gate.offer();
  const closed = once(p.ws, "close");
  p.send({ t: "ping", at: 1 });
  await closed;
  expect(remote.state().stage).toBe("ready");
});

it("同号换内容、撤回重发、后台和过期快照都不能误批", async () => {
  const answer = vi.fn();
  remote.onAnswer(answer);
  const a = { id: "a", who: "test", title: "first" };
  remote.setAsks([a]);
  const p = await live();
  const { id } = (await p.wait("asks")).list[0]!;
  remote.setAsks([{ ...a, title: "second" }]);
  p.send({ t: "answer", id, ok: true });
  await vi.waitFor(() => expect(p.messages.filter(m => m.t === "asks").length).toBeGreaterThan(2));
  remote.setAsks([]);
  remote.setAsks([a]);
  p.send({ t: "answer", id, ok: true });
  p.send({ t: "rest" });
  await vi.waitFor(() => expect(remote.state().phone?.idle).toBe(true));
  const current = p.messages.filter(m => m.t === "asks").at(-1)!.list[0]!.id;
  expect(current).not.toBe(id);
  p.send({ t: "answer", id: current, ok: true });
  p.send({ t: "look" });
  await vi.waitFor(() => expect(remote.state().phone?.idle).toBeFalsy());
  expect(answer).not.toHaveBeenCalled();
  p.send({ t: "answer", id: current, ok: true });
  await vi.waitFor(() => expect(answer.mock.calls).toEqual([["a", true]]));
  remote.setAsks([a]);
  p.send({ t: "answer", id: current, ok: true });
  p.send({ t: "ping", at: 99 });
  await vi.waitFor(() => expect(p.messages).toContainEqual({ t: "pong", at: 99 }));
  expect(answer).toHaveBeenCalledTimes(1);
});

it("requires consent, validates input and pending answers, rejects replay", async () => {
  const answer = vi.fn();
  remote.onAnswer(answer);
  remote.setAsks([{ id: "a", who: "test", title: "test" }]);
  const p = await connect();
  await p.wait("wait");
  const key: PhoneMsg = { t: "input", e: { k: "key", key: "c", mods: ["cmd"] } };
  p.send({ t: "answer", id: "a", ok: true });
  p.send({ t: "input", e: { k: "down", b: "left" } });
  const other = await connect();
  expect((await other.wait("no")).why).toBe("used");
  expect(answer).not.toHaveBeenCalled();
  // 点允许之前，助手只被问过「有没有权限」，没收到过任何鼠标键盘
  expect(existsSync(join(dir, "events")) ? events().map((e) => e.k) : []).not.toContain("key");
  remote.decide(true);
  await p.wait("ok");
  await p.wait("perms");
  p.send({ t: "input", e: { k: "to", x: -1, y: 0 } });
  const { id } = (await p.wait("asks")).list[0]!;
  p.send({ t: "answer", id, ok: false });
  p.send({ t: "answer", id, ok: true });
  const frame = p.send(key);
  const closed = once(p.ws, "close");
  p.ws.send(frame);
  await closed;
  // 机器忙时等待回执可能跨过只读的位置轮询，仍严格核对每一条操作。
  await vi.waitFor(() => expect(events().map((e) => e.k).filter(k => k !== "where")).toEqual(["status", "key", "release"]));
  expect(answer).toHaveBeenCalledTimes(1);
  expect(answer).toHaveBeenCalledWith("a", false);
});
it("denial revokes the QR and kills tunnel", async () => {
  const pid = Number(readFileSync(join(dir, "pid")));
  const p = await connect();
  remote.decide(false);
  expect((await p.wait("no")).why).toBe("denied");
  expect(remote.state().stage).toBe("off");
  await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
});
it("只连这一次的断线后凭 token 回来，十二小时没回来才不认", async () => {
  const p = await live();
  const { token } = await p.wait("ok");
  p.ws.close();
  await vi.waitFor(() => expect(remote.state().stage).toBe("ready"));
  expect((await (await connect("wrong")).wait("no")).why).toBe("used");
  const again = await connect(token);
  await again.wait("ok");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  again.ws.terminate();
  await vi.waitFor(() => expect(remote.state().stage).toBe("ready"));
  vi.advanceTimersByTime(12 * 3600_000 - 1000);
  expect(remote.state()).toMatchObject({ stage: "ready", phone: { name: "Phone" } });
  vi.advanceTimersByTime(1000);
  expect(remote.state().stage).toBe("off");
});
it("denies after 60 seconds", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const p = await connect();
  vi.advanceTimersByTime(60000);
  expect((await p.wait("no")).why).toBe("denied");
  expect(remote.state().stage).toBe("off");
});
it("expires an unused QR", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await remote.start("tunnel");
  vi.advanceTimersByTime(300000);
  expect(remote.state().stage).toBe("off");
});
it("silently cuts off bad secrets, stops on attempt 21", async () => {
  for (let i = 0; i < 21; i++) {
    expect(remote.state().stage).toBe("ready");
    const ws = socket();
    const reply = vi.fn();
    ws.on("message", reply);
    await once(ws, "open");
    ws.send(JSON.stringify(sealHello(newSecret(), "phone", ephemeral(), { name: "x" })));
    await once(ws, "close");
    expect(reply).not.toHaveBeenCalled();
  }
  expect(remote.state().stage).toBe("off");
});
it("设备号只收字符串，错误类型不能影响下一次握手", async () => {
  const ws = socket();
  await once(ws, "open");
  const closed = once(ws, "close");
  ws.send(JSON.stringify({ d: { toString: null } }));
  await closed;
  const p = await connect();
  await p.wait("wait");
});

it("serves only phone files, checks Origin and path", async () => {
  const paths = ["/", ...phoneFiles.map((file) => "/" + file)];
  for (const path of [...paths, "/base", "/p", "/../helper", "/icon-512.png?query"]) {
    const req = get(base + path, transport());
    const [res] = await once(req, "response");
    res.resume();
    expect(res.statusCode).toBe(paths.includes(path) ? 200 : 404);
    if (path.endsWith(".png")) expect(res.headers["content-type"]).toBe("image/png");
    if (path.endsWith(".webmanifest")) expect(res.headers["content-type"]).toContain("application/manifest+json");
    expect(res.headers["content-security-policy"]).toContain("manifest-src 'self'");
    expect(res.headers["content-security-policy"]).toContain("img-src 'self'");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.headers["cache-control"]).toBe("no-store, no-transform");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["x-frame-options"]).toBe("DENY");
  }
  for (const path of paths) {
    const [res] = await once(get(base + path, { ...transport(), method: "POST" }), "response");
    expect(res.statusCode).toBe(404);
    res.resume();
  }
  for (const [path, from] of [
    ["/p", "https://example.org"],
    ["/other", origin],
  ]) {
    const ws = socket(path, from);
    const [, res] = await once(ws, "unexpected-response");
    expect(res.statusCode).toBe(404);
    res.resume();
  }
});
it("rejects invalid helper commands", () => {
  for (const v of [
    null,
    { k: "ask", what: "input" },
    { k: "text", s: "a".repeat(2001) },
    { k: "key", key: "\n" },
    { k: "key", key: "abc" },
    { k: "key", key: "c", mods: ["bad"] },
    { k: "move", dx: Infinity, dy: 0 },
    { k: "click", b: "left", n: 4 },
    { k: "to", x: 0, y: 2 },
  ])
    expect(input(v)).toBe(false);
});

it("limits pre-Hello and encrypted messages including fragments", async () => {
  const ws = socket();
  await once(ws, "open");
  const closed = once(ws, "close");
  ws.send(Buffer.alloc(8192), { fin: false });
  ws.send(Buffer.alloc(1));
  await closed;
  const p = await live();
  const done = once(p.ws, "close");
  p.ws.send(Buffer.alloc(256 * 1024 + 1));
  await done;
});
it("times out silent sockets after ten seconds", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const ws = socket();
  await once(ws, "open");
  const closed = once(ws, "close");
  vi.advanceTimersByTime(10000);
  await closed;
  expect(remote.state().stage).toBe("ready");
});
it("handles tunnel startup timeout and missing binary", async () => {
  remote.stop();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const bin = join(dir, "slow");
  writeFileSync(bin, "#!/bin/sh\nexec sleep 60\n", { mode: 0o700 });
  let path: string | undefined = bin;
  remote = new Remote({ phoneDir: dir, helper: "", cloudflared: () => path, reach: async () => true, lang: () => "zh", log: () => {} });
  const starting = remote.start("tunnel");
  await new Promise((resolve) => setImmediate(resolve));
  vi.advanceTimersByTime(30000);
  await starting;
  expect(remote.state().error).toBe("tunnel-failed");
  path = undefined;
  await remote.start("tunnel");
  expect(remote.state().error).toBe("no-tunnel");
});
it("shares input validation and rate limit with capture, bounds relay and stops capture", async () => {
  const capture = new WebSocket(null as unknown as string, undefined, {});
  const sent: string[] = [];
  Object.defineProperty(capture, "readyState", { value: WebSocket.OPEN });
  capture.send = (data) => {
    sent.push(JSON.parse(String(data)).t);
  };
  remote.attachHost(capture);
  const send = (v: unknown) => capture.emit("message", Buffer.from(JSON.stringify(v)), false);
  const move = { t: "input", e: { k: "move", dx: 1, dy: 1 } };
  send({ t: "ready", displays: [{ id: "1", name: "screen", w: 1024, h: 768 }] });
  send(move);
  const p = await live();
  expect((await p.wait("ok")).display).toBe("1");
  await vi.waitFor(() => expect(sent).toEqual(["start"]));
  send({ t: "look", display: "1", w: 1024, h: 768, link: "direct" });
  send({ t: "input", e: { k: "ask", what: "input" } });
  for (let i = 0; i < 420; i++) send(move);
  p.send({ t: "input", e: { k: "up", b: "left" } });
  p.send({ t: "relay" });
  await vi.waitFor(() => expect(sent.at(-1)).toBe("relay"));
  const jpeg = () => capture.emit("message", Buffer.from([255, 216, 255, 217]), true);
  jpeg();
  jpeg();
  jpeg();
  await vi.waitFor(() => expect(p.images()).toBe(2));
  p.send({ t: "ack", n: 1 });
  await vi.waitFor(() => expect(sent.at(-1)).toBe("ack"));
  jpeg();
  await vi.waitFor(() => expect(p.images()).toBe(3));
  p.send({ t: "bye" });
  await vi.waitFor(() => expect(sent.at(-1)).toBe("stop"));
  // 假助手是 cat 到文件，落盘比断开慢一点
  const keys = await vi.waitFor(() => {
    const l = events().map((e) => e.k).filter((k) => k !== "where");
    expect(l.at(-1)).toBe("release");
    return l;
  });
  expect(keys.slice(0, 2)).toEqual(["status", "display"]);
  expect(keys.slice(-2)).toEqual(["up", "release"]);
  expect(keys).not.toContain("ask");
  expect(keys.length).toBeLessThanOrEqual(404);
});

it("电脑报屏幕变了但尺寸没变：不重来，画面不黑；真变了才重新采", async () => {
  const capture = new WebSocket(null as unknown as string, undefined, {});
  const sent: string[] = [];
  Object.defineProperty(capture, "readyState", { value: WebSocket.OPEN });
  capture.send = (data) => void sent.push(JSON.parse(String(data)).t);
  remote.attachHost(capture);
  const one = { id: "1", name: "screen", w: 1024, h: 768 }, two = { id: "2", name: "side", w: 800, h: 600 };
  const ready = (...displays: object[]) => capture.emit("message", Buffer.from(JSON.stringify({ t: "ready", displays })), false);
  ready(one);
  const p = await live();
  await p.wait("ok");
  ready(one);
  ready(one);
  await vi.waitFor(() => expect(sent).toEqual(["start"]));
  // 多插一块：手机上多一个可选的，正看着的这块不动
  ready(one, two);
  await p.wait("displays");
  await vi.waitFor(() => expect(sent).toEqual(["start"]));
  ready({ ...one, w: 1280 }, two);
  expect(sent).toEqual(["start", "start"]);
});

it("手机不能绕过完整内容检查，桌面仍可处理原批准请求", async()=>{
  const answer=vi.fn();
  remote.onAnswer(answer);
  remote.setAsks([{id:"x",who:"codex",title:"需要核对完整内容",desktopOnly:true}]);
  const p=await live();await p.wait("ok");
  const { id } = (await p.wait("asks")).list[0]!;
  p.send({t:"answer",id,ok:true});
  p.send({t:"answer",id,ok:false});
  await vi.waitFor(()=>expect(answer.mock.calls).toEqual([["x",false]]));
});

it("选择题只收这道题自己的选项，收过一次就不再收", async()=>{
  const answer=vi.fn();
  remote.onAnswer(answer);
  remote.setAsks([{id:"q",who:"claude",title:"放哪儿",question:true,desktopOnly:true,options:[{title:"上面"},{title:"下面"}]}]);
  const p=await live();
  const { id } = (await p.wait("asks")).list[0]!;
  expect((await p.wait("asks")).list).toEqual([expect.objectContaining({id,options:[{title:"上面"},{title:"下面"}]})]);
  p.send({t:"answer",id,ok:true});
  p.send({t:"answer",id,ok:false});
  p.send({t:"answer",id,ok:true,picks:["中间"]});
  p.send({t:"answer",id,ok:true,picks:["下面"]});
  p.send({t:"answer",id,ok:true,picks:["上面"]});
  await vi.waitFor(()=>expect(answer.mock.calls).toEqual([["q",true,["下面"]]]));
  expect(phoneMsg({t:"answer",id:"q",ok:true,picks:["上面"]})).toBe(true);
  for (const picks of ["上面",[1],["长".repeat(4097)],Array(33).fill("上面")]) expect(phoneMsg({t:"answer",id:"q",ok:true,picks})).toBe(false);
});

it("中转退后台后保留累计帧号，恢复和切屏时只向采集端确认新帧", async () => {
  const capture = new WebSocket(null as unknown as string, undefined, {});
  Object.defineProperty(capture, "readyState", { value: WebSocket.OPEN });
  const messages: Array<{t:string;n?:number}> = [];
  capture.send = data => { messages.push(JSON.parse(String(data))); };
  remote.attachHost(capture);
  const screen = {id:"1", name:"screen", w:1024,h:768};
  const host = (v:object)=>capture.emit("message",Buffer.from(JSON.stringify(v)),false);
  const jpeg = () => capture.emit("message", Buffer.from([255,216,255,217]),true);
  host({t:"ready",displays:[screen]});
  const p=await live(); await p.wait("ok");
  await vi.waitFor(() => expect(messages[0]?.t).toBe("start"));
  const relay = () => host({t:"look",display:"1",w:1024,h:768,link:"relay"});
  relay(); jpeg(); jpeg();
  await vi.waitFor(()=>expect(p.images()).toBe(2));
  p.send({t:"ack",n:1});
  await vi.waitFor(()=>expect(messages.at(-1)).toEqual({t:"ack",n:1}));
  for (const [i,rest] of [true,false,true].entries()) {
    if (rest) {
      p.send({t:"rest"});
      await vi.waitFor(()=>expect(messages.at(-1)?.t).toBe("stop"));
    }
    const before = messages.length;
    p.send({t:"look",display:"1"});
    await vi.waitFor(()=>expect(messages[before]?.t).toBe("start"));
    relay(); jpeg(); jpeg();
    const total=4+i*2;
    await vi.waitFor(()=>expect(p.images()).toBe(total));
    // 上一轮的迟到回执不释放这一轮的帧。
    p.send({t:"ack",n:total-2});
    p.send({t:"ack",n:total-1});
    p.send({t:"ack",n:total});
    await vi.waitFor(()=>expect(messages.slice(before).filter(x=>x.t==="ack")).toEqual([{t:"ack",n:1},{t:"ack",n:2}]));
  }
});

it("手机切到后台：停采集、放掉助手、输入不算数、详情暂停；回来发 look 同步最新详情", async () => {
  const capture = new WebSocket(null as unknown as string, undefined, {});
  const sent: string[] = [];
  Object.defineProperty(capture, "readyState", { value: WebSocket.OPEN });
  capture.send = (data) => {
    sent.push(JSON.parse(String(data)).t);
  };
  remote.attachHost(capture);
  capture.emit("message", Buffer.from(JSON.stringify({ t: "ready", displays: [{ id: "1", name: "screen", w: 1024, h: 768 }] })), false);
  const talk = { id: "a", project: "p", title: "A", boss: "b", face: "f", state: "work" as const, since: 1, jobs: [] };
  detail.mockImplementation((id) => (id === talk.id ? { ...talk, steps: [], all: [] } : undefined));
  const p = await live();
  p.send({ t: "watch", talk: "a" });
  await p.wait("detail");
  await vi.waitFor(() => expect(sent).toEqual(["start"]));

  deliver({ t: "rest" });
  expect(remote.state().phone?.idle).toBe(true);
  expect(sent.at(-1)).toBe("stop");
  // 歇着的时候点的东西一概不理，也不占限流的额度
  for (let i = 0; i < 420; i++) deliver({ t: "input", e: { k: "move", dx: 0.1, dy: 0.1 } });
  await vi.waitFor(() => expect(events().map((e) => e.k).at(-1)).toBe("release"));
  expect(events().map((e) => e.k)).not.toContain("move");
  // 看的是哪一段还记得，回来只补最新的详情
  now += 600;
  remote.changed();
  expect(detail).toHaveBeenCalledTimes(1);
  deliver({ t: "look" });
  await vi.waitFor(() => expect(p.messages.filter((m) => m.t === "detail")).toHaveLength(2));
  expect(remote.state().phone?.idle).toBeUndefined();
  expect(sent.at(-1)).toBe("start");
  deliver({ t: "input", e: { k: "key", key: "c", mods: ["cmd"] } });
  await vi.waitFor(() => expect(events().map((e) => e.k).filter((k) => k !== "where").at(-1)).toBe("key"));
});

it.each(["断线","停止","换人","暂停","不看画面","后台退出"])("%s 会通知输入助手全部松开", async reason => {
  const p = await live();
  const ok = await p.wait("ok");
  expect(ok.press).toBe(true);
  const cycles = () => readFileSync(join(dir,"cycles"),"utf8").trim().split("\n");
  const down = (code: string) => p.send({t:"input",e:{k:"press",code,down:true}});
  down("ShiftLeft");
  down("UnknownKey");
  down("KeyW");
  await vi.waitFor(() => expect(cycles()).toEqual(["press","press"]));
  switch (reason) {
    case "断线": p.ws.terminate(); break;
    case "停止": remote.stop(); break;
    case "换人": await (await connect(ok.token)).wait("ok"); break;
    case "暂停": p.send({t:"rest"}); break;
    case "不看画面": p.send({t:"eyes",on:false}); break;
    case "后台退出": remote.shutdown(); break;
  }
  await vi.waitFor(() => expect(cycles().slice(0,3)).toEqual(["press","press","release"]));
});

it.each([false,true])("权限收回先记住按键，恢复只补松一次，换助手 %s", async restart => {
  await live();
  const current = () => (remote as unknown as {helper: import("node:child_process").ChildProcess}).helper;
  const status = (input:boolean) => current().stdout!.emit("data",Buffer.from(JSON.stringify({k:"status",input,screen:true,keys:true})+"\n"));
  Object.assign(remote,{keysEnabled:true});
  deliver({t:"input",e:{k:"press",code:"KeyW",down:true}});
  deliver({t:"input",e:{k:"raw",code:"ShiftLeft",down:true}});
  status(false);
  status(false);
  await vi.waitFor(()=>expect(events().some(e=>e.k==="release")).toBe(true));
  if (restart) {
    const old = current();
    old.kill("SIGKILL");
    await once(old,"exit");
    await vi.waitFor(()=>expect(remote.state().perms.input).toBe(true));
  }
  status(true);
  status(true);
  deliver({t:"input",e:{k:"text",s:"a"}});
  await vi.waitFor(()=>expect(events().some(e=>e.k==="text")).toBe(true));
  expect(events().filter(e=>e.codes || e.k==="text")).toEqual([
    {k:"release",codes:["KeyW","ShiftLeft"]},{k:"text",s:"a"}
  ]);
});

it.each(["press","raw"] as const)("强杀后第一条指令只补松一次 %s，迟到的抬键无效", async k => {
  // 这里的旧助手夹具默认不声明实体键盘能力。
  const file = join(dir,"helper");
  writeFileSync(file,readFileSync(file,"utf8").replace('"input":true','"input":true,"keys":true'));
  Object.assign(remote,{rawCapable:true});
  const p = await live();
  const pid = () => Number(readFileSync(join(dir,"input-pid"),"utf8"));
  const old = pid();
  const send = (down:boolean) => p.send({t:"input",e:{k,code:"KeyW",down}});
  send(true);
  if (k === "press") send(true);
  await vi.waitFor(() => expect(events().filter(e=>e.k===k)).toHaveLength(k==="press" ? 2 : 1));
  process.kill(old,"SIGKILL");
  await vi.waitFor(() => {
    expect(pid()).toBeGreaterThan(1);
    expect(pid()).not.toBe(old);
    expect(events()[0]).toEqual({k:"release",codes:["KeyW"]});
  });
  send(false);
  p.send({t:"input",e:{k:"text",s:"a"}});
  await vi.waitFor(()=>expect(events().some(e=>e.k==="text")).toBe(true));
  expect(events().filter(e=>e.codes || e.k===k)).toEqual([{k:"release",codes:["KeyW"]}]);
});

it.each(["管道积压","帧长度异常"])("%s 时忽略 SIGTERM 的助手约半秒后也会被替换", async reason => {
  const file = join(dir,"helper");
  writeFileSync(file,readFileSync(file,"utf8").replace("#!/bin/sh", "#!/bin/sh\ntrap '' TERM"));
  await live();
  const current = () => (remote as unknown as {helper: import("node:child_process").ChildProcess}).helper;
  const child = current();
  deliver({t:"input",e:{k:"press",code:"KeyW",down:true}});
  await vi.waitFor(()=>expect(events().some(e=>e.k==="press")).toBe(true));
  const kill = vi.spyOn(child,"kill");
  const exit = once(child,"exit");
  const start = performance.now();
  if (reason==="管道积压") {
    Object.defineProperty(child.stdin!, "writableLength",{value:2**21});
    deliver({t:"input",e:{k:"press",code:"KeyW",down:false}});
    deliver({t:"input",e:{k:"text",s:"a"}});
  } else {
    child.stdio[3]!.emit("data",Buffer.alloc(8));
  }
  expect(kill.mock.calls).toEqual([["SIGTERM"]]);
  expect(await exit).toEqual([null,"SIGKILL"]);
  expect(performance.now()-start).toBeGreaterThanOrEqual(480);
  expect(kill.mock.calls).toEqual([["SIGTERM"],["SIGKILL"]]);
  await vi.waitFor(()=>expect(current()?.pid).toBeGreaterThan(1));
  expect(current()).not.toBe(child);
  await vi.waitFor(()=>expect(events()[0]).toEqual({k:"release",codes:["KeyW"]}));
});

it("replaces a half-open connection, rejects replayed token Hello", async () => {
  const p = await live();
  const { token } = await p.wait("ok");
  const next = await connect(token);
  await next.wait("ok");
  const replay = socket();
  await once(replay, "open");
  replay.send(next.first);
  await once(replay, "close");
  next.send({ t: "ping", at: 7 });
  await vi.waitFor(() => expect(next.messages).toContainEqual({ t: "pong", at: 7 }));
});

it("can stop while starting without publishing a new QR", async () => {
  const starting = remote.start("tunnel");
  remote.stop();
  await starting;
  expect(remote.state().stage).toBe("off");
  expect(remote.state().url).toBeUndefined();
});

it("binds LAN only to a private interface and fails closed without one", async () => {
  remote.stop();
  const listen = memoryListener();
  vi.mocked(networkInterfaces).mockReturnValue({});
  await remote.start("lan");
  expect(remote.state().error).toBe("no-lan");
  vi.mocked(networkInterfaces).mockReturnValue({
    en0: [{ address: "192.168.1.20", family: "IPv4", internal: false, netmask: "255.255.255.0", mac: "", cidr: null }],
  });
  await remote.start("lan");
  expect(listen).toHaveBeenLastCalledWith(0, "192.168.1.20", expect.any(Function));
  const url = new URL(remote.state().url!);
  expect(url.origin).toBe("http://192.168.1.20:55000");
  origin = base = url.origin;
  secret = unb64(url.hash.slice(1))!;
  expect((await (await live()).wait("ok")).home).toBeUndefined();
});
it("uses the chosen LAN address only when this Mac really has it", async () => {
  remote.stop();
  const listen = memoryListener();
  const at = (address: string) => [{ address, family: "IPv4" as const, internal: false, netmask: "255.255.255.0", mac: "", cidr: null }];
  vi.mocked(networkInterfaces).mockReturnValue({ en0: at("192.168.1.20"), en7: at("10.0.0.7") });
  await remote.start("lan", false, "10.0.0.7");
  expect(listen).toHaveBeenLastCalledWith(0, "10.0.0.7", expect.any(Function));
  expect(remote.state().lan).toEqual(["192.168.1.20", "10.0.0.7"]);
  await remote.start("lan", false, "10.9.9.9");
  expect(listen).toHaveBeenLastCalledWith(0, "192.168.1.20", expect.any(Function));
});
it("shows a code only for an address that opens from outside, trying a second tunnel before giving up", async () => {
  remote.stop();
  const seen: string[] = [];
  let good = 2;
  const bin = join(dir, "fake");
  const make = () =>
    new Remote({
      phoneDir: dir,
      helper: "",
      cloudflared: () => bin,
      reach: async (url) => (expect(remote.state().url).toBeUndefined(), seen.push(url) === good),
      lang: () => "zh",
      log: () => {},
    });
  remote = make();
  await remote.start("tunnel");
  expect([seen.length, remote.state().stage]).toEqual([2, "ready"]);
  remote.stop();
  seen.length = 0;
  good = 9;
  remote = make();
  await remote.start("tunnel");
  expect([seen.length, remote.state().stage, remote.state().error]).toEqual([2, "error", "tunnel-failed"]);
});
it("drops moves larger than the screen", () => {
  expect(input({ k: "move", dx: 0.1, dy: -0.2 })).toBe(true);
  expect(input({ k: "move", dx: 40, dy: 0 })).toBe(false);
});
it("askPermission 申请权限时同时通知外壳并打开对应的系统设置页，失败不抛，未点击时不触发", async () => {
  remote.shutdown();
  const askFile = join(dir, "ask-events");
  const helper = join(dir, "ask-helper");
  writeFileSync(helper, `#!/bin/sh\necho '{"k":"status","screen":true,"input":true}'\nexec cat >> "${askFile}"\n`, { mode: 0o700 });
  const asked = () => existsSync(askFile)
    ? readFileSync(askFile, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line))
    : [];
  const open = vi.fn();
  const ask = vi.fn();
  remote = new Remote({ phoneDir: dir, helper, cloudflared: () => undefined, lang: () => "zh", log: () => {}, open, ask });
  remote.look();
  expect(open).not.toHaveBeenCalled();
  expect(ask).not.toHaveBeenCalled();

  remote.askPermission("input");
  expect(ask).toHaveBeenLastCalledWith("input");
  expect(open).toHaveBeenLastCalledWith("/usr/bin/open", ["x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"]);
  await vi.waitFor(() => expect(asked().some((e) => e.k === "ask" && e.what === "input")).toBe(true));

  remote.askPermission("screen");
  expect(ask).toHaveBeenLastCalledWith("screen");
  expect(open).toHaveBeenLastCalledWith("/usr/bin/open", ["x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"]);
  await vi.waitFor(() => expect(asked().some((e) => e.k === "ask" && e.what === "screen")).toBe(true));

  // 外壳回调或打开命令同步抛错、异步拒绝都不抛异常
  ask.mockImplementationOnce(() => { throw new Error("ask-fail"); });
  expect(() => remote.askPermission("input")).not.toThrow();
  expect(open).toHaveBeenLastCalledWith("/usr/bin/open", ["x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"]);
  open.mockImplementationOnce(() => { throw new Error("fail-sync"); });
  expect(() => remote.askPermission("input")).not.toThrow();
  open.mockRejectedValueOnce(new Error("fail-async"));
  expect(() => remote.askPermission("screen")).not.toThrow();
  await new Promise((r) => setTimeout(r, 20));
});

describe("固定地址和记住的手机", () => {
  let data: string, helper: string, cf: string;
  const logs: string[] = [];
  const log = () => (existsSync(join(dir, "cf.log")) ? readFileSync(join(dir, "cf.log"), "utf8") : "");
  const make = () => new Remote({ network: async () => undefined, phoneDir: dir, helper, cloudflared: () => cf, reach: async () => true, lang: () => "zh", now: () => now, log: (line) => logs.push(line), dir: data, home: dir });
  const stage = (v: string) => vi.waitFor(() => expect(remote.state().stage).toBe(v), { interval: 5 });
  async function asking() {
    remote.fix("Shark");
    await vi.waitFor(() => expect(remote.state().fixed).toEqual({ host: "shark.example.com", state: "ok" }));
    await remote.start("fixed");
    const url = new URL(remote.state().url!);
    origin = url.origin; secret = unb64(url.hash.slice(1))!; base = readFileSync(join(dir, "base"), "utf8").trim();
    const p = await connect();
    await p.wait("wait");
    return p;
  }
  async function paired() {
    const p = await asking();
    remote.decide(true, true);
    return { p, keep: (await p.wait("ok")).keep! };
  }
  beforeEach(() => {
    remote.shutdown();
    data = join(dir, "data"); helper = join(dir, "helper"); cf = join(dir, "cf");
    mkdirSync(join(dir, ".cloudflared"));
    writeFileSync(join(dir, ".cloudflared", "cert.pem"), "x");
    writeFileSync(cf, `#!/bin/sh
echo "$*" >> "${dir}/cf.log"
case "$1 $2" in
  "tunnel create") echo '{}' > "$4"; echo "Created tunnel $5 with id 11111111-2222-3333-4444-555555555555";;
  "tunnel route") shift 3; [ "$1" = "--overwrite-dns" ] && shift; h="$2"; case "$h" in *.*) ;; *) h="$h.example.com";; esac
    [ -f "${dir}/taken" ] && { echo "Failed to add route: code: 1003, reason: An A, AAAA, or CNAME record with that host already exists." >&2; exit 1; }
    echo "2026-12-18T00:00:00Z INF Added CNAME $h which will route to this tunnel tunnelID=1" >&2;;
  "tunnel --config") [ "$5" = "--url" ] && { echo "$6" > "${dir}/base"; echo https://test.trycloudflare.com >&2; exec sleep 60; }
    echo "$9" > "${dir}/base"; echo $$ > "${dir}/pid"; echo "INF Registered tunnel connection connIndex=0" >&2; exec sleep 60;;
esac
`, { mode: 0o700 });
    remote = make();
  });

  it("只允许这一次的手机不会变成记住的", async () => {
    const p = await asking();
    remote.decide(true);
    const ok = await p.wait("ok");
    expect(ok.home).toBeUndefined();
    expect(ok.keep).toBeUndefined();
    expect(remote.state().devices).toEqual([]);
  });

  it("同名的往后加号，同一台重新配不加", async () => {
    const a = await paired();
    expect(remote.state().phone?.name).toBe("Phone");
    a.p.ws.close();
    await stage("standby");
    for (const name of ["Phone 2", "Phone 3"]) {
      await remote.start("fixed");
      secret = unb64(new URL(remote.state().url!).hash.slice(1))!;
      const p = await connect();
      await p.wait("wait");
      remote.decide(true, true);
      await p.wait("ok");
      expect(remote.state().phone?.name).toBe(name);
      p.ws.close();
      await stage("standby");
    }
    expect(remote.state().devices.map(d => d.name).sort()).toEqual(["Phone", "Phone 2", "Phone 3"]);
  });

  it("只写前一段也行，网址以真建出来的为准；记住的手机回来不用再点允许", async () => {
    expect(remote.state()).toMatchObject({ stage: "off", login: true, devices: [], always: true });
    const { p, keep } = await paired();
    expect(origin).toBe("https://shark.example.com");
    expect(unb64(keep.key)).toHaveLength(32);
    expect(remote.state()).toMatchObject({ stage: "live", via: "fixed", phone: { device: keep.id }, devices: [{ id: keep.id, name: "Phone" }] });
    expect(JSON.stringify(remote.state())).not.toContain(keep.key);
    expect(readFileSync(join(data, "remote.json"), "utf8")).toContain(keep.key);
    p.ws.close();
    await stage("standby");
    expect(remote.state().url).toBeUndefined();
    // 没发第一帧的不算连上：别人把录下的 Hello 重放一遍，到不了这一步
    const mute = await connect(undefined, false, keep);
    await new Promise((r) => setTimeout(r, 60));
    expect(remote.state().stage).toBe("standby");
    mute.ws.terminate();
    const back = await connect(undefined, true, keep);
    expect((await back.wait("ok")).keep).toBeUndefined();
    expect(remote.state()).toMatchObject({ stage: "live", phone: { device: keep.id } });
    // 不认识的手机明说；钥匙不对的不理
    const stranger = await connect(undefined, true, { id: "AAAAAAAAAAA", key: keep.key });
    expect(stranger.plain).toEqual(["forgotten"]);
    const thief = await connect(undefined, false, { id: keep.id, key: b64(newSecret()) + b64(newSecret()) });
    await once(thief.ws, "close");
    expect(thief.messages).toEqual([]);
    expect(remote.state().stage).toBe("live");
    // 手机上点断开：回去等着，不是全关
    back.send({ t: "bye" });
    await stage("standby");
    expect(back.messages.some(m => m.t === "no")).toBe(false);
    // 同一台手机重新扫了一次：列表里还是一台
    await remote.start("fixed");
    secret = unb64(new URL(remote.state().url!).hash.slice(1))!;
    const ws = socket(), mine = ephemeral();
    await once(ws, "open");
    ws.send(JSON.stringify({ ...sealHello(secret, "phone", mine, { name: "Phone", was: keep.id }),
      previous: sealHello(unb64(keep.key)!, "phone", mine, keep.id) }));
    const [reply] = await once(ws, "message");
    ws.send(new Channel("phone", secret, mine, openHello(secret, "mac", JSON.parse(String(reply)))!.key).seal(FRAME.json, utf8(JSON.stringify({ t: "ping", at: 1 }))));
    await stage("asking");
    remote.decide(true, true);
    expect(remote.state().devices).toHaveLength(1);
    expect(remote.state().devices[0]!.id).not.toBe(keep.id);
  });

  it("只知道设备号的扫码者不能顶替原设备", async () => {
    const { p, keep } = await paired();
    p.send({ t: "bye" });
    await stage("standby");
    await remote.start("fixed");
    secret = unb64(new URL(remote.state().url!).hash.slice(1))!;
    const ws = socket(), mine = ephemeral();
    await once(ws, "open");
    ws.send(JSON.stringify(sealHello(secret, "phone", mine, { name: "Phone", was: keep.id })));
    const [reply] = await once(ws, "message");
    const channel = new Channel("phone", secret, mine, openHello(secret, "mac", JSON.parse(String(reply)))!.key);
    ws.send(channel.seal(FRAME.json, utf8(JSON.stringify({ t: "ping", at: 1 }))));
    await stage("asking");
    remote.decide(true, true);
    expect(remote.state().devices.some(d => d.id === keep.id)).toBe(true);
  });

  it("正在给别的手机配对时先等着；同一台换了网络顶掉旧连接；配新手机不重打隧道", async () => {
    const { p, keep } = await paired();
    p.ws.close();
    await stage("standby");
    const pid = readFileSync(join(dir, "pid"), "utf8");
    await remote.start("fixed");
    expect(remote.state()).toMatchObject({ stage: "ready", via: "fixed" });
    expect(readFileSync(join(dir, "pid"), "utf8")).toBe(pid);
    expect((await (await connect(undefined, true, keep)).wait("no")).why).toBe("busy");
    remote.stop();
    await stage("standby");
    const one = await connect(undefined, true, keep);
    await one.wait("ok");
    const two = await connect(undefined, true, keep);
    await two.wait("ok");
    await vi.waitFor(() => expect(one.ws.readyState).toBe(WebSocket.CLOSED));
    // 没开过对话的老客户端：悄悄断开，不说 closed
    expect(one.messages.some(m => m.t === "no")).toBe(false);
    two.send({ t: "ping", at: 9 });
    await vi.waitFor(() => expect(two.messages).toContainEqual({ t: "pong", at: 9 }));
  });

  it("手机切到后台十分钟没回来：这次连接结束，记住的手机进 standby；中途回来计时作废", async () => {
    const { p, keep } = await paired();
    expect(remote.state()).toMatchObject({ stage: "live", phone: { device: keep.id } });
    deliver({ t: "rest" });
    expect(remote.state().phone?.idle).toBe(true);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    deliver({ t: "look" });
    vi.advanceTimersByTime(900000);
    expect(remote.state().stage).toBe("live");
    deliver({ t: "rest" });
    vi.advanceTimersByTime(599999);
    expect(remote.state().stage).toBe("live");
    vi.advanceTimersByTime(1);
    expect(remote.state()).toMatchObject({ stage: "standby", via: "fixed" });
    expect(remote.state().phone).toBeUndefined();
    vi.useRealTimers();
    await once(p.ws, "close");
    expect(p.messages.some(m => m.t === "no")).toBe(false);
    expect((await (await connect(undefined, true, keep)).wait("ok")).keep).toBeUndefined();
  });

  it("忘掉正连着的手机：马上断开，一台都不剩门也开着，新手机要看得到配对码；重开应用按存着的来", async () => {
    const { p, keep } = await paired();
    remote.forget(keep.id);
    await once(p.ws, "close");
    // 不说 closed：说了手机就停在说明页。它自己接回来，听到不认了才换成配对码
    expect(p.messages.some(m => m.t === "no")).toBe(false);
    expect(remote.state()).toMatchObject({ stage: "standby", devices: [] });
    expect((await connect(undefined, true, keep)).plain).toEqual(["forgotten"]);
    // 再记一台，关掉应用再开
    const again = await paired();
    remote.shutdown();
    remote = make();
    expect(remote.state()).toMatchObject({ stage: "off", via: "fixed", fixed: { host: "shark.example.com", state: "ok" }, devices: [{ id: again.keep.id }] });
    remote.boot();
    await stage("standby");
    const pid = Number(readFileSync(join(dir, "pid"), "utf8"));
    remote.setAlways(false);
    expect(remote.state()).toMatchObject({ stage: "off", always: false });
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
    remote.shutdown(); remote = make(); remote.boot();
    await new Promise((r) => setTimeout(r, 40));
    expect(remote.state().stage).toBe("off");
    remote.setAlways(true);
    await stage("standby");
  });

  it("名字被占了：不覆盖，建到一半的隧道删掉，说得出原因；自己建过的才覆盖", async () => {
    writeFileSync(join(dir, "taken"), "");
    remote.fix("www.example.com");
    await vi.waitFor(() => expect(remote.state().fixed?.state).toBe("error"));
    expect(remote.state().fixed).toMatchObject({ host: "www.example.com", why: "该域名已存在解析记录，请更换域名" });
    expect(log()).toContain("tunnel delete -f 11111111-2222-3333-4444-555555555555");
    expect(log()).not.toContain("--overwrite-dns");
    expect(existsSync(join(data, "remote.json"))).toBe(false);
    rmSync(join(dir, "taken"));
    remote.fix("shark");
    await vi.waitFor(() => expect(remote.state().fixed?.state).toBe("ok"));
    await remote.unfix();
    expect(remote.state()).toMatchObject({ via: "tunnel", devices: [] });
    expect(log()).not.toContain("--overwrite-dns");
    expect(remote.state().fixed).toBeUndefined();
    remote.fix("shark.example.com");
    await vi.waitFor(() => expect(remote.state().fixed?.state).toBe("ok"));
    expect(log()).toContain("route dns --overwrite-dns");
    remote.fix("不是域名");
    await vi.waitFor(() => expect(remote.state().fixed?.state).toBe("ok"));
  });

  it("等着的时候隧道进程没了：报没连成，过一会儿自己再等上", async () => {
    const { p } = await paired();
    p.ws.close();
    await stage("standby");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    process.kill(Number(readFileSync(join(dir, "pid"), "utf8")), "SIGKILL");
    await vi.waitFor(() => expect(remote.state()).toMatchObject({ stage: "error", error: "tunnel-failed" }));
    vi.advanceTimersByTime(20000);
    vi.useRealTimers();
    await stage("standby");
  });

  it("没登录 Cloudflare 建不了；临时网址和同一个 Wi‑Fi 记不住手机", async () => {
    rmSync(join(dir, ".cloudflared", "cert.pem"));
    remote.shutdown(); remote = make();
    expect(remote.state().login).toBe(false);
    remote.fix("shark");
    await vi.waitFor(() => expect(remote.state().fixed).toMatchObject({ state: "error", why: "请先登录 Cloudflare" }));
    await remote.start("fixed");
    expect(remote.state()).toMatchObject({ stage: "error", error: "no-fixed" });
    await remote.start("tunnel");
    const url = new URL(remote.state().url!);
    origin = url.origin; secret = unb64(url.hash.slice(1))!; base = readFileSync(join(dir, "base"), "utf8").trim();
    const p = await connect();
    await p.wait("wait");
    remote.decide(true, true);
    const ok = await p.wait("ok");
    expect(ok.keep).toBeUndefined();
    expect(ok.home).toBeUndefined();
    expect(remote.state().devices).toEqual([]);
  });
});

it("sends one initial board, coalesces watched changes and clears the watch on reconnect", async () => {
  const talk = { id: "a", project: "p", title: "A", boss: "b", face: "f", state: "work" as const, since: 1, jobs: [] };
  let last = "first";
  detail.mockImplementation(id => id === talk.id ? { ...talk, steps: [], all: [], last } : undefined);
  remote.setBoard([talk]);
  const p = await live();
  expect((await p.wait("board")).talks).toEqual([talk]);
  remote.setBoard([{ ...talk }]);
  remote.setBoard([]);
  p.send({ t: "watch", talk: "a" });
  expect((await p.wait("detail")).talk.last).toBe("first");
  expect(p.messages.filter(m => m.t === "board")).toEqual([{ t: "board", talks: [talk] }, { t: "board", talks: [] }]);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  remote.changed("b");
  expect(vi.getTimerCount()).toBe(0);
  remote.changed("a");
  remote.changed();
  vi.advanceTimersByTime(499);
  expect(detail).toHaveBeenCalledTimes(1);
  last = "final";
  now += 500;
  vi.advanceTimersByTime(1);
  expect(detail).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
  await vi.waitFor(() => expect(p.messages.filter(m => m.t === "detail").at(-1)?.talk.last).toBe("final"));
  p.send({ t: "watch", talk: null });
  p.send({ t: "ping", at: 9 });
  await vi.waitFor(() => expect(p.messages).toContainEqual({ t: "pong", at: 9 }));
  now += 600;
  remote.changed();
  expect(detail).toHaveBeenCalledTimes(2);
  p.send({ t: "watch", talk: "a" });
  await vi.waitFor(() => expect(detail).toHaveBeenCalledTimes(3));
  remote.changed();
  const token = (await p.wait("ok")).token;
  p.ws.close();
  await once(p.ws, "close");
  const next = await connect(token);
  expect((await next.wait("board")).talks).toEqual([]);
  now += 600;
  remote.changed();
  expect(detail).toHaveBeenCalledTimes(3);
});

it("网关认得手机切到后台发的 rest：只有 t，多带字段不认", () => {
  expect(phoneMsg({ t: "rest" })).toBe(true);
  expect(phoneMsg({ t: "rest", x: 1 })).toBe(false);
});

it("点按和移动用同一坐标白名单，拒绝畸形序号、阶段和速度",()=>{
  const pos={epoch:1,seq:2,x:0,y:1};
  const move={k:"point",...pos,after:1};
  expect(input(move)).toBe(true);
  for(const bad of [{after:2},{seq:-1},{x:Infinity},{y:-.01},{epoch:0},{seq:1.1},{k:"click",b:"left"}])
    expect(input({...move,...bad})).toBe(false);
  const scroll={k:"scroll",...pos,dx:0,dy:.1,phase:"end",vx:0,vy:2};
  expect(input(scroll)).toBe(true);
  expect(input({...scroll,phase:"bad"})).toBe(false);
  expect(input({...scroll,vy:100})).toBe(false);
});

it("跨通道乱序拖动等按下，点按截断旧移动，切回原屏也拒绝上一轮输入",async()=>{
  const capture = new WebSocket(null as unknown as string, undefined, {});
  Object.defineProperty(capture,"readyState",{value:WebSocket.OPEN});
  let epoch=0;
  capture.send=data=>{const msg=JSON.parse(String(data)); if(msg.t==="start") epoch=msg.epoch;};
  remote.attachHost(capture);
  const host=(v:unknown)=>capture.emit("message",Buffer.from(JSON.stringify(v)),false);
  host({t:"ready",displays:["1","2"].map(id=>({id,name:id,w:1440,h:900}))});
  const p=await connect(undefined,true,undefined,true);
  await p.wait("wait");
  remote.decide(true);
  expect(await p.wait("ok")).toMatchObject({can:expect.arrayContaining(["point"])});
  await vi.waitFor(()=>expect(epoch).toBeGreaterThan(0));
  const look=(display:string,link:string)=>host({t:"look",display,w:2880,h:1800,epoch,local:true,link});
  look("1","direct");
  const pos={epoch,x:.25,y:.6};
  host({t:"input",e:{k:"drag",seq:2,after:1,...pos}});
  host({t:"input",e:{k:"down",seq:1,b:"left",...pos}});
  host({t:"input",e:{k:"up",seq:3,b:"left",...pos}});
  p.send({t:"input",e:{k:"click",seq:5,b:"left",...pos}});
  p.send({t:"input",e:{k:"point",seq:4,after:3,...pos}});
  await vi.waitFor(()=>expect(events().some(e=>e.seq===5)).toBe(true));
  deliver({t:"look",display:"2"}); look("2","relay");
  deliver({t:"look",display:"1"}); look("1","relay");
  p.send({t:"input",e:{k:"click",seq:8,b:"left",...pos}});
  p.send({t:"input",e:{k:"point",seq:1,after:0,...pos,epoch}});
  await vi.waitFor(()=>expect(events().filter(e=>e.seq).map(e=>e.k)).toEqual(["down","drag","up","click","point"]));
});

it("媒体键、点按修饰键和画面开关都按白名单校验", () => {
  expect(phoneMsg({ t: "eyes", on: false })).toBe(true);
  expect(phoneMsg({ t: "eyes", on: 0 })).toBe(false);
  expect(phoneMsg({ t: "eyes", on: true, extra: true })).toBe(false);
  for (const key of ["play", "next", "prev", "louder", "quieter", "mute"]) expect(input({ k: "media", key })).toBe(true);
  expect(input({ k: "media", key: "power" })).toBe(false);
  expect(input({ k: "media", key: "play", mods: [] })).toBe(false);
  for (const k of ["down", "click", "up"]) {
    const e = { k, b: "left", seq: 1, epoch: 2, x: 0, y: 0 };
    expect(input({ ...e, mods: ["alt", "shift", "cmd", "ctrl"] })).toBe(true);
    for (const mods of [false, ["cmd", "cmd"], ["bad"], "alt"]) expect(input({ ...e, mods })).toBe(false);
  }
});

it("助手的画面：分块送来的原画拼得回来；采集窗口堵着时整图不丢，补丁只留最新一块", async () => {
  const capture = new WebSocket(null as unknown as string, undefined, {}), got: Buffer[] = [], done: (() => void)[] = [];
  let full = 0, epoch = 0;
  Object.defineProperty(capture, "readyState", { value: WebSocket.OPEN });
  Object.defineProperty(capture, "bufferedAmount", { get: () => full });
  capture.send = ((data: unknown, fn?: () => void) => {
    if (Buffer.isBuffer(data)) { got.push(Buffer.from(data)); if (fn) done.push(fn); return; }
    const msg = JSON.parse(String(data));
    if (msg.t === "start") epoch = msg.epoch;
  }) as never;
  // 编的画面从 frame 这个文件里来，大小任意，写进管道时会被切成几十块
  writeFileSync(join(dir, "helper"), `#!${process.execPath}
const fs=require("fs");
fs.appendFileSync(${JSON.stringify(dir)}+"/started","x");
setInterval(()=>{ try { const b=fs.readFileSync(${JSON.stringify(dir)}+"/frame"); fs.unlinkSync(${JSON.stringify(dir)}+"/frame"); for(let i=0;i<b.length;) { try { i+=fs.writeSync(3,b,i); } catch(e) { if(e.code!=="EAGAIN") throw e; } } } catch(e) { if(e.code!=="ENOENT") throw e; } },5);
process.stdin.resume().on("end",()=>process.exit());
`, { mode: 0o700 });
  remote.attachHost(capture);
  capture.emit("message", Buffer.from(JSON.stringify({ t: "ready", displays: [{ id: "1", name: "x", w: 100, h: 100 }] })), false);
  const p = await connect(undefined, true, undefined, true);
  await p.wait("wait");
  remote.decide(true);
  await vi.waitFor(() => expect(epoch).toBeGreaterThan(0));
  const frame = (size: number, fill: number, kind: "whole" | "patch" | "jpeg" | "moving") => {
    const b = Buffer.alloc(size + 8, fill);
    b.writeUInt32BE(epoch); b.writeUInt32BE((size | (kind === "moving" ? 0x80000000 : kind === "jpeg" ? 0 : 0x40000000)) >>> 0, 4);
    if (kind === "whole" || kind === "patch") b.writeUInt16BE(kind === "whole" ? 1 : 0, 14);
    return b;
  };
  const send = (...list: Buffer[]) => { writeFileSync(join(dir, "part"), Buffer.concat(list)); renameSync(join(dir, "part"), join(dir, "frame")); };
  const big = [frame(3_500_000, 1, "whole"), frame(900, 2, "patch"), frame(600_000, 3, "moving"), frame(12, 4, "jpeg")];
  send(...big);
  await vi.waitFor(() => expect(got).toHaveLength(4), { timeout: 20000 });
  expect(got.every((b, i) => b.equals(big[i]!))).toBe(true);

  got.length = done.length = 0;
  full = 2 << 20;
  const last = frame(2_000_000, 6, "whole"), patch = frame(800, 8, "patch");
  send(frame(500, 5, "moving"), last, frame(700, 7, "patch"), patch);
  await vi.waitFor(() => expect((remote as unknown as { kept: Buffer[] }).kept.at(-1)?.equals(patch)).toBe(true), { timeout: 20000 });
  expect(got).toHaveLength(0);
  full = 0;
  (remote as unknown as { pour(): void }).pour();
  expect(got.map(b => b[20])).toEqual([6, 8]);
  // 换了一轮，上一轮堵着的不再送
  full = 2 << 20; got.length = 0;
  send(frame(600, 9, "whole"));
  await vi.waitFor(() => expect((remote as unknown as { kept: Buffer[] }).kept).toHaveLength(1));
  deliver({ t: "look", display: "1" });
  expect((remote as unknown as { kept: Buffer[] }).kept).toHaveLength(0);
});

it("fit 和采集窗口的 pace 只收认得的写法", () => {
  for (const good of [{}, { px: 320 }, { px: 16384 }, { quality: "smooth" }, { px: 2000, quality: "auto" }]) expect(phoneMsg({ t: "fit", ...good })).toBe(true);
  for (const bad of [{ px: 319 }, { px: 16385 }, { px: 640.5 }, { px: NaN }, { px: "640" }, { px: null }, { quality: "" }, { quality: null }, { display: "1" }, { px: 640, still: 640 }]) expect(phoneMsg({ t: "fit", ...bad })).toBe(false);
  const pace = { t: "pace", epoch: 3, edge: 1600, gap: 0 };
  expect(host(pace)).toBe(true);
  for (const bad of [{ edge: 5000 }, { edge: 100 }, { edge: 1280.5 }, { epoch: 0 }, { gap: -1 }, { gap: 5000 }, { gap: undefined }, { more: 1 }]) expect(host({ ...pace, ...bad })).toBe(false);
});

it("新手机收小块、旧手机收整张；一操作就叫采集窗口让路；没送完的停得下来，编号接得上", async () => {
  const capture = new WebSocket(null as unknown as string, undefined, {});
  const sent: Record<string, unknown>[] = [];
  Object.defineProperty(capture, "readyState", { value: WebSocket.OPEN });
  capture.send = (data) => { sent.push(JSON.parse(String(data))); };
  remote.attachHost(capture);
  const host = (v: object) => capture.emit("message", Buffer.from(JSON.stringify(v)), false);
  const jpeg = (size: number) => { const b = Buffer.alloc(size); b.set([255, 216]); b.set([255, 217], size - 2); capture.emit("message", b, true); };
  host({ t: "ready", displays: [{ id: "1", name: "x", w: 100, h: 100 }] });
  const p = await live();
  await p.wait("ok");
  await vi.waitFor(() => expect(sent.at(-1)?.t).toBe("start"), 10_000);
  p.send({ t: "relay" });
  await vi.waitFor(() => expect(sent.at(-1)?.t).toBe("relay"), 10_000);
  host({ t: "look", display: "1", w: 100, h: 100, link: "relay" });
  host({ t: "route", route: { link: "relay", why: "failed", same: true }, mine: "host+srflx", theirs: "host", tries: 2 });
  jpeg(100);
  await vi.waitFor(() => expect(p.images()).toBe(1), 10_000);
  expect(p.messages.some(m => m.t === "route")).toBe(false);
  p.send({ t: "input", e: { k: "click", b: "left" } });
  await vi.waitFor(() => expect(sent.at(-1)).toEqual({ t: "hot", parts: false }), 10_000);
  p.send({ t: "relay" });
  await vi.waitFor(() => expect(sent.at(-1)).toEqual({ t: "again" }), 10_000);
  p.send({ t: "ack", n: 1 });
  p.send({ t: "able", parts: true });
  expect((await p.wait("route")).route).toEqual({ link: "relay", why: "failed", same: true });
  // 一百万字节、手机一声不吭：路上只放得下开头几块
  jpeg(1_000_000);
  await vi.waitFor(() => expect(p.pieces.length).toBe(8), 10_000);
  expect(p.images()).toBe(1);
  p.send({ t: "input", e: { k: "click", b: "left" } });
  await vi.waitFor(() => expect(sent.at(-1)).toEqual({ t: "hot", parts: true }), 10_000);
  jpeg(5000);
  await vi.waitFor(() => expect(sent.at(-1)).toMatchObject({ t: "ack", n: 2, cut: true }), 10_000);
  p.send({ t: "got", n: 2, at: 131072 });
  await vi.waitFor(() => expect(p.pieces.at(-1)).toEqual({ n: 3, at: 0, size: 5000 }), 10_000);
  p.send({ t: "got", n: 3, at: 5000 });
  p.send({ t: "ack", n: 3 });
  await vi.waitFor(() => expect(sent.at(-1)).toMatchObject({ t: "ack", n: 3 }), 10_000);
  expect(sent.at(-1)!.cut).toBeUndefined();
  p.send({ t: "retry" });
  await vi.waitFor(() => expect(sent.at(-1)).toEqual({ t: "retry" }), 10_000);
}, 60_000);

it("选路和一分钟汇总只收种类和数字，带地址的不认", () => {
  const route = { t: "route", route: { link: "direct", pair: "host/prflx" }, mine: "host+srflx", theirs: "", tries: 0 };
  expect(host(route)).toBe(true);
  expect(host({ ...route, route: { link: "relay", why: "slow", same: true } })).toBe(true);
  for (const bad of [{ mine: "192.0.2.1" }, { theirs: "host 192.0.2.1" }, { route: { link: "direct", pair: "192.0.2.1/host" } }, { route: { link: "relay", why: "?" } }, { route: { link: "relay", why: "slow", ip: "x" } }, { more: 1 }, { tries: -1 }]) expect(host({ ...route, ...bad })).toBe(false);
  const stats = { t: "stats", link: "relay", frames: 9, ms: { encode: [3, 9] } };
  expect(host(stats)).toBe(true);
  for (const bad of [{ ms: { encode: [3] } }, { ms: { "192.0.2.1": [1, 2] } }, { ms: { encode: ["a", 1] } }, { link: "x" }]) expect(host({ ...stats, ...bad })).toBe(false);
  expect(host({ t: "cut" })).toBe(true);
  for (const good of [{ t: "able", parts: true }, { t: "got", n: 1, at: 5 }, { t: "retry" }]) expect(phoneMsg(good)).toBe(true);
  for (const bad of [{ t: "able" }, { t: "able", parts: true, x: 1 }, { t: "got", n: 1 }, { t: "got", n: -1, at: 5 }, { t: "got", n: 1, at: "5" }]) expect(phoneMsg(bad)).toBe(false);
});

it("同一段两条同名批准，提醒只用于定位，授权只认当前卡，保存失败可重试",async()=>{
  const {message}=await import("../notify/message");
  const answer=vi.fn().mockImplementationOnce(()=>{throw new Error("没存下")});
  remote.onAnswer(answer);
  const a={who:"Codex",title:"x".repeat(60),talk:"t"};
  remote.setAsks([{...a,id:"first"},{...a,id:"second",area:"天气"}]);
  const p=await live(),list=(await p.wait("asks")).list;
  const route=message({id:"second",talk:"t",kind:"ask",at:0,expires:1000}).route;
  if(!("id" in route))throw new Error("缺少提醒编号");
  expect(list[1]).toMatchObject({notice:route.id});
  const id=list[1]!.id;
  expect(id).not.toEqual(route.id);
  p.send({t:"answer",id:list[0]!.id,ok:true,keep:"talk"});
  p.send({t:"answer",id:route.id!,ok:true,keep:"talk"});
  p.send({t:"answer",id,ok:true,keep:"talk"});
  await vi.waitFor(()=>expect(p.messages.filter(m=>m.t==="asks").length).toBeGreaterThanOrEqual(4));
  expect(p.messages.filter(m=>m.t==="asks").at(-1)!.list).toHaveLength(2);
  p.send({t:"answer",id,ok:true,keep:"talk"});
  p.send({t:"answer",id,ok:true,keep:"always"});
  p.send({t:"ping",at:124});
  await vi.waitFor(()=>expect(p.messages).toContainEqual({t:"pong",at:124}));
  expect(answer.mock.calls).toEqual([["second",true,undefined,"talk"],["second",true,undefined,"talk"]]);
});

it("保存时只回忙碌名单，失败可用原手机编号重选",async()=>{
  const answer=vi.fn();
  remote.onAnswer(answer);
  const ask={id:"a",who:"test",title:"request"};
  remote.setAsks([ask]);
  const p=await live();
  const {id}=(await p.wait("asks")).list[0]!;
  remote.setAsks([{...ask,busy:true}]);
  p.send({t:"answer",id,ok:false});
  await vi.waitFor(()=>expect(p.messages.filter(m=>m.t==="asks").length).toBeGreaterThan(2));
  expect(p.messages.filter(m=>m.t==="asks").at(-1)!.list[0]).toMatchObject({id,busy:true});
  expect(answer).not.toHaveBeenCalled();
  remote.setAsks([ask]);
  p.send({t:"answer",id,ok:false});
  await vi.waitFor(()=>expect(answer.mock.calls).toEqual([["a",false]]));
});
