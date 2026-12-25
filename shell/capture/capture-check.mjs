// 用真实的 Chrome 走一遍采集窗口：开始、失败、断流、重来。后台、助手、选屏和远端都是假的，不请求桌面权限。
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { CdpClient, evalIn, launchChrome } from "../../phone/test/chrome.mjs";

async function test() {
  const messages = [], sent = [], tracks = [], streams = [];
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
      return {getParameters:()=>({encodings:[{}]}),setParameters:async()=>{}};
    }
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
