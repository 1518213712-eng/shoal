import {expect,it} from "vitest";
import {summarize,verification} from "./report";
it("前面的零失败不能掩盖靠后的失败或未跑项目",()=>{
  expect(verification("PASS 0 failed, failures: 0")).toBe("PASS");
  for(const state of ["未通过","仍有 10 个失败","UNVERIFIED"]){
    const report = summarize("PASS 0 failed "+"a".repeat(640)+"\n"+state,400);
    expect(report).toContain(state);
    expect(report.length).toBeLessThanOrEqual(400);
    expect(verification(report)).toBe(state==="UNVERIFIED"?"UNVERIFIED":"FAIL");
  }
});

it("摘要不重复开头的失败，简短结论后面的未验项不能被详情分隔符吃掉", () => {
  expect(summarize("PASS\n\nFixed search", 400)).toContain("Fixed search");
  const first = "PASS Fixed the parser. 12 checks passed.";
  expect(summarize(first + "\r\n\r\nDetails", 400)).toBe(first);
  const late = summarize(first + "\n\n" + "x".repeat(600) + "\nUNVERIFIED network", 400);
  expect(verification(late)).toBe("UNVERIFIED");
  const failure = summarize("FAIL missing input\n" + "x".repeat(600), 400);
  expect(failure.match(/missing input/g)).toHaveLength(1);
});

it.each([
  ["PASS｜三条已修复，回归测试均改前失败、改后通过。\n\n全部 182/182。", "PASS"],
  ["PASS：写失败或中途崩溃都能还原，重试失败时保留原件。", "PASS"],
  ["PASS Fixed the retry. The new test failed before the change and passes now.", "PASS"],
  ["PASS 改前 5 条失败，改后全过。", "PASS"],
  ["PASS｜三处修复完成，无未完成项。\n\n改前 11 个回归用例全部失败，改后通过。", "PASS"],
  ["PASS Retries after a failed read.", "PASS"],
  ["PASS｜已加按键保护，首键发送前接入，失败照常发送。", "PASS"],
  ["PASS：读不到就跳过，失败时照旧关闭，失败不重试。", "PASS"],
  ["PASS｜失败照常发送。真实接入耗时未测。", "UNVERIFIED"],
  ["PASS 修了三处，失败仍存在", "FAIL"],
  ["PASS 主要功能好了，构建失败", "FAIL"],
  ["PASS tests, build failed", "FAIL"],
  ["PASS 12 checks passed, 2 failed", "FAIL"],
  ["PASS 还有 1 条测试失败", "FAIL"],
  ["PASS 主要功能好了\nFAIL 断线重连", "FAIL"],
  ["PASS 修好了，按要求未测点击延迟。", "UNVERIFIED"],
  ["FAIL｜暂缓发布。其余 439/439 全过。", "FAIL"],
  ["UNVERIFIED no device", "UNVERIFIED"],
  ["改好了，但有一处失败", "FAIL"],
])("报告自己写的结论优先：%s", (text, label) => {
  expect(verification(text)).toBe(label);
});
