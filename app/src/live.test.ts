import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Item } from "../../product/contract";

let view: typeof import("./live");
let requests: { signal: AbortSignal; send: (items:Item[]) => void; fail: () => void }[];
const tick = () => new Promise<void>(r=>setTimeout(r,0));
const say = (text:string, at=1):Item => ({ id:"a", t:"say", at, text });
beforeEach(async()=>{
  vi.resetModules();
  vi.stubGlobal("window",{});
  vi.stubGlobal("location",{hash:""});
  vi.stubGlobal("sessionStorage",{getItem:()=>null});
  requests=[];
  vi.stubGlobal("fetch", (_:string,o:RequestInit)=>new Promise((resolve,reject)=>{
    requests.push({signal:o.signal!,send:items=>resolve({ok:true,json:async()=>({items})}),fail:()=>reject(Error("offline"))});
  }));
  view=await import("./live");
  view.link.on=true;
});
afterEach(()=>{ vi.unstubAllGlobals(); });

it("列表被替换后，先发出的请求迟到也不会覆盖新内容",async()=>{
  view.need("k");
  view.take({t:"thread-reset",thread:"k"});
  expect(requests[0]!.signal.aborted).toBe(true);
  view.need("k");
  requests[1]!.send([say("现在")]); await tick();
  requests[0]!.send([say("以前")]); await tick();
  expect(view.need("k")).toEqual([say("现在")]);
});

it("加载期间的重叠增量只补缺字，有间隙重新获取，离开的对话不抢前台",async()=>{
  view.need("k");
  const append=(from:number,text:string)=>view.take({t:"add",thread:"k",id:"a",from,text});
  append(0,"甲"); append(1,"乙丙");
  requests[0]!.send([say("甲乙")]); await tick();
  expect(view.need("k")).toEqual([say("甲乙丙")]);
  append(5,"己");
  expect(requests).toHaveLength(2);
  requests[1]!.send([say("甲乙丙丁戊己")]); await tick();
  view.need("z"); requests[2]!.send([]); await tick();
  append(8,"壬");
  expect(requests).toHaveLength(3);
  expect(view.threads.has("k")).toBe(false);
  expect(view.threads.has("z")).toBe(true);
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

it("退出时放掉正文并取消在途请求，子对话保留所属主线，旧响应不复活", async()=>{
  view.need("main");
  requests[0]!.send([say("主线")]); await tick();
  view.need("child");
  view.releaseThreads("main");
  expect(requests[1]!.signal.aborted).toBe(true);
  requests[1]!.send([say("迟到")]); await tick();
  expect([...view.threads.keys()]).toEqual(["main"]);
  view.releaseThreads();
  expect(view.threads.size).toBe(0);
});
