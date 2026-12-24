// 动手攻一遍：手机上的「允许」只能在电脑规则内作数（hub/src/remote/reviews.ts）。
// accepts() 是电脑这边对手机回复的最终裁决；mobileReview() 决定给手机看什么。
// 跑：vitest run hub/src/remote/attack-approve.test.ts
import { expect, it } from "vitest";
import type { Ask } from "../../../shared/contract";
import type { MobileReview } from "../../../product/phone";
import { accepts, mobileReview } from "./reviews";

const ask = (over: Partial<Ask>): Ask => ({ id: "a1", project: "p", talk: "t", who: "claude", at: 1, kind: "run", title: "rm -rf", ...over });

it("P1 普通批准：允许一次 OK；带 picks 伪装成选择题答案被拒；拒绝 OK", () => {
  const r = mobileReview(ask({ kind: "run", title: "npm i" }), "claude");
  expect(r.question).toBeUndefined();
  expect(accepts(r, true)).toBe(true);
  expect(accepts(r, true, ["x"])).toBe(false);
  expect(accepts(r, false)).toBe(true);
});

it("P2 没看过全文（desktopOnly）的普通请求：手机不能说允许，只能拒绝", () => {
  // 构造超长 → 回退成 desktopOnly 摘要版（没有 options）
  const big = mobileReview(ask({ kind: "run", title: "x".repeat(30000), detail: "y".repeat(30000) }), "claude");
  expect(big.desktopOnly).toBe(true);
  expect(big.question).toBeUndefined();
  expect(accepts(big, true)).toBe(false);  // 允许被挡
  expect(accepts(big, false)).toBe(true);  // 拒绝可以
});

it("P3 选择题不能被当成批准：ok:true 但没选项 → 拒", () => {
  const q = mobileReview(ask({ kind: "choice", title: "选哪个", options: [{ title: "A" }, { title: "B" }] }), "claude");
  expect(q.question).toBe(true);
  expect(q.desktopOnly).toBe(true);     // 旧网页会显示「在电脑上确认」
  expect(q.options?.length).toBe(2);
  expect(accepts(q, true)).toBe(false);          // 当成批准
  expect(accepts(q, true, [])).toBe(false);       // 空选
  expect(accepts(q, true, ["A"])).toBe(true);      // 正常单选
  expect(accepts(q, true, ["C"])).toBe(false);     // 选项不存在
  expect(accepts(q, true, ["A", "B"])).toBe(false); // 单选题多选
  expect(accepts(q, true, ["A", "A"])).toBe(false); // 重复
  expect(accepts(q, false)).toBe(false);          // 单选题「都不选」无效（不能当停下用）
});

it("P4 多选题：都不选=停下 OK；多选 OK；选项必须都在题里", () => {
  const q = mobileReview(ask({ kind: "choice", title: "勾几个", multi: true, options: [{ title: "A" }, { title: "B" }, { title: "C" }] }), "claude");
  expect(q.multi).toBe(true);
  expect(accepts(q, false)).toBe(true);            // 多选题可「都不选」
  expect(accepts(q, false, ["A"])).toBe(false);     // 拒绝不该带 picks
  expect(accepts(q, true, ["A", "B"])).toBe(true);
  expect(accepts(q, true, ["A", "Z"])).toBe(false);
  expect(accepts(q, true, ["A", "A"])).toBe(false);
});

it("P5 选项同名或超范围 → 不下发 options，只能回电脑（不可在手机无歧义作答）", () => {
  const dup = mobileReview(ask({ kind: "choice", title: "q", options: [{ title: "同" }, { title: "同" }] }), "claude");
  expect(dup.options).toBeUndefined();
  expect(dup.desktopOnly).toBe(true);
  expect(accepts(dup, true, ["同"])).toBe(false);
  expect(accepts(dup, false)).toBe(false);
  // 选项标题超长同样不可用
  const long = mobileReview(ask({ kind: "choice", title: "q", options: [{ title: "x".repeat(5000) }, { title: "y" }] }), "claude");
  expect(long.options).toBeUndefined();
});

it("P6 选项文本按 NFC 规范化去重：视觉等价的重复算重复，拒下发", () => {
  // é = U+00E9 与 e+U+0301 视觉相同；规范化后应判为重复
  const q = mobileReview(ask({ kind: "choice", title: "q", options: [{ title: "caf\u00e9" }, { title: "cafe\u0301" }] }), "claude");
  expect(q.options).toBeUndefined();
});

it("P7 picks 必须严格匹配下发的选项原文；首尾空白/大小写变体不算", () => {
  const q = mobileReview(ask({ kind: "choice", title: "q", options: [{ title: "Yes" }, { title: "No" }] }), "claude");
  expect(accepts(q, true, [" Yes"])).toBe(false);
  expect(accepts(q, true, ["yes"])).toBe(false);
  expect(accepts(q, true, ["Yes"])).toBe(true);
});

it("P8 旧网页用「拒绝」糊弄选择题：question && ok:false 且非多选 → 不作数", () => {
  const single = mobileReview(ask({ kind: "choice", title: "q", options: [{ title: "A" }, { title: "B" }] }), "claude") as MobileReview;
  expect(single.multi).toBeUndefined();
  expect(accepts(single, false)).toBe(false);
});
