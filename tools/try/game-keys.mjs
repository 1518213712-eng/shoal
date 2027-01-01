// 先构建网页。只给演示客户端的空接收函数加记录，不连接电脑。
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { CdpClient, evalIn, launchChrome, sleep, dispatchTouch, waitFor } from "../../phone/test/chrome.mjs";
const out = "dist/摸底/游戏键-网页";
mkdirSync(out,{recursive:true});
const bundle = readFileSync("phone/dist/phone.js","utf8");
const js = bundle.replace(/sendInput\((\w+)\)\{\}/, "sendInput($1){(window.received??=[]).push($1)}");
assert.notEqual(js === bundle,true);
const server = createServer((req,res)=>{
  const file = new URL(req.url,"http://localhost").pathname.slice(1) || "index.html";
  if (!/^[\w./-]+$/.test(file)||file.includes("..")) return res.writeHead(404).end();
  try {
    const data = file==="phone.js"?js:readFileSync("phone/dist/"+file);
    res.setHeader("Content-Type",({"js":"text/javascript","css":"text/css","html":"text/html"})[file.split(".").pop()]??"application/octet-stream");
    res.end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const dir=mkdtempSync(tmpdir()+"/shoal-game-");
let chrome,cdp;
try {
  chrome=await launchChrome(dir);
  cdp=new CdpClient(chrome.wsUrl);
  await cdp.connect();
  const {targetId}=await cdp.send("Target.createTarget",{url:"about:blank"});
  const {sessionId:s}=await cdp.send("Target.attachToTarget",{targetId,flatten:true});
  const run=(method,params)=>cdp.send(method,params,s);
  const page=code=>evalIn(cdp,s,code);
  const touch=(type,...points)=>dispatchTouch(cdp,s,type,points);
  const errors=[];
  cdp.on(s,"Runtime.exceptionThrown",p=>errors.push(p.exceptionDetails.exception?.description?.slice(0,140)));
  cdp.on(s,"Runtime.consoleAPICalled",p=>{if(p.type==="error")errors.push(p.type)});
  await run("Runtime.enable");
  await run("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});
  const shot=async name=>writeFileSync(out+"/"+name+".png",Buffer.from((await run("Page.captureScreenshot")).data,"base64"));
  for(const [width,height] of [[390,844],[360,740],[844,390]]){
    await run("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:true});
    for(const theme of ["light","dark"])for(const lang of ["zh","en"]){
      const name=[width,height,theme,lang].join("-");
      await run("Page.navigate",{url:"http://127.0.0.1:"+server.address().port+"/?demo&theme="+theme+"&lang="+lang});
      await sleep(400);
      await waitFor("game",()=>page('document.querySelector("#btn-game")?.hidden===false'),4000).catch(e=>{console.log(errors);throw e});
      await page('document.dispatchEvent(new Event("screen"))');
      await sleep(450);
      await page('if(document.querySelector("#game-keys").hidden)document.querySelector("#btn-game").click()');
      await sleep(500);
      await shot(name);
      if(name!=="844-390-dark-en")continue;
      const center=(selector,id)=>page('(()=>{const r=document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,id:'+id+'}})()');
      const w=await center('[data-code=KeyW]',1),d=await center('[data-code=KeyD]',2),p=await center("#stage",3);
      await page("window.received=[]");
      await touch("touchStart",w);
      await touch("touchStart",w,d);
      await sleep(110);
      await shot(name+"-WD");
      await touch("touchStart",w,d,p);
      await sleep(410);
      for(let i=1;i<=4;i++)await touch("touchMove",w,d,{...p,x:p.x+i*16});
      await touch("touchEnd",p);
      await touch("touchEnd",d);
      await touch("touchEnd",w);
      await sleep(100);
      const msgs=await page("received");
      console.log(msgs.map(m=>m.k==="press"?m.code+(m.down?"+":"-"):m.k).join(" "));
      await page("received=[]");
      await touch("touchStart",w);
      await touch("touchStart",w,p);
      await sleep(420);
      await touch("touchMove",w,{...p,x:p.x+18});
      await touch("touchStart",w,{...p,x:p.x+18},d);
      await touch("touchMove",w,{...p,x:p.x+34},d);
      await touch("touchEnd",d);
      await touch("touchEnd",p);
      await touch("touchEnd",w);
      const seq=await page("received.map(m=>m.k==='press'?m.code+(m.down?'+':'-'):m.k)");
      console.log("tap",seq.join(" "));
      assert.deepEqual(seq.filter((k,i)=>!k.endsWith("+")||seq.indexOf(k)===i),
        ["KeyW+","to","down","to","KeyD+","to","KeyD-","up","KeyW-"]);
      await page('document.querySelector("#btn-kb").click();received=[]');
      for(const text of "wasd")await run("Input.insertText",{text});
      assert.deepEqual(await page("received"),[..."wasd"].map(s=>({k:"text",s})));
      console.log("wasd 4/4",errors);
      assert.deepEqual(errors,[]);
      assert.deepEqual(msgs.filter(m=>m.k==="press").slice(0,2).map(m=>m.code),["KeyW","KeyD"]);
      assert.deepEqual(msgs.filter(m=>m.k==="press"&&!m.down).map(m=>m.code),["KeyD","KeyW"]);
      const order=msgs.filter(m=>m.k!=="press"||!m.down).map(m=>m.k);
      assert.match(order.join(","),/^to,down,(to,)+up,press,press$/);
      await page("received=[]");
      for(const type of ["keyDown","keyUp"])await run("Input.dispatchKeyEvent",{type,code:"KeyW",key:"w",text:type==="keyDown"?"w":""});
      assert.deepEqual(await page("received"),[true,false].map(down=>({k:"press",code:"KeyW",down})));
      console.log("hardware 2/2");
      await page('document.querySelector("#btn-kb-hide").click()');
      assert.equal(await page('document.querySelector("#game-keys").hidden'),false);
      assert.deepEqual(errors,[]);
    }
  }
} finally {
  await cdp?.send("Browser.close").catch(()=>{});
  cdp?.close();
  if(chrome && chrome.proc.exitCode===null)await Promise.race([new Promise(r=>chrome.proc.once("exit",r)),sleep(1000)]);
  chrome?.proc.kill();
  server.close();
  rmSync(dir,{recursive:true,force:true});
}
