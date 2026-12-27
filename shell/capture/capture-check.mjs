// 用真实的 Chrome 走一遍采集窗口：开始、失败、断流、重来。后台、助手、选屏和远端都是假的，不请求桌面权限。
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { CdpClient, evalIn, launchChrome } from "../../phone/test/chrome.mjs";

async function test() {
  const messages = [], sent = [], tracks = [], streams = [], params = [];
  let socket, pick;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const check = (ok, reason) => { if (!ok) throw new Error(reason) };
  async function until(test) {
    for (let i = 0; i < 250; i++) {
      if (test()) return;
      await sleep(20);
    }
    throw new Error(String(test));
  }
  document.body.innerHTML = '<video id="preview" playsinline autoplay muted></video>';
  window.sharkCapture = {
    url:"test", sources:async()=>[{id:"1",w:3000,h:2000}],
    stream:id=>pick(id),
  };
  window.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    constructor() { socket = this; queueMicrotask(()=>this.onopen()) }
    send(data) {
      if (typeof data === "string") messages.push(JSON.parse(data));
      else sent.push(new Uint8Array(data));
    }
  };
  window.RTCPeerConnection = class {
    addTrack(track) {
      tracks.push(track);
      return this.sender = {track,getParameters:()=>({encodings:[{}]}),setParameters:async p=>{params.push(structuredClone(p))},getStats:async()=>new Map()};
    }
    getSenders() { return this.sender ? [this.sender] : [] }
    createDataChannel() { return {close() {}} }
    async createOffer() { return {} }
    async setLocalDescription() {}
    close() {}
  };
  const message = m => socket.onmessage({data:JSON.stringify(m)});
  const start = (display,epoch,quality="sharp") => message({t:"start",display,epoch,quality,ice:[]});
  const failed = () => messages.filter(m => m.t === "failed");
  const looks = () => messages.filter(m => m.t === "look");
  const live = stream => stream.getTracks().some(t => t.readyState === "live");
  const make = () => {
    const canvas = document.createElement("canvas");
    canvas.width = 640; canvas.height = 400;
    const ctx = canvas.getContext("2d");
    const timer = setInterval(() => { ctx.fillStyle = ctx.fillStyle === "#ff0000" ? "#0000ff" : "#ff0000"; ctx.fillRect(0,0,640,400) }, 40);
    const stream = canvas.captureStream();
    setTimeout(() => clearInterval(timer), 40000);
    streams.push(stream);
    return stream;
  };
  const shot = async (epoch,w,h) => {
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    canvas.getContext("2d").fillRect(0,0,w,h);
    const blob = await new Promise(resolve => canvas.toBlob(resolve,"image/jpeg",.94));
    const bytes = new Uint8Array(8+blob.size);
    new DataView(bytes.buffer).setUint32(0,epoch);
    bytes.set(new Uint8Array(await blob.arrayBuffer()),8);
    return bytes.buffer;
  };
  pick = async () => make();
  (0,eval)(window.bundle);
  await until(()=>messages.some(m => m.t === "ready"));

  // 没拿到流：带原因报出来，再开始能从头来
  pick = async () => { throw new Error("permission") };
  start("1");
  await until(()=>failed().length===1);
  check(failed()[0].why==="permission","reason");
  pick = async () => new MediaStream();
  start("1");
  await until(()=>failed().length===2);
  check(failed()[1].why==="no-video-track","no track");
  pick = async () => make();
  start("1");
  message({t:"relay"});
  await until(()=>sent.length>=2);
  check(looks().at(-1).link==="relay" && looks().at(-1).w===640,"recover");

  // 流断了：报一次、收干净，再开始又有画面
  const cut = streams.at(-1), before = sent.length;
  cut.getTracks()[0].stop();
  cut.getTracks()[0].onended();
  await until(()=>failed().length===3);
  check(failed()[2].why==="stream-ended","ended");
  const quiet = sent.length;
  await sleep(300);
  check(sent.length===quiet && quiet>=before && !document.getElementById("preview").srcObject,"clean up");
  start("1");
  message({t:"relay"});
  await until(()=>sent.length>quiet);

  // 连着来几次：只认最后一次，前面的晚到也停掉、不报错
  const waiting = {}, count = failed().length;
  pick = id => new Promise((resolve,reject) => { waiting[id] = {resolve,reject} });
  start("a"); start("b"); start("c");
  await until(()=>waiting.c);
  const c = make(), a = make();
  waiting.c.resolve(c);
  message({t:"relay"});
  await until(()=>looks().at(-1).display==="c");
  waiting.a.resolve(a);
  waiting.b.reject(new Error("late"));
  await until(()=>!live(a));
  check(live(c) && failed().length===count && looks().at(-1).display==="c","last start wins");

  // 助手的画面：尾帧不认，没来就退回整屏的流；失败时带着是哪一轮
  start("1",5,"auto");
  message({t:"relay"});
  socket.onmessage({data:await shot(4,1280,800)});
  socket.onmessage({data:await shot(5,1920,1200)});
  await until(()=>looks().at(-1).epoch===5);
  check(looks().at(-1).local===true && looks().at(-1).w===1920,"native");
  pick = async () => { throw new Error("asleep") };
  const began = performance.now();
  start("1",6);
  await until(()=>failed().length===count+1);
  check(failed().at(-1).epoch===6 && failed().at(-1).why==="asleep" && performance.now()-began>=1590,"fallback failure");
  pick = async () => make();
  start("1",7);
  message({t:"relay"});
  await until(()=>looks().at(-1).epoch===7);
  check(looks().at(-1).local===false,"fallback");

  // 分块的原画、只补一小块、用过 fit 的中转
  const pack = async (epoch,W,H,id,whole,rects,moving) => {
    const parts = await Promise.all(rects.map(async ([,,w,h,color]) => {
      const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext("2d"); ctx.fillStyle = color; ctx.fillRect(0,0,w,h);
      return new Uint8Array(await (await new Promise(resolve => canvas.toBlob(resolve,"image/jpeg",.94))).arrayBuffer());
    }));
    const head = 20+rects.length*12, size = head+parts.reduce((n,p) => n+p.length,0), bytes = new Uint8Array(size), view = new DataView(bytes.buffer);
    view.setUint32(0,epoch); view.setUint32(4,((size-8)|0x40000000|(moving?0x80000000:0))>>>0);
    [W,H,rects.length,whole?1:0].forEach((n,i) => view.setUint16(8+i*2,n)); view.setUint32(16,id);
    let at = head;
    rects.forEach((r,i) => { r.slice(0,4).forEach((n,j) => view.setUint16(20+i*12+j*2,n)); view.setUint32(28+i*12,parts[i].length); bytes.set(parts[i],at); at += parts[i].length });
    return bytes.buffer;
  };
  const shown = async bytes => { const img = await createImageBitmap(new Blob([bytes])); const c = new OffscreenCanvas(img.width,img.height).getContext("2d"); c.drawImage(img,0,0); return {w:img.width,h:img.height,at:(x,y) => [...c.getImageData(x,y,1,1).data].slice(0,3).map(v => v>127?1:0).join("")} };
  const ack = () => message({t:"ack",n:shots,lag:1});
  let shots = 0, seenAt = sent.length;
  const next = async want => { await until(()=>{ if (sent.length>seenAt) { shots += sent.length-seenAt; seenAt = sent.length; ack(); } return want(sent.at(-1)) }); return shown(sent.at(-1)) };
  message({t:"start",display:"1",epoch:20,quality:"auto",ice:[],still:2560});
  message({t:"relay"});
  const strips = [[0,0,2560,400,"#f00"],[0,400,2560,400,"#0f0"],[0,800,2560,400,"#00f"],[0,1200,2560,400,"#fff"]];
  socket.onmessage({data:await pack(20,2560,1600,1,true,strips)});
  await until(()=>looks().at(-1).epoch===20);
  check(looks().at(-1).w===2560 && looks().at(-1).local===true,"tiled look");
  // 中转先来一张小的，再到原来的像素；四条拼在对的位置
  const dims = async () => { const s = await next(b=>b); return s };
  let pic = await dims();
  for (let i = 0; i < 60 && pic.w < 2560; i++) { await sleep(50); pic = await dims() }
  check(pic.w===2560 && pic.h===1600,"native still "+pic.w);
  check(pic.at(10,200)==="100" && pic.at(2000,600)==="010" && pic.at(10,1000)==="001" && pic.at(2000,1500)==="111","strips");
  // 编号对不上的不贴，对得上的只改那一块；画面没变就不再发
  await sleep(300); await dims();
  const calm = sent.length;
  await sleep(500);
  check(sent.length===calm,"static stays quiet");
  socket.onmessage({data:await pack(20,2560,1600,9,false,[[100,100,64,64,"#000"]])});
  await sleep(300);
  check(sent.length===calm,"stale patch ignored");
  socket.onmessage({data:await pack(20,2560,1600,1,false,[[100,100,64,64,"#000"]])});
  await until(()=>sent.length>calm);
  pic = await dims();
  for (let i = 0; i < 60 && pic.w < 2560; i++) { await sleep(50); pic = await dims() }
  check(pic.at(130,130)==="000" && pic.at(10,200)==="100" && pic.at(2000,600)==="010","patch in place");
  // 前一张还在路上时光标又闪了：不能撤图，确认后歇够再送最后的状态。
  const cursor = color => pack(20,2560,1600,1,false,[[100,100,64,64,color]]);
  const one = await cursor("#fff"), two = await cursor("#00f");
  const beforeBlink = sent.length;
  socket.onmessage({data:one});
  await until(()=>sent.length>beforeBlink);
  const cuts = () => messages.filter(m=>m.t==="cut").length, hadCuts = cuts();
  socket.onmessage({data:two});
  await sleep(550);
  check(cuts()===hadCuts && sent.length===beforeBlink+1,"blink interrupted the previous frame");
  shots++; seenAt = sent.length;
  message({t:"ack",n:shots,parts:true});
  const rested = performance.now();
  await until(()=>sent.length>beforeBlink+1);
  check(performance.now()-rested>=1050,"blink used the wire too soon");
  pic = await dims();
  check(pic.w===2560 && pic.at(130,130)==="001","blink lost the final state");
  message({t:"hot",parts:true});
  socket.onmessage({data:one});
  await until(()=>sent.length>beforeBlink+2);
  check((await dims()).w<=960,"hot input still previews");
  // 换清晰度不重开：没有新的 look，还是那一路画面。走中转时本来就隔几秒重拨一次直连，不算
  const before2 = [looks().length,tracks.at(-1)];
  message({t:"fit",quality:"smooth",still:1280});
  await sleep(100);
  check(looks().length===before2[0] && tracks.at(-1)===before2[1],"fit keeps capture");
  check(params.at(-1).degradationPreference==="maintain-framerate","smooth params");
  message({t:"fit",quality:"sharp",still:4096});
  // 编码器放不下的：直连那块缩到放得下的偶数尺寸，中转照样是原来的像素
  socket.onmessage({data:await pack(20,4096,2660,2,true,[[0,0,4096,2660,"#f00"]])});
  await until(()=>params.at(-1).encodings[0].maxBitrate===90000000);
  pic = await dims();
  for (let i = 0; i < 80 && pic.w < 4096; i++) { await sleep(50); pic = await dims() }
  check(pic.w===4096 && pic.h===2660,"relay ignores encoder limit "+pic.w);
  // 满屏噪点的图压不小：宁可降一点，也不能超过后台和手机收得下的
  const noise = document.createElement("canvas"); noise.width = 4096; noise.height = 2660;
  const paint = noise.getContext("2d"), dots = paint.createImageData(4096,2660);
  for (let i = 0; i < dots.data.length; i += 4) { dots.data[i] = Math.random()*256; dots.data[i+1] = Math.random()*256; dots.data[i+2] = Math.random()*256; dots.data[i+3] = 255 }
  paint.putImageData(dots,0,0);
  const heavy = new Uint8Array(await (await new Promise(resolve => noise.toBlob(resolve,"image/jpeg",.8))).arrayBuffer()), wrapped = new Uint8Array(heavy.length+8);
  new DataView(wrapped.buffer).setUint32(0,20); wrapped.set(heavy,8);
  const quietAt = sent.length;
  socket.onmessage({data:wrapped.buffer});
  await until(()=>sent.length>quietAt);
  for (let i = 0; i < 40; i++) { await sleep(50); await dims() }
  check(sent.every(b=>b.length<=4*1024*1024) && Math.max(...sent.slice(quietAt).map(b=>b.length))>1024*1024,"relay size limit "+sent.slice(quietAt).map(b=>b.length));
  const settings = tracks.at(-1).getSettings();
  check(settings.width%2===0 && settings.height%2===0 && Math.ceil(settings.width/16)*Math.ceil(settings.height/16)<=36864,"encodable "+settings.width+"x"+settings.height);
  // 没说过 fit 的还是老码率
  start("1",21,"auto");
  socket.onmessage({data:await shot(21,1920,1246)});
  await until(()=>params.at(-1).encodings[0].maxBitrate===8000000);
  check(params.at(-1).encodings[0].maxFramerate===30,"legacy params");
  pick = async () => make();

  // 选屏一直不回话：到点报失败，晚到的流停掉
  let late;
  pick = () => new Promise(resolve => { late = resolve });
  start("2");
  for (let i = 0; i < 500 && failed().length === count+1; i++) await sleep(20);
  check(failed().at(-1).why==="stream-timeout","timeout");
  const stray = make();
  late(stray);
  await until(()=>!live(stray));
  message({t:"stop"});
  return {failed:failed().map(m=>m.why).join(", "),frames:sent.length,looks:looks().length};
}

const profile = await mkdtemp(join(process.env.SHARK_HOME,"chrome-"));
const bundle = (await build({entryPoints:["shell/capture/capture.ts"],bundle:true,write:false,format:"iife"})).outputFiles[0].text;
const {proc,wsUrl} = await launchChrome(profile,["--disable-background-networking"]);
const client = new CdpClient(wsUrl);
try {
  await client.connect();
  const {targetInfos} = await client.send("Target.getTargets");
  const {sessionId} = await client.send("Target.attachToTarget",{targetId:targetInfos.find(t=>t.type==="page").targetId,flatten:true});
  const result = await evalIn(client,sessionId,`window.bundle=${JSON.stringify(bundle)};(${test})().catch(e=>({error:e.stack}))`);
  assert.ok(!result.error,result.error);
  console.log("capture passed",result);
} finally {
  await client.send("Browser.close").catch(()=>{proc.kill()});
  client.close();
  if (proc.exitCode===null && !proc.signalCode) await new Promise(resolve=>proc.once("exit",resolve));
  await rm(profile,{recursive:true,force:true});
}
