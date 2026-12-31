import { expect, it } from "vitest";
import type { Job, Step } from "../../../product/contract";
import { changes, lineCount, paths, returned, summary, timings } from "./metrics";
import { columns, comparison, ordered } from "./numbers";
import { parse } from "./parse";

const job=(id:string,x:Partial<Job>={})=>({id,from:1,to:10,state:"done",title:"测试",who:"codex",files:[],...x}) as Job;
const round={from:1,to:21};
it("没有开始、结束或结束早于开始时不补时间",()=>{
  const jobs=[job("a",{from:undefined}),job("b",{to:undefined}),job("c",{from:11})];
  expect(paths(jobs)).toHaveLength(2);
  expect(summary(round,jobs)?.spans).toEqual([]);
  expect(summary({from:1},jobs)).toBeUndefined();
  expect(summary({from:NaN,to:2},jobs)).toBeUndefined();
});
it("老对话无动静记录不推断卡住，断掉和外部空结果不算交回",()=>{
  const j=job("a");
  expect(paths([j])[0][0].trail).toBeUndefined();
  expect(returned(j)).toBe(true);
  expect(returned(job("b",{cut:"you"}))).toBe(false);
  expect(returned(job("c",{ext:"cli"}))).toBe(false);
  expect(returned(job("d",{hold:{},state:"work"}))).toBe(false);
});
it("同名同成员跨目录再次派活保留独立文件",()=>{
  const jobs=[job("a",{dir:"/a",files:["src/a"]}), job("b",{dir:"/b",from:11,to:15,files:["src/a","/b/src/a"]})];
  expect(summary(round,jobs)?.files).toEqual(["/a/src/a","/b/src/a"]);
});
it("40 件活合并四道，重叠只计一次",()=>{
  const jobs=Array.from({length:40},(_,i)=>job(String(i),{who:String(i%4),from:1+i%4,to:10+i%4}));
  expect(paths(jobs).map(g=>g.length)).toEqual([10,10,10,10]);
  expect(summary(round,jobs)?.busy).toBe(12);
});
it("并行取并集、文件去重、相邻轮次不串",()=>{
  const result=summary(round,[job("a",{files:["a"]}),job("b",{from:4,to:15,files:["a","b"]}),job("c",{from:21,to:30})]);
  expect(result).toMatchObject({ms:20,busy:14,files:["a","b"],longest:{id:"b"}});
});
it("步骤只算相邻有效开始时刻，失败不算作写入",()=>{
  const list=[1,3,2,0,8].map((at,i)=>({at,verb:"edit",what:"f"+i,ok:i===1,out:"@@ -1 +1 @@\n-old\n+new"} as Step));
  expect(timings(list)).toEqual([2,undefined,undefined,undefined,undefined]);
  expect([...changes(list,1,10).keys()]).toEqual(["f1"]);
  expect(lineCount(list[1].out!)).toBe(2);
  expect(lineCount("没有补丁")).toBeUndefined();
});
it("拒绝混合单位、空单元格、负数和不足三行",()=>{
  const rows=(...a:string[])=>a.map(x=>["x",x]);
  expect(columns(rows("1 ms","2 ms","0 ms"))[0].max).toBe(2);
  for (const x of ["","-2 ms","3 s","3"]) expect(columns(rows("1 ms","2 ms",x))).toEqual([]);
  expect(columns(rows("1","2"))).toEqual([]);
  expect(ordered(["1","2","3","4","5"])).toBe(true);
  expect(ordered(["1","2","3","3","5"])).toBe(false);
});
it("只接受有明确方向、单位一致的前后数据",()=>{
  expect(comparison("点按 320→64 毫秒")).toMatchObject({before:320,after:64});
  expect(comparison("点按 320 s→64 毫秒")).toBeUndefined();
  expect(comparison("点按 320 - 64")).toBeUndefined();
});
it("流程和时序整段识别，未知命令保留代码",()=>{
  expect(parse("graph TD;A[读] --> B --> C")?.edges).toHaveLength(2);
  expect(parse("sequenceDiagram\nA-->>B: OK")?.edges[0].dashed).toBe(true);
  expect(parse("graph TD;A --> B;click A https://example.org")).toBeUndefined();
  expect(parse("graph TD;A --> A")).toBeUndefined();
});
it("流程图每节点只入一层，判断分支可标字，有环和 13 个节点退回原文",()=>{
  const graph=parse("flowchart LR; A[缓存] --> B{过期}; B -->|是| C; B -->|否| D; C --> D");
  expect(graph?.levels).toEqual([["A"],["B"],["C"],["D"]]);
  expect(graph?.decisions.has("B")).toBe(true);
  expect(graph?.edges[1].caption).toBe("是");
  expect(parse("graph LR;A --> B --> A")).toBeUndefined();
  expect(parse("graph LR;"+Array.from({length:13},(_,i)=>"n"+i).join("-->"))).toBeUndefined();
});
