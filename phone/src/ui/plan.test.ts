import { expect, it } from "vitest";
import type { DeskLane } from "../../../product/desk";
import { adjusted, canReset, changed, follow, free, MOST, moved, planOf, put, reset, wire } from "./plan";

const table: DeskLane[] = [
  { id: "code", name: "写", hint: "说明", team: [{ who: "codex", model: "a", effort: "ultra" }, { who: "claude" }] },
  { id: "look", name: "看", team: [{ who: "codex", model: "a", effort: "persistent" }] },
];
const [code, look] = table as [DeskLane, DeskLane];

it("没动过不用交，动了只交那一类，不带名字和说明", () => {
  const p = planOf(table);
  expect([changed(p), adjusted(p), wire(p)]).toEqual([false, false, undefined]);
  const next = put(p, "look", [{ who: "claude", model: "b" }]);
  expect(wire(next)).toEqual([{ id: "look", team: [{ who: "claude", model: "b" }] }]);
  expect([adjusted(next), moved(next, next.lanes[1]!), moved(next, next.lanes[0]!)]).toEqual([true, true, false]);
  expect(wire(put(next, "look", look.team))).toBeUndefined();
});

it("改旁边的格子，Ultra 和 Persistent 原样留着", () => {
  const next = put(planOf(table), "code", [code.team[0]!, { who: "claude", effort: "low" }]);
  expect(wire(next)).toEqual([{ id: "code", team: [{ who: "codex", model: "a", effort: "ultra" }, { who: "claude", effort: "low" }] }]);
  expect(next.lanes[1]!.team[0]!.effort).toBe("persistent");
  // 电脑上同时改了另一类，这边动过的还在
  const server = [code, { ...look, team: [{ who: "grok" }] }];
  expect(follow(next, table, server).lanes.map(l => l.team[0])).toEqual([{ who: "codex", model: "a", effort: "ultra" }, { who: "grok" }]);
});

it("恢复默认：调过的交空，没调过的不用交", () => {
  const mine = [{ ...code, team: [{ who: "claude" }] }, look], p = planOf(table, mine);
  expect(adjusted(p)).toBe(true);
  const back = reset(p);
  expect([wire(back), adjusted(back), changed(back)]).toEqual([null, false, true]);
  // 恢复以后又改：照改的交
  expect(wire(put(back, "look", [{ who: "grok" }]))).toEqual([{ id: "code", team: code.team }, { id: "look", team: [{ who: "grok" }] }]);
  expect(wire(reset(put(planOf(table), "look", [{ who: "grok" }])))).toBeUndefined();
  // 恢复还没点应用，电脑上那份先没了
  expect(changed(follow(back, table))).toBe(false);
});

it("一类一到六位，同一位同一个模型不排两次", () => {
  const p = planOf(table);
  expect(put(p, "look", [])).toBe(p);
  expect(put(p, "look", Array.from({ length: MOST + 1 }, (_, i) => ({ who: String(i) })))).toBe(p);
  const one = (id: string, ...models: string[]) => ({ id, models: models.map(id => ({ id, name: id })) }), codex = one("codex", "a", "b");
  expect([free(code.team, codex, "a"), free(code.team, codex, "b"), free(code.team, codex, "a", 0), free(code.team, one("claude"))]).toEqual([false, true, true, false]);
  // 没写模型的就是用第一个模型，两边谁先谁后都算重
  expect([free([{ who: "codex" }], codex, "a"), free([{ who: "codex", model: "a" }], codex), free([{ who: "codex", model: "b" }], codex)]).toEqual([false, false, true]);
});

it("分工来源：按钮和分类在未调、改默认、调过、恢复及老记录上保持一致", () => {
  const next = [{ ...code, team: [{ who: "claude" }] }, look];
  const check = (p: ReturnType<typeof planOf>, badge: boolean) => {
    expect(adjusted(p)).toBe(badge);
    expect(moved(p, p.lanes[0]!)).toBe(badge);
    expect(moved(p, p.lanes[1]!)).toBe(false);
  };
  const start = planOf(table, table, true);
  check(start, false);
  const old = follow(start, next, table, true);
  check(old, false);
  expect(canReset(old)).toBe(true);
  expect(wire(reset(old))).toBeNull();
  const mine = put(old, "code", [{ who: "grok" }]);
  check(mine, true);
  check(reset(mine), false);
  check(follow(mine, next, mine.lanes), true);
  check(planOf(next, next, true), false);
  check(planOf(next, table), true);
  check(planOf(next, next), false);
});
