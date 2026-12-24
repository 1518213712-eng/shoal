// 手感：真的 Chrome 里用手指拖面板、滑卡片、点水，量水的帧率，试键盘被系统收起、返回键、常亮。用演示数据，不连电脑。
// node phone/test/feel.mjs
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CdpClient, dispatchTouch, evalIn, launchChrome, sleep, waitFor } from "./chrome.mjs";

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".webmanifest": "application/manifest+json" };
async function traceGestures() {
  const {register} = await import("tsx/esm/api");
  const unregister = register();
  const {readFileSync} = await import("node:fs");
  const keys = ["addEventListener","document","window","location","performance"];
  const saved = keys.map(k=>globalThis[k]);
  try {
    globalThis.addEventListener=()=>{};globalThis.document={addEventListener}
    const {StageController}=await import("../src/gesture.ts")
    const {RemoteClient}=await import("../src/client.ts")
    let now=1000
    const noop=()=>{}, el=()=>({addEventListener:noop,style:{},closest:()=>null,getBoundingClientRect:()=>({left:0,top:0,width:390,height:244}),replaceChildren:noop,append:noop,remove:noop,setAttribute:noop})
    Object.assign(globalThis,{document:{...el(),createElement:el,createElementNS:el},window:{...el(),setTimeout:()=>1,clearTimeout:noop},location:{hash:""},performance:{now:()=>now}})
    const sent=[], client=new RemoteClient({onState:noop})
    const dc=lane=>({readyState:"open",send:s=>sent.push({at:now,lane,...JSON.parse(s)})})
    Object.assign(client,{dc:dc("input"),motion:dc("motion"),snap:{phase:"live",display:"1",link:"direct"}})
    const stage=el(),pad=el()
    const g=new StageController(stage,pad,el(),{onInput:e=>client.sendInput(e),onPointer:noop,onZoomChange:noop,onDragChange:noop,onTapVisual:noop,onActivity:noop})
     {
     const {pointer}=await import("../src/pointer.ts")
     pointer.begin("1",1,true)
     pointer.report({x:.5,y:.5,seq:0,shape:"arrow",epoch:1})
    }
    const touch=(kind,x,y=90,el=pad)=>{
     now+=1000/60
     const touches=x==null?[]:[{identifier:1,clientX:x,clientY:y}]
     g["onTouch"+kind]({target:el,currentTarget:el,preventDefault:noop,touches,targetTouches:touches})
    }
    touch("Start",80); touch("Move",86); const inside=sent.filter(e=>e.k==="point"||e.k==="move").length
    touch("Move",88); const crossing=(g.cursorX-.5)*1280
    for(let i=1;i<=360;i++)touch("Move",88+Math.min(i%72,72-i%72)*5)
    const end=g.cursorX
    touch("Move",90);touch("End")
    const tail=(g.cursorX-end)*1280
    touch("Start",90);touch("End")
    const seen=g.cursorX
    g.setMode("direct");touch("Start",100,90,stage);touch("Move",100,125,stage);touch("End",null,125,stage)
    const swift=readFileSync("native/input/Point.swift","utf8"),cap=readFileSync("shell/capture/capture.ts","utf8")
    const data={inside,crossing,tail,seen,click:sent.find(x=>x.k==="click"),scroll:sent.filter(x=>x.k==="scroll"),ax:swift.includes("AXUIElementCopyElementAtPosition"),momentum:swift.includes("scrollWheelEventMomentumPhase"),staticSkip:cap.match(/lastRelayAt < (\d+)/)?.[1],lanes:cap.match(/createDataChannel\(.+/g),sent}
    return data;
  } finally {
    keys.forEach((k,i)=>{if(saved[i] === undefined) delete globalThis[k]; else globalThis[k]=saved[i];});
    unregister();
  }
}

// 只用打印模式。基线取自改动前同一触摸轨迹的逐包记录，网络时延与重传由确定性时钟回放。
async function measurePointer() {
  const {spawn,execFileSync} = await import("node:child_process");
  const {writeFile,mkdir} = await import("node:fs/promises");
  const dir = path.resolve(dist,"../../dist/feel");
  await mkdir(dir,{recursive:true});
  const save = (name,value) => writeFile(path.join(dir,name+".json"),JSON.stringify(value,null,2));
  const read = async name => JSON.parse(await readFile(path.join(dir,name+".json"),"utf8"));
  const bin = path.resolve(dir,"../../native/input/dist/sp-input");
  function dry(lines) {
    const input = lines.map(e=>JSON.stringify(e)).join("\n")+"\n";
    return execFileSync(bin,["--dry-run"],{input,encoding:"utf8"}).trim().split("\n").filter(Boolean).map(s=>JSON.parse(s));
  }
  const screen = {k:"display",id:"1",epoch:1,bounds:[0,0,1280,800]};
  const click = {k:"click",x:.5,y:.5,b:"left",seq:1,epoch:1,snap:true};
  const events = dry([screen, {...click,rects:[[644,390,20,20]]},
    {...click,seq:2,rects:[[644,390,20,20],[615,390,20,20]]},
    {...click,seq:3,snap:false,rects:[[644,390,20,20]]},
    {...click,seq:4,delay:75,rects:[[644,390,20,20]]},
    {...screen,id:"2",epoch:2,bounds:[-1440,-200,1440,900]},
    {...click,seq:8},{...click,epoch:2,snap:false},
    {k:"down",epoch:2,seq:2,b:"left",x:0,y:0},
    {k:"drag",epoch:2,seq:3,x:1,y:1,after:2},
    {k:"up",epoch:2,seq:4,b:"left",x:1,y:1},
    {k:"where"}]);
  await save("native",events);
  const downs = events.filter(e=>e.event==="down");
  assert.deepEqual(downs.map(e=>e.x),[646,640,640,640,-720,-1440]);
  assert.equal(downs[4].y,250);
  assert.ok(downs[3].ms-downs[2].ms < 50);
  assert.deepEqual(events.filter(e=>e.event==="drag").map(e=>[e.x,e.y]),[[-1,699],[-1,699]]);
  assert.equal(events.at(-1).x,1439/1440);

  const before = await read("before"), after = await traceGestures();
  await save("after",after);
  assert.ok(after.click.seq && after.sent.some(e=>e.lane==="motion"));
  const {build} = await import("esbuild");
  const bundle = async (file,name) => (await build({entryPoints:[file],bundle:true,write:false,format:"iife",globalName:name})).outputFiles[0].text;
  const root = await mkdtemp(path.join(os.tmpdir(),"shoal-pointer-"));
  const chrome = await launchChrome(root), cdp = new CdpClient(chrome.wsUrl);
  let local, timings;
  try {
    await cdp.connect();
    const {targetId}=await cdp.send("Target.createTarget",{url:"about:blank"});
    const {sessionId}=await cdp.send("Target.attachToTarget",{targetId,flatten:true});
    const js = x=>evalIn(cdp,sessionId,x);
    await js(await bundle("phone/src/pointer.ts","model"));
    local = await js(`(async()=>{
      const p=model.pointer, box=document.body;
      box.style.position="relative"; box.style.width="390px"; box.style.height="244px";
      p.layer.attach(box); p.begin("1",1,true);
      const samples=[];
      for(let i=0;i<90;i++){
        await new Promise(requestAnimationFrame);
        const t=performance.now();
        p.encode({k:"move",dx:i%2?.005:-.005,dy:0});
        const boxX=box.getBoundingClientRect().x;
        if(Math.abs(box.querySelector("svg").getBoundingClientRect().left-boxX+.8-p.at.x*390)>.05) throw Error("hotspot");
        samples.push(performance.now()-t);
      }
      return samples;
    })()`);
    await save("layout-ms",local);
    // 60 Hz 触摸回放，旧光标走有序输入和模拟回程，再在下一帧可见；新光标在同次处理就更新 SVG。
    timings = await js(`(async()=>{
      const frame=()=>new Promise(requestAnimationFrame), p=model.pointer, samples={};
      for(const rtt of [20,80,150]) for(const loss of [0,2]){
        const values=samples[rtt+"-"+loss]=[];
        const pending=[];
        let last=0;
        for(let i=0;i<100;i++){
          await frame();
          const t=performance.now(), lost=loss && i%50===22;
          last=Math.max(last,t+rtt/2+(lost?rtt:0));
          const row={t};
          values.push(row);
          pending.push(new Promise(resolve=>setTimeout(async()=>{
            await frame();row.video=performance.now()-t;resolve();
          },last+rtt/2-t)));
          p.encode({k:"move",dx:i%2?.003:-.003,dy:0});
          if(Math.abs(parseFloat(document.querySelector("svg").style.left)-p.at.x*100)>.001) throw Error("position");
          row.submitted=performance.now()-t;
          pending.push(frame().then(()=>{row.nextFrame=performance.now()-t}));
        }
        await Promise.all(pending);
      }
      return samples;
    })()`);
    await save("timings",timings);
    // 本机二进制帧注入真实采集页，禁止走系统录屏。
    await js(`document.body.innerHTML='<video id="preview" autoplay muted></video>';
      window.messages=[]; window.pictures=[];
      window.sharkCapture={url:"fake",sources:async()=>[{id:"1",name:"fake",w:1920,h:1080}],stream:()=>{throw Error("no desktop")}};
      window.WebSocket=class {
        static OPEN=1; readyState=1; bufferedAmount=0;
        constructor(){window.sock=this;setTimeout(()=>this.onopen(),1)}
        send(s){if(typeof s==="string") messages.push(JSON.parse(s));else pictures.push({ms:performance.now(),size:s.byteLength})}
      };
      window.RTCPeerConnection=class {constructor(){throw Error("relay")}};`);
    await js(await bundle("shell/capture/capture.ts","capture"));
    const picture = await js(`(async()=>{
      const send=data=>sock.onmessage({data}), pause=ms=>new Promise(r=>setTimeout(r,ms));
      const draw=async width=>{
        const c=document.createElement("canvas"); c.width=width; c.height=width*9/16;
        const ctx=c.getContext("2d"); ctx.fillStyle="orange";ctx.fillRect(0,0,c.width,c.height);
        const b=await (await new Promise(r=>c.toBlob(r,"image/jpeg"))).arrayBuffer();
        const out=new Uint8Array(8+b.byteLength);out.set(new Uint8Array(b),8);
        new DataView(out.buffer).setUint32(0,1); new DataView(out.buffer).setUint32(4,b.byteLength);
        return ()=>send(out.buffer);
      };
      const sharp=await draw(1920), motion=await draw(1280);
      send(JSON.stringify({t:"start",epoch:1,display:"1",quality:"auto",ice:[]}));
      sharp();await pause(300);
      send(JSON.stringify({t:"ack",n:pictures.length}));
      motion();await pause(100);
      const at=performance.now(); motion();await pause(110);sharp();
      await pause(280);
      return {at,pictures,look:messages.find(m=>m.t==="look")};
    })()`);
    await save("picture",picture);
    assert.equal(picture.look?.local,true);
    assert.ok(picture.pictures.some(p=>p.ms>picture.at+110&&p.ms<=picture.at+300));
  } finally {
    cdp.close(); chrome.proc.kill("SIGTERM"); await sleep(180);
    await rm(root,{recursive:true,force:true}).catch(()=>{});
  }

  async function inertia(hz,interrupt=false) {
    const p=spawn(bin,["--dry-run"],{stdio:["pipe","pipe","ignore"]});
    let output="";
    p.stdout.on("data",b=>output+=b);
    const exited=new Promise((ok,no)=>{p.on("error",no);p.on("exit",c=>c?no(Error("helper exit "+c)):ok());});
    const send=e=>p.stdin.write(JSON.stringify(e)+"\n");
    send({...screen,hz});
    const scroll={epoch:1,x:.5,y:.5,k:"scroll",dx:0,dy:.1,vx:0,vy:0};
    send({...scroll,seq:1,phase:"begin"});send({...scroll,seq:2,phase:"change"});
    send({...scroll,seq:3,dy:0,phase:"end",vy:1.6});
    if(interrupt){await sleep(160);send({...scroll,seq:4,phase:"cancel"});}
    await sleep(interrupt?150:1050);
    p.stdin.end(); await exited;
    const wheel=output.trim().split("\n").map(s=>JSON.parse(s)).filter(x=>x.event==="wheel");
    assert.deepEqual(wheel.slice(0,3).map(e=>e.phase),[1,2,4]);
    assert.equal(wheel[3].momentum,1);
    assert.equal(wheel.at(-1).momentum,3);
    if(interrupt) assert.ok(wheel.length<30);
    return wheel;
  }
  await save("interrupt",await inertia(60,true));
  await save("120hz",await inertia(120));
  function network(record,rtt,loss) {
    let head=0;
    const arrivals=[];
    const moves=record.sent.filter(e=>e.k==="move"||e.k==="point").slice(0,350);
    for(const [i,e] of moves.entries()){
      const lost=loss && i%50===22;
      if(lost && e.lane==="motion")continue;
      const at=e.at+rtt/2+(lost?rtt:0);
      head=e.lane==="motion"?at:Math.max(head,at);
      arrivals.push({at:e.at,arrival:head});
    }
    const gap=Math.max(...arrivals.slice(1).map((e,i)=>e.arrival-arrivals[i].arrival));
    return {gap,arrivals};
  }
  const rows=[];
  for(const rtt of [20,80,150]) for(const loss of [0,2]){
    const old=network(before,rtt,loss), current=network(after,rtt,loss);
    const wheel=await inertia(60);
    const gaps=wheel.slice(4).map((e,i)=>e.ms-wheel[i+3].ms);
    // 旧路径与新路径都在按下前注入相同的 12 逻辑点偏移。
    function error(trace) {
      const events=dry([screen,{k:"to",x:trace.seen+12/1280,y:.5},trace.click]);
      return Math.abs(events.find(e=>e.event==="down").x-trace.seen*1280);
    }
    const frames=timings[rtt+"-"+loss];
    const p95=k=>frames.map(f=>f[k]).sort((a,b)=>a-b)[Math.ceil(.95*frames.length)-1];
    const row={rtt,loss,video95:p95("video"),next95:p95("nextFrame"),submitMax:Math.max(...frames.map(f=>f.submitted)),oldError:error(before),error:error(after),
      oldGap:old.gap,gap:current.gap,mean:gaps.reduce((a,b)=>a+b,0)/gaps.length,max:Math.max(...gaps),miss:gaps.filter(g=>g>25).length};
    rows.push(row);
    await save("net-"+rtt+"-"+loss,{old,current,wheel,row});
    assert.equal(row.error,0);
  }
  await save("table",rows);
  console.table(rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,+v.toFixed(2)]))));
}

if (process.argv.includes("指针")) {
  await measurePointer();
  process.exit(0);
}

const server = http.createServer(async (req, res) => {
  const name = path.basename(new URL(req.url, "http://x").pathname) || "index.html";
  try { const body = await readFile(path.join(dist, name)); res.writeHead(200, { "Content-Type": types[path.extname(name)] ?? "application/octet-stream" }); res.end(body); } catch { res.writeHead(404); res.end(); }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${server.address().port}/?demo&lang=zh&water=abyss`;

/** 每组自己一个 Chrome：水的帧率要看得见的页面才准，放在一起会互相压着。 */
async function page(query, fn, { reduce = false, before = "" } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "shoal-feel-")), chrome = await launchChrome(dir), cdp = new CdpClient(chrome.wsUrl);
  try {
    await cdp.connect();
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true }), errors = [];
    cdp.on(sid, "Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text));
    await cdp.send("Page.enable", {}, sid); await cdp.send("Runtime.enable", {}, sid);
    const size = (width, height) => cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true }, sid);
    await size(390, 844);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }, sid);
    if (reduce) await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] }, sid);
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__puts = {}; { const put = CanvasRenderingContext2D.prototype.putImageData; CanvasRenderingContext2D.prototype.putImageData = function (...a) { const id = this.canvas.id; __puts[id] = (__puts[id] ?? 0) + 1; return put.apply(this, a); }; } ${before}` }, sid);
    await cdp.send("Page.navigate", { url: base + query }, sid);
    const js = (x) => evalIn(cdp, sid, x), touch = (type, ...at) => dispatchTouch(cdp, sid, type, at.map(([x, y], id) => ({ id: id + 1, x, y })));
    await waitFor("页面好了", () => js(`document.readyState === "complete" && !!document.getElementById("app").dataset.mode`));
    /** 从 a 拖到 b，ms 毫秒走完，最后 stay 毫秒不动再松手（不动就不算甩）。 */
    const drag = async (a, b, ms, stay = 0) => {
      const n = Math.max(3, Math.round(ms / 16));
      await touch("touchStart", a);
      // 不等每一步的回执：等的话一步要五十毫秒，永远甩不起来
      for (let i = 1; i <= n; i++) { void touch("touchMove", [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]); await sleep(ms / n); }
      if (stay) { await sleep(stay); }
      await touch("touchEnd");
    };
    const tap = async (sel) => { const [x, y] = await js(`(() => { const r = ${sel.startsWith("(") ? sel : `document.querySelector(${JSON.stringify(sel)})`}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`); await touch("touchStart", [x, y]); await sleep(40); await touch("touchEnd"); };
    const fps = async (id, ms) => { const n = `__puts[${JSON.stringify(id)}] ?? 0`, a = await js(n), t = performance.now(); await sleep(ms); return ((await js(n)) - a) / ((performance.now() - t) / 1000); };
    await fn({ cdp, sid, js, touch, drag, tap, fps, size });
    assert.deepEqual(errors, [], "页面不该报错");
  } finally { cdp.close(); chrome.proc.kill("SIGTERM"); await sleep(150); await rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

const top = `document.getElementById("progress-sheet").getBoundingClientRect().top`, layer = `document.getElementById("progress-layer")`;
const groups = {
  async 面板() {
    await page("", async ({ js, drag, tap, touch }) => {
      await sleep(400);
      await tap("#btn-progress"); await sleep(600);
      assert.ok(await js(`(() => {
        const b = document.getElementById("btn-kb");
        b.focus(); b.click();
        return document.getElementById("bottombar").getAttribute("aria-hidden") === "true" &&
          getComputedStyle(b).pointerEvents === "none" && ${layer}.contains(document.activeElement) &&
          document.getElementById("app").dataset.kb === "false";
      })()`), "面板隔离背景的读屏、焦点和点击");
      const half = await js(top);
      assert.ok(half > 200 && half < 500, `先开到半屏：${half}`);
      // 慢慢拖一点再停住：回原来那档；拖着的时候跟手
      await touch("touchStart", [195, half + 20]);
      for (let i = 1; i <= 8; i++) { await touch("touchMove", [195, half + 20 - i * 8]); await sleep(16); }
      const held = await js(top);
      assert.ok(half - held > 40 && half - held <= 66, `跟着手指走（头几像素用来认方向）：${half - held}`);
      await sleep(120); await touch("touchEnd"); await sleep(500);
      assert.equal(await js(top), half, "放手停住的，回半屏");
      await drag([195, half + 200], [195, half + 60], 120); await sleep(600);
      const full = await js(top);
      assert.ok(full < 30, `往上甩去全屏：${full}`);
      // 全屏里滚列表，滚的是列表不是面板
      await drag([195, 600], [195, 380], 160); await sleep(400);
      const rolled = await js(`document.getElementById("progress-list-view").scrollTop`);
      assert.ok(rolled > 60 && (await js(top)) === full, `列表滚了 ${rolled}`);
      // 展开一段再回来：还在原来的位置，焦点回到那一行
      await tap(`([...document.querySelectorAll(".talk-main")].find((x) => { const r = x.getBoundingClientRect(); return r.top > 120 && r.bottom < 800; }))`); await sleep(500);
      assert.ok(await js(`!document.getElementById("progress-detail-view").hidden && document.activeElement.id === "btn-progress-back"`), "展开成详情");
      await tap("#btn-progress-back"); await sleep(500);
      assert.ok(await js(`document.getElementById("progress-detail-view").hidden && document.activeElement.classList.contains("talk-main")`), "回到列表");
      assert.equal(await js(`document.getElementById("progress-list-view").scrollTop`), rolled, "回到原来的位置");
      // 中途改主意：展开到一半就返回，不留半张
      await js(`document.querySelector(".talk-main").click()`); await sleep(90); await js(`document.getElementById("btn-progress-back").click()`); await sleep(600);
      assert.ok(await js(`document.getElementById("progress-detail-view").hidden && !document.getElementById("progress-list-view").inert`));
      // 往下甩：先回半屏，再甩就关
      await drag([195, 40], [195, 180], 130); await sleep(600);
      assert.equal(await js(top), half, "从全屏往下甩回半屏");
      await drag([195, half + 20], [195, half + 160], 110); await sleep(600);
      assert.deepEqual(await js(`[${layer}.hidden,document.activeElement.id,${layer}.dataset.open]`), [true,"btn-progress","false"], "再甩就关，焦点还给按钮");
      // 返回键：先退详情，再收面板，不离开网页
      await tap("#btn-progress"); await sleep(500); await js(`document.querySelector(".talk-main").click()`); await sleep(500);
      await js("history.back()"); await sleep(500);
      assert.ok(await js(`document.getElementById("progress-detail-view").hidden && !${layer}.hidden`), "返回键先退详情");
      await js("history.back()"); await sleep(600);
      assert.ok(await js(`${layer}.hidden && !!document.getElementById("app")`), "再按收面板");
      // 带着详情关掉再开，历史不乱
      await tap("#btn-progress"); await sleep(500); await js(`document.querySelector(".talk-main").click()`); await sleep(400); await tap("#btn-progress-close"); await sleep(700);
      await tap("#btn-mac"); await sleep(400); await js("history.back()"); await sleep(500);
      assert.ok(await js(`document.getElementById("menu-layer").hidden && ${layer}.hidden && location.search.includes("demo")`), "菜单也归返回键管");
      // 关到一半又点开
      await tap("#btn-progress"); await sleep(500); await js(`document.getElementById("btn-progress-close").click()`); await sleep(100); await js(`document.getElementById("btn-progress").click()`); await sleep(900);
      assert.equal(await js(top), half, "关到一半再开，照样到半屏");
      assert.ok(await js('!document.querySelector("#progress-list-view").inert && !document.querySelector("#progress-list-view").hasAttribute("aria-hidden")'), "带着详情关闭再开，可以操作列表");
    });
  },
  async 按下反馈() {
    await page("", async ({ js, touch, drag, tap }) => {
      await sleep(800);
      const front = '.ask-card[data-front="true"]';
      for (const i of [1, 2]) {
        if (i === 2) { await drag([300, 720], [60, 720], 140); await sleep(800); }
        for (const part of ["deny", "allow"]) {
          const sel = JSON.stringify(front + " .ask-" + part);
          const [x,y] = await js(`(() => {const r = document.querySelector(${sel}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
          const read = `(() => {const b=document.querySelector(${sel}),s=getComputedStyle(b); return [b.closest("article").dataset.id,document.elementFromPoint(${x},${y})===b,b.hasAttribute("data-down"),s.transform,s.filter,s.backgroundColor]})()`;
          const before = await js(read);
          await touch("touchStart", [x,y]); await sleep(110);
          const down = await js(read);
          assert.deepEqual(down.slice(0,3), ["demo-ask-"+i,true,true]);
          assert.notEqual(down[3], before[3]);
          assert.notDeepEqual(down.slice(4), before.slice(4));
          console.log(i, part, down.slice(3).join(" "));
          await touch("touchCancel"); await sleep(390);
          assert.deepEqual(await js(read), before);
        }
      }
      await js('document.querySelector("#ask-track").style.scrollSnapType="none";document.querySelector("#ask-track").scrollLeft=240');
      await sleep(800);
      await tap(front + " .ask-allow"); await sleep(350);
      assert.equal(await js('document.querySelectorAll(".ask-card").length'), 2, "滑到半路停着也不能批准");
      await tap("#btn-progress"); await sleep(600);
      await js('document.getElementById("btn-kb").focus();document.getElementById("btn-kb").click()');
      assert.ok(await js(`${layer}.contains(document.activeElement) && document.getElementById("app").dataset.kb === "false"`), "没有 inert 时焦点和点击也不能穿过面板");
      await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",bubbles:true}))');
      assert.ok(await js(`${layer}.contains(document.activeElement)`));
    }, { before: "delete HTMLElement.prototype.inert; delete Array.prototype.at; delete window.structuredClone;" });
  },
  async 卡片() {
    await page("&asks=long", async ({ js, drag, tap, touch }) => {
      const front = `document.querySelector('.ask-card[data-front="true"]')`;
      await sleep(700);
      assert.equal(await js(`${front}.dataset.id`), "demo-ask-1");
      assert.equal(await js(`${front}.querySelector(".ask-allow").textContent`), "先核对详情");
      // 从正文上起手也滑得动
      const mid = await js(`(() => { const r = ${front}.querySelector(".ask-detail").getBoundingClientRect(); return r.top + r.height / 2; })()`);
      await drag([300, mid], [60, mid], 140); await sleep(700);
      assert.equal(await js(`${front}.dataset.id`), "demo-ask-2", "从命令上起手，左滑到第二条");
      await drag([100, 720], [330, 720], 140); await sleep(700);
      assert.equal(await js(`${front}.dataset.id`), "demo-ask-1", "右滑回第一条");
      await sleep(300);
      // 在页面里掐着时间连点，不受这边来回通信快慢的影响
      await js(`(async () => { const b = ${front}.querySelector(".ask-allow"); b.click(); await new Promise((r) => setTimeout(r, 420)); b.click(); })()`); await sleep(200);
      assert.equal(await js(`document.querySelectorAll(".ask-card").length`), 2, "连点两下只是展开，不会批掉");
      assert.ok(await js(`(() => { const d = ${front}.querySelector(".ask-detail"); return ${front}.dataset.open === "true" && d.scrollHeight <= d.clientHeight + 1; })()`), "完整命令都露出来");
      await sleep(400);
      await tap('.ask-card[data-front="true"] .ask-allow');
      assert.equal(await js(`document.querySelectorAll(".ask-card:not([data-leaving])").length`), 2, "慢速第三次补点也不批");
      await drag([300, 720], [60, 720], 140); await sleep(700);
      assert.equal(await js(`${front}.dataset.id`), "demo-ask-2", "左滑到第二条");
      await tap('.ask-card[data-front="true"] .ask-allow'); await sleep(700);
      assert.deepEqual(await js(`[...document.querySelectorAll(".ask-card")].map((x) => x.dataset.id)`), ["demo-ask-1"], "批的是眼前这条");
      await sleep(500);
      const kind = await js(`(() => { const a = ${front}.querySelector(".ask-allow").getBoundingClientRect(), d = ${front}.querySelector(".ask-deny").getBoundingClientRect(); return [d.right <= a.left, d.height >= 48, a.height >= 48]; })()`);
      assert.deepEqual(kind, [true, true, true], "拒绝在左，允许在右，都够高");
      for (const sel of [".ask-card .ask-deny", ".ask-card .ask-allow", "#btn-kb", "#btn-mac"]) {
        const look = `(() => { const c = getComputedStyle(document.querySelector("${sel}")); return c.transform + c.opacity + c.backgroundColor; })()`, was = await js(look), [x, y] = await js(`(() => { const r = document.querySelector("${sel}").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
        await touch("touchStart", [x, y]); const now = await js(look); await touch("touchCancel"); await sleep(350);
        assert.notEqual(now, was, `${sel} 手指一按就有反应`);
        assert.equal(await js(look), was, `${sel} 抬手就还原`);
      }
      // 双击、双指都不放大网页，整页拉不动
      await touch("touchStart", [100, 24]); await touch("touchEnd"); await sleep(60); await touch("touchStart", [100, 24]); await touch("touchEnd"); await sleep(400);
      await js(`document.getElementById("menu-layer").hidden || document.getElementById("menu-backdrop").click()`); await sleep(400);
      await touch("touchStart", [150, 100], [240, 100]); for (let i = 1; i < 8; i++) await touch("touchMove", [150 - i * 9, 100], [240 + i * 9, 100]); await touch("touchEnd");
      await drag([195, 24], [195, 300], 120); await sleep(200);
      assert.deepEqual(await js("[visualViewport.scale, scrollY, document.getElementById('app').getBoundingClientRect().top]"), [1, 0, 0]);
      const small = await js(`[...document.querySelectorAll("#bottombar button, .ask-card button, .mac-btn")].filter((x) => x.offsetParent && x.getBoundingClientRect().height < 48).map((x) => x.id || x.className)`);
      assert.deepEqual(small, [], "按钮都不矮于 48");
    });
  },
  async 水() {
    await page("&asks=0", async ({ cdp, sid, js, touch, tap, fps }) => {
      await sleep(900);
      const calm = await fps("pad-water", 1500);
      assert.ok(calm > 18 && calm < 38, `平时每秒 30 帧上下：${calm.toFixed(1)}`);
      const seen = await js(`new Promise((ok) => { const pad = document.getElementById("pad"); pad.addEventListener("touchstart", () => { const t = performance.now(), n = __puts["pad-water"]; const look = () => __puts["pad-water"] > n ? ok(performance.now() - t) : requestAnimationFrame(look); look(); }, { once: true, passive: true });
        const t = new Touch({ identifier: 9, target: pad, clientX: 195, clientY: 500 }); pad.dispatchEvent(new TouchEvent("touchstart", { touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true })); pad.dispatchEvent(new TouchEvent("touchend", { touches: [], targetTouches: [], changedTouches: [t], bubbles: true, cancelable: true })); })`);
      assert.ok(seen < 100, `按下 ${seen.toFixed(0)} 毫秒内水面有反应`);
      await touch("touchStart", [100, 450]); const swipe = (async () => { for (let i = 0; i < 40; i++) { await touch("touchMove", [100 + i * 5, 450 + i * 3]); await sleep(16); } })(), busy = await fps("pad-water", 600); await swipe; await touch("touchEnd");
      assert.ok(busy > 40, `划的时候跟得上：${busy.toFixed(1)}`);
      const last = performance.now();
      await tap("#btn-progress"); await sleep(500);
      assert.equal(await fps("pad-water", 500), 0, "面板盖住就停");
      await tap("#btn-progress-close"); await sleep(400);
      assert.ok((await fps("pad-water", 500)) > 10, "收起来接着动");
      await js(`Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange"))`);
      assert.equal(await fps("pad-water", 500), 0, "切到后台就停");
      await js(`delete document.hidden; document.dispatchEvent(new Event("visibilitychange"))`);
      await sleep(Math.max(0, 20_600 - (performance.now() - last)));
      const idle = await fps("pad-water", 3000);
      assert.ok(idle > 2 && idle <= 10, `20 秒没碰，每秒不超过 10 帧：${idle.toFixed(1)}`);
      // 脚本花的时间
      await cdp.send("Performance.enable", {}, sid);
      const cost = async () => (await cdp.send("Performance.getMetrics", {}, sid)).metrics.find((x) => x.name === "ScriptDuration").value, c0 = await cost(); await sleep(2000);
      console.log(`  水：平时 ${calm.toFixed(0)} 帧，划的时候 ${busy.toFixed(0)} 帧，20 秒没碰 ${idle.toFixed(1)} 帧（脚本占 ${((await cost()) - c0) * 50 | 0}%），按下 ${seen.toFixed(0)} 毫秒有反应`);
    });
  },
  async 静止() {
    await page("&asks=0", async ({ js, fps, tap, touch }) => {
      await sleep(600);
      const n = await js(`__puts["pad-water"] ?? 0`);
      assert.ok(n >= 1, "不动也得画出来一帧");
      await touch("touchStart", [195, 500]); await sleep(40); await touch("touchEnd");
      assert.equal(await fps("pad-water", 800), 0, "减少动态效果时水是静止的");
      await tap("#btn-progress"); await sleep(400);
      assert.ok(await js(`!${layer}.hidden && ${top} > 200`));
      await tap("#btn-progress-close"); await sleep(400);
      assert.ok(await js(`${layer}.hidden`));
    }, { reduce: true });
  },
  async 键盘和常亮() {
    const before = `window.__lock = { asked: 0, held: 0 }; Object.defineProperty(navigator, "wakeLock", { value: { request: () => { __lock.asked++; return new Promise((ok) => setTimeout(() => { __lock.held++; const w = new EventTarget(); w.release = async () => { __lock.held--; w.dispatchEvent(new Event("release")); }; ok(w); }, 2000)); } } });`;
    await page("", async ({ js, tap, size }) => {
      const open = `document.getElementById("app").dataset.kb`;
      await sleep(500);
      await tap("#btn-kb"); await sleep(300);
      assert.equal(await js(open), "true");
      assert.ok(await js(`document.getElementById("ask-peek").getBoundingClientRect().height >= 48 && !document.querySelector(".ask-card").offsetParent`), "键盘开着，卡片缩成一条");
      await js(`document.activeElement.blur()`); await sleep(300);
      assert.equal(await js(open), "false", "点「完成」收了键盘，快捷键条也收");
      // 键盘把窗口压得比宽还矮：不是转屏
      await tap("#btn-kb"); await sleep(200); await size(390, 330); await sleep(300);
      assert.deepEqual(await js(`[document.getElementById("app").dataset.side, document.getElementById("app").dataset.mode, ${open}]`), ["false", "trackpad", "true"]);
      assert.ok(await js(`(() => { const s = document.getElementById("stage").getBoundingClientRect(), k = document.getElementById("keybar").getBoundingClientRect(); return s.height > 100 && s.bottom <= k.top && k.bottom <= 331; })()`), "画面和快捷键条都看得见");
      await size(390, 844); await sleep(400);
      assert.equal(await js(open), "false", "返回键收了键盘，快捷键条也收");
      // 横着打字：画面放大到占满宽度，收起就还原
      await size(844, 390); await sleep(400); await tap("#btn-kb"); await sleep(200); await size(844, 200); await sleep(400);
      assert.ok(await js(`document.getElementById("surface").getBoundingClientRect().width > 840`), "放大到占满宽度");
      await size(844, 390); await sleep(500);
      assert.ok(await js(`document.getElementById("btn-zoom").hidden && ${open} === "false"`), "收起就还原");
      await sleep(400);
      assert.equal(await js("__lock.asked"), 1, "常亮只申请一次");
      await js(`document.getElementById("btn-disconnect").click()`); await sleep(400);
      assert.equal(await js("__lock.held"), 0, "断开以后不再常亮");
    }, { before });
  },
};

const only = process.argv.slice(2), names = Object.keys(groups).filter((n) => !only.length || only.includes(n));
// 甩面板要看松手时多快，几个 Chrome 抢着跑时事件会晚到：它单独先跑，别的再一起
const alone = names.filter((n) => n === "面板"), rest = names.filter((n) => n !== "面板");
names.splice(0, names.length, ...alone, ...rest);
const done = [...(await Promise.allSettled(alone.map((n) => groups[n]()))), ...(await Promise.allSettled(rest.map((n) => groups[n]())))];
done.forEach((r, i) => console.log(r.status === "fulfilled" ? `PASS ${names[i]}` : `FAIL ${names[i]}：${r.reason?.stack ?? r.reason}`));
server.close();
process.exit(done.some((r) => r.status === "rejected") ? 1 : 0);
