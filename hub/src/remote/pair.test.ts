import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { b64, unb64 } from "../../../shared/secure";
import { commit, half, settle, type PairDown } from "../../../product/pair";
import { Pairing } from "./pair";

let now = 1000, list: Pairing, changes = 0;
beforeEach(() => {
  now = 1000;
  changes = 0;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  list = new Pairing(() => now, () => { changes++; });
});
afterEach(() => { vi.useRealTimers(); });

function phone(me = half()) {
  const said: PairDown[] = [], matched = vi.fn();
  const slot = list.open(commit(me.e.publicKey, me.n), m => said.push(m), matched);
  const raw = { e: b64(me.e.publicKey), n: b64(me.n) };
  const mac = said[0] as { e: string; n: string };
  const mine = () => settle("phone", me, { e: unb64(mac.e)!, n: unb64(mac.n)! });
  return { said, matched, slot: slot!, raw, mine, show: () => list.reveal(slot!, raw) };
}
const wait = (ms: number) => { now += ms; vi.advanceTimersByTime(ms); };

it("两边算出同一个码，输对只作数一次，接上以后给出名字", async () => {
  const p = phone();
  expect(list.codes).toBe(0);
  expect(p.show()).toBe("ok");
  expect(list.codes).toBe(1);
  const { code, key } = p.mine();
  expect(p.slot.code).toBe(code);
  expect(b64(p.slot.key!)).toBe(b64(key));
  expect(list.match(code)).toBe(p.slot);
  expect(p.said.at(-1)).toEqual({ pair: 1, ok: true });
  expect(p.matched).toHaveBeenCalledTimes(1);
  expect(list.codes).toBe(0);
  expect(list.match(code)).toBeUndefined();
  list.drop(p.slot, "iPhone");
  expect(await p.slot.done).toBe("iPhone");
  // 钥匙用完就抹掉
  expect(p.slot.key!.every(b => b === 0)).toBe(true);
  expect(changes).toBe(2);
});

it("最多三台在等，走掉一台才空出来；一分钟最多十次新请求", () => {
  const three = [phone(), phone(), phone()];
  expect(phone().said).toEqual([{ pair: 1, no: "busy" }]);
  list.drop(three[0]!.slot);
  for (let i = 0; i < 7; i++) {
    const p = phone();
    expect(p.slot).toBeDefined();
    list.drop(p.slot);
  }
  expect(phone().said).toEqual([{ pair: 1, no: "busy" }]);
  wait(60_000);
  expect(phone().slot).toBeDefined();
});

it("五分钟过期，过期的码输了也没用", async () => {
  const p = phone();
  p.show();
  wait(5 * 60_000 - 1);
  expect(list.codes).toBe(1);
  wait(1);
  expect(p.said.at(-1)).toEqual({ pair: 1, no: "expired" });
  expect(list.codes).toBe(0);
  expect(list.match(p.mine().code)).toBeUndefined();
  expect(await p.slot.done).toBeUndefined();
});

it("电脑上一分钟最多试十次，输错不动正在等的手机", () => {
  const p = phone();
  p.show();
  const { code } = p.mine(), wrong = code === "000000" ? "000001" : "000000";
  for (let i = 0; i < 10; i++) expect(list.match(wrong)).toBeUndefined();
  expect(list.match(code)).toBeUndefined();
  expect(p.slot.state).toBe("shown");
  expect(p.said).toHaveLength(1);
  wait(60_000);
  expect(list.match(code)).toBe(p.slot);
});

it("两台的码一样时，后来的重来", () => {
  const a = phone(), b = phone();
  a.show();
  // 真撞上要百万分之一，直接把先来那台的码改成后来这台会算出的
  a.slot.code = b.mine().code;
  expect(b.show()).toBe("again");
  expect(b.said.at(-1)).toEqual({ pair: 1, no: "expired" });
  expect(list.codes).toBe(1);
  expect(list.match(a.slot.code!)).toBe(a.slot);
});

it("和承诺对不上、说两遍、格式不对都不收", () => {
  const a = phone(), b = phone(), c = phone();
  expect(list.reveal(a.slot, b.raw)).toBe("bad");
  expect(list.reveal(b.slot, { e: b.raw.n, n: b.raw.e })).toBe("bad");
  expect(c.show()).toBe("ok");
  expect(c.show()).toBe("bad");
  for (const code of ["", "12345", "1234567", "abcdef", "１２３４５６"]) expect(list.match(code)).toBeUndefined();
});
