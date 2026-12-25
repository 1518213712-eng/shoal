import { build } from "esbuild";
import { resolve, dirname, join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { parseArgs } from "node:util";
import { chrome } from "./chrome.mjs";

export async function render(still) {
  const {values:v,positionals}=parseArgs({allowPositionals:true,options:Object.fromEntries(
    "scene width height fps start end frame cell out ffmpeg".split(" ").map(k=>[k,{type:"string"}]))});
  const scene=v.scene||positionals[0];
  if(!scene)throw Error("缺少场景模块，参数见 site/src/ocean/README.md");
  const width=+(v.width??1920),height=+(v.height??1080),fps=+(v.fps??30),cell=+(v.cell??8);
  const start=+(v.frame??v.start??0),end=still?start:+(v.end??start);
  if(![width,height,start,end].every(Number.isInteger)||Math.min(width,height,fps,cell)<=0||!Number.isFinite(fps+cell)||start<0||start>end)throw Error("尺寸、格宽、帧率或帧范围无效");
  const out=v.ffmpeg||v.out||(still?"still.png":"frames");
  await mkdir(still||v.ffmpeg?dirname(out):out,{recursive:true});
  const bundle=await build({stdin:{contents:`
    import {createOcean} from "../../src/ocean";
    import scene from ${JSON.stringify(resolve(scene))};
    const canvas=document.createElement("canvas");
    const engine=createOcean(canvas,{cell:${cell},preserve:true});
    if(!engine)throw Error("没有 WebGL2");
    engine.resize(${width},${height});
    window.paint=async frame=>{
      engine.draw(await scene(frame/${fps},${JSON.stringify({width,height,cell,fps})},frame));
      return canvas.toDataURL().split(",")[1];
    };
  `,resolveDir:import.meta.dirname},write:false,bundle:true,loader:{".webp":"dataurl",".svg":"dataurl",".png":"dataurl"}});
  await chrome(async({ev})=>{
    await ev(bundle.outputFiles[0].text);
    const encoder=v.ffmpeg&&spawn("ffmpeg",["-loglevel","error","-n","-f","image2pipe","-framerate",String(fps),"-i","-","-threads","2","-pix_fmt","yuv420p",out],{stdio:["pipe","ignore","inherit"]});
    const done=encoder&&once(encoder,"close");
    try {
      for(let frame=start;frame<=end;frame++){
        const png=Buffer.from(await ev("paint("+frame+")"),"base64");
        if(encoder)await new Promise((ok,fail)=>encoder.stdin.write(png,e=>e?fail(e):ok()));
        else await writeFile(still?out:join(out,String(frame).padStart(6,"0")+".png"),png);
      }
    }finally{
      if(encoder){encoder.stdin.end();if((await done)[0])throw Error("ffmpeg 写入失败")}
    }
  });
  console.log(out,width+"×"+height,start+"–"+end);
}
