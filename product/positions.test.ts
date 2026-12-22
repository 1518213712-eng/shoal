import { it, expect } from "vitest";
import { atId, forgetRows, putRow, removeRow } from "./positions";

it("追加、更新、移动、删除与原顺序逐条对照，多段对话交错也不串线",()=>{
  type Entry = {id:string;at:number; value:number};
  const a = Array.from({length:7},()=>Array.from({length:220},(_,i)=>({id:String(i),at:i,value:-1})));
  const b = structuredClone(a);
  let seed=32349;
  const rand=(n:number)=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n;
  for(let tick=0;tick<6400;tick++) {
    const which=rand(a.length), source=a[which]!, copy=b[which]!, id=String(rand(490)),i=source.findLastIndex(x=>x.id===id);
    const old=source[i];
    if (rand(7)===0) {
      if (old) source.splice(i,1);
      expect(removeRow(copy,id)).toEqual(old);
    } else {
      const row:Entry={id,at:old && rand(4) ? old.at:tick,value:tick};
      if (!old) source.push(row);
      else if (row.at!==old.at) {source.splice(i,1);source.push(row);}
      else source[i]=row;
      expect(putRow(copy,row,x=>x.at!==row.at)).toEqual(old);
    }
    expect(atId(copy,id)).toEqual(source.findLast(x=>x.id===id));
    if(tick%113===0) forgetRows(copy);
  }
  expect(b).toEqual(a);
});
