import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { expect, it } from "vitest";
import { runCodex, disabledSkills } from "./codex";
import type { RunOpts } from "./types";

it("临时配置保留已关闭的技能，也禁用用户项目中的技能",()=>{
  expect(disabledSkills({data:[{skills:[{path:"/a b",enabled:false},{path:"/x",enabled:true}]}]}))
    .toBe('skills.config=[{path="/a b",enabled=false},{path="/x",enabled=false}]');
  expect(()=>disabledSkills({data:[]})).toThrow();
});
it.each([false,true])("启动和恢复前核对原生技能，无法关闭时不给命令行发消息 %s", async broken=>{
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),"catalog-")), bin=path.join(cwd,"fake");
  fs.writeFileSync(bin,`#!/usr/bin/env node
const fs=require("node:fs"), log="calls";
const blocked=process.argv.some(s=>s.includes("skills.config=") && s.includes("enabled=false"));
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
  const {id,method,params}=JSON.parse(line);
  fs.appendFileSync(log,method+"\\n");
  function respond(result) {console.log(JSON.stringify({id,result}));}
  if(method==="initialize") respond({});
  if(method==="skills/list") respond({data:[{skills:[{path:"/skill/SKILL.md",enabled:${broken} || !blocked}]}]});
  if(method==="model/list") respond({data:[{id:"gpt-6.3-astra",supportedReasoningEfforts:[{reasoningEffort:"persistent"},"ultra"]}]});
  if(method==="thread/start"||method==="thread/resume") respond({thread:{id:"t"},sandbox:{type:"workspaceWrite"},approvalPolicy:"untrusted"});
  if(method==="turn/start") {
    fs.appendFileSync(log,"actual-"+params.effort+"\\n");
    respond({turn:{id:"z"}});
    console.log(JSON.stringify({method:"turn/completed",params:{turn:{id:"z",status:"completed"}}}));
  }
});`,{mode:0o700});
  const run = (session?:string,model="gpt-6.3-astra")=>runCodex({cwd, session, effort:"persistent", name:"Codex",mode:"ask", lean:false, prompt:"hi",system:"solo", tools:[],
    launch:{bin,model,env:{PATH:path.dirname(process.execPath)+":/usr/bin:/bin",HOME:cwd}},on:{session(){},pause(){}}} as unknown as RunOpts,
    {server:"local",command:"none",args:[],env:{},close(){}}).done;
  try {
    expect((await run()).ok).toBe(!broken);
    if (!broken) expect((await run("t")).ok).toBe(true);
    const commands=fs.readFileSync(path.join(cwd,"calls"),"utf8").split("\n");
    expect(commands.filter(x=>x==="skills/list")).toHaveLength(broken?2:3);
    expect(commands.filter(x=>x.startsWith("thread/"))).toEqual(broken?[]:["thread/start","thread/resume"]);
    expect(commands.filter(x=>x==="turn/start")).toHaveLength(broken?0:2);
    expect(commands.filter(x=>x==="actual-persistent")).toHaveLength(broken?0:2);
    if (!broken) {
      expect((await run("t","unavailable")).ok).toBe(false);
      expect(fs.readFileSync(path.join(cwd,"calls"),"utf8").split("\n").filter(x=>x==="turn/start")).toHaveLength(2);
    }
  } finally {fs.rmSync(cwd,{recursive:true,force:true});}
});
