// 手机端和真网关对着跑：两边各自看都对，合起来才露出来的问题在这里测。cloudflared 和输入助手都是假的，数据在临时目录。
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import WebSocket from "ws";
import type { MobileReview } from "../../product/phone";
import { Remote } from "../../hub/src/remote/remote";
import { RemoteClient } from "./client";

let opened: RemoteClient[] = [];
let dir: string, remote: Remote, hidden: boolean, sockets: WebSocket[], local: ReturnType<typeof storage>, session: ReturnType<typeof storage>;
let page: Record<string, ((e?: unknown) => void)[]>;
const fire = (name: string) => { for (const fn of page[name] ?? []) fn(); };
const listen = { addEventListener: (name: string, fn: () => void) => void (page[name] ??= []).push(fn) };
function storage() {
  const values = new Map<string, string>();
  return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v), removeItem: (k: string) => void values.delete(k) };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "phone-link-"));
  mkdirSync(join(dir, ".cloudflared"));
  writeFileSync(join(dir, ".cloudflared", "cert.pem"), "x");
  writeFileSync(join(dir, "helper"), `#!/bin/sh\necho '{"k":"status","screen":true,"input":true}'\nexec cat > /dev/null\n`, { mode: 0o700 });
  writeFileSync(join(dir, "cf"), `#!/bin/sh
case "$1 $2" in
  "tunnel create") echo '{}' > "$4"; echo "Created tunnel $5 with id 11111111-2222-3333-4444-555555555555";;
  "tunnel route") echo "2026-12-18T00:00:00Z INF Added CNAME shark.example.com which will route to this tunnel tunnelID=1" >&2;;
  "tunnel --config") [ "$5" = "--url" ] && { echo "$6" > "${dir}/base"; echo https://test.trycloudflare.com >&2; exec sleep 60; }
    echo "$9" > "${dir}/base"; echo "INF Registered tunnel connection connIndex=0" >&2; exec sleep 60;;
esac
`, { mode: 0o700 });
  remote = new Remote({ phoneDir: dir, helper: join(dir, "helper"), cloudflared: () => join(dir, "cf"), reach: async () => true, lang: () => "zh", log: () => {}, dir: join(dir, "data"), home: dir });
  hidden = false; sockets = []; page = {}; local = storage(); session = storage();
});
afterEach(async () => {
  for (const c of opened.splice(0)) c.disconnect();
  remote.shutdown();
  for (const ws of sockets) ws.terminate();
  await new Promise((r) => setTimeout(r, 20));
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

/** 打开手机网页。hash 是二维码里 # 后面那段，没有就靠记住的钥匙。 */
function open(origin: string, hash: string) {
  const base = readFileSync(join(dir, "base"), "utf8").trim();
  page = {};
  vi.stubGlobal("localStorage", local); vi.stubGlobal("sessionStorage", session);
  vi.stubGlobal("navigator", { userAgent: "iPhone", maxTouchPoints: 5 });
  vi.stubGlobal("location", { hash, pathname: "/", search: "", protocol: "https:", host: new URL(origin).host });
  vi.stubGlobal("history", { replaceState() { (location as { hash: string }).hash = ""; } });
  vi.stubGlobal("document", { ...listen, get hidden() { return hidden; } });
  vi.stubGlobal("window", { ...listen, setTimeout, clearTimeout, setInterval, clearInterval });
  vi.stubGlobal("WebSocket", class extends WebSocket {
    constructor() { super(`${base}/p`, { origin, headers: { Host: new URL(origin).host } }); sockets.push(this); this.on("error", () => {}); }
  });
  const phases: string[] = [];
  const client = new RemoteClient({ onState: (s) => { if (phases.at(-1) !== s.phase) phases.push(s.phase); }, onStream() {}, onJpeg() {} });
  opened.push(client);
  client.start();
  return { client, phases };
}
const phase = (p: { client: RemoteClient }, want: string, timeout = 4000) => vi.waitFor(() => expect(p.client.snapshot().phase).toBe(want), { timeout, interval: 10 });
async function fixed() {
  remote.fix("shark.example.com");
  await vi.waitFor(() => expect(remote.state().fixed?.state).toBe("ok"));
  await remote.start("fixed");
  return new URL(remote.state().url!);
}

it("刚选了「记住」的手机，头一回断线就用记住的钥匙接回来，不靠已经作废的二维码", async () => {
  const url = await fixed(), p = open(url.origin, url.hash);
  await phase(p, "wait");
  remote.decide(true, true);
  await phase(p, "live");
  sockets.at(-1)!.terminate();
  await vi.waitFor(() => expect(p.phases).toContain("reconnecting"));
  await phase(p, "live");
  expect(remote.state()).toMatchObject({ stage: "live", phone: { device: remote.state().devices[0]!.id } });
});

it("等电脑点允许时切出去再回来，不会自己断开重来", async () => {
  await remote.start("tunnel");
  const url = new URL(remote.state().url!), p = open(url.origin, url.hash);
  await phase(p, "wait");
  hidden = true; fire("visibilitychange");
  hidden = false; fire("visibilitychange");
  fire("online");
  // 等允许的时候电脑什么都不回，2 秒就当断线会把这张码弄丢
  await new Promise((r) => setTimeout(r, 2300));
  expect([p.client.snapshot().phase, remote.state().stage, sockets.length]).toEqual(["wait", "asking", 1]);
  remote.decide(true);
  await phase(p, "live");
});

it("电脑那头已经不认这次的口令：重连几次就给出路，页面一直不换", async () => {
  await remote.start("tunnel");
  const url = new URL(remote.state().url!), p = open(url.origin, url.hash);
  await phase(p, "wait");
  remote.decide(true);
  await phase(p, "live");
  // 同一个地址换了一张新码，给这台留着的那把也收了：旧口令解不开
  const ws = sockets.at(-1)!, { gate } = remote as unknown as { gate: { offer(): string; release(): void } };
  gate.offer(); gate.release();
  ws.terminate();
  await vi.waitFor(() => expect(p.client.snapshot().stale).toBe(true), { timeout: 9000, interval: 10 });
  expect(p.client.snapshot().held).toBe(true);
  expect(p.phases.filter((x) => !["connecting", "wait", "live", "reconnecting"].includes(x))).toEqual([]);
}, 12000);

it("手机上的回答电脑没收：把还等着的那条重新发给手机，不能就此消失", async () => {
  await remote.start("tunnel");
  const url = new URL(remote.state().url!), p = open(url.origin, url.hash);
  await phase(p, "wait");
  remote.decide(true);
  await phase(p, "live");
  const answered: string[] = [];
  remote.onAnswer((id) => answered.push(id));
  const ask = (patch: Partial<MobileReview>) => ({ id: "a", who: "Codex", title: "npm test", ...patch }) as MobileReview;
  remote.setAsks([ask({})]);
  await vi.waitFor(() => expect(p.client.snapshot().asks).toHaveLength(1));
  // 手机还没收到更新时，电脑上这条变成了只能在电脑上批
  const { id } = p.client.snapshot().asks[0]!;
  remote.setAsks([ask({ desktopOnly: true })]);
  p.client.answerAsk(id, true);
  await vi.waitFor(() => expect(p.client.snapshot().asks).toEqual([ask({ id: expect.any(String), desktopOnly: true })]));
  expect(answered).toEqual([]);
  hidden = true; fire("visibilitychange");
  await vi.waitFor(() => expect(remote.state().phone?.idle).toBe(true));
  expect(p.client.snapshot().asks).toEqual([]);
  remote.setAsks([ask({ title: "new" })]);
  hidden = false; fire("visibilitychange");
  await vi.waitFor(() => expect(p.client.snapshot().asks[0]?.title).toBe("new"));
});

it("同一台手机第二页接管后，第一页停止重连", async () => {
  const url = await fixed(), first = open(url.origin, url.hash);
  await phase(first, "wait");
  remote.decide(true, true);
  await phase(first, "live");
  // 打开过对话的才会收到 moved；这里没接真的对话，占个位
  Object.assign(remote, { desk: new Proxy({}, { get: (_, k) => k === "opened" || (() => {}) }) });
  const second = open(url.origin, "");
  await phase(second, "live");
  await phase(first, "moved");
  expect(sockets).toHaveLength(2);
});

it("旧页迟到的 forgotten 不删除另一个标签保存的新钥匙", async () => {
  const url = await fixed(), p = open(url.origin, url.hash);
  await phase(p, "wait");
  remote.decide(true, true);
  await phase(p, "live");
  const old = local.getItem("sp_remote_device")!;
  p.client.disconnect();
  await vi.waitFor(() => expect(remote.state().stage).toBe("standby"));
  const newer = JSON.stringify({ ...JSON.parse(old), key: "A".repeat(43) });
  local.setItem("sp_remote_device", JSON.stringify({ ...JSON.parse(old), id: "unknownDevice" }));
  const next = open(url.origin, "");
  local.setItem("sp_remote_device", newer);
  await phase(next, "pair");
  expect(next.client.snapshot().forgotten).toBe(true);
  expect(local.getItem("sp_remote_device") === newer).toBe(true);
});

it("没有钥匙：手机上出 6 位码，电脑上输对了，同一条连接直接进去；下次不用再配", async () => {
  const url = await fixed(), p = open(url.origin, "");
  await phase(p, "pair");
  const code = await vi.waitFor(() => { const c = p.client.snapshot().pair?.code; expect(c).toMatch(/^\d{6}$/); return c!; });
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, "0");
  expect(await remote.pair(wrong)).toEqual({ no: "none" });
  expect(p.client.snapshot().phase).toBe("pair");
  expect(await remote.pair(code)).toEqual({ name: expect.any(String) });
  await phase(p, "live");
  expect(sockets).toHaveLength(1);
  expect(local.getItem("sp_remote_device")).not.toBeNull();
  const again = open(url.origin, "");
  await phase(again, "live");
  expect(again.phases).not.toContain("pair");
});
