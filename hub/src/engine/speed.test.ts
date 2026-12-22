import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { it, expect, vi } from "vitest";
import { codexTier, quickTier } from "../../../product/speed";
import { claudeArgs, claudeReader } from "./claude";
import { runCodex } from "./codex";
import type { RunOpts } from "./types";
import type { Member } from "../../../product/contract";

it("优先使用当前模型的速度清单，普通与超快均不冒充快速", () => {
  expect(codexTier({serviceTiers:[{id:"fast"}]})).toBe("fast");
  expect(codexTier({additionalSpeedTiers:["priority"]})).toBe("priority");
  expect(codexTier({serviceTiers:[{id:"ultrafast"}],additionalSpeedTiers:["fast"]})).toBeUndefined();
  expect(codexTier({serviceTiers:[]})).toBeUndefined();
  const m = {kind:"sub",harness:"claude",models:[{id:"claude-opus-5-5",fast:"fast"},{id:"claude-opus-5-6"}]} as Member;
  expect(quickTier(m,"claude-opus-5-5")).toBe("fast");
  expect(quickTier(m,"claude-opus-5-6")).toBeUndefined();
  expect(quickTier({...m,kind:"api"},"claude-opus-5-5")).toBeUndefined();
  expect(quickTier({...m,harness:"gemini"},"claude-opus-5-5")).toBeUndefined();
});

it.each([true,false])("Claude 仅用本轮设置控制快速模式 %s，权限和强度不变", fast=>{
  const args = claudeArgs({cwd:os.tmpdir(),mode:"ask",lean:true,effort:"high",fast,system:"",launch:{harness:"claude",bin:"fixture",env:{},close(){}},tools:[]},"local","shoal");
  const arg = (s:string)=>args[args.indexOf(s)+1];
  expect(arg("--settings")).toBe(JSON.stringify({fastMode:fast}));
  expect(arg("--effort")).toBe("high"); expect(arg("--permission-mode")).toBe("default");
});

// 消息格式照官方 SDK 的类型：通知的正文在 text，实际速度在每条回复的 usage.speed
it.each([
  ["真的快了，不提醒", true, ["fast","standard"], {}, []],
  ["没要快速，不提醒", false, ["standard"], {}, []],
  ["没报速度，不乱说", true, [undefined], {}, []],
  ["没生效", true, ["standard","standard"], {fast_mode_state:"on"}, ["快速模式没有生效，本轮按标准速度运行"]],
  ["没开按量付费", true, ["standard"], {fast_mode_state:"off",fast_mode_disabled_reason:"extra_usage_disabled"}, ["快速模式没有生效：账号没有开启按量付费（usage credits），本轮按标准速度运行"]],
] as const)("Claude 按实际速度核对快速模式：%s", (_,fast,speeds,end,want)=>{
  const notice=vi.fn(), on={notice,tokens(){},context(){}} as unknown as RunOpts["on"];
  const r=claudeReader({cwd:os.tmpdir(),fast,on},"test",()=>{});
  speeds.forEach((speed,i)=>r.line({type:"assistant",message:{id:"m"+i,usage:{output_tokens:1,speed},content:[]}}));
  r.line({type:"result",subtype:"success",...end});
  expect(notice.mock.calls.map(x=>x[0])).toEqual(want);
});

it("额度用完的通知当场提醒，结尾不再重复",()=>{
  const notice=vi.fn(), on={notice,tokens(){},context(){}} as unknown as RunOpts["on"];
  const r=claudeReader({cwd:os.tmpdir(),fast:true,on},"test",()=>{});
  r.line({type:"system",subtype:"notification",key:"fast",priority:"high",text:"Fast mode disabled · Out of usage credits"});
  r.line({type:"assistant",message:{id:"m",usage:{output_tokens:1,speed:"standard"},content:[]}});
  r.line({type:"result",subtype:"success"});
  expect(notice.mock.calls).toEqual([["快速模式已停用，本轮按标准速度继续"]]);
});

it.each(["start","resume","declined","off","sticky","unknown"])("Codex %s 校验实际线程和每一轮参数，再投递内容",async kind=>{
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),"speed-unit-")), bin=path.join(cwd,"protocol.stub");
  fs.writeFileSync(bin,`#!/usr/bin/env node
const fs=require("node:fs");
require("node:readline").createInterface({input:process.stdin}).on("line",s=>{
  const {id,method,params}=JSON.parse(s); if(id==null)return;
  const reply=result=>console.log(JSON.stringify({id,result}));
  if(method==="initialize")reply({});
  if(method==="skills/list")reply({data:[{skills:[]}]});
  if(method==="model/list")reply({data:[{id:"demo",serviceTiers:process.env.STAGE==="unknown"?[]:[{id:"fast"}]}]});
  if(method.startsWith("thread/")||method==="turn/start")fs.appendFileSync("calls",JSON.stringify([method,params.serviceTier===undefined?"missing":params.serviceTier])+"\\n");
  if(method.startsWith("thread/"))reply({thread:{id:"t"},model:"demo",serviceTier:process.env.STAGE==="declined"?null:process.env.STAGE==="sticky"?"priority":params.serviceTier,sandbox:{type:"workspaceWrite"},approvalPolicy:"untrusted"});
  if(method==="turn/start"){reply({turn:{id:"one"}});console.log(JSON.stringify({method:"turn/completed",params:{turn:{id:"one",status:"completed"}}}))}
});
`,{mode:0o700});
  try {
    const fast=!["off","sticky"].includes(kind);
    const result = await runCodex({cwd,fast,session:kind==="start"?undefined:"t",effort:"high",mode:"ask",name:"Codex",prompt:"local",system:"test",tools:[],
      launch:{bin,model:"demo",env:{HOME:cwd,PATH:path.dirname(process.execPath)+":/usr/bin:/bin",STAGE:kind}},on:{session(){},pause(){}}} as unknown as RunOpts,
      {server:"local",command:"none",args:[],env:{},close(){}}).done;
    const log = path.join(cwd,"calls");
    const calls = fs.existsSync(log)?fs.readFileSync(log,"utf8").trim().split("\n").map(x=>JSON.parse(x)):[];
    const shown=fast?"fast":null;
    expect(result.ok).toBe(!["declined","unknown","sticky"].includes(kind));
    if (!result.ok) expect(result.rejected).toBe(true);
    expect(calls).toEqual(kind==="unknown"?[]:[[kind==="start"?"thread/start":"thread/resume",shown],...(!result.ok?[]:[["turn/start",shown]])]);
  } finally {fs.rmSync(cwd,{recursive:true,force:true})}
});


it("同一个消息的增量和完整记录可以不全，也可以重放，不得重复计费或丢失缓存",()=>{
  const tokens=vi.fn(), context=vi.fn();
  const reader=claudeReader({cwd:os.tmpdir(),on:{tokens,context} as unknown as RunOpts["on"]},"test",()=>{});
  const usage={input_tokens:50,cache_read_input_tokens:90,cache_creation_input_tokens:10};
  reader.line({type:"stream_event",event:{type:"message_start",message:{id:"m",usage}}});
  for (const out of [4,5,2,5]) reader.line({type:"stream_event",event:{type:"message_delta",usage:{output_tokens:out}}});
  for(let i=0;i<2;i++) reader.line({type:"assistant",message:{id:"m",usage:{output_tokens:9},content:[]}});
  expect(tokens).toHaveBeenCalledTimes(4);
  expect(tokens).toHaveBeenLastCalledWith({in:50,read:90,write:10,out:9});
  reader.line({type:"result",usage:{input_tokens:48,cache_read_input_tokens:92,cache_creation_input_tokens:10,output_tokens:9}});
  expect(tokens).toHaveBeenLastCalledWith({in:48,read:92,write:10,out:9});
});
