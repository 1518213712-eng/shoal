import { expect, it } from "vitest";
import { REST, slipped, yields } from "./hands";

const box = { here: true, mine: false, draft: false, typed: 0, now: 10_000 };

it("正写着的时候不让，手停下来、框也空着才让", () => {
  expect(yields(box)).toBe(true);
  expect(yields({ ...box, draft: true })).toBe(false); // 写了一半去想事情，停多久都不让
  expect(yields({ ...box, typed: box.now - 100 })).toBe(false); // 刚发出去一句，多半还要接着写
  expect(yields({ ...box, typed: box.now - REST })).toBe(true);
  expect(yields({ ...box, typed: -Infinity })).toBe(true); // 打开以后还没敲过字
});

it("刚切到这段对话的直接让；已经在答的不会半路收回", () => {
  expect(yields({ ...box, here: false, draft: true, typed: box.now })).toBe(true);
  expect(yields({ ...box, mine: true, draft: true, typed: box.now })).toBe(true);
});

it("刚让出去就敲进来的字要还回去，过了一会儿写的就是在回答", () => {
  expect(slipped(1000, 1000 + 150)).toBe(true);
  expect(slipped(1000, 1000 + REST)).toBe(false);
  expect(slipped(-Infinity, 5)).toBe(false); // 自己点的「写明理由」，或者切对话带过来的
});
