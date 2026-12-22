import { expect, it, vi } from "vitest";
import { lanesIn, saveLanes, TABLE } from "./data";
import { A, call } from "./live";
import { menu, tableMenus } from "./table";
import type { Opt } from "./pick";

vi.mock("./live", () => ({
  call: vi.fn().mockResolvedValue({}),
  A: { lanes: [], settings: {}, members: [
    { id: "codex", kind: "sub", name: "GPT", state: "ready", models: [{ id: "gpt-a", name: "GPT A", efforts: ["low", "high"], fast: "fast" }, { id: "gpt-b", name: "GPT B", efforts: ["low", "high"], fast: "fast" }] },
  ] },
  rev: { members: 1 },
}));
vi.mock("./state", () => ({ S: { table: true, side: true }, EFFORT: String }));
vi.mock("./water-scroll", () => ({ listenScroll() {}, viewport() {} }));
vi.mock("./ascii-sharks/renderer", () => ({ AsciiRenderer: class { setFontFamily() {} } }));
vi.mock("./bits", () => ({ esc: String, logo: () => "", toggle: () => "", ic: () => "" }));
vi.mock("./water", () => ({ add() {}, grid() {}, geo: {}, layout() {}, listenTable() {}, slots: () => [] }));

const lane = (model: string, fast?: boolean) => ({ id: "review", name: "审查", hint: "挑错", how: "auto", team: [{ who: "codex", model, ...(fast === undefined ? {} : { fast }) }], spare: [] });
const el = (model: string) => ({ dataset: { lane: "review", zone: "team", who: "codex", m: model } }) as unknown as HTMLElement;

it("后台没推新的分工表：每秒重摆时不换掉手里这一份", () => {
  (A as { lanes: unknown[] }).lanes = [lane("gpt-a")]; lanesIn();
  const first = TABLE[0]; lanesIn(); lanesIn();
  expect(TABLE[0]).toBe(first);
  (A as { lanes: unknown[] }).lanes = [lane("gpt-a")]; lanesIn();
  expect(TABLE[0]).not.toBe(first);
});
it("换模型的菜单开着时分工表换成了新一份：点下去照样换上、存回后台", async () => {
  vi.useFakeTimers();
  (A as { lanes: unknown[] }).lanes = [lane("gpt-a")]; lanesIn();
  let list: Opt[] = tableMenus.slotm!(el("gpt-a")); menu.open = (_, l) => { list = l; };
  list.find((o) => o.label === "模型")!.do();
  (A as { lanes: unknown[] }).lanes = [lane("gpt-a")]; lanesIn();
  list.find((o) => o.label === "GPT B")!.do();
  expect(TABLE[0]!.team[0]!.model).toBe("gpt-b");
  await vi.advanceTimersByTimeAsync(400);
  expect(vi.mocked(call)).toHaveBeenCalledWith("lanes.set", expect.objectContaining({ lanes: [expect.objectContaining({ team: [{ who: "codex", model: "gpt-b" }] })] }));
  vi.useRealTimers();
});
it("分工表保存并重新接收时保留快速模式", async () => {
  vi.useFakeTimers();
  (A as { lanes: unknown[] }).lanes = [lane("gpt-a", true)]; lanesIn();
  saveLanes();
  await vi.advanceTimersByTimeAsync(400);
  expect(vi.mocked(call)).toHaveBeenCalledWith("lanes.set", expect.objectContaining({ lanes: [expect.objectContaining({ team: [{ who: "codex", model: "gpt-a", fast: true }] })] }));
  (A as { lanes: unknown[] }).lanes = [lane("gpt-a", true)]; lanesIn();
  expect(TABLE[0]!.team[0]!.fast).toBe(true);
  vi.useRealTimers();
});
it("添加成员：选厂商、选模型、选推理强度，三步走完才放进去；用过的模型点不了", () => {
  (A as { lanes: unknown[] }).lanes = [lane("gpt-a")]; lanesIn();
  let list: Opt[] = tableMenus.add!(el("")); menu.open = (_, l) => { list = l; };
  const tap = (label: string) => list.find((o) => o.label === label)!.do();
  tap("GPT");
  expect(list.find((o) => o.label === "GPT A")!.disabled).toBe(true);
  tap("GPT B");
  expect(TABLE[0]!.team).toHaveLength(1);
  tap("返回"); tap("GPT B"); tap("high");
  expect(TABLE[0]!.team[1]).toEqual({ who: "codex", model: "gpt-b", effort: "high" });
});
