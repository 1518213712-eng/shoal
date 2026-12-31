import { expect, it, vi } from "vitest";
import { resetPlanDraft } from "./panels";
import { pendingPlan } from "./plan-writes";

const ui = vi.hoisted(() => {
  const events = new Map<string, (event: unknown) => void>();
  vi.stubGlobal("document", { addEventListener: (type: string, fn: (event: unknown) => void) => events.set(type, fn) });
  const codex = { who: "codex", model: "astra" };
  const lanes = [
    { id: "a", team: [{ ...codex, effort: "persistent" }], spare: [] },
    { id: "b", team: [codex], spare: [{ ...codex, model: "other", effort: "ultra" }] },
  ];
  return { events, lanes, call: vi.fn().mockResolvedValue({}) };
});
vi.mock("../bits", () => ({ $: () => ({ focus() {} }) }));
vi.mock("../act", () => ({ target: () => ({ kind: "same", of: { id: "one", boss: "claude" } }) }));
vi.mock("../state", () => ({ S: { talk: "one", to:"same", own:{ talk:"one", pick:{model:"astra", effort:"low"} } }, steps:()=>["low","ultra"], project: () => ({ id: "p" }) }));
vi.mock("../live", () => ({ call: ui.call }));
vi.mock("../data", () => ({ TABLE: ui.lanes, rawLanes: structuredClone }));
vi.mock("../pop", () => ({ popOpen: () => true, reopen() {} }));
vi.mock("../pick", () => ({ levels: () => ["low", "ultra", "persistent"] }));
vi.mock("../table", () => ({}));
vi.mock("../charts", () => ({}));
vi.mock("../water", () => ({}));
vi.mock("./pages", () => ({}));
vi.mock("./loop", () => ({}));
vi.mock("./notice", () => ({}));
vi.mock("./send", () => ({}));
vi.mock("./composer", async () => {
  const { S } = await import("../state");
  return { drawBox() {}, who:()=>"codex", setPick:(change:object)=>Object.assign(S.own!.pick,change) };
});

it("分工回弹：滑杆松手直接提交本段，重复成员的其他格和默认表原样保留", async () => {
  resetPlanDraft();
  const before = structuredClone(ui.lanes);
  ui.events.get("effort")!({ detail: { lane: 1, index: 0, value: 2 } });
  await pendingPlan("one");
  const expected = structuredClone(before);
  Object.assign(expected[1]!.team[0]!, { effort: "ultra" });
  expect(ui.call).toHaveBeenCalledTimes(1);
  expect(ui.call).toHaveBeenCalledWith("talk.plan", { talk: "one", lanes: expected });
  expect(ui.lanes).toEqual(before);
});

it("模型菜单的滑杆松手保存到当前对话，不带分工", async () => {
  ui.call.mockClear();
  ui.events.get("effort")!({ detail: 1 });
  await pendingPlan("one");
  expect(ui.call).toHaveBeenCalledWith("talk.plan", { talk:"one", model:"astra", effort:"ultra" });
});
