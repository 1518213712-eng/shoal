import { expect, it } from "vitest";
import cases from "./mobile/prose.json";
import words from "./mobile/words.json";
import { latin, prose, type Block } from "./prose";

it.each(cases.map((c) => [c.text.slice(0, 24), c] as const))("样例：%s", (_, c) => {
  expect(prose(c.text)).toEqual(c.blocks);
  expect(latin(c.text)).toBe(c.latin);
});
it("演示用的那条回复每种块都有，两种语言排出来一样", () => {
  const kinds = (s: string) => prose(s).map((b: Block) => b.t);
  expect(new Set(kinds(words.remote.zh.reply))).toEqual(new Set(["p", "h", "li", "code", "table", "quote"]));
  expect(kinds(words.remote.en.reply)).toEqual(kinds(words.remote.zh.reply));
});
it("三万字的回复拆得够快，边写边排不卡", () => {
  const text = (words.remote.zh.reply + "\n\n").repeat(80).slice(0, 30000);
  // 取几次里最快的：量的是拆得快不快，不是电脑忙不忙。
  const took = Array.from({ length: 5 }, () => { const at = performance.now(); prose(text); return performance.now() - at; });
  expect(Math.min(...took)).toBeLessThan(120);
});
