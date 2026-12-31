import { expect, test } from "vitest";
import { versionHint } from "./version";

test.each([
  ["0.3.7", "0.3.7", undefined],
  ["0.3.7", "0.3.10", "请刷新网页"],
  ["0.4.0", "0.3.10", "请更新电脑版"],
  ["0.3.7", undefined, undefined],
  ["0.3.7", "unknown", undefined],
])("网页 %s，电脑 %s", (web, mac, expected) => {
  expect(versionHint(web!, mac)).toBe(expected);
});
