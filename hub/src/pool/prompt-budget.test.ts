import { expect, it } from "vitest";
import { LEAD, READ_SKILL, REPORT, SOLO, WORKER } from "./prompts";

it("报告必填任务号，续页和技能重读都是可选参数", () => {
  const offset = { type: "integer", minimum: 0 };
  expect(REPORT.inputSchema).toMatchObject({
    required: ["job"], properties: { job: { type: "string" }, offset }, additionalProperties: false,
  });
  expect(READ_SKILL.inputSchema).toMatchObject({
    properties: { offset, again: { type: "boolean" } }, additionalProperties: false,
  });
  expect(READ_SKILL.inputSchema.required).toBeUndefined();
  expect(READ_SKILL.description).toMatch(/again only.*same page/);
});

it("角色和分页工具合计不超过原字符预算", () => {
  // 只测本次涉及的常量，其他工具和按轮变化的内容由 tools/try/tokens.ts 分项统计。
  const skill = JSON.stringify(READ_SKILL).length;
  const report = JSON.stringify(REPORT).length;
  expect(LEAD.length + report + skill).toBeLessThanOrEqual(2711 + 189 + 272);
  expect(SOLO.length + skill).toBeLessThanOrEqual(1138 + 272);
  expect(WORKER.length + skill).toBeLessThanOrEqual(1053 + 272);
});
