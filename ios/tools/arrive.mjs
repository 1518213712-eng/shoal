// 直接运行网页的 Arrival，冻结 raf，用固定的时钟推进游动和分水。
import { build } from "esbuild";
import { writeFile, readFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { CdpClient, launchChrome, evalIn } from "../../phone/test/chrome.mjs";

const dir = "dist/ios/look/arrive";
await mkdir(dir, {recursive:true});
const profile = await mkdtemp("dist/ios/.chrome-");
const {proc,wsUrl} = await launchChrome(profile);
const c = new CdpClient(wsUrl);
try {
  await c.connect();
  const {targetId} = await c.send("Target.createTarget",{url:"about:blank"});
  const {sessionId:s} = await c.send("Target.attachToTarget",{targetId,flatten:true});
  await c.send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:3,mobile:false},s);
  const css = await readFile("phone/src/style.css","utf8");
  const js = (await build({stdin:{contents:`
    import {Arrival} from "./phone/src/arrive";
    import {paintTheme} from "./phone/src/theme";
    document.head.innerHTML='<style>'+ ${JSON.stringify(css)} +'</style>';
    document.body.innerHTML='<div class="cells"><canvas></canvas></div>';
    requestAnimationFrame = () => 1;
    // 视口固定。避免构造后的第一次异步尺寸通知在截图前额外触发 still()。
    window.ResizeObserver = class { observe() {} };
    window.showFrame = (n,dark) => {
      paintTheme("abyss",dark?"dark":"light");
      document.body.style.background="var(--w-bg)";
      const a=new Arrival(document.querySelector(".cells"),document.querySelector("canvas"));
      a.show(true);
      for(let i=0;i<Math.min(n,60);i++) a.frame(1/30);
      if(n>60) {
        a.since=-1000; a.hide(); clearTimeout(a.leave);
        for(let i=60;i<n;i++) a.frame(1/60);
      }
    };`,resolveDir:process.cwd()},bundle:true,write:false})).outputFiles[0].text;
  await evalIn(c,s,js);
  for (const n of [-1,0,10,25,40,55,60,63,69,75,83,93]) {
    await evalIn(c,s,`showFrame(${Math.max(0,n)},${n>=0})`);
    const {data} = await c.send("Page.captureScreenshot",{format:"png"},s);
    await writeFile(`${dir}/web-${n}.png`,Buffer.from(data,"base64"));
  }
} finally {
  c.close(); proc.kill(); await new Promise(r=>proc.once("exit",r)); await rm(profile,{recursive:true,force:true});
}
