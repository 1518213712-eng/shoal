import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PARCEL } from "../../../product/phone";
import { Parcels } from "./parcels";

beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }); });
afterEach(() => { vi.useRealTimers(); });

/** 一条每毫秒走 rate 字节、单程 delay 毫秒的线，手机收到一块就回一声。 */
function line(rate: number, delay: number) {
  let free = 0;
  const got: { n: number; at: number; end: number; when: number }[] = [];
  const p = new Parcels((kind, body) => {
    expect(kind).toBe(PARCEL);
    const n = body.readUInt32BE(0), end = body.readUInt32BE(4) + body.length - 12;
    free = Math.max(free, performance.now()) + body.length / rate;
    setTimeout(() => {
      got.push({ n, at: body.readUInt32BE(4), end, when: performance.now() });
      setTimeout(() => p.got(n, end), delay);
    }, free + delay - performance.now());
  });
  return { p, got, queue: () => Math.max(0, free - performance.now()) };
}

it("一张图切开送，收到的次序和字节都对得上，量得出网速", async () => {
  const { p, got } = line(625, 80);
  p.put(1, Buffer.alloc(600_000));
  await vi.advanceTimersByTimeAsync(3000);
  expect(got.map(g => g.at)).toEqual(got.map((_, i) => i * 16384));
  expect(got.at(-1)!.end).toBe(600_000);
  expect(p.rate).toBeGreaterThan(400);
  expect(p.rate).toBeLessThan(700);
});

it("大图走到一半，线上排队的时间压得住：后来的一句话不用等整张图", async () => {
  const { p, queue } = line(625, 80);
  p.put(1, Buffer.alloc(2_000_000));
  let worst = 0;
  await vi.advanceTimersByTimeAsync(600);
  for (let i = 0; i < 100; i++) { await vi.advanceTimersByTimeAsync(20); worst = Math.max(worst, queue()); }
  // 整张要走 3200 毫秒
  expect(worst).toBeLessThan(150);
});

it("人一动手，大图就停；画面变了顶掉它，没变就从停下的地方接着送", async () => {
  const { p, got } = line(625, 80);
  p.put(1, Buffer.alloc(1_000_000));
  await vi.advanceTimersByTimeAsync(500);
  p.hold();
  await vi.advanceTimersByTimeAsync(300);
  const n = got.length;
  await vi.advanceTimersByTimeAsync(90);
  expect(got.length).toBe(n);
  expect(p.put(2, Buffer.alloc(10_000))).toBe(1);
  await vi.advanceTimersByTimeAsync(300);
  expect(got.at(-1)).toMatchObject({ n: 2, end: 10_000 });

  p.put(3, Buffer.alloc(400_000));
  await vi.advanceTimersByTimeAsync(200);
  p.hold();
  await vi.advanceTimersByTimeAsync(3000);
  expect(got.at(-1)).toMatchObject({ n: 3, end: 400_000 });
  expect(got.filter(g => g.n === 3).map(g => g.at)).toEqual([...Array(25).keys()].map(i => i * 16384));
});

it("快走完的不停，乱报的确认不算数", async () => {
  const { p, got } = line(2500, 5);
  p.put(1, Buffer.alloc(200_000));
  await vi.advanceTimersByTimeAsync(60);
  p.put(2, Buffer.alloc(30_000));
  p.hold();
  p.got(9_999, 9_999_999);
  await vi.advanceTimersByTimeAsync(100);
  expect(got.at(-1)).toMatchObject({ n: 2, end: 30_000 });
});

/** 大图走到一半时点一下，画面 30 毫秒后变，到手机收齐回音要多久。时间是假的，只算网络这一段，和电脑忙不忙无关。 */
async function click(rate: number, delay: number, big: number, reply: number, whole: boolean, when: number) {
  const { p, got } = line(rate, delay);
  // 先走一张，让它量出网速
  p.put(1, Buffer.alloc(200_000));
  await vi.advanceTimersByTimeAsync(3000);
  let at: number;
  if (whole) {
    at = performance.now() + when;
    // 整张一次交给网络：回音排在它后面
    const free = performance.now() + big / rate;
    return Math.max(at + delay + 30, free) + reply / rate + delay - at;
  }
  p.put(2, Buffer.alloc(big));
  await vi.advanceTimersByTimeAsync(when);
  at = performance.now();
  await vi.advanceTimersByTimeAsync(delay);
  p.hold();
  await vi.advanceTimersByTimeAsync(30);
  p.put(3, Buffer.alloc(reply));
  await vi.advanceTimersByTimeAsync(4000);
  return got.find(g => g.n === 3 && g.end === reply)!.when - at;
}
it.each([["20 Mbps + 40 ms", 2500, 40], ["5 Mbps + 80 ms", 625, 80]])("%s：大图在途时点一下，回音不再等大图走完", async (_name, rate, delay) => {
  // 原来一张大图按 900 毫秒的路算，回音是一张 84 毫秒的小图；现在回音挑 50 毫秒的
  const old: number[] = [], now: number[] = [];
  for (const when of [50, 200, 400, 600]) {
    old.push(Math.round(await click(rate, delay, rate * 900, rate * 84, true, when)));
    now.push(Math.round(await click(rate, delay, rate * 900, rate * 50, false, when)));
  }
  console.log(_name, "点在大图发出后 50/200/400/600 毫秒：改前", old.join("/"), "改后", now.join("/"));
  expect(Math.max(...now)).toBeLessThan(2 * delay + 30 + 50 + 130);
  expect(now[0]!).toBeLessThan(old[0]! / 2);
}, 30_000);

it.each([["20 Mbps + 40 ms", 2500, 40], ["5 Mbps + 80 ms", 625, 80]])("%s：没人动手时，切块不比整张慢多少", async (_name, rate, delay) => {
  const { p, got } = line(rate, delay);
  const took = async (n: number, size: number) => {
    const at = performance.now();
    p.put(n, Buffer.alloc(size));
    await vi.advanceTimersByTimeAsync(size / rate * 4 + 600);
    return Math.round(got.find(g => g.n === n && g.end === size)!.when - at);
  };
  const small: number[] = [];
  for (let n = 1; n <= 8; n++) small.push(await took(n, rate * 45));
  const big = await took(9, rate * 480);
  console.log(_name, "小图", small.join("/"), "整张要", 45 + delay, "大图", big, "整张要", 480 + delay);
  expect(small.at(-1)!).toBeLessThan(45 + delay + 15);
  expect(big).toBeLessThan((480 + delay) * 1.15);
}, 60_000);

it("转直连后不续发旧块，也不必等旧确认才能发下一张", async () => {
  const {p,got}=line(625,80);
  p.put(1,Buffer.alloc(320000));
  p.clear();
  p.put(2,Buffer.alloc(1));
  await vi.advanceTimersByTimeAsync(1000);
  expect(got.filter(x=>x.n===1)).toHaveLength(8);
  expect(got.find(x=>x.n===2)?.when).toBeLessThan(320);
});
