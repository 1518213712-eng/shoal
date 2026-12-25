// 两个随机端口模拟地址改变。只在回环上提供假剪贴板、假中转站、假通知和测试文件。
import { createServer } from "node:http";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WebSocketServer } from "ws";
import { Channel, b64, ephemeral, newSecret, openHello, sealHello, text, utf8 } from "../../shared/secure";
import { hello, phone } from "../../hub/src/remote/validate";
import { DeskSession, type DeskOptions } from "../../hub/src/remote/desk";
import { Uploads } from "../../hub/src/remote/desk-files";
import { Transfers } from "../../hub/src/carry/files";
import type { CallMsg } from "../../product/desk";

export async function moreGateway() {
  const home = mkdtempSync(join(tmpdir(),"shoal-more-")), uploads = new Uploads(home);
  const code = newSecret(), near = randomBytes(16).toString("hex");
  const keep = { id:b64(randomBytes(8)),key:b64(randomBytes(32)) };
  const jobs = Array.from({length:100},(_,i)=>({id:"j"+i,who:"b",title:"test",state:"done",from:i+1,to:i+2}));
  const state = {
    projects:[{id:"p",name:"P",boss:"b"}],members:[],asks:[],settings:{lang:"zh",theme:"dark"},
    talks:[{id:"a",project:"p",title:"a",boss:"b",mode:"solo",perm:"ask",touched:2,state:"work",jobs,ses:[],rounds:[],marks:[],tokens:{}}]
  } as unknown as ReturnType<DeskOptions["state"]>;
  let first = "", second = "", moved = false, interrupted = false, resumed = 0, connections = 0;
  let clipboard = "", saved = "", on: string[] = [], enabled = false, pages = 0;
  async function listen(original: boolean) {
    const server = createServer((req,res)=>{
      res.setHeader("Content-Type","application/json");
      if (req.url === "/pair") return void res.end(JSON.stringify({link:first+"/#"+b64(code),near,second}));
      res.end(JSON.stringify({moved,interrupted,resumed,connections,pages}));
    });
    const wss = new WebSocketServer({server,path:"/p",maxPayload:270000});
    wss.on("connection",(ws,req)=>{
      if (req.headers.origin !== (original ? first : second) || original && moved) return ws.terminate();
      let ch: Channel | undefined, confirmed = false, closed = false;
      const files = new Transfers();
      const desk = new DeskSession({
        state:()=>state,thread:()=>[],root:()=>home,home,owner:"test",uploads,calls:{} as DeskOptions["calls"],
        mac:{name:"Mac",os:"mac",app:"test"},log:()=>{},now:Date.now,subscribe:()=>()=>{},push:()=>{}
      });
      const close = () => { if (!closed) { closed = true; files.close(); void desk.close(); } };
      ws.on("close",close);
      const send = (m:unknown)=>{ if (!closed && ch) ws.send(ch.seal(0,utf8(JSON.stringify(m)))); };
      ws.on("message",async (input,binary)=>{
        if (closed) return;
        const bytes = new Uint8Array(input as Buffer);
        if (!ch) {
          const frame = JSON.parse(text(bytes));
          if (original ? frame.d : frame.d !== keep.id) return ws.terminate();
          const key = original ? code : Buffer.from(keep.key,"base64url");
          const got = openHello<{kind?:string}>(key,"phone",frame);
          if (!got || !hello(got.body) || got.body.kind !== "app") return ws.terminate();
          const mine = ephemeral();
          ch = new Channel("mac",key,mine,got.key);
          ws.send(JSON.stringify(sealHello(key,"mac",mine,{})));
          return;
        }
        const f = binary && ch.open(bytes);
        if (!f || f.kind !== 0) return ws.terminate();
        const m = JSON.parse(text(f.body));
        if (!phone(m)) return ws.terminate();
        if (!confirmed) {
          confirmed = true;
          connections++;
          if (original) send({t:"wait"});
          send({t:"ok",token:"test",mac:"Mac",display:"1",displays:[{id:"1",name:"Mac",w:1440,h:900}],ice:[],near,can:["files","desk","tray","notify","point"],...(original ? {keep}:{})});
        }
        if (m.t === "ping") return send({t:"pong",at:m.at});
        if (m.t === "eyes" && m.on) return send({t:"look",display:"1",w:1440,h:900,epoch:1,local:true,link:"relay"});
        if (m.t !== "call") return;
        const reply = (data:unknown)=>send({t:"back",n:m.n,ok:true,data});
        const a = m.arg as Record<string, any>;
        switch (m.do) {
          case "talk.unsay":
            send({t:"push",p:{t:"item-gone",thread:a.talk,id:a.item}});
            return reply({text:"queued",files:["Weather.swift"]});
          case "desk.file": return reply({text:a.want === "diff" ? "+ 7" : "7",cut:a.want === "diff"});
          case "desk.files": return reply({files:[{path:"Weather.swift"}],more:true});
          case "clip.put": clipboard = a.text; return reply({stamp:"s"+clipboard.length});
          case "clip.now": return reply({stamp:"s"+clipboard.length,ago:1000,text:clipboard});
          case "tray.add": if (a.path) saved = a.path; return reply({id:"t1"});
          case "tray.list": return reply({items:saved ? [{id:"t1",kind:"file",name:"copy.bin",size:statSync(saved).size,at:Date.now(),from:{id:keep.id,name:"iPhone",kind:"phone"}}] : []});
          case "tray.take": return reply(await files.add(saved,{name:"copy.bin"}));
          case "tray.drop": saved = ""; return reply({});
          case "file.get": return reply(await files.get({ref:a.ref,from:a.from}));
          case "notify.app": enabled = true; return reply({});
          case "notify.test": return reply({});
          case "notify.off": enabled = false; return reply({});
          case "notify.set": on = a.on; return reply({});
          case "notify.state": return reply({key:"",on,...(enabled ? {way:"app"}:{})});
          case "desk.jobs": pages++; break;
        }
        const back = await desk.call(m as CallMsg);
        if (closed) return;
        if (back.ok && m.do === "desk.put.at") resumed = (back.data as {at:number}).at;
        if (back.ok && m.do === "desk.put" && a.last) saved = (back.data as {path:string}).path;
        if (back.ok && m.do === "desk.put" && !interrupted && a.from >= 2400000) {
          interrupted = true; close(); return ws.terminate();
        }
        send(back);
        if (original && m.do === "desk.open" && !moved) {
          moved = true;
          setTimeout(()=>ws.terminate(),100);
        }
      });
    });
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    return "http://127.0.0.1:"+(server.address() as {port:number}).port;
  }
  first = await listen(true);
  second = await listen(false);
  const quit = () => { uploads.close(); rmSync(home,{recursive:true,force:true}); process.exit(0); };
  process.stdin.resume().on("end",quit);
  process.on("SIGTERM",quit);
  console.log(first);
}
