import { expect, it } from "vitest";
import type { Ask } from "../../../shared/contract";
import type { Member, Talk } from "../../../product/contract";
import { accepts, mobileReview, origin } from "./reviews";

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
  for (const titles of [["é", "e\u0301"], ["A B", "A  B"], [" "], ["a".repeat(4097)], Array.from({length: 33}, (_, i) => String(i))]) {
    const a = mobileReview({ ...question, multi: true, options: titles.map(title => ({ title })) }, "Claude");
    expect(a.options).toBeUndefined();
    expect(accepts(a, true, [titles[0]!])).toBe(false);
    expect(accepts(a, false)).toBe(false);
  }
});

it("同一家接着几件活时按 job 认，不按人名；总控自己问的不带派发人", () => {
  const members = [{ id: "claude", base: "claude", name: "Claude" }, { id: "codex", base: "codex", name: "Codex" },
    { id: "mine", base: "", name: "小助手", agent: { of: "codex" } }] as unknown as Member[];
  const talk = { jobs: [{ id: "j1", who: "codex", title: "编译" }, { id: "j2", who: "codex", title: "测试" }, { id: "j3", who: "mine", title: "检查" }], ses: [] } as unknown as Talk;
  const by = { name: "Claude", face: "claude" };
  const from = (a: Partial<Ask>) => origin({ ...ask, ...a }, members, talk);
  expect(from({ job: "j1", by: "claude" })).toEqual({ who: "Codex", face: "codex", by, task: "编译" });
  expect(from({ job: "j2", by: "claude" }).task).toBe("测试");
  expect(from({ job: "j3", by: "claude", who: "mine" })).toEqual({ who: "小助手", face: "codex", by, task: "检查" });
  expect(from({ who: "claude" })).toEqual({ who: "Claude", face: "claude" });
  // 那件活已经找不到了：不拿同名的顶上
  expect(from({ job: "gone", by: "claude" })).toEqual({ who: "Codex", face: "codex", by });
  expect(origin({ ...ask, who: "left" }, members)).toEqual({ who: "left" });
});
it("同一家同时开着两个对话：卡片上的名字和列表一样带号", () => {
  const members = [{ id: "claude", base: "claude", name: "Claude" }, { id: "codex", base: "codex", name: "Codex" }] as unknown as Member[];
  const talk = { boss: "claude", ses: [{ id: "s1", who: "codex" }, { id: "s2", who: "codex" }],
    jobs: [{ id: "j1", who: "codex", ses: "s1", title: "编译", from: 1 }, { id: "j2", who: "codex", ses: "s2", title: "测试", from: 2 }] } as unknown as Talk;
  expect(["j1", "j2"].map(job => origin({ ...ask, job, by: "claude" }, members, talk).who)).toEqual(["Codex", "Codex 2"]);
});
it("完整版和短版都带谁派的、哪件活，短版的标题截短", () => {
  const by = { name: "Claude", face: "claude" }, from = { face: "codex", by, task: "长".repeat(300) };
  expect(mobileReview(ask, "Codex", "天气", from)).toMatchObject(from);
  const short = mobileReview({ ...ask, detail: "字".repeat(9000) }, "Codex", "天气", from);
  expect(short).toMatchObject({ face: "codex", by, task: "长".repeat(60) + "…", desktopOnly: true });
  expect(short.detail).toBeUndefined();
});

it("合并卡不标第一份的标题和序号，旧手机能按原选项回答",()=>{
  const a = {...question,job:"j1",jobs:["j1","j2"],why:"两份任务"};
  const talk = {jobs:["j1","j2"].map(id=>({id,who:a.who,title:id,ses:id})),ses:[]} as unknown as Talk;
  const src = origin(a,[],talk);
  expect(src.task).toBeUndefined();
  expect(src.who).toBe(a.who);
  const review = mobileReview(a,src.who,undefined,src);
  expect(review).toMatchObject({title:a.title,why:a.why,options:a.options});
  expect(accepts(review,true,[a.options![1]!.title])).toBe(true);
});

import { phone } from "./validate";
it("手机授权只接受可核对项目的普通批准",()=>{
  const review=mobileReview({...ask,area:{id:"p",name:"天气",path:"/demo"}},"Codex");
  expect(review.area).toBe("天气");
  for(const keep of ["talk","always"] as const){
    const msg={t:"answer",id:"a",ok:true,keep};
    expect(phone(msg)).toBe(true);
    for(const patch of [{ok:false},{picks:[]},{keep:"else"}])expect(phone({...msg,...patch})).toBe(false);
    expect(accepts(review,true,undefined,keep)).toBe(true);
    for(const a of [mobileReview(ask,"c"),mobileReview(question,"c"),{...review,desktopOnly:true as const}])
      expect(accepts(a,true,undefined,keep)).toBe(false);
  }
});
it("旧手机不带 keep，旧电脑不带 area，单次和拒绝仍有效",()=>{
  const a=mobileReview(ask,"c");
  for(const ok of [true,false]){
    expect(phone({t:"answer",id:a.id,ok})).toBe(true);
    expect(accepts(a,ok)).toBe(true);
  }
});
