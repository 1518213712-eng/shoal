import { createHash } from "node:crypto";
import { it, expect } from "vitest";
import { localDigest } from "./digest";

it("局域网文件校验和系统 SHA-256 一致，包括尾块跨界", async () => {
  for (const size of [0, 1, 55, 56, 63, 64, 65, 130000, 1048577]) {
    const bytes = new Uint8Array(size).map((_, i) => i % 251);
    expect(await localDigest(bytes.buffer)).toBe(createHash("sha256").update(bytes).digest("hex"));
  }
});
