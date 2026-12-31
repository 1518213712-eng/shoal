import { expect, it } from "vitest";
import { decisions } from "./decisions";

it("按时间分到唯一一页，重复回执不重复显示，删对话释放", () => {
  const item = { talk:"t", title:"test", action:"talk" as const };
  for (const at of [31,11,21,11]) decisions.set(String(at),{...item,at});
  expect(decisions.page("t",11,31).map(x=>x.at)).toEqual([11,21]);
  expect(decisions.page("t",31,Infinity).map(x=>x.at)).toEqual([31]);
  decisions.delete("t");
  expect(decisions.page("t",0,Infinity)).toEqual([]);
});

it("每段保留最近三百条，重连移除已删除对话", () => {
  for (let at=0;at<305;at++) decisions.set("d"+at,{talk:"a",title:"test",action:"yes",at});
  expect(decisions.page("a",0,Infinity)).toHaveLength(300);
  expect(decisions.page("a",0,6).map(x=>x.at)).toEqual([5]);
  decisions.retain(new Set(["b"]));
  expect(decisions.page("a",0,Infinity)).toEqual([]);
});
