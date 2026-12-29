import { beforeAll, expect, it, vi } from "vitest";
import type { Desk, DeskTalk } from "../../../product/desk";
let digest: typeof import("./overview").digest, summary: typeof import("./overview").summary, fit: typeof import("./model").fit, begin: typeof import("./model").begin, changeLines: typeof import("./file").changeLines;
beforeAll(async () => {
  vi.stubGlobal("document", { getElementById: () => null, addEventListener() {}, createElement: () => ({ style: {} }), documentElement: { style: { setProperty() {} } } });
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("location", { search: "" });
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  ({ digest, summary } = await import("./overview"));
  ({ fit, begin } = await import("./model"));
  ({ changeLines } = await import("./file"));
}, 60_000);

const talk = (id: string, state: DeskTalk["state"], more: Partial<DeskTalk> = {}) => ({ id, state, project: "p", who: "a", jobs: [], since: 1, ...more }) as unknown as DeskTalk;
it("总览分三堆，派出去的活在等人也算等你，是零的不写", () => {
  const job = { who: "b", state: "ask" } as DeskTalk["jobs"][0];
  const d = digest("p", { talks: [talk("1", "done"), talk("2", "work"), talk("3", "ask"), talk("4", "work", { jobs: [job] }), talk("5", "hold", { since: 9 }), talk("6", "cut"), talk("7", "done", { project: "q" }), talk("8", "done", { gone: "archived" })],
    members: [{ id: "a", wins: [{ name: "5h", left: 3 }] }, { id: "b" }, { id: "c", wins: [{ name: "5h", left: 3 }] }] } as unknown as Desk);
  expect([d.asking, d.working, d.recent].map(l => l.map(s => s.id).join(""))).toEqual(["34", "2", "516"]);
  expect(d.members.map(m => m.id)).toEqual(["a"]);
  expect(summary(d)).toBe("6 段对话 · 1 段在做 · 2 段等你");
  expect(summary({ ...d, asking: [], working: [] })).toBe("3 段对话");
  expect(summary({ asking: [], working: [], recent: [], members: [] })).toBe("");
});

it("换模型不悄悄掉到最低档", () => {
  expect(fit("high", ["low", "medium", "high"])).toBe("high");
  expect(fit("max", ["low", "medium", "high"])).toBe("high");
  expect(fit("low", ["medium", "high"])).toBe("medium");
  expect(fit("ultra", ["low", "ultra"])).toBe("ultra");
  expect([fit("ultra", []), fit("high", undefined)]).toEqual(["medium", "high"]);
  const models = [{ id: "m", name: "m", efforts: ["low", "medium", "high"] as ("low" | "medium" | "high")[] }];
  expect([begin({ face: "claude", models }), begin({ face: "openai", models })]).toEqual(["high", "medium"]);
});

it("改动里的加减号单独一格，文件头和位置行不算加减", () => {
  expect(changeLines("--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n same\n\\ No newline\n--- x\n").map(l => l.kind + ":" + l.text)).toEqual([
    "spot:--- a", "spot:+++ b", "spot:@@ -1 +1 @@", "remove:old", "add:new", "same:same", "spot:\\ No newline", "remove:-- x"]);
});
