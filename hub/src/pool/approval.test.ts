import "./fixture-disk";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Job, Project } from "../../../product/contract";
import { disks } from "../disk";
import { codexAsk } from "../engine/codex";
import { cardOf } from "../engine/text";
import type { AskReq } from "../engine/types";
import { accepts, mobileReview } from "../remote/reviews";
import { askUser, answerAsk, close, dropTrust } from "./parts/approval";
import { stopJob } from "./parts/control";
import { dropProject, forget, setProject } from "./parts/projects";
import { askQuota, rememberPlan, restoreCodexFailureAsk } from "./parts/quota";
import { lively, type Plan, type PoolState } from "./parts/state";
import { Store, type Saved } from "./store";

let dir: string, ctx: PoolState, s: Saved, a: string, b: string;
const run = { kind: "run", title: "ls" } as const;
const ask = (q: AskReq = run, job?: Job) => askUser(ctx, s, "x", "ask", q, new Set(), job);
function add(id: string, folder = a) {
  const job = { id, who:"x", ses:id, state:"work", title:id, dir:folder } as Job;
  s.talk.jobs.push(job);
  return job;
}
const state = () => path.join(dir, "state.json");
const saved = () => JSON.parse(fs.readFileSync(state(),"utf8")).trusts;
const blocked = () => state()+"."+process.pid+".tmp";
const turn = () => new Promise<void>(resolve => setImmediate(resolve));
async function grant() {
  const result = ask();
  await turn();
  await answerAsk(ctx,{id:ctx.asks[0].id,do:"always"});
  expect((await result).ok).toBe(true);
}
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"approval-")));
  a = path.join(dir,"work","same");
  b = path.join(dir,"other","same");
  for (const file of [a,b]) fs.mkdirSync(file,{recursive:true});
  const push = vi.fn(), store = new Store(dir,push);
  store.base.projects = [a,b].map((file,i)=>({id:String(i),name:"同名",path:file,memo:[]} as unknown as Project));
  store.saveBase();
  store.flush();
  ctx = { store, settings:store.base.settings, asks:[], waits:new Map(), live:new WeakMap(), voices:new Map(), plans:new Map(), checkpoints:new Map(),
    o:{ push, env:{}, accounts:{members:()=>[{id:"x",name:"X",kind:"sub"}],left:()=>null} } } as unknown as PoolState;
  s = { talk:{id:"t",project:"0",title:"测试",boss:"x",state:"work",jobs:[],ses:[],rounds:[],marks:[],lanes:[],at:1,touched:1},
    back:{queue:[],inbox:[],ses:{},boss:{},previous:[]} } as unknown as Saved;
  store.saveTalk(s,false,true);
});
afterEach(() => {
  for (const x of [...ctx.asks]) close(ctx,x.id);
  ctx.store.freeze();
  fs.rmSync(dir,{recursive:true,force:true});
  vi.restoreAllMocks();
});
it("2 外部目录、混写、软链不复用授权",async()=>{
  const link = path.join(a,"out");
  fs.symlinkSync(b,link);
  vi.spyOn(disks,"resolve").mockImplementation(async f=>fs.realpathSync.native(f));
  await grant();
  const inputs = [
    codexAsk("item/commandExecution/requestApproval",{command:"ls",cwd:b},undefined,a)!.req,
    codexAsk("item/permissions/requestApproval",{permissions:{fileSystem:{write:[a,link]}}},undefined,a)!.req,
    cardOf("Edit",{file_path:link},a),
  ];
  for(const req of inputs) void ask(req);
  await turn();
  expect(ctx.asks).toHaveLength(3);
  expect(ctx.asks.every(x=>!x.area)).toBe(true);
});
it("4 原文超限只在电脑允许，截短不能记住",async()=>{
  for(const size of [24577,262150]) {
    const result=ask(cardOf("Bash",{command:"x".repeat(size)},a));
    await turn();
    const x=ctx.asks[0], m=mobileReview(x,"x");
    expect(accepts(m,true)).toBe(false);
    expect(x.title.length).toBe(Math.min(size,262144));
    if(size>262144) { expect(x.cut).toBe(6); expect(x.area).toBeUndefined(); }
    close(ctx,x.id);
    await result;
  }
});
it("5 重绑撤授权并换号只问一次",async()=>{
  const j=add("b",b);
  void ask(run,j);
  await turn();
  const old=ctx.asks[0];
  await grantForSource();
  ctx.store.base.trusts.push({id:"cross",who:"x",project:"1",talk:"t",at:1});
  const next=path.join(dir,"new");
  fs.mkdirSync(next);
  await setProject(ctx,{id:"0",path:next});
  expect(ctx.asks[0].id).not.toBe(old.id);
  expect(ctx.asks[0].area).toBeUndefined();
  expect(saved()).toHaveLength(0);
  async function grantForSource(){
    void ask();
    await turn();
    await answerAsk(ctx,{id:ctx.asks[1].id,do:"always"});
  }
});
it("6 授权写失败保留原卡和队列",async()=>{
  void ask(); void ask();
  await turn();
  fs.mkdirSync(blocked());
  await expect(Promise.resolve().then(()=>answerAsk(ctx,{id:ctx.asks[0].id,do:"talk"}))).rejects.toThrow();
  expect(ctx.asks).toHaveLength(2);
  expect(s.talk.marks).toHaveLength(0);
  expect(ctx.store.base.trusts).toHaveLength(0);
});
it("6 收回失败先禁用，重启不恢复",async()=>{
  await grant();
  ctx.store.flush();
  fs.mkdirSync(blocked());
  await expect(Promise.resolve().then(()=>dropTrust(ctx,ctx.store.base.trusts[0].id))).rejects.toThrow();
  expect(ctx.store.base.trusts).toHaveLength(0);
  ctx.store.freeze();
  fs.rmdirSync(blocked());
  const again=new Store(dir,()=>{});
  expect(again.base.trusts).toHaveLength(0);
  again.freeze();
});
it("8 备份恢复清空授权",async()=>{
  await grant();
  ctx.store.freeze();
  const reboot=new Store(dir,()=>{});
  reboot.freeze();
  fs.writeFileSync(state(),"{");
  const recovered=new Store(dir,()=>{});
  expect(recovered.base.projects).toHaveLength(2);
  expect(recovered.base.trusts).toHaveLength(0);
  recovered.freeze();
});
it("9 单停立即拒绝",async()=>{
  const j=add("j");
  lively(ctx,s).jobs.set(j.id,{stop:vi.fn()} as never);
  const result=ask(run,j);
  await turn();
  stopJob(ctx,"t",j.id);
  expect(ctx.asks).toHaveLength(0);
  expect((await result).ok).toBe(false);
});
it("10 合并增员旧选择失效",()=>{
  const picked=vi.fn();
  const insert=(id:string)=>{
    const plan={job:add(id),s,slot:{who:"x"},spare:[],tried:new Set(),writes:[]} as unknown as Plan;
    ctx.plans.set(id,plan);
    askQuota(ctx,plan,false,picked);
  };
  insert("1");insert("2");
  const x=ctx.asks[0];
  insert("3");
  expect(()=>answerAsk(ctx,{id:x.id,do:"choose",picks:[x.options![0].title]})).toThrow(/过期/);
  expect(picked).not.toHaveBeenCalled();
  expect(ctx.asks[0].id).not.toBe(x.id);
  expect(ctx.waits.size).toBe(1);
});
it("11 删除成员撤卡",async()=>{
  const result=ask();
  await turn();
  await forget(ctx,"x");
  expect(ctx.asks).toHaveLength(0);
  expect((await result).ok).toBe(false);
});
it("12 删除目标项目撤跨项目卡",async()=>{
  const result=ask(run,add("j",b));
  await turn();
  await dropProject(ctx,"1");
  expect(ctx.asks).toHaveLength(0);
  expect((await result).ok).toBe(false);
});
it("13 同名目标在手机可区分且不泄露完整路径",async()=>{
  void ask(); void ask(run,add("j",b));
  await turn();
  const labels=ctx.asks.map(x=>mobileReview(x,"x",undefined,{},ctx.store.base.projects).area);
  expect(new Set(labels).size).toBe(2);
  for(const name of labels) expect(name).not.toContain(dir);
});

it("2 软链改向后不能跟随队列放行",async()=>{
  const location=path.join(a,"file");
  fs.symlinkSync(a,location);
  vi.spyOn(disks,"resolve").mockImplementation(async file=>fs.realpathSync.native(file));
  const queued=ask(cardOf("Edit",{file_path:location},a));
  await turn();
  expect(ctx.asks[0].area?.id).toBe("0");
  fs.unlinkSync(location);
  fs.symlinkSync(b,location);
  void ask();
  await turn();
  await answerAsk(ctx,{id:ctx.asks[1].id,do:"talk"});
  expect(ctx.asks).toHaveLength(1);
  close(ctx,ctx.asks[0].id);
  expect((await queued).ok).toBe(false);
});

it("2 查盘未返回不挡其他请求，停止后不补卡",async()=>{
  let release!: (path:string)=>void;
  vi.spyOn(disks,"resolve").mockImplementationOnce(()=>new Promise<string>(resolve=>{release=resolve}));
  const j=add("slow");
  lively(ctx,s).jobs.set(j.id,{stop:vi.fn()} as never);
  const waiting=ask(cardOf("Edit",{file_path:path.join(a,"file")},a),j);
  await turn();
  const other=ask();
  await turn();
  expect(ctx.asks).toHaveLength(1);
  answerAsk(ctx,{id:ctx.asks[0].id,do:"yes"});
  expect(await other).toEqual({ok:true});
  stopJob(ctx,"t",j.id);
  release(a);
  expect(await waiting).toEqual({ok:false});
  expect(ctx.asks).toHaveLength(0);
});

it("4 超限原文清洗后仍不能手机允许，截短按 Unicode 字符计数",async()=>{
  const q=cardOf("Bash",{command:"ls"+"\u0001".repeat(24577)},a);
  void ask(q);
  await turn();
  expect(ctx.asks[0].title).toBe("ls");
  expect(mobileReview(ctx.asks[0],"x").desktopOnly).toBe(true);
  const large=cardOf("Bash",{command:"🌏".repeat(65537)},a);
  expect(Buffer.byteLength(large.title)).toBe(262144);
  expect(large.cut).toBe(1);
});

it("6 写盘中单停，另一条仍能答，迟到的写入不授权",async()=>{
  const j=add("pending");
  lively(ctx,s).jobs.set(j.id,{stop:vi.fn()} as never);
  const result=ask(run,j);
  await turn();
  const open=fs.promises.open;
  let resume!:()=>void;
  const pause=new Promise<void>(r=>{resume=r});
  const io=vi.spyOn(fs.promises,"open").mockImplementationOnce(async (...args)=>{
    await pause;
    return open(...args);
  });
  const granting=answerAsk(ctx,{id:ctx.asks[0].id,do:"always"});
  await turn();
  expect(io).toHaveBeenCalled();
  expect(ctx.store.base.trusts).toHaveLength(0);
  const other=ask();
  await turn();
  answerAsk(ctx,{id:ctx.asks[1].id,do:"yes"});
  expect((await other).ok).toBe(true);
  stopJob(ctx,"t",j.id);
  resume();
  await expect(granting).rejects.toThrow();
  expect((await result).ok).toBe(false);
  expect(saved()).toHaveLength(0);
});

it("6 并发写入不丢授权或设置",async()=>{
  void ask();
  void ask(run,add("b",b));
  await turn();
  const replies=ctx.asks.map(x=>answerAsk(ctx,{id:x.id,do:"always"}));
  ctx.store.base.settings.full=77;
  await Promise.all(replies);
  expect(saved().map((x:{project:string})=>x.project).sort()).toEqual(["0","1"]);
  expect(JSON.parse(fs.readFileSync(state(),"utf8")).settings.full).toBe(77);
});

it("10 同名改派对象变化也要换号",()=>{
  const members=["x","y","z"].map(id=>({id,name:"同名",models:[],kind:"sub",state:"ready"}));
  ctx.o.accounts.members=()=>members as never;
  const spare={who:"y"};
  s.talk.lanes=[{id:"l",team:[{who:"x"}],spare:[spare]}] as never;
  const job=add("j");
  job.lane="l";
  const plan={job,s,slot:{who:"x"},tried:new Set()} as unknown as Plan;
  ctx.plans.set(job.id,plan);
  const picked=vi.fn();
  askQuota(ctx,plan,false,picked);
  const old=ctx.asks[0];
  spare.who="z";
  expect(()=>answerAsk(ctx,{id:old.id,do:"choose",picks:[old.options![1].title]})).toThrow(/过期/);
  expect(picked).not.toHaveBeenCalled();
  expect(ctx.asks[0].id).not.toBe(old.id);
  expect(ctx.asks[0].options).toEqual(old.options);
});

it("6 撤销失败后恢复写入自动重试",async()=>{
  await grant();
  fs.mkdirSync(blocked());
  await expect(dropTrust(ctx,ctx.store.base.trusts[0].id)).rejects.toThrow();
  expect(saved()).toHaveLength(1);
  fs.rmdirSync(blocked());
  await vi.waitFor(()=>expect(saved()).toHaveLength(0),{timeout:6000,interval:100});
});

it("2 相对目标按请求的工作目录核对软链",async()=>{
  fs.mkdirSync(path.join(a,"sub"));
  fs.mkdirSync(path.join(a,"file"));
  fs.symlinkSync(b,path.join(a,"sub","file"));
  vi.spyOn(disks,"resolve").mockImplementation(async file=>fs.realpathSync.native(file));
  await grant();
  void ask(cardOf("Edit",{cwd:path.join(a,"sub"),file_path:"file"},a));
  await turn();
  expect(ctx.asks).toHaveLength(1);
  expect(ctx.asks[0].area).toBeUndefined();
});

it.each(["talk","always"] as const)("保存 %s 时合并相同答复，拒收不同决定，失败恢复原卡",async scope=>{
  void ask();
  await turn();
  const card=ctx.asks[0], id=card.id;
  fs.mkdirSync(blocked());
  const first=answerAsk(ctx,{id,do:scope});
  const failure=expect(first).rejects.toThrow();
  expect(answerAsk(ctx,{id,do:scope})).toBe(first);
  for(const other of ["no","yes",scope==="talk"?"always":"talk"] as const)
    expect(()=>answerAsk(ctx,{id,do:other})).toThrow(/正在保存/);
  expect(card.saving).toBe(scope);
  const phone=mobileReview(card,"x");
  expect(phone.busy).toBe(true);
  expect(accepts(phone,false)).toBe(false);
  await failure;
  expect(ctx.asks[0]).toBe(card);
  expect(card.saving).toBeUndefined();
  expect(s.talk.marks).toHaveLength(0);
  answerAsk(ctx,{id,do:"no"});
});

it.each(["talk","always"] as const)("临时文件写好后软链改向，%s 换号只给单次",async scope=>{
  const link=path.join(a,"link");
  fs.symlinkSync(a,link);
  vi.spyOn(disks,"resolve").mockImplementation(async file=>fs.realpathSync.native(file));
  const outcome=ask({ ...run,targets:[link] });
  await turn();
  const id=ctx.asks[0].id, open=fs.promises.open;
  vi.spyOn(fs.promises,"open").mockImplementationOnce(async (...args)=>{
    const file=await open(...args), close=file.close.bind(file);
    file.close=async()=>{
      await close();
      fs.unlinkSync(link);
      fs.symlinkSync(b,link);
    };
    return file;
  });
  await expect(answerAsk(ctx,{id,do:scope})).rejects.toThrow(/过期/);
  expect(saved()).toEqual([]);
  const next=ctx.asks[0];
  expect(next.id).not.toBe(id);
  expect(next.area).toBeUndefined();
  expect(next.saving).toBeUndefined();
  answerAsk(ctx,{id:next.id,do:"no"});
  expect((await outcome).ok).toBe(false);
});

it("停止不能插进授权换名和放行之间，补救写不可用也不遗留授权",async()=>{
  const job=add("job");
  lively(ctx,s).jobs.set(job.id,{stop:vi.fn()} as never);
  const result=ask(run,job);
  await turn();
  const rename=fs.promises.rename;
  vi.spyOn(fs.promises,"rename").mockImplementationOnce(async(from,to)=>{
    stopJob(ctx,"t",job.id);
    await rename(from,to);
    fs.mkdirSync(blocked());
  });
  const granted=await Promise.resolve(answerAsk(ctx,{id:ctx.asks[0].id,do:"always"})).then(()=>true,()=>false);
  expect((await result).ok).toBe(granted);
  ctx.store.freeze();
  const reopened=new Store(dir,()=>{});
  expect(reopened.base.trusts).toHaveLength(granted ? 1 : 0);
  reopened.freeze();
  expect(fs.promises.rename).not.toHaveBeenCalled();
});

function batch(kind:"failure"|"quota", who="x") {
  ctx.pumping=true;
  ctx.o.accounts.members=()=>["x","y"].map(id=>({id,name:id,kind:"sub",models:[]})) as never;
  const jobs=[add("home"),add("target",b),add("free",path.join(dir,"free"))];
  jobs[1].who=who;
  for(const job of jobs){
    const plan={job,s,slot:{who:job.who},spare:[],tried:new Set(),writes:[],started:true,perm:"ask"} as unknown as Plan;
    ctx.plans.set(job.id,plan);
    job.hold={};
    rememberPlan(plan);
    if(kind==="failure") {
      job.blocked={why:"error",who:job.who,at:1} as Job["blocked"];
      restoreCodexFailureAsk(ctx,s);
    } else askQuota(ctx,plan,false,vi.fn());
  }
  return jobs[1];
}
it.each(["quota","failure"] as const)("跨项目 %s 改绑重建卡，显示实际目录",async kind=>{
  const target=batch(kind), old=ctx.asks[0], next=path.join(dir,"new");
  fs.mkdirSync(next);
  await setProject(ctx,{id:"1",path:next});
  expect(target.dir).toBe(next);
  expect(ctx.asks[0].why).toContain(next);
  expect(ctx.asks[0].id).not.toBe(old.id);
  expect(ctx.waits.has(old.id)).toBe(false);
  expect(ctx.asks[0].jobs).toEqual(["home","target","free"]);
});
it.each(["quota","failure","member"] as const)("移除 %s 清除恢复记录，保留其他任务的答复入口",async kind=>{
  const job=kind==="member"?batch("failure","y"):batch(kind);
  const old=ctx.asks[0];
  if(kind==="member") await forget(ctx,"y");
  else await dropProject(ctx,"1");
  expect(ctx.asks[0]?.jobs).toEqual(["home","free"]);
  expect(ctx.waits.has(old.id)).toBe(false);
  expect(ctx.waits.size).toBe(1);
  expect(job.blocked).toBeUndefined();
  expect(job.hold).toBeUndefined();
  expect(ctx.plans.get(job.id)?.quotaAsk).toBeUndefined();
  expect(s.back.held?.[job.id]).toBeUndefined();
  expect(s.back.interrupted).not.toContain(job.id);
  ctx.store.flush();
  const again=new Store(dir,()=>{});
  const restored=again.talks.get("t")!;
  expect(restored.back.held?.[job.id]).toBeUndefined();
  expect(restored.talk.jobs.find(j=>j.id===job.id)?.state).toBe("done");
  again.freeze();
});

it.each(["talk","always"] as const)("同范围 %s 并发只存一次，收回清除历史重复项",async scope=>{
  void ask();void ask();
  await turn();
  await Promise.all(ctx.asks.map(x=>answerAsk(ctx,{id:x.id,do:scope})));
  expect(saved()).toHaveLength(1);
  const trust=ctx.store.base.trusts[0];
  ctx.store.base.trusts.push({...trust,id:"dup"},{...trust,id:"other",talk:"other"});
  await dropTrust(ctx,"dup");
  expect(saved().map((x:{id:string})=>x.id)).toEqual(["other"]);
});

it.each(["talk","always"] as const)("三审 收回 %s 后核对中的旧选择失效，同一张卡能重新授权",async scope=>{
  for (const pauseAt of [1,2]) {
    const first=ask();
    const initial=vi.spyOn(disks,"resolve").mockImplementation(async file=>file);
    const second=ask({...run,targets:["second"]});
    await turn();
    const [one,two]=ctx.asks;
    let release!:()=>void, calls=0;
    const pause=new Promise<void>(resolve=>{ release=resolve });
    const check=initial.mockImplementation(async file=>{
      if (++calls===pauseAt) await pause;
      return file;
    });
    const granting=answerAsk(ctx,{id:one.id,do:scope});
    const pending=answerAsk(ctx,{id:two.id,do:scope});
    await granting;
    expect((await first).ok).toBe(true);
    await vi.waitFor(()=>expect(calls).toBe(pauseAt));
    const revoked=dropTrust(ctx,ctx.store.base.trusts[0].id);
    release();
    await Promise.all([expect(pending).rejects.toThrow(/收回.*重新选择/),revoked]);
    expect(saved()).toEqual([]);
    expect(ctx.asks[0]).toBe(two);
    expect(two.saving).toBeUndefined();
    await answerAsk(ctx,{id:two.id,do:scope});
    expect((await second).ok).toBe(true);
    expect(saved()).toHaveLength(1);
    await dropTrust(ctx,ctx.store.base.trusts[0].id);
    check.mockRestore();
  }
});

it.each(["talk","always"] as const)("三审 %s 同范围沿用首个编号，旧设置页仍能收回",async scope=>{
  void ask(); void ask();
  await turn();
  const replies=ctx.asks.map(x=>answerAsk(ctx,{id:x.id,do:scope}));
  await replies[0];
  const id=ctx.store.base.trusts[0].id;
  await replies[1];
  expect(saved()[0].id).toBe(id);
  await dropTrust(ctx,id);
  expect(saved()).toEqual([]);
});

it("三审 找不到收回编号时推送最新名单并报错",async()=>{
  await grant();
  vi.mocked(ctx.o.push).mockClear();
  await expect(Promise.resolve().then(()=>dropTrust(ctx,"absent"))).rejects.toThrow(/已变化/);
  expect(ctx.o.push).toHaveBeenCalledWith({t:"set",trusts:ctx.store.base.trusts});
  expect(saved()).toHaveLength(1);
});

it.each(["talk","always"] as const)("三审 复核 %s 时根目录已标记丢失，换号只给单次",async scope=>{
  const result=ask();
  await turn();
  const old=ctx.asks[0], info=disks.info.bind(disks);
  vi.spyOn(disks,"info").mockImplementationOnce(info).mockImplementationOnce(async()=>{
    ctx.store.project("0")!.lost=true;
    return null;
  });
  await expect(answerAsk(ctx,{id:old.id,do:scope})).rejects.toThrow();
  const next=ctx.asks[0];
  expect(next.id).not.toBe(old.id);
  expect(next.area).toBeUndefined();
  expect(next.saving).toBeUndefined();
  answerAsk(ctx,{id:next.id,do:"yes"});
  expect((await result).ok).toBe(true);
  expect(saved()).toEqual([]);
});
