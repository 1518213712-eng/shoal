import { beforeEach, expect, it, vi } from "vitest";

const now = vi.hoisted(() => ({ live: true, calls: [] as string[] }));
vi.hoisted(() => { Object.assign(globalThis, { document: Object.assign(new EventTarget(), { querySelectorAll: () => [] }), window: globalThis, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) }); });
vi.mock("./base", () => ({ t: (s: string) => s, lang: "zh", toast() {} }));
vi.mock("../demo", () => ({ isDemoMode: () => true }));
vi.mock("./transfer", () => ({}));
vi.mock("./api", () => ({
  can: () => true, offline: () => !now.live, problem() {}, client: { snapshot: () => ({}) },
  call: async (op: string) => { if (!now.live) throw Error("断了"); now.calls.push(op); return op === "tray.list" ? { items: [] } : { at: 0 }; },
}));
import { badge, put, shelfLeave, shelfSync } from "./shelf";

const settle = () => new Promise(r => setTimeout(r, 20));
beforeEach(() => { now.live = false; now.calls = []; });
it("没放完的，接上同一台接着放；换了一台就不放过去", async () => {
  put([new File(["x"], "a.txt")]);
  await settle();
  now.live = true;
  await shelfSync();
  await settle();
  expect(now.calls).toContain("desk.put");
  shelfLeave();

  now.live = false;
  now.calls = [];
  put([new File(["x"], "b.txt")]);
  await settle();
  expect(shelfLeave()).toBe(true);
  now.live = true;
  await shelfSync();
  await settle();
  expect([now.calls, badge()]).toEqual([["tray.list"], ""]);
});
