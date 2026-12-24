import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { input, rawCodes } from "./validate";

it("KeyboardEvent.code 表与 Swift 虚拟键码一一对应", () => {
  const source = readFileSync("native/input/Raw.swift", "utf8");
  const table = source.split("let rawCodes:")[1].split("\n]")[0];
  const pairs = [...table.matchAll(/"(\w+)":\s*(\d+)/g)].map(m => [m[1], Number(m[2])]);
  expect(pairs.length).toBeGreaterThan(110);
  expect(Object.fromEntries(pairs)).toEqual(rawCodes);
  for (const code of Object.keys(rawCodes)) {
    for (const state of [{ down: true }, { down: false }, { down: true, again: true }]) {
      expect(input({ k: "raw", code, ...state })).toBe(true);
    }
  }
});

it("拒绝未知键、非布尔、抬起时重复和夹带字段", () => {
  for (const bad of [{ code: "constructor" }, { code: "__proto__" }, { code: "A" }, { code: 0 }, { code: "KeyA " },
    { down: 1 }, { down: undefined }, { down: "false" }, { again: false }, { again: 1 }, { again: undefined },
    { down: false, again: true }, { mods: [] }, { seq: 1 }, { extra: true }]) {
    expect(input({ k: "raw", code: "KeyA", down: true, ...bad })).toBe(false);
  }
});
