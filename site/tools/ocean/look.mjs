import { build } from "esbuild";
import { writeFile, mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chrome } from "./chrome.mjs";

const out=resolve(import.meta.dirname,"../../../dist/look");
const url=pathToFileURL(resolve(import.meta.dirname,"../../dist/index.html")).href;
await mkdir(out,{recursive:true});
const src=await build({stdin:{contents:`
import scene from "./showcase.mjs";
import {heroFrame} from "../../src/hero";
import {createOcean} from "../../src/ocean";
const c=document.createElement("canvas"),o=createOcean(c,{preserve:true});
window.art=(width,height,cell,hero)=>{
  o.resize(width,height,cell);
  const frame=hero?heroFrame(width,height,4):scene(0,{width,height});
  o.draw(frame);
  return c.toDataURL(hero?"image/webp":"image/png",.94).split(",")[1];
};
window.checkFish=()=>{
  const c=document.createElement("canvas"),o=createOcean(c,{preserve:true,layer:"near"});
  o.resize(480,270,4);
  const f=scene(2,{width:480,height:270});
  f.fish[0].swing=0;f.fish[0].near=true;
  const gl=c.getContext("webgl2");
  const capture=()=>{
    o.draw(f);
    const p=new Uint8Array(c.width*c.height*4);
    gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,p);
    return p;
  };
  const first=capture();
  const different=()=>capture().reduce((n,b,i)=>n+Number(b!==first[i]),0);
  const exact=different();
  let changes=0;
  for(let i=1;i<=30;i++){ f.time=2+i/30;changes+=different() }
  return {exact,changes};
};
`,resolveDir:import.meta.dirname},write:false,bundle:true,loader:{".webp":"dataurl",".svg":"dataurl",".png":"dataurl"}});
await chrome(async({ev,call,errors})=>{
  const save=async(name,base64)=>{
    await writeFile(resolve(out,name),Buffer.from(base64,"base64"));
    console.log(name);
  };
  await ev(src.outputFiles[0].text);
  for(const [file,w,h,cell] of [["nine.png",1800,1200,4],["shark-claude.png",1600,900,8],["tall-rush.png",1080,1920,14],["ocean.webp",1440,900,5],["small.webp",390,844,6]]){
    await save(file,await ev(`art(${w},${h},${cell},${file.endsWith("webp")})`));
  }
  const diff=await ev("checkFish()");
  console.log(diff);
  if(diff.changes||diff.exact)throw Error("静止帧变化");
  await call("Page.addScriptToEvaluateOnNewDocument",{source:`
    let now=100;
    const raf=requestAnimationFrame;
    window.requestAnimationFrame=fn=>raf(()=>fn(now));
    window.jump=ms=>new Promise(resolve=>raf(()=>{now+=ms;raf(()=>raf(()=>resolve(true)))}));
  `});
  for(const [file,width,height,lang] of [["hero-1440.png",1440,900,"zh"],["hero-en-1440.png",1440,900,"en"],["hero-390.png",390,844,"zh"],["mobile-en.png",390,844,"en"],["tablet.png",1024,768,"zh"],["og.png",1200,630,"zh"]]){
    await call("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<600});
    await call("Page.navigate",{url:url+"?lang="+lang+(width===1200?"&static":"")});
    await sleep(150);
    for(let i=0;i<100;i++){
      if(await ev("document.readyState==='complete'&&!!window.jump&&document.querySelector('#scene')?.width===innerWidth"))break;
      await sleep(65);
    }
    await ev("jump(0)");
    await ev("document.fonts.ready.then(()=>true)");
    const shot=async name=>{await sleep(100);await save(name,(await call("Page.captureScreenshot")).data)};
    if(width===1200)await ev(`document.head.insertAdjacentHTML("beforeend","<style>#surface{height:630px}#surface-title{padding-top:240px;font-size:106px}.controls,.peek,.links,.switches{display:none}</style>")`);
    await ev("jump(0)");
    await ev("jump(930)");
    await sleep(220);
    if(file==="hero-1440.png"){
      await ev("jump(485)");
      await shot("hero-burst.png");
      await ev("jump(2585)");
    }else await ev("jump(3070)");
    await shot(file);
  }
  if(errors.length)throw Error(errors.join("\n"));
});
