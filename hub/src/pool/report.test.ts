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
