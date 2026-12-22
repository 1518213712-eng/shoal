import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { Store } from "./store";
it("缓存条数和体积都有上限，未写入不淘汰，冷记录从磁盘无损读回",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"shoal-cache-"));
  try {
    const store=new Store(dir,()=>{});
    const ids=Array.from({length:60},(_,i)=>"t-"+i);
    for (const id of ids) store.item(id,{t:"say",at:1,id,text:"结果"+id});
    expect(store.cachedThread(ids[0]!)).toHaveLength(1);
    store.flush();
    expect(ids.filter(id=>store.cachedThread(id))).toHaveLength(48);
    expect(store.thread(ids[0]!)[0]).toMatchObject({text:"结果t-0"});
    const huge = "x".repeat(900000);
    for (const id of ids.slice(0,32)) store.item(id,{t:"say",at:1,id,text:huge});
    store.flush();
    expect(ids.filter(id=>store.cachedThread(id)).length).toBeLessThan(29);
    expect(store.thread("t-0")[0]).toMatchObject({text:huge});
  } finally { fs.rmSync(dir,{force:true,recursive:true}); }
});
