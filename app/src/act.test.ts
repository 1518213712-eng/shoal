import { afterAll, beforeAll, expect, it, vi } from "vitest";

const active = { id: "main", subs: [{ sid: "child" }] };
const S = { talk: "main" as string | null };
vi.mock("./state", () => ({ S, talk: () => active, board: () => active }));
vi.mock("./water", () => ({}));
vi.mock("./tracks", () => ({ felt: vi.fn() }));
vi.mock("./tray", () => ({ trayPush: vi.fn() }));

beforeAll(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("location", { hash: "" });
  vi.stubGlobal("sessionStorage", { getItem: () => null });
});
afterAll(() => vi.unstubAllGlobals());

it("其他对话的增量只更新缓存，主线、子线和总览池子仍刷新，整屏更新优先", async () => {
  const { ui } = await import("./act");
  const { take, threads, A } = await import("./live");
  threads.set("other", [{ id: "a", t: "say", text: "", at: 1 }]);
  for (let from = 0; from < 200; from++) take({ t: "add", thread: "other", id: "a", from, text: "甲" });
  expect(ui.dirty).toBe("");
  expect(threads.get("other")![0]).toMatchObject({ text: "甲".repeat(200) });
  for (const selected of ["main", null]) {
    S.talk = selected;
    for (const thread of ["main", "child"]) {
      ui.dirty = "";
      take({ t: "item", thread, item: { id: "b", t: "say", text: "乙", at: 2 } });
      expect(ui.dirty).toBe("live");
    }
  }
  take({ t: "set", remote: A.remote, asks: [] });
  take({ t: "item-gone", thread: "child", id: "b" });
  expect(ui.dirty).toBe("all");
});
