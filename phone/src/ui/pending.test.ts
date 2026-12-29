import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Desk, DeskTalk } from "../../../product/desk";

let save: typeof import("./pending").save, pending: typeof import("./pending").pending, unsaved: typeof import("./pending").unsaved, api: typeof import("./api");
const asked: { arg: Record<string, unknown>; ok(): void; no(): void }[] = [], said: string[] = [];
let talk: DeskTalk;
const settle = () => new Promise(r => setTimeout(r));
beforeAll(async () => {
  const notice = { append() {}, hidden: true, set textContent(s: string) { said.push(s); } };
  vi.stubGlobal("document", { getElementById: () => notice, addEventListener() {}, dispatchEvent() {}, createElement: () => ({ style: {}, append() {} }), documentElement: { style: { setProperty() {} } } });
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("location", { search: "" });
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  api = await import("./api");
  ({ save, pending, unsaved } = await import("./pending"));
  api.bind({ call: (_: string, arg: Record<string, unknown>) => new Promise<void>((ok, no) => asked.push({ arg, ok, no: () => no(Error("没接上")) })) } as unknown as Parameters<typeof api.bind>[0]);
}, 60_000);
beforeEach(() => {
  asked.length = said.length = 0;
  talk = { id: "a", mode: "split", model: "m", effort: "high" } as DeskTalk;
  api.replace({ talks: [talk] } as unknown as Desk);
});

it.each([["split", "solo"], ["solo", "split"]] as const)("从 %s 换到 %s：点了就算数，存上了照它", async (from, to) => {
  talk.mode = from;
  save("a", { mode: to });
  expect(pending("a").mode).toBe(to);
  expect(asked.map(x => x.arg)).toEqual([{ talk: "a", mode: to }]);
  asked[0]!.ok();
  await settle();
  expect([talk.mode, pending("a"), unsaved("a")]).toEqual([to, {}, false]);
});

it("没存上就拨回去并记着，再点一次能成", async () => {
  save("a", { mode: "solo" });
  asked[0]!.no();
  await settle();
  expect([talk.mode, pending("a"), unsaved("a")]).toEqual(["split", {}, true]);
  expect(said).toEqual([]);
  save("a", { mode: "solo" });
  expect(unsaved("a")).toBe(false);
  asked[1]!.ok();
  await settle();
  expect([talk.mode, unsaved("a")]).toEqual(["solo", false]);
});

it("等回话时又点了，一次只问一句，照最后那次", async () => {
  save("a", { mode: "solo" });
  save("a", { mode: "split" });
  save("a", { model: "n" });
  expect(asked).toHaveLength(1);
  expect(pending("a")).toEqual({ mode: "split", model: "n" });
  asked[0]!.ok();
  await settle();
  expect(asked[1]!.arg).toEqual({ talk: "a", mode: "split", model: "n" });
  asked[1]!.ok();
  await settle();
  expect(talk).toMatchObject({ mode: "split", model: "n" });
  expect(asked).toHaveLength(2);
});

it("点过去又点回来，头一句没存上也不算没存上", async () => {
  save("a", { mode: "solo" });
  save("a", { mode: "split" });
  asked[0]!.no();
  await settle();
  expect([asked.length, talk.mode, unsaved("a"), pending("a")]).toEqual([1, "split", false, {}]);
});

it("模型没存上：退回电脑上的，说一声", async () => {
  save("a", { model: "n", effort: "low", fast: true });
  asked[0]!.no();
  await settle();
  expect(talk).toMatchObject({ model: "m", effort: "high" });
  expect([said, unsaved("a")]).toEqual([["没接上"], false]);
});
