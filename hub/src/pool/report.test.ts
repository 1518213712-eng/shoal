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
