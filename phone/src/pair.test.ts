// 配对码：照 docs/pocket.md 第十四节那组数验算，再对着一台假电脑走各种不顺的情况。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import nacl from "tweetnacl";
import { commit, half, other, PAIR, settle, type PairUp } from "../../product/pair";
import { b64, openHello, unb64 } from "../../shared/secure";
import { RemoteClient } from "./client";

const pair = (secret: string, n: string) => ({ e: nacl.box.keyPair.fromSecretKey(unb64(secret)!), n: unb64(n)! });
const PHONE = pair("AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA", "QUJDREVGR0hJSktMTU5PUA");
const MAC = pair("ZWZnaGlqa2xtbm9wcXJzdHV2d3h5ent8fX5_gIGCg4Q", "paanqKmqq6ytrq-wsbKztA");

it("约定里那组数：承诺、码、钥匙都对得上，两边算出来一样", () => {
  expect(b64(PHONE.e.publicKey)).toBe("B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9_AsrhtHHw");
  expect(b64(MAC.e.publicKey)).toBe("VxR2nRFr92Q2rnS8eT0sMK0ZA8WaxSc4BcfiaYtBDDY");
  expect(commit(PHONE.e.publicKey, PHONE.n)).toBe("kxDmhrowdfGJ1ActM_h2I4Zpq5OlitFab3WY_ZZsA44");
  const mine = settle("phone", PHONE, { e: MAC.e.publicKey, n: MAC.n }), theirs = settle("mac", MAC, { e: PHONE.e.publicKey, n: PHONE.n });
  expect([mine.code, b64(mine.key)]).toEqual(["122315", "sANPrI9c4OONI2peFbLctHHl23W5_WOpi_NwD2705Yk"]);
  expect([theirs.code, b64(theirs.key)]).toEqual([mine.code, b64(mine.key)]);
});

class Socket {
  static OPEN = 1; static all: Socket[] = [];
  readyState = 0; sent: string[] = []; onopen?: () => void; onmessage?: (e: { data: unknown }) => void; onclose?: () => void; onerror?: () => void; binaryType = "";
  constructor() { Socket.all.push(this); }
  send(x: string) { this.sent.push(x); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  say(m: object) { this.onmessage?.({ data: JSON.stringify(m) }); }
  cut() { this.readyState = 3; this.onclose?.(); }
}
let hidden = false, fire: (name: string) => void, client: RemoteClient;
beforeEach(() => {
  vi.useFakeTimers();
  Socket.all = []; hidden = false;
  const heard: Record<string, (() => void)[]> = {}, on = { addEventListener: (n: string, f: () => void) => void (heard[n] ??= []).push(f) };
  fire = (n) => heard[n]?.forEach((f) => f());
  const storage = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
  vi.stubGlobal("localStorage", storage()); vi.stubGlobal("sessionStorage", storage());
  vi.stubGlobal("location", { hash: "", pathname: "/", search: "", protocol: "https:", host: "mac.example.com" });
  vi.stubGlobal("document", { ...on, get hidden() { return hidden; } });
  vi.stubGlobal("window", { ...on, setTimeout, clearTimeout, setInterval, clearInterval });
  vi.stubGlobal("WebSocket", Socket);
  client = new RemoteClient({ onState() {}, onStream() {}, onJpeg() {} });
  client.start();
});
afterEach(() => { client.disconnect(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const last = () => Socket.all.at(-1)!, now = () => client.snapshot().pair;
/** 走到手机上出码为止，回这一头的钥匙。 */
function show(ws = last()) {
  ws.open();
  const pledge = (JSON.parse(ws.sent[0]!) as { c: string }).c, mine = half();
  ws.say({ pair: 1, e: b64(mine.e.publicKey), n: b64(mine.n) });
  const up = JSON.parse(ws.sent[1]!) as Extract<PairUp, { e: string }>, theirs = other(up)!;
  expect(commit(theirs.e, theirs.n)).toBe(pledge);
  return settle("mac", mine, theirs);
}

it("先只交承诺，拿到电脑的才亮出自己的；两边的码一样，对上以后同一条连接用这把钥匙握手", () => {
  expect(client.snapshot().phase).toBe("pair");
  const made = show();
  expect(now()?.code).toBe(made.code);
  last().say({ pair: 1, ok: true });
  expect(now()).toMatchObject({ matched: true });
  expect(Socket.all).toHaveLength(1);
  expect(openHello(made.key, "phone", JSON.parse(last().sent[2]!))?.body).toMatchObject({ name: expect.any(String) });
});
it("还没出码电脑就说好了：不认", () => {
  last().open(); last().say({ pair: 1, ok: true });
  expect(now()).toEqual({ why: "net" });
  expect(last().sent).toHaveLength(1);
});
it("没开门、太忙、断网各有说法，过一会儿自己再试，再试时不闪回去", () => {
  for (const no of ["off", "busy"] as const) {
    last().open(); last().say({ pair: 1, no });
    expect(now()).toEqual({ why: no });
    const n = Socket.all.length;
    vi.advanceTimersByTime(6100);
    expect(Socket.all).toHaveLength(n + 1);
    expect(now()).toEqual({ why: no });
  }
  last().cut();
  expect(now()).toEqual({ why: "net" });
});
it("5 分钟到了自己换一个；手动换也行，旧的连接马上放掉", () => {
  const first = show().code, old = last();
  vi.advanceTimersByTime(PAIR.ms - 1000);
  expect(now()?.code).toBe(first);
  vi.advanceTimersByTime(1100);
  expect(last()).not.toBe(old);
  expect([old.readyState, now()?.code]).toEqual([3, undefined]);
  const second = show().code, ws = last();
  client.pair();
  expect([ws.readyState, last() === ws]).toEqual([3, false]);
  expect(show().code).not.toBe(second);
});
it("切到电脑前输码的工夫，手机锁一下屏：短的话码还在，久了回来换新的", () => {
  const { code } = show(), ws = last();
  hidden = true; fire("visibilitychange"); vi.advanceTimersByTime(10_000);
  hidden = false; fire("visibilitychange");
  expect([now()?.code, last() === ws]).toEqual([code, true]);
  hidden = true; fire("visibilitychange"); vi.advanceTimersByTime(60_000);
  hidden = false; fire("visibilitychange");
  // 电脑那句「好了」可能正在路上，稍等一下才换
  expect(last()).toBe(ws);
  vi.advanceTimersByTime(900);
  expect(last()).not.toBe(ws);
});
it("锁屏那会儿电脑上输对了：回来不换码，直接进去", () => {
  show(); const ws = last();
  hidden = true; fire("visibilitychange"); vi.advanceTimersByTime(60_000);
  hidden = false; fire("visibilitychange");
  ws.say({ pair: 1, ok: true });
  vi.advanceTimersByTime(900);
  expect([last() === ws, now()?.matched]).toEqual([true, true]);
});
