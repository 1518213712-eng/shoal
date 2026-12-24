// 用真实的 Chrome 解 JPEG、生成直连视频轨。模拟后台、助手和远端 WebRTC 对等端，不请求桌面权限。
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { CdpClient, evalIn, launchChrome } from "../../phone/test/chrome.mjs";

async function test() {
  const messages = [], sent = [], tracks = [], params = [];
  let socket, input, whole = 0;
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
    stream:async()=>{
      whole++;
      return document.createElement("canvas").captureStream();
    },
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
      return {getParameters:()=>({encodings:[{}]}),setParameters:async p=>params.push(p)};
    }
    createDataChannel(label) {
      const channel = {close() {}};
      if (label === "input") input = channel;
      return channel;
    }
    async createOffer() { return {} }
    async setLocalDescription() {}
    close() {}
  };
  const message = m => socket.onmessage({data:JSON.stringify(m)});
  const start = (epoch,crop={id:4,x:50,y:10,w:1024,h:300}) =>
    message({t:"start",display:"1",epoch,crop,quality:"auto",ice:[]});
  const looks = () => messages.filter(m => m.t === "look");
  const failed = () => messages.filter(m => m.t === "failed");
  const frame = async (epoch,w,h,color) => {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = color;
    ctx.fillRect(0,0,w,h);
    const blob = await new Promise(resolve => canvas.toBlob(resolve,"image/jpeg",.94));
    const bytes = new Uint8Array(8+blob.size);
    new DataView(bytes.buffer).setUint32(0,epoch);
    new DataView(bytes.buffer).setUint32(4,blob.size);
    bytes.set(new Uint8Array(await blob.arrayBuffer()),8);
    return bytes.buffer;
  };
  const feed = data => socket.onmessage({data});
  const match = (n,buf) => {
    const jpeg = new Uint8Array(buf,8);
    return sent[n].length===jpeg.length && sent[n].every((v,i)=>v===jpeg[i]);
  };
  const look = (epoch,w,h,link) => {
    const m = looks().at(-1);
    check(m.epoch===epoch && m.local && m.w===w && m.h===h && m.link===link, JSON.stringify(m));
  };
  const a = await frame(1,2048,600,"red"), b = await frame(1,2048,600,"green");
  const c = await frame(2,704,920,"blue"), d = await frame(2,600,920,"yellow");
  (0,eval)(window.bundle);
  await until(()=>messages.length>0);
  start(1);
  message({t:"relay"});
  feed(a);
  await until(()=>sent.length===1 && input);
  look(1,2048,600,"relay");
  check(match(0,a),"relay changed pixels");
  check(params[0].encodings[0].scaleResolutionDownBy===1,"downscale");
  const reader = new MediaStreamTrackProcessor({track:tracks[0]}).readable.getReader();
  feed(b);
  const {value} = await reader.read();
  check(value.displayWidth===2048 && value.displayHeight===600,"track resolution");
  value.close();
  reader.releaseLock();
  await until(()=>sent.length===2);
  check(match(1,b) && looks().length===1,"move");
  const old = input;
  old.onmessage({data:"shoal:frame-ready"});
  look(1,2048,600,"direct");
  const decode = window.createImageBitmap;
  let resume;
  window.createImageBitmap = blob => new Promise(resolve=>{resume=()=>resolve(decode(blob))});
  feed(a);
  start(2,{id:4,x:50,y:10,w:352,h:460});
  window.createImageBitmap = decode;
  message({t:"relay"});
  old.onmessage({data:"shoal:frame-ready"});
  feed(b);
  feed(c);
  resume();
  await until(()=>sent.length===3 && input!==old);
  check(tracks[0].readyState==="ended" && match(2,c),"stale");
  look(2,704,920,"relay");
  input.onmessage({data:"shoal:frame-ready"});
  look(2,704,920,"direct");
  feed(d);
  await until(()=>looks().at(-1).w===600);
  look(2,600,920,"direct");
  message({t:"relay"});
  await until(()=>sent.length===4);
  look(2,600,920,"relay");
  check(match(3,d),"clipped resize");
  const began = performance.now();
  start(3);
  message({t:"relay"});
  feed(c);
  await until(()=>failed().length===1);
  const elapsed = performance.now()-began;
  check(failed()[0].why==="crop" && failed()[0].epoch===3 && elapsed>=1590 && !whole && sent.length===4,"timeout");
  start(undefined);
  await until(()=>failed().length===2);
  check(!whole && failed()[1].why==="crop","missing epoch");
  message({t:"start",display:"1",quality:"sharp",epoch:4,ice:[]});
  message({t:"relay"});
  await until(()=>whole===1 && looks().at(-1).epoch===4);
  check(looks().at(-1).local===false,"normal fallback");
  message({t:"stop"});
  return {elapsed:Math.round(elapsed),relay:sent.length,looks:looks().length,whole};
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
