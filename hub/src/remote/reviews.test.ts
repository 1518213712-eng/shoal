import { expect, it } from "vitest";
import type { Ask } from "../../../shared/contract";
import { mobileReview } from "./reviews";

const ask:Ask={id:"a",kind:"run",who:"codex",at:42,project:"p",talk:"t",title:"运行测试"};
it("长于旧上限的参数仍能核对到最后一个字",()=>{
  const detail="说明\n".repeat(1300)+"--exact", extra="最后的参数";
  expect(mobileReview({...ask,detail,extra,why:"检查导出"},"Codex","壁纸生成"))
    .toEqual({id:"a",talk:"t",title:ask.title,who:"Codex",project:"壁纸生成",detail:detail+"\n"+extra,why:"检查导出"});
});
it("超预算的手机请求不发送半份参数，不提供允许操作",()=>{
  const x=mobileReview({...ask,title:"🌀".repeat(230),detail:"字".repeat(9000)},"Codex");
  expect(x.desktopOnly).toBe(true); expect(x.title.endsWith("…")).toBe(true);
  expect(x.detail).toBeUndefined(); expect(Buffer.byteLength(JSON.stringify(x))).toBeLessThan(1000);
});
