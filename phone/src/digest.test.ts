import { createHash } from "node:crypto";
import { it, expect } from "vitest";
import { Sha256 } from "./digest";

it("一块一块算出来的和系统 SHA-256 一致，包括尾块跨界、大小不齐的块", () => {
  for (const size of [0, 1, 55, 56, 63, 64, 65, 130000, 1048577]) {
    const bytes = new Uint8Array(size).map((_, i) => i % 251), want = createHash("sha256").update(bytes).digest("hex");
    expect(new Sha256().update(bytes).hex()).toBe(want);
    const sum = new Sha256();
    for (let at = 0, step = 1; at < size; at += step, step = step * 3 % 70001) sum.update(bytes.subarray(at, at + step));
    expect(sum.hex()).toBe(want);
    // 问过一次结果，还能接着往里加
    expect(sum.update(bytes).hex()).toBe(createHash("sha256").update(bytes).update(bytes).digest("hex"));
  }
});
