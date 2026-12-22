import { expect, it } from "vitest";
import { splitTextChunks } from "./keyboard";

it("恰好落在边界的文字不多切一段", () => {
  const raw = "a".repeat(1998) + "😀";
  expect(splitTextChunks(raw)).toEqual([raw]);
});

it("连续表情不拆代理对，所有分块拼回原文", () => {
  const raw = "a".repeat(1999) + "😀😀";
  const chunks = splitTextChunks(raw);
  expect(chunks.join("")).toBe(raw);
  for (const chunk of chunks) expect(() => encodeURIComponent(chunk)).not.toThrow();
});

it("短文字保持单段", () => {
  expect(splitTextChunks("你好😀")).toEqual(["你好😀"]);
});
