// 第一版首屏的那一帧。页面已经不用，引擎的验收图（site/tools/ocean/look.mjs）还靠它，留着保证画面不变。
import { type Frame, type Fish } from "./ocean";
import { VENDORS } from "./vendors";

const clamp=(x:number)=>Math.min(1,Math.max(0,x));
const ease=(x:number)=>1-(1-clamp(x))**3;

// 横纵位置相对视口，长度以屏宽为单位。镜头朝 -Z，鱼在不同深度各自投影。
export function heroFrame(w:number,h:number,time:number,elapsed=4,points?:Frame["points"],mobile=w<=700): Frame {
  const aspect=w/h;
  const layout=mobile ? [
    [.142,.821,.7,2,1,-.08,.56,.97],
    [.65,.164,.66,3,-1,-.09,.28,-.3],
    [.91,.845,.56,4,-1,.3,.22,.31],
    [.145,.15,.34,5,1,.09,.12,-.27]
  ]:[
    [.046,.696,.485,1.85,1,.13,.47,.92],
    [.762,.192,.323,3,-1,-.11,.32,-.36],
    [.957,.711,.427,2.4,-1,.26,.25,-.49],
    [.214,.206,.228,5,1,-.09,.39,.25]
  ];
  const fish=layout.map(([cx,cy,len,depth,dx,dy,dz,roll],i):Fish=>{
    const v=VENDORS[i], u=elapsed-i*.047;
    // 第一条贴近镜头掠出左侧，再从画外进入停靠位置。
    const lead=i===0;
    const travel=ease((u-.9)/1.12);
    const rush=clamp((u-.25)/.72)**2;
    const pass=lead&&u<.97;
    const d=pass?4-3*rush:4+(depth-4)*travel;
    const scale=2*d*Math.tan(Math.PI/10);
    const x=pass?-1.43*rush**4:(cx-.5+.012*Math.sin(time*.58+i))*travel-(lead?.95:.02)*(1-travel);
    const y=pass?-.07*rush:(.5-cy+.01*Math.sin(time*.75+i*3))*travel;
    return {
      kind:v.kind,color:v.night,near:true,
      position:[x*aspect*scale,y*scale,-d],
      size:scale*aspect*(pass?.19+1.52*rush:.17+(len-.17)*travel),
      direction:pass?[-.24-rush*2,.08,.72-rush*.63]:[dx*(.16+.84*travel),dy,dz+1-travel],
      roll:pass?.95:roll+.08*Math.sin(time*.8+i*2),
      phase:time*2.25+i*2.73,swing:.085,
      brightness:i===2?1.34:1.09,gather:clamp(u/.48)
    };
  });
  return {time,camera:{position:[0,0,0],target:[0,0,-1],fov:36},water:"abyss",light:1+.32*Math.sin(Math.PI*clamp(elapsed)),fish,points};
}
