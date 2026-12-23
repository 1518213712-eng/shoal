import { none } from "../engine/types";
import { expect, it } from "vitest";
import type { Job, Lane, Member } from "../../../product/contract";
import { lanesText, laneUpdate, memoUpdate, resultsText, skillList } from "./prompts";

const lanes = ["<lanes>", ...Array.from({length:6},(_,i)=>"- task-"+i+": 制作场景 (图形和排版). Candidates: codex = Codex (quota plenty); claude = Claude"), "</lanes>"];
const full = lanes.join("\n");
const memo = Array.from({length:30},(_,i)=>({id:"m"+i, at:i+1, text:"第 "+i+" 项  "+("字".repeat(258))}));

it("分工不变不发，额度跨档只补一行，删改结构时覆盖完整表",()=>{
  expect(laneUpdate(full,full)).toBe("");
  const diff=laneUpdate(full, full.replace("plenty","low"));
  expect(diff).toContain("task-0:");
  expect(diff).not.toContain("task-1:");
  expect(diff.length).toBeLessThan(full.length/2);
  for (const next of [full.replace("task-0","build"),lanes.filter((_,i)=>i!==3).join("\n"),full.replace("</lanes>","Specialists\n</lanes>")])
    expect(laneUpdate(full,next)).toBe(next);
});

it("只发送新增的记忆，编辑、关闭、超出预算后清除旧内容",()=>{
  const first=memoUpdate(memo.slice(0,4));
  expect(memoUpdate(memo.slice(0,4),first.keys).text).toBe("");
  const plus=memoUpdate(memo.slice(0,5),first.keys);
  expect(plus.text).toContain("第 4 项"); expect(plus.text).not.toContain("第 2 项");
  const edit=memoUpdate([{...memo[0]!,at:42,text:"新文字"}, ...memo.slice(1,4)],first.keys);
  expect(edit.text).toContain("replaces ALL"); expect(edit.text).toContain("新文字"); expect(edit.text).not.toContain("第 0 项");
  const off=memoUpdate([{...memo[0]!,off:true}],edit.keys);
  expect(off.text).toContain("Ignore all previous"); expect(off.keys).toEqual([]);
  const latest=memoUpdate(memo,first.keys);
  expect(latest.text).toContain("replaces ALL"); expect(latest.text).toContain("第 29 项");
  expect(latest.keys).not.toContain("m0@1");
  expect(latest.text.length).toBeLessThanOrEqual(4100);
  expect(memoUpdate(memo,latest.keys).text).toBe("");
});

it("换来源和正文更新不能被相同的技能短索引掩盖",()=>{
  const ref={file:"/tmp/first",desc:"写作",name:"write",version:"v1"};
  const orig=skillList([ref]);
  for(const changed of [{...ref,file:"/tmp/second"},{...ref,version:"v2"}]){
    const next=skillList([changed]);
    expect(next.text).toBe(orig.text); expect(next.revision).not.toBe(orig.revision);
    expect(next.text).not.toContain("/tmp/");
  }
});

it("候选说明相同时只列一次，额度仅补说明，模型或强度不同不能共用", () => {
  const member: Member = { id:"codex", name:"Codex", base:"codex", harness:"codex", kind:"sub", state:"ready", models:[] };
  const lanes: Lane[] = ["a","b","c"].map(id => ({ id, name:id, hint:"", team:[{who:"codex"}], how:"auto", spare:[] }));
  const show = (q:number) => lanesText(lanes,[member],()=>true,()=>q);
  const full = show(90);
  expect(full.match(/quota plenty/g)).toHaveLength(1);
  expect(full.match(/Candidates: codex/g)).toHaveLength(3);
  expect(laneUpdate(full, show(70))).toBe("");
  const low = laneUpdate(full, show(10));
  expect(low).toContain("who codex: Codex (quota low)");
  expect(low).not.toContain("Candidates:");
  for (const change of [{model:"other"}, {effort:"high" as const}]) {
    lanes[0]!.team = [{who:"codex", ...change}];
    expect(show(10)).not.toContain("who codex:");
    expect(laneUpdate(full, show(10))).toBe(show(10));
  }
});

it("技能摘要缩短不改变原文、授权列表和搜索提示，截断不切断代理对", () => {
  const refs = Array.from({length:500}, (_,i)=>({name:"skill-"+i, file:"/tmp/"+i, desc:"x".repeat(43)+"🦈"+"keyword"}));
  const one = skillList(refs.slice(0,1));
  const start = "Use for checking database queries";
  const words = skillList([{...refs[0]!, desc:start+" automatically"}]);
  expect(words.text).toContain(start+"\n");
  expect(one.text).not.toMatch(/keyword|[\uD800-\uDBFF]/);
  const many = skillList(refs);
  expect(many.refs).toBe(refs);
  expect(many.refs.at(-1)?.desc).toContain("keyword");
  expect(many.text).toContain("read_skill with query");
});

it("叫醒时去重状态和错误，保留改动、用户叫停和相互矛盾的报告", () => {
  const job: Job = { id:"1", ses:"1", who:"codex", lane:"build", title:"test", state:"done", tokens:none(), from:1, steps:1, task:"test", files:["a.ts"] };
  const show = (result:string, cut?:Job["cut"]) => resultsText([{ n:"j1", name:"Codex", job:{...job,result,cut}, error:result }]);
  expect(show("PASS tests").match(/PASS/g)).toHaveLength(1);
  expect(show("PASS tests, build failed")).toContain("FAIL, changed a.ts\nPASS tests, build failed");
  expect(show("timeout","error").match(/timeout/g)).toHaveLength(1);
  expect(show("partial","you")).toContain("STOPPED by the user. Retry only on request, changed a.ts\npartial");
});
