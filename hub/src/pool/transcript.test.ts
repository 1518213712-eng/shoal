import { expect, it } from "vitest";
import { Transcript } from "./transcript";

it("回放时改时间的消息移到末尾，其他条目的索引同步，步骤更新不重复",()=>{
  const tr = new Transcript([{t:"say",at:1,id:"a",text:"1"},{t:"say",at:2,id:"b",text:"2"},{t:"steps",at:3,id:"s",list:[]}]);
  tr.item({t:"say",at:4,id:"a",text:"3"});
  tr.add("b","4"); tr.add("a","5");
  const s = {verb:"read" as const, at:4, id:"i", what:"file"};
  tr.step("s",s); tr.step("s",{...s,ok:true});
  expect(tr.items.map(x=>x.id)).toEqual(["b","s","a"]);
  expect(tr.get("s")).toMatchObject({list:[{...s,ok:true}]});
  expect(tr.get("a")).toMatchObject({text:"35"});
  expect(tr.get("b")).toMatchObject({text:"24"});
  tr.item({t:"steps",at:3,id:"s",list:[]});
  tr.step("s",{...s,id:"j"}); tr.step("s",s);
  expect(tr.get("s")).toMatchObject({list:[{...s,id:"j"},s]});
});
