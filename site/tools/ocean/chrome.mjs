import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";

export async function chrome(run, localRetry=false) {
  const dir=await mkdtemp(join(tmpdir(),"shoal-ocean-"));
  const bin=process.env.CHROME_PATH||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const child=spawn(bin,["--headless=new","--no-first-run","--disable-background-networking","--mute-audio",
    "--remote-debugging-port=0","--renderer-process-limit=2","--user-data-dir="+dir,
    ...(localRetry?["--no-sandbox"]:[]),"about:blank"],{stdio:["ignore","ignore","pipe"]});
  let log="",ws,id=0;
  const closed=once(child,"exit").catch(e=>{log+=e.message});
  let failed=false;
  child.stderr.on("data",d=>{
    log=(log+d).slice(-3000);
    if(!localRetry&&!failed&&/sandbox initialization failed/i.test(log)){
      failed=true;
      console.log("Chrome sandbox initialization failed，重试本机页");
      child.kill("SIGKILL");
    }
  });
  const stop=()=>child.kill();
  process.once("SIGINT",stop);
  process.once("SIGTERM",stop);
  try {
    let page;
    for(let i=0;i<120&&!page&&!failed&&child.exitCode===null;i++){
      try {
        const port=parseInt(await readFile(join(dir,"DevToolsActivePort"),"utf8"));
        page=(await (await fetch("http://127.0.0.1:"+port+"/json")).json()).find(t=>t.type==="page");
      }catch{await sleep(75)}
    }
    if(!page){
      if(!localRetry&&/sandbox initialization failed/i.test(log)) return chrome(run,true);
      throw Error("Chrome 启动失败 "+log);
    }
    ws=new WebSocket(page.webSocketDebuggerUrl);
    await once(ws,"open");
    const pending=new Map(),errors=[];
    ws.on("message",data=>{
      const {id,result,error,method,params}=JSON.parse(data);
      if(id){pending.get(id)?.(result,error);pending.delete(id)}
      if(method==="Runtime.exceptionThrown")errors.push(params.exceptionDetails.exception?.description??params.exceptionDetails.text);
      if(method==="Runtime.consoleAPICalled"&&params.type==="error")errors.push("console.error");
      if(method==="Network.responseReceived"&&params.response.status>=400)errors.push(params.response.url);
    });
    ws.on("close",()=>{for(const fn of pending.values())fn(null,{message:"Chrome 已退出"+log})});
    function call(method,params={}) {
      return new Promise((resolve,reject)=>{
        pending.set(++id,(result,error)=>error?reject(Error(error.message)):resolve(result));
        ws.send(JSON.stringify({method,params,id}));
      });
    }
    async function ev(expression){
      const res=await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true,userGesture:true});
      if(res.exceptionDetails)throw Error(res.exceptionDetails.exception?.description||res.exceptionDetails.text);
      return res.result.value;
    }
    await Promise.all(["Runtime","Page","Network"].map(d=>call(d+".enable")));
    return await run({ev,call,errors});
  } catch (e) {
    if(!localRetry&&/sandbox initialization failed/i.test(log)) return chrome(run,true);
    throw e;
  } finally {
    process.off("SIGINT",stop);
    process.off("SIGTERM",stop);
    ws?.terminate();
    stop();
    const timer=setTimeout(()=>child.kill("SIGKILL"),1100);
    await closed;
    clearTimeout(timer);
    child.stderr.destroy();
    await rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}
