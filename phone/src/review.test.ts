import { expect,it } from "vitest";
import type { PhoneTalk } from "../../shared/remote";
import { findMatchingAsk } from "./review";
const k = {id:"k",boss:"Codex",jobs:[],now:"同名命令"} as unknown as PhoneTalk;
const old = {id:"a",who:"Codex",title:"同名命令"};
it("不同项目即便成员同名也不得串审批，旧版只认唯一且明确的请求",()=>{
  const other={...old,talk:"other"}, here={...old,id:"b",talk:"k"};
  expect(findMatchingAsk([other],k)).toBeUndefined();
  expect(findMatchingAsk([other,here],k)).toEqual(here);
  expect(findMatchingAsk([old,other],k)).toBeUndefined();
  expect(findMatchingAsk([old],k)).toEqual(old);
  expect(findMatchingAsk([old,{...old,id:"two"}],k)).toBeUndefined();
});
