import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Ask } from "../../product/contract";

vi.mock("./water", () => ({colorOf: () => ""}));
vi.mock("./bits", () => ({esc:String, logo:()=>""}));
vi.mock("./trace", () => ({callName:String}));
vi.mock("./tracks", () => ({}));
vi.mock("./tray", () => ({trayPush:vi.fn()}));
const ask: Ask = {id:"q",project:"p",talk:"t",kind:"choice",title:"选择",at:5,who:"codex",job:"a",jobs:["a","b"]};
beforeAll(async () => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("location", {hash:"",pathname:"/",search:""});
  vi.stubGlobal("sessionStorage", {getItem:()=>null,setItem:()=>{}});
  const { A } = await import("./live");
  Object.assign(A, {
    asks:[ask],
    projects:[{id:"p",boss:"claude",path:"",memo:[],spend:{}}],
    talks:[{id:"t",project:"p",at:1,boss:"claude",state:"wait",tokens:{},marks:[],rounds:[],ses:["b","a"].map(id=>({id,who:"codex"})),
      jobs:ask.jobs!.map(id=>({id,who:"codex",from:2,tokens:{},title:id,ses:id,state:"wait",hold:{}}))}],
  });
  const {refresh} = await import("./data");
  refresh();
  const {S} = await import("./state");
  Object.assign(S,{project:"p",talk:"t",sub:"b"});
});
afterAll(()=>vi.unstubAllGlobals());
it("合并卡：打开第二份也能回答",async()=>{
  const {asking} = await import("./act");
  expect(asking()).toBe(ask);
});
it("合并卡：每个成员状态与统计均为待确认，总控不重复计入",async()=>{
  const {runs,talk} = await import("./state");
  const {uses,jobChoice} = await import("./data");
  expect([jobChoice("a"), jobChoice("b"), jobChoice("c")]).toEqual([true, true, false]);
  expect.soft(runs().filter(r=>r.wait==="q").map(r=>r.sub)).toEqual(["a","b"]);
  expect(uses([talk()!]).filter(x=>x.wait).map(x=>[x.wait,x.hold,x.choices])).toEqual([[2,0,2]]);
});
it("合并卡：两份活都能看到待答标记，卡头不写第一份的序号",async()=>{
  const {talk} = await import("./state");
  const {askerOf} = await import("./ask");
  expect.soft(askerOf(ask,talk())).toBe("codex");
  expect(talk()!.marks.map(m=>m.sub)).toEqual(["a","b"]);
});

it("跨项目批准以后台范围为准，无范围时只能允许一次或拒绝",async()=>{
  const {askHtml}=await import("./ask");
  const run: Ask={...ask,kind:"run",title:"npm run check"};
  const actions=(a:Ask)=>[...askHtml(a).matchAll(/data-act="(yes|allowTalk|always|no)"/g)].map(m=>m[1]);
  expect(actions(run)).toEqual(["yes","no"]);
  const scoped={...run,area:{id:"other",name:"报表服务",path:"/workspace/reports"}};
  expect(actions(scoped)).toEqual(["yes","allowTalk","always","no"]);
  expect(askHtml(scoped)).toContain("只管这段对话");
  expect(askHtml(scoped)).toContain("管「报表服务」整个项目");
  expect(askHtml(scoped)).toContain("报表服务 · /workspace/reports");
});
