import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Item, ThreadPage } from "../../product/contract";

let view: typeof import("./live");
let requests: { signal: AbortSignal; body: object; send: (items:Item[]) => void; page: (p:ThreadPage) => Promise<void>; fail: () => void }[];
const tick = () => new Promise<void>(r=>setTimeout(r,0));
const say = (text:string, at=1):Item => ({ id:"a", t:"say", at, text });
// 假时钟只管定时器；等微任务跑完用真的 setImmediate，机器再忙也不会少等
const now = setImmediate, settle = async () => { for (let i=0;i<3;i++) await new Promise<void>(r=>now(r)); };
beforeEach(async()=>{
  vi.resetModules();
  vi.stubGlobal("window",{});
  vi.stubGlobal("location",{hash:""});
  vi.stubGlobal("sessionStorage",{getItem:()=>null});
  requests=[];
  vi.stubGlobal("fetch", (_:string,o:RequestInit)=>new Promise((resolve,reject)=>{
    const page=(p:ThreadPage)=>resolve({ok:true,json:async()=>p});
    requests.push({signal:o.signal!,body:JSON.parse(String(o.body)),page:async p=>{page(p); await settle();},send:items=>resolve({ok:true,json:async()=>({items})}),fail:()=>reject(Error("offline"))});
  }));
  view=await import("./live");
  view.link.on=true;
});
// 上一条留下的重试到点会用这一条的 fetch 去取，机器忙的时候就混进来了
afterEach(()=>{ view.releaseThreads(); vi.unstubAllGlobals(); });

it("列表被替换后，先发出的请求迟到也不会覆盖新内容",async()=>{
  view.need("k");
  view.take({t:"thread-reset",thread:"k"});
  expect(requests[0]!.signal.aborted).toBe(true);
  view.need("k");
  requests[1]!.send([say("现在")]); await tick();
  requests[0]!.send([say("以前")]); await tick();
  expect(view.need("k")).toEqual([say("现在")]);
});

it("加载期间的重叠增量只补缺字，有间隙先画着手里的再核对，离开的对话不抢前台",async()=>{
  view.need("k");
  const append=(from:number,text:string)=>view.take({t:"add",thread:"k",id:"a",from,text});
  append(0,"甲"); append(1,"乙丙");
  requests[0]!.send([say("甲乙")]); await tick();
  expect(view.need("k")).toEqual([say("甲乙丙")]);
  append(5,"己");
  expect(requests).toHaveLength(2); expect(view.need("k")).toEqual([say("甲乙丙")]);
  requests[1]!.send([say("甲乙丙丁戊己")]); await tick();
  expect(view.need("k")).toEqual([say("甲乙丙丁戊己")]);
  view.need("z"); requests[2]!.send([]); await tick();
  append(8,"壬");
  expect(requests).toHaveLength(3);
  expect(view.need("k")).toEqual([say("甲乙丙丁戊己")]); expect(requests).toHaveLength(4);
});

it("切换时在途请求有上限，缓存按访问顺序淘汰",async()=>{
  for(let i=0;i<10;i++) view.need("k"+i);
  expect(requests.filter(r=>!r.signal.aborted)).toHaveLength(4);
  for(const r of requests) r.send([]);
  await tick();
  expect([...view.threads.keys()]).toEqual(["k6","k7","k8","k9"]);
  for(let i=10;i<28;i++) {
    view.need("k7"); view.need("k"+i);
    requests[i]!.send([say(String(i))]); await tick();
  }
  expect(view.threads.size).toBe(16); expect(view.threads.has("k7")).toBe(true);
  expect(view.threads.has("k6")).toBe(false);
});

it("断线不无限重试，用户可以点重试；未展示的步骤不在状态表持有长输出",async()=>{
  view.need("k"); requests[0]!.fail(); await tick();
  expect(view.loadFailed("k")).toBe(true); view.need("k");
  expect(requests).toHaveLength(1);
  view.retryThread("k"); requests[1]!.send([]); await tick();
  expect(view.loadFailed("k")).toBe(false); expect(view.need("k")).toEqual([]);
  const step = { at:1, id:"s", verb:"read" as const, what:"sample", out:"x".repeat(5000) };
  for(let i=0;i<512;i++) view.take({t:"step",id:"a",thread:String(i),step});
  expect(view.latest.size).toBe(256);
  expect(view.latest.get("511")!.step).not.toHaveProperty("out");
  expect(view.rev.n).toBe(0); expect(view.rev.stream).toBeGreaterThan(0);
});

it("未完成快照的事件缓存有容量限制，可以重新拉取",async()=>{
  view.need("x");
  view.take({t:"item",thread:"x",item:say("a".repeat(4*1024*1024))});
  expect(requests[0]!.signal.aborted).toBe(true);
  expect(view.loadFailed("x")).toBe(true);
  view.retryThread("x"); requests[1]!.send([say("tail")]); await tick();
  expect(view.need("x")).toEqual([say("tail")]);
});

it("切走时取消在途请求，取过的留着、推送照常落上去，切回来不用再取；太多太大的放掉", async()=>{
  view.need("main"); requests[0]!.send([say("主线")]); await tick();
  view.need("child"); view.releaseThreads("main");
  expect(requests[1]!.signal.aborted).toBe(true);
  requests[1]!.send([say("迟到")]); await tick();
  view.releaseThreads();
  view.take({t:"add",thread:"main",id:"a",from:2,text:"接着"});
  expect(view.need("main")).toEqual([say("主线接着")]); expect(requests).toHaveLength(2);
  for (let i=0;i<14;i++) { view.need("n"+i); requests[2+i]!.send([say("x".repeat(400_000))]); await tick(); }
  view.releaseThreads();
  expect(view.threads.size).toBeLessThanOrEqual(8); expect(view.threads.has("n13")).toBe(true); expect(view.threads.has("main")).toBe(false);
});

const row = (n:number, more:object={}):Item => ({ id:"i"+n, t:"say", at:n, text:"第"+n, ...more }) as Item;
const rows = (a:number,b:number) => Array.from({length:b-a},(_,i)=>row(a+i));
it("反复切换短句很多的长对话，保留当前主线和最近四段，淘汰的可重取", async () => {
  for (let i = 0; i < 21; i++) {
    view.releaseThreads("k" + i);
    view.need("k" + i);
    await requests[i]!.page({ items: rows(0, 600) });
  }
  view.releaseThreads("k20");
  expect([...view.threads.keys()]).toEqual(["k16", "k17", "k18", "k19", "k20"]);
  expect(view.need("k20")).toHaveLength(600);
  view.releaseThreads("k0");
  expect(view.need("k0")).toBeUndefined();
  await requests.at(-1)!.page({ items: rows(0, 600) });
  expect(view.need("k0")).toEqual(rows(0, 600));
});

it("超出缓存预算的主线保持完整，离开后不挤掉近期短对话", async () => {
  view.need("short");
  await requests[0]!.page({ items: rows(0, 20) });
  view.need("long");
  await requests[1]!.page({ items: rows(0, 3000) });
  view.releaseThreads("long");
  expect(view.threads.get("long")).toHaveLength(3000);
  view.releaseThreads();
  expect(view.threads.has("long")).toBe(false);
  expect(view.need("short")).toHaveLength(20);
  expect(requests).toHaveLength(2);
});

const state = (talks:object[]) => ({ ...view.A, talks }) as typeof view.A;
const ids = (id="k") => view.threads.get(id)!.map(x=>Number(x.id.slice(1)));

it("重连、整条替换以后先画手里的，核对完一次换上，翻到过更早的也接得上，不出现「正在加载」",async()=>{
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
  try {
    view.need("k"); await requests[0]!.page({items:rows(80,100),more:true});
    void view.older("k",l=>l.length>=60); await requests[1]!.page({items:rows(40,80),more:true});
    expect(ids()).toEqual(rows(40,100).map(x=>x.at));
    const talk={id:"k",project:"p",ses:[],jobs:[]};
    view.take({t:"hello",state:state([talk])});
    expect(view.need("k")).toHaveLength(60); expect(requests[2]!.body).toEqual({id:"k"});
    vi.advanceTimersByTime(3000); expect(view.loadSlow("k")).toBe(false); expect(view.loadFailed("k")).toBe(false);
    // 核对途中又来一句，断线时还删掉了一条
    view.take({t:"item",thread:"k",item:row(101)}); expect(ids().at(-1)).toBe(101);
    await requests[2]!.page({items:rows(82,101),more:true}); expect(view.threads.get("k")).toHaveLength(61);
    expect(requests[3]!.body).toMatchObject({id:"k",before:"i82"});
    await requests[3]!.page({items:rows(38,82).filter(x=>x.at!==50),more:true});
    expect(ids()).toEqual([...rows(38,102).map(x=>x.at).filter(n=>n!==50)]);
    view.take({t:"thread-reset",thread:"k"}); expect(view.need("k")).toHaveLength(63);
    await requests[4]!.page({items:rows(0,3)}); expect(ids()).toEqual([0,1,2]); expect(view.partial("k")).toBe(false);
    view.take({t:"hello",state:state([])}); expect(view.threads.has("k")).toBe(false);
  } finally { vi.useRealTimers(); }
});

it("只有末尾一截时，各种推送不错位、不丢",async()=>{
  view.need("k"); await requests[0]!.page({items:rows(10,20),more:true,wait:[row(3,{t:"me",wait:true})],steps:{from:1,n:7}});
  expect(ids()).toEqual([3,...rows(10,20).map(x=>x.at)]); expect(view.stepsBefore("k",1)).toBe(7); expect(view.stepsBefore("k",2)).toBe(0);
  // 没取到的旧条目原地换掉：不能接到末尾；真是新来的才接
  view.take({t:"item",thread:"k",item:row(5),old:true}); view.take({t:"add",thread:"k",id:"i5",from:2,text:"x"}); view.take({t:"item-gone",thread:"k",id:"i6"});
  view.take({t:"item",thread:"k",item:row(12,{text:"改过"}),old:true}); view.take({t:"item",thread:"k",item:row(20)});
  expect(ids()).toEqual([3,...rows(10,21).map(x=>x.at)]); expect(view.threads.get("k")![3]).toMatchObject({text:"改过"});
  // 往前翻的途中来的：翻到了补上
  void view.older("k",()=>true); expect(requests[1]!.body).toMatchObject({before:"i10"});
  view.take({t:"add",thread:"k",id:"i8",from:2,text:"接上"}); view.take({t:"item",thread:"k",item:row(7,{text:"新的"}),old:true}); view.take({t:"item-gone",thread:"k",id:"i9"});
  view.take({t:"add",thread:"k",id:"i20",from:3,text:"尾"});
  await requests[1]!.page({items:rows(5,10),more:true,steps:{from:1,n:2}});
  expect(ids()).toEqual([3,5,6,7,8,...rows(10,21).map(x=>x.at)]); expect(view.stepsBefore("k",1)).toBe(2);
  expect(view.threads.get("k")!.slice(3,5)).toMatchObject([{text:"新的"},{text:"第8接上"}]); expect(view.threads.get("k")!.at(-1)).toMatchObject({text:"第20尾"});
  // 排着的那句翻到了就归位；送出去就到末尾
  void view.older("k",()=>true); await requests[2]!.page({items:rows(2,5).map(x=>x.id==="i3"?row(3,{t:"me",wait:true}):x),more:true}); expect(ids().slice(0,4)).toEqual([2,3,4,5]);
  view.take({t:"item",thread:"k",item:{...row(3,{t:"me"}),at:50}}); expect(view.threads.get("k")!.at(-1)).toMatchObject({id:"i3",at:50});
  void view.older("k",()=>true); await requests[3]!.page({items:rows(0,2)}); expect(view.partial("k")).toBe(false); expect(ids()[0]).toBe(0);
});

it("一直翻到够了才接上；翻到一半那条没了就从末尾重新核对",async()=>{
  view.need("k"); await requests[0]!.page({items:rows(90,100),more:true});
  let heard=0; view.listen({thread:()=>{heard++;}});
  void view.older("k",l=>l.some(x=>x.id==="i30"));
  await requests[1]!.page({items:rows(60,90),more:true}); expect(heard).toBe(0); expect(requests[2]!.body).toMatchObject({before:"i60"});
  await requests[2]!.page({items:rows(20,60),more:true}); expect(heard).toBe(1); expect(ids()[0]).toBe(20);
  void view.older("k",()=>true); await requests[3]!.page({items:[],lost:true});
  expect(view.threads.get("k")).toHaveLength(80); expect(view.loadFailed("k")).toBe(false);
});

it("0.4 秒以内到的不说正在加载；没取到自己隔一会儿再试，一次比一次久",async()=>{
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});
  try {
    let heard=0; view.listen({thread:()=>{heard++;}});
    view.need("k"); vi.advanceTimersByTime(300); expect(view.loadSlow("k")).toBe(false);
    vi.advanceTimersByTime(101); expect(view.loadSlow("k")).toBe(true); expect(heard).toBe(1);
    requests[0]!.fail(); await settle(); expect(view.loadFailed("k")).toBe(true);
    vi.advanceTimersByTime(1100); expect(requests).toHaveLength(2);
    requests[1]!.fail(); await settle(); vi.advanceTimersByTime(1100); expect(requests).toHaveLength(2);
    vi.advanceTimersByTime(1000); expect(requests).toHaveLength(3);
    await requests[2]!.page({items:rows(0,2)}); expect(view.loadFailed("k")).toBe(false); expect(view.loadSlow("k")).toBe(false);
  } finally { vi.useRealTimers(); }
});

it("对话状态只来变了的部分，拼回来和整份一样，旧的那份不动",()=>{
  const job=(id:string,state="work")=>({id,state,title:id,steps:0}), was={id:"k",project:"p",state:"work",used:1,quotaWait:{until:1},ses:[],jobs:[job("a"),job("b")]};
  view.take({t:"hello",state:state([was])}); const old=view.A.talks[0]!;
  let before:unknown; view.listen({talk:(_,b)=>{before=b;}});
  view.take({t:"talk-part",id:"k",set:{used:9} as never,drop:["quotaWait"],jobs:[job("b","done"),job("c")] as never});
  expect(view.A.talks[0]).toEqual({id:"k",project:"p",state:"work",used:9,ses:[],jobs:[job("a"),job("b","done"),job("c")]});
  expect(before).toBe(old); expect(old).toEqual(was);
  expect(()=>view.take({t:"talk-part",id:"没有",set:{}})).toThrow();
});

it("连续滚到页首只取一页，下次从新页首接着取", async () => {
  view.need("k");
  await requests[0]!.page({items:rows(80,100),more:true});
  for (let i=0;i<12;i++) void view.older("k",()=>true);
  expect(requests).toHaveLength(2);
  expect(requests[1]!.body).toMatchObject({before:"i80"});
  await requests[1]!.page({items:rows(40,80),more:true});
  void view.older("k",()=>true);
  expect(requests[2]!.body).toMatchObject({before:"i40"});
  await requests[2]!.page({items:rows(0,40)});
  expect(ids()).toEqual(rows(0,100).map(x=>x.at));
});

it("自动往前读失败后，按钮可立即核对末尾并从原处再取", async () => {
  view.need("k");
  const tail = {items:rows(60,100),more:true};
  await requests[0]!.page(tail);
  const failed = view.older("k",()=>true);
  requests[1]!.fail();
  await failed;
  const retry = view.older("k",()=>true,true);
  expect(requests[2]!.body).not.toHaveProperty("before");
  await requests[2]!.page(tail);
  expect(requests[3]!.body).toMatchObject({before:"i60"});
  await requests[3]!.page({items:rows(0,60)});
  await retry;
  expect(ids()).toEqual(rows(0,100).map(x=>x.at));
});

it("前页返回之前撤回页外排队消息，旧页不能补回", async () => {
  view.need("k");
  const pending = { id: "q", t: "me", text: "q", at: 0, wait: true } as const;
  await requests[0]!.page({ items: [say("a")], more: true, wait: [pending] });
  const load = view.older("k", () => true);
  view.take({ t: "item-gone", thread: "k", id: "q" });
  await requests[1]!.page({ items: [pending] });
  await load;
  expect(view.threads.get("k")?.map(x => x.id)).toEqual(["a"]);
});

it("查找关闭只取消自身请求，迟到的旧页不写入缓存",async()=>{
  view.need("k");
  await requests[0]!.page({items:rows(80,100),more:true});
  const search = new AbortController();
  void view.older("k",()=>false,false,search.signal);
  search.abort();
  expect(requests[1]!.signal.aborted).toBe(true);
  await requests[1]!.page({items:rows(40,80),more:true});
  expect(requests).toHaveLength(2);
  expect(view.threads.get("k")).toHaveLength(20);
  void view.older("k",()=>true);
  await requests[2]!.page({items:rows(60,80),more:true});
  expect(view.threads.get("k")).toHaveLength(40);
});
