import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { askPx, Asker, canvasSize, isQuality, patience, physical } from "./crisp";
import { RemoteClient } from "./client";
import { FrameQueue } from "./frames";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });

function storage() {
  const values = new Map<string, string>();
  return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v), removeItem: (k: string) => void values.delete(k) };
}
/** 一个已经握好手的客户端，记下它发出去的每一句。 */
function open(can: string[], prefer?: "auto" | "smooth" | "sharp") {
  vi.stubGlobal("localStorage", storage()); vi.stubGlobal("sessionStorage", storage()); vi.stubGlobal("location", { hash: "" });
  vi.stubGlobal("document", { addEventListener: vi.fn(), hidden: false });
  vi.stubGlobal("window", { addEventListener: vi.fn(), setTimeout, clearTimeout, setInterval, clearInterval });
  vi.stubGlobal("WebSocket", { OPEN: 1 });
  const onSwap = vi.fn(), sent: { t: string; px?: number; quality?: string }[] = [], releaseKeys = vi.fn(), retry = vi.fn();
  const client = new RemoteClient({ onState: vi.fn(), onStream: vi.fn(), onJpeg: vi.fn(), onSwap });
  const recv = (m: unknown) => { Object.assign(client, { lastMessage: Date.now() }); (client as unknown as { handleMacMsg(m: unknown): void }).handleMacMsg(m); };
  Object.assign(client, { ws: { readyState: 1, close: vi.fn() }, handshaked: true, releaseKeys, retryConnection: retry, sendJson: (m: { t: string }) => sent.push(m) });
  if (prefer) client.prefer = prefer;
  const ok = { t: "ok", token: "x", display: "1", displays: [{ id: "1", w: 1512, h: 982 }, { id: "2", w: 1920, h: 1080 }], ice: [], can };
  const said = (t: string) => sent.filter(m => m.t === t);
  return { client, recv, ok, sent, onSwap, releaseKeys, retry, said, fits: () => said("fit") };
}
const NEW = ["desk", "point", "crisp"], OLD = ["desk", "point"];

it("px 是整块画面的长边占的物理像素，取整，夹在 320 和 16384 之间", () => {
  const at = (w: number, h: number, zoom: number, dpr: number) => { const p = physical(w, h, zoom, dpr); return askPx(p.w, p.h); };
  expect(at(390, 253.3, 1, 3)).toBe(1170);
  expect(at(390, 253.3, 3, 3)).toBe(3510);
  expect(at(200, 390, 1, 3)).toBe(1170);
  expect(at(333.4, 200, 1.5, 2)).toBe(1000);
  expect(at(60, 40, 1, 1)).toBe(320);
  expect(at(2560, 1440, 4, 2)).toBe(16384);
});

it("停下 150 毫秒才说一次；差不到 8% 不说；换屏、回来时一样大也说", () => {
  const out: unknown[] = [], a = new Asker((px, again) => out.push([px, again]));
  a.want(1170); vi.advanceTimersByTime(149); expect(out).toEqual([]);
  // 同样大小的重排不把倒数往后推
  a.want(1170); vi.advanceTimersByTime(1); expect(out).toEqual([[1170, false]]);
  for (let px = 1200; px <= 3500; px += 100) { a.want(px); vi.advanceTimersByTime(30); }
  expect(out).toHaveLength(1);
  vi.advanceTimersByTime(150); expect(out.at(-1)).toEqual([3500, false]);
  a.want(3700); vi.advanceTimersByTime(500); a.want(3250); vi.advanceTimersByTime(500); expect(out).toHaveLength(2);
  // 一点点挪过去，和上次说的比，不是和上一步比
  a.want(3200); vi.advanceTimersByTime(500); expect(out.at(-1)).toEqual([3200, false]);
  a.repeat(); vi.advanceTimersByTime(150); expect(out.at(-1)).toEqual([3200, true]);
  a.want(900); a.stop(); vi.advanceTimersByTime(500); expect(out).toHaveLength(4);
});

it("新电脑：连上带着清晰度说一次；换屏、回来再说；换档立刻说，不重开采集、不松按键", () => {
  const { client, recv, ok, sent, fits, said, onSwap, releaseKeys } = open(NEW, "sharp");
  client.fit(1170, 760); vi.advanceTimersByTime(500); expect(sent).toEqual([]);
  recv(ok); expect(client.snapshot().quality).toBe("sharp"); expect(fits()).toEqual([]);
  vi.advanceTimersByTime(150); expect(fits()).toEqual([{ t: "fit", px: 1170, quality: "sharp" }]);
  client.fit(3510, 2280); vi.advanceTimersByTime(150); expect(fits().at(-1)).toEqual({ t: "fit", px: 3510 });
  client.setQuality("smooth"); expect(fits().at(-1)).toEqual({ t: "fit", px: 3510, quality: "smooth" });
  client.setQuality("smooth"); vi.advanceTimersByTime(500); expect(fits()).toHaveLength(3);
  expect(said("look")).toEqual([]); expect(onSwap).not.toHaveBeenCalled(); expect(releaseKeys).not.toHaveBeenCalled();
  client.selectDisplay("2"); vi.advanceTimersByTime(150);
  expect(said("look")).toEqual([{ t: "look", display: "2", quality: "smooth" }]);
  expect(fits()).toHaveLength(4); expect(fits().at(-1)).toEqual({ t: "fit", px: 3510, quality: "smooth" });
  client.eyes(true); client.eyes(false); client.eyes(true); vi.advanceTimersByTime(150); expect(fits()).toHaveLength(5);
  // 重新连上，也要从头说
  recv(ok); vi.advanceTimersByTime(150); expect(fits()).toHaveLength(6); expect(client.snapshot().quality).toBe("smooth");
});

it("老电脑：从来不发 fit；记住的档用 look 说，换档也是", () => {
  const { client, recv, ok, fits, said } = open(OLD, "smooth");
  recv(ok); expect(said("look")).toEqual([{ t: "look", quality: "smooth" }]); expect(client.snapshot().quality).toBe("smooth");
  client.fit(1170, 760); vi.advanceTimersByTime(500);
  client.setQuality("sharp"); expect(said("look").at(-1)).toEqual({ t: "look", display: "1", quality: "sharp" });
  client.setQuality("auto"); expect(said("look").at(-1)).toMatchObject({ quality: "auto" });
  client.selectDisplay("2"); vi.advanceTimersByTime(500); expect(fits()).toEqual([]);
  // 默认那档不用多说一句，省得白白重开一次采集
  const plain = open(OLD); plain.recv(plain.ok); expect(plain.said("look")).toEqual([]); expect(plain.client.snapshot().quality).toBe("auto");
  // 更老的没有自动
  const oldest = open([]); oldest.recv(oldest.ok); expect(oldest.client.snapshot().quality).toBe("sharp"); expect(oldest.said("look")).toEqual([]);
});

it("选过的档存在这台设备上，坏值当没选过", async () => {
  const local = storage();
  vi.stubGlobal("localStorage", local); vi.stubGlobal("window", {}); vi.stubGlobal("addEventListener", vi.fn()); vi.stubGlobal("location", { search: "" });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn() }));
  vi.stubGlobal("document", { documentElement: { dataset: {}, style: { setProperty: vi.fn() } }, createElement: () => ({ getContext: () => null, style: {}, dataset: {} }), addEventListener: vi.fn(), querySelector: () => null });
  const first = await import("./ui/settings");
  expect(first.prefs.quality).toBe("");
  first.prefs.quality = "sharp"; first.save();
  vi.resetModules();
  expect((await import("./ui/settings")).prefs.quality).toBe("sharp");
  expect(["", "best", null, 3].some(isQuality)).toBe(false);
});

it("大图在路上，心跳晚到 15 秒以内：不断线，也不重开采集，过了就重连；流畅那档和直连照旧 9 秒", () => {
  const { client, recv, ok, retry, said } = open(NEW);
  recv(ok); recv({ t: "look", display: "1", link: "relay", w: 3024, h: 1964, epoch: 1 });
  vi.advanceTimersByTime(15_100); expect(retry).not.toHaveBeenCalled(); expect(said("look")).toEqual([]); expect(client.snapshot().slow).toBe(true);
  vi.advanceTimersByTime(3_000); expect(retry).toHaveBeenCalled();
  const small = open(NEW, "smooth"); small.recv(small.ok); small.recv({ t: "look", display: "1", link: "relay", w: 1280, h: 831, epoch: 1 });
  vi.advanceTimersByTime(12_100); expect(small.retry).toHaveBeenCalled();
});

it("几 MB 的图解得慢也等它，解完才回执", async () => {
  expect(patience(100_000)).toBeLessThan(2600); expect(patience(6e6)).toBeGreaterThan(10_000);
  const ack = vi.fn(), shown = vi.fn();
  const q = new FrameQueue<number>(async (_, current) => { await new Promise(r => setTimeout(r, 5000)); if (current()) shown(); }, patience);
  q.push(6e6, ack); await vi.advanceTimersByTimeAsync(4900); expect(ack).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200); expect(shown).toHaveBeenCalledOnce(); expect(ack).toHaveBeenCalledOnce();
});

it("4096 宽的图原样放进画布，只有超过面积上限才缩", () => {
  expect(canvasSize(4096, 2660)).toEqual({ w: 4096, h: 2660 });
  expect(canvasSize(5120, 2880)).toEqual({ w: 5120, h: 2880 });
  const { w, h } = canvasSize(6016, 3384); expect(w * h).toBeLessThanOrEqual(4096 * 4096); expect(w / h).toBeCloseTo(6016 / 3384, 2);
});
