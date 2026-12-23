import { expect, it } from "vitest";
import type { Ask } from "../../../shared/contract";
import { accepts, mobileReview } from "./reviews";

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
const question:Ask={...ask,kind:"choice",title:"卡片放在哪儿",options:[{title:"最上面",why:"一打开就看到",best:true},{title:"单独一页"}]};
it("选择题带着选项给手机，同时标成只能在电脑上确认，旧网页才不会当成批准",()=>{
  expect(mobileReview({...question,why:"不影响别的"},"Claude","天气")).toEqual({id:"a",talk:"t",who:"Claude",project:"天气",title:"卡片放在哪儿",why:"不影响别的",
    question:true,desktopOnly:true,options:[{title:"最上面",why:"一打开就看到",best:true},{title:"单独一页"}]});
  expect(mobileReview({...question,multi:true},"Claude")).toMatchObject({question:true,multi:true});
  // 要自己写的、太长的：没有选项，手机上答不了
  expect(mobileReview({...question,options:undefined,multi:true},"Claude")).toEqual({id:"a",talk:"t",who:"Claude",title:"卡片放在哪儿",question:true,desktopOnly:true});
  const long=mobileReview({...question,detail:"字".repeat(9000)},"Claude");
  expect(long).toEqual({id:"a",talk:"t",who:"Claude",title:"卡片放在哪儿",question:true,desktopOnly:true});
});
it("手机回来的选项要是这道题里的；没看到选项就按出来的拒绝不算",()=>{
  const one=mobileReview(question,"Claude"), many=mobileReview({...question,multi:true},"Claude"), own=mobileReview({...question,options:undefined},"Claude");
  expect(accepts(one,true,["单独一页"])).toBe(true);
  for (const [ok,picks] of [[true,undefined],[true,[]],[true,["别的"]],[true,["最上面","单独一页"]],[false,undefined],[false,["最上面"]]] as [boolean,string[]?][]) expect(accepts(one,ok,picks)).toBe(false);
  expect([accepts(many,true,["最上面","单独一页"]),accepts(many,false),accepts(many,true,["最上面","最上面"]),accepts(many,true,["最上面","别的"]),accepts(many,true)]).toEqual([true,true,false,false,false]);
  expect([accepts(own,true,["最上面"]),accepts(own,true),accepts(own,false)]).toEqual([false,false,false]);
  // 批准类照旧
  const run=mobileReview(ask,"Codex"), long=mobileReview({...ask,detail:"字".repeat(9000)},"Codex");
  expect([accepts(run,true),accepts(run,false),accepts(run,true,["允许"]),accepts(long,true),accepts(long,false)]).toEqual([true,true,false,false,true]);
});

it("显示相同、空白或超出传输上限的选项留给电脑处理", () => {
  for (const titles of [["A B", "A  B"], [" "], ["a".repeat(4097)], Array.from({length: 33}, (_, i) => String(i))]) {
    const a = mobileReview({ ...question, multi: true, options: titles.map(title => ({ title })) }, "Claude");
    expect(a.options).toBeUndefined();
    expect(accepts(a, true, [titles[0]!])).toBe(false);
    expect(accepts(a, false)).toBe(false);
  }
});
