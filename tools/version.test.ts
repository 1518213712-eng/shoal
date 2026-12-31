import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

test("Mac、锁文件和 iOS 所有构建配置使用同一个发布版本", () => {
  const read = (file: string) => readFileSync(file, "utf8");
  const { version } = JSON.parse(read("package.json"));
  expect(version).toMatch(/^\d+\.\d+\.\d+$/);
  const lock = JSON.parse(read("package-lock.json"));
  expect(lock.version).toBe(version);
  expect(lock.packages[""].version).toBe(version);
  for (const file of ["ios/project.yml", "ios/Shoal.xcodeproj/project.pbxproj"]) {
    const entries = [...read(file).matchAll(/^\s*MARKETING_VERSION\s*[:=]\s*["']?([^"'\s;]+)/gm)];
    expect(entries.length, file).toBeGreaterThan(0);
    for (const [, value] of entries) expect(value, file).toBe(version);
  }
});
