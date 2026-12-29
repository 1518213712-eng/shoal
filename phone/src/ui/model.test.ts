import { expect, it, vi } from "vitest";
import type { Effort } from "../../../product/contract";
vi.mock("./base", () => ({}));
vi.mock("./api", () => ({}));
vi.mock("./facts", async () => {
  const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"];
  return { EFFORTS, effortName: String, effortsOf: (list?: Effort[]) => (list ?? []).filter(e => EFFORTS.includes(e)) };
});
vi.mock("./pending", () => ({}));
import { fit } from "./model";

it("换模型时强度跟着走，不会自动落到 Ultra 和 Persistent", () => {
  const cases: [Effort, Effort[] | undefined, Effort][] = [
    ["high", ["low", "high", "ultra"], "high"], ["max", ["low", "high"], "high"], ["low", ["medium", "high"], "medium"],
    // 用户自己选着、新模型也有的，照旧
    ["ultra", ["high", "ultra"], "ultra"], ["persistent", ["ultra", "persistent"], "persistent"],
    ["persistent", ["low", "max", "ultra"], "max"], ["persistent", ["ultra"], "medium"], ["low", ["ultra", "high"], "high"], ["high", ["ultra"], "medium"],
    ["ultra", undefined, "medium"], ["high", undefined, "high"],
  ];
  expect(cases.map(([want, list]) => fit(want, list))).toEqual(cases.map(c => c[2]));
});
