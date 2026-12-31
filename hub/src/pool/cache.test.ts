import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import type { Member } from "../../../product/contract";
import { APPROVE } from "../engine/claude";
import { Pool } from "./pool";
import { ASK, DISPATCH, LEAD, READ_SKILL, REMEMBER, REPORT, SOLO, SPEAK, STOP, WORKER } from "./prompts";
import { Store } from "./store";
it("缓存条数和体积都有上限，未写入不淘汰，冷记录从磁盘无损读回",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"shoal-cache-"));
  try {
    const store=new Store(dir,()=>{});
    const ids=Array.from({length:60},(_,i)=>"t-"+i);
    for (const id of ids) store.item(id,{t:"say",at:1,id,text:"结果"+id});
    expect(store.cachedThread(ids[0]!)).toHaveLength(1);
    store.flush();
    expect(ids.filter(id=>store.cachedThread(id))).toHaveLength(24);
    expect(store.thread(ids[0]!)[0]).toMatchObject({text:"结果t-0"});
    const huge = "x".repeat(900000);
    for (const id of ids.slice(0,32)) store.item(id,{t:"say",at:1,id,text:huge});
    store.flush();
    expect(ids.filter(id=>store.cachedThread(id)).length).toBeLessThan(10);
    expect(store.thread("t-0")[0]).toMatchObject({text:huge});
  } finally { fs.rmSync(dir,{force:true,recursive:true}); }
});

it("总控工具各层都不用组合 schema，派活每项只要求 task", () => {
  function check(schema: unknown) {
    if (!schema || typeof schema !== "object") return;
    for (const [key, value] of Object.entries(schema)) {
      expect(["anyOf", "oneOf", "allOf"]).not.toContain(key);
      check(value);
    }
  }
  for (const tool of [APPROVE, DISPATCH, STOP, REPORT, ASK, SPEAK, REMEMBER, READ_SKILL]) check(tool.inputSchema);
  expect(DISPATCH.inputSchema).toMatchObject({ properties: { jobs: { items: { required: ["task"] } } } });
});

// 同一进程内比较两次引用，抓不到模块加载时混入的日期、目录和随机数。
it("角色和工具定义逐字节固定，改文案后须核对再更新指纹", () => {
  const hash = (s:string) => createHash("sha256").update(s).digest("hex").slice(0,16);
  expect([LEAD, SOLO, WORKER].map(hash)).toEqual(["7a46bfe42cabaa42","1ac74cd058fcb45c","761cadbcb1a1ac26"]);
  expect(hash(JSON.stringify([APPROVE, DISPATCH, STOP, REPORT, ASK, SPEAK, REMEMBER, READ_SKILL]))).toBe("b51dbb1f7bc9b3c6");
});

it.each(["claude","codex"] as const)("%s 真实拼装续轮只在新消息里追加额度和记忆增量", async harness => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"shoal-prefix-"));
  const turns: {session?:string; prefix:Buffer; prompt:string}[] = [];
  let quota = 80;
  const members: Member[] = (["claude","codex"] as const).map(id => ({
    id, kind:"sub", base:id, name:id, harness:id, models:[{id,name:id}], state:"ready",
  }));
  const pool = new Pool({
    dir, env:{HOME:dir, SHARK_HOME:dir}, push() {}, command:async () => "",
    accounts:{
      members:()=>members, left:()=>quota, spent() {}, check:async()=>undefined,
      launch:async()=>({harness, bin:"fixture", env:{}, close() {}}),
    },
    start(o) {
      turns.push({session:o.session, prefix:Buffer.from(JSON.stringify([o.system, o.tools])), prompt:o.prompt});
      const done = Promise.resolve().then(() => {
        o.on.session("same");
        o.on.text("ok");
        o.on.pause();
        return {ok:true};
      });
      return {done, say:()=>false, stop() {}};
    },
  });
  try {
    pool.setLanes(["a","b","c"].map(id=>({id,name:id,hint:"",how:"auto",team:[{who:"codex"}],spare:[]})));
    const work = path.join(dir, "work");
    fs.mkdirSync(work);
    const project = pool.addProject({path:work,boss:harness,name:"test"}).id;
    pool.addMemo({project,text:"old memo"});
    const options = {project,boss:harness,model:harness,mode:"split",effort:"medium",perm:"ask"} as const;
    const {talk} = pool.send({...options,to:"new",text:"first"});
    const finished = (n:number) => vi.waitFor(() => {
      expect(turns.length).toBe(n);
      expect(pool.store.talks.get(talk)?.talk.state).toBe("done");
    });
    await finished(1);
    quota = 10;
    pool.addMemo({project,text:"new memo"});
    pool.send({...options,to:"same",talk,text:"next"});
    await finished(2);
    pool.send({...options,to:"same",talk,text:"last"});
    await finished(3);
    expect(turns[0]!.prompt).toContain("old memo");
    for (const turn of turns.slice(1)) {
      expect(turn.session).toBe("same");
      expect(turn.prefix.equals(turns[0]!.prefix)).toBe(true);
      expect(turn.prompt).not.toMatch(/old memo|<project>|<skills>|quota plenty/);
    }
    expect(turns[1]!.prompt).toContain("quota low");
    expect(turns[1]!.prompt).toContain("new memo");
    expect(turns[2]!.prompt).toBe("last");
  } finally {
    pool.shut();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
