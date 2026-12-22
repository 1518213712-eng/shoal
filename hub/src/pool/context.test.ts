import { expect, it } from "vitest";
import { laneUpdate, memoUpdate, skillList } from "./prompts";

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
