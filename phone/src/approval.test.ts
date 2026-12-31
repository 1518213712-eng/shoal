import { expect, it } from "vitest";
import { approvalHeading, hiddenLines, previewTitle, scopeDetail } from "./approval";

it("卡头和两种授权确认保留同名项目的目录",()=>{
  const target="天气小站（工作/天气）";
  expect(approvalHeading({task:"打包",area:target,project:"天气小站"})).toContain(target);
  for(const key of ["talk","always"] as const)
    expect(scopeDetail(key,"Codex",target,"zh")).toContain(target);
});

it("完整保留重复开头的行，按排版逐段数，不算间距",()=>{
  const same="echo hello\n".repeat(18);
  expect(previewTitle(same+"1",same+"2")).toEqual(same+"2");
  for(const count of [12,42,102]){
    expect(hiddenLines(128,[
      {top:24,height:count*20.8,line:20.8},
      {top:24+count*20.8+10,height:18.9,line:18.9}
    ])).toBe(count-5+1);
  }
});
