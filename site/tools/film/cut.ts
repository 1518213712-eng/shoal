// 22 小节，逐帧画。大的切换都写在节拍表的事件上，这里不另编时刻。
import {createOcean, type Frame, type Fish} from "../../src/ocean";
import {VENDORS} from "../../src/vendors";
import {TINTS, type Tint} from "../../../shared/waters";
import {createStage, type Slab, type Pose} from "./stage";

type Box = [number,number,number,number];
type Mark = [number,number,number,number,string];
type Take = {w:number;h:number;frames:number;marks:Record<string,Mark[]>[];fingers:[number,number,number,number][];events:{at:string;frame:number}[]};
declare const CFG:{ tall:boolean; en:boolean; scale:number; takes:Record<string,Take>; app:Record<string,number>;
  cues:{type:string;frame:number;name:string;vendor?:string;index?:number}[]; frames:number };
const {tall:T,en:E,takes,cues}=CFG, W=T?1080:1920, H=T?1920:1080, S=CFG.scale;
const P=<A,>(wide:A,tall:A)=>T?tall:wide, L=<A,>(zh:A,en:A)=>E?en:zh;

// ---------- 节拍 ----------
const events=(type:string)=>cues.filter(c=>c.type===type);
const at=(type:string,n=0)=>events(type)[n]!.frame;
const keys=events("key"), vendors=events("vendor"), passes=events("pass"), dims=events("dim"), lights=events("light"), apps=events("app");
const enter=at("enter"), shatter=at("shatter"), collapse=at("collapse"), drop=at("drop"), freeze=at("freeze"), pull=at("pull"), allow=at("allow");
const slam=at("slam"), phone=at("phone"), swipe=at("swipe"), tap=at("tap"), dark=at("dark"), lit=at("lit"), night=at("timeline"), quota=at("quota"), black=at("black");
const refill=at("refill"), resume=at("resume"), second=at("mac"), transfer=at("transfer"), gather=at("gather"), giant=at("giant"), result=at("result"), dawn=at("dawn"), logo=at("logo");

// ---------- 大字，也是字幕 ----------
const PROMPT=L(T?["把首页","改成能看","七天的","天气卡片"]:["把首页改成能看","七天的天气卡片"], T?["Turn the","home page","into a","seven-day","weather card"]:["Turn the home page into","a seven-day weather card"]);
const SAY={
  one:L(["一句话，","放出一群 AI。"],["One prompt.","A whole shoal of agents."]), all:L(["同时开工。"],["All at once."]),
  ask:L(["要动手，","先问你。"],["It asks","before it acts."]), away:L(["人在外面，","手机上管。"],["Away from your desk?","Run it from your phone."]),
  hand:L(["整台 Mac，","在手里。"],["Your whole Mac,","in your hand."]), still:L(["额度用完，","也不停。"],["Out of quota.","Still going."]),
  other:L(["另一台 Mac，","也一样。"],["Another Mac?","Same thing."]), done:L(["做完，","交回来。"],["Done.","Back to you."]),
  free:L("Mac 和 iPhone，免费开源","Mac and iPhone. Free and open source."),
};
const flat=(a:string[])=>a.join(E?" ":"");
export const captions:[number,number,string][]=[
  [0,shatter,flat(PROMPT)],[drop+56,vendors[0]!.frame,flat(SAY.one)],[vendors[0]!.frame,freeze,flat(SAY.all)],[freeze,slam,flat(SAY.ask)],
  [slam,swipe,flat(SAY.away)],[swipe,night,flat(SAY.hand)],[quota,second,flat(SAY.still)],[second,gather,flat(SAY.other)],[result,dawn,flat(SAY.done)],
  [logo,CFG.frames,L("群游 Shoal。","Shoal. ")+SAY.free]];

// ---------- 画布和小工具 ----------
const surface=()=>{const c=document.createElement("canvas");c.width=W*S;c.height=H*S;return c;};
const canvas=surface(),water=surface(),front=surface(),glass=surface(),mask=surface();
const ctx=canvas.getContext("2d",{alpha:false})!, stencil=mask.getContext("2d",{willReadFrequently:true})!;
const far=createOcean(water,{layer:"far",preserve:true})!, near=createOcean(front,{layer:"near",preserve:true})!, stage=createStage(glass,W,H);
const white="#f4f7ff", ink="#07102f", amber="#ffd23f";
const clamp=(x:number,a=0,b=1)=>Math.min(b,Math.max(a,x)), mix=(a:number,b:number,u:number)=>a+(b-a)*u;
const ramp=(f:number,a:number,b:number)=>clamp((f-a)/(b-a)), out=(x:number)=>1-(1-clamp(x))**3, smooth=(x:number)=>clamp(x)**2*(3-2*clamp(x)), into=(x:number)=>clamp(x)**3;
const random=(i:number)=>{const v=Math.sin(i*134.27+78)*7539;return v-Math.floor(v)};
const hit=(age:number)=>1+.13*(1-clamp(age/5))**2;
const rgb=(c:string)=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)), hex=(v:number[])=>"#"+v.map(x=>Math.round(clamp(x,0,255)).toString(16).padStart(2,"0")).join("");
const blend=(a:string,b:string,u:number)=>hex(rgb(a).map((x,i)=>mix(x,rgb(b)[i]!,u)));
const tint=(a:Tint,b:Tint,u:number)=>Object.fromEntries(Object.keys(a).map(k=>[k,blend(a[k as keyof Tint],b[k as keyof Tint],u)])) as unknown as Tint;
const vid=(id:string)=>VENDORS.findIndex(v=>v.id===id), CODEX=vid("codex"), CLAUDE=vid("claude"), GEMINI=vid("antigravity"), GROK=vid("grok"), FOUR=[CODEX,GEMINI,CLAUDE,GROK];
const ABYSS=TINTS.abyss.night, DEEP=tint(ABYSS,{...ABYSS,mid:"#0c1636",deep:"#040814",lit:"#33508c",bg:"#02040a"},1);

function font(c:CanvasRenderingContext2D,size:number,weight=800){ c.font=`${weight} ${size}px Shoal`; c.letterSpacing=-.03*size+"px"; c.textAlign="left"; c.textBaseline="alphabetic"; }
const measure=(text:string,weight=800)=>{font(ctx,100,weight);return ctx.measureText(text).width/100;};
/** 一段大字：几行一起缩放，落下时带一记回弹；竖版留出回弹的余量，不顶到边。返回最后一行的底。 */
function title(rows:string[],o:{x:number;y:number;w:number;max:number;age?:number;color?:string;align?:"left"|"center";lead?:number;alpha?:number}){
  const size=Math.min(o.max,(T?Math.min(o.w,.85):o.w)*W/Math.max(...rows.map(r=>measure(r)))), k=hit(o.age??99), lead=(o.lead??1.1)*size, align=o.align??"left";
  ctx.save(); ctx.globalAlpha=o.alpha??1; ctx.translate(o.x*W,o.y*H); ctx.scale(k,k); font(ctx,size); ctx.fillStyle=o.color??white;
  if((o.color??white)===white){ ctx.shadowColor="#030616b0"; ctx.shadowBlur=size*.22*S; ctx.shadowOffsetY=size*.03*S; }
  rows.forEach((r,i)=>{ // 句末标点只占半格，居中时把那半格让出来
    const w=ctx.measureText(r).width, hang=/[，。]$/.test(r)?size*.5:0; ctx.fillText(r,align==="center"?-(w-hang)/2:0,size*.86+i*lead); });
  ctx.restore(); return o.y*H+size+lead*(rows.length-1);
}
function wash(color:string,alpha:number){ if(alpha<=0) return; ctx.save();ctx.globalAlpha=clamp(alpha);ctx.fillStyle=color;ctx.fillRect(0,0,W,H);ctx.restore(); }
function shade(x0:number,y0:number,x1:number,y1:number,alpha:number,color="3,6,22"){ const g=ctx.createLinearGradient(x0*W,y0*H,x1*W,y1*H);g.addColorStop(0,`rgba(${color},${alpha})`);g.addColorStop(1,`rgba(${color},0)`);ctx.fillStyle=g;ctx.fillRect(0,0,W,H); }

// ---------- 鱼和水 ----------
/** 构图坐标投到离镜头 depth 的平面上，头尾仍由透视决定。 */
function fish(id:number,x:number,y:number,w:number,dir:number,dy=0,z=.18,depth=3,more:Partial<Fish>={}):Fish{
  const v=VENDORS[id]!, h=2*depth*Math.tan(Math.PI/9);
  return {kind:v.kind,color:v.night,position:[(x-.5)*h*W/H,(.5-y)*h,3-depth],size:w*h*W/H,direction:[dir,dy,z],roll:id===CLAUDE?.6*dir:.13*dir,swing:.08,brightness:1.25,...more};
}
function sea(f:number,list:Fish[]=[],o:{water?:Frame["water"];cell?:number;light?:number;fog?:number}={}){
  const cell=(o.cell??P(11,11))*S, scene:Frame={time:f/30,camera:{position:[0,0,3],target:[0,0,0],fov:40},fish:list,water:o.water??"abyss",light:o.light??1.08,fog:o.fog??.095};
  far.resize(W*S,H*S,cell);far.draw(scene);ctx.drawImage(water,0,0,W,H);
  return ()=>{ if(!list.some(v=>v.near)) return; near.resize(W*S,H*S,cell);near.draw(scene);ctx.drawImage(front,0,0,W,H); };
}

// ---------- 屏 ----------
const MAC={radius:16,bezel:9}, PHONE={size:[390,844] as [number,number],radius:62,bezel:11};
const pic=(take:string,n:number)=>`/take/${take}/${clamp(Math.round(n),0,takes[take]!.frames-1)}.jpg`;
const mac=(take:string,n:number,p:Pose,more:Partial<Slab>={}):Slab=>({...MAC,size:[takes[take]!.w,takes[take]!.h],url:pic(take,n),...p,...more});
const hand=(take:string,n:number,p:Pose,more:Partial<Slab>={}):Slab=>({...PHONE,url:pic(take,n),...p,...more});
const real=(k:number,n:number,p:Pose,more:Partial<Slab>={}):Slab=>({...PHONE,size:[402,874],url:`/app/${k}/${clamp(Math.round(n),1,CFG.app[k]!)}.jpg`,...p,...more});
const pose=(a:Pose,b:Pose,u:number):Pose=>Object.fromEntries([...new Set([...Object.keys(a),...Object.keys(b)])].map(k=>{const d=k==="depth"?3:0;return [k,mix((a as never)[k]??d,(b as never)[k]??d,u)]})) as unknown as Pose;
async function show(list:Slab[],rim="#8fb4ff"){
  // 屏亮着，会把周围的水照亮一点
  for(const s of list){ const [x,y]=[s.x*W,s.y*H], r=s.w*W*(s.size[0]<500?1.5:.8), v=(s.bright??1)*(s.alpha??1); if(v<.2) continue; const g=ctx.createRadialGradient(x,y,r*.2,x,y,r); g.addColorStop(0,`rgba(70,110,255,${.3*Math.min(1,v)})`);g.addColorStop(1,"rgba(70,110,255,0)");ctx.fillStyle=g;ctx.fillRect(0,0,W,H); }
  await stage.draw(list,rgb(rim).map(v=>v/255) as [number,number,number]); ctx.drawImage(glass,0,0,W,H);
}
/** 手指：一块半透明的圆，按下去收一下，抬起来一圈散开。 */
function finger(s:Slab,x:number,y:number,down:number,since=99,r=P(30,40)){
  const [px,py]=stage.spot(s,x,y); ctx.save();ctx.translate(px,py);
  if(since>=0&&since<12){ctx.globalAlpha=(1-since/12)*.9;ctx.strokeStyle="white";ctx.lineWidth=P(5,6);ctx.beginPath();ctx.arc(0,0,r+out(since/12)*r*2.2,0,7);ctx.stroke();}
  if(down>0){ctx.globalAlpha=.9*down;const g=ctx.createRadialGradient(0,0,r*.2,0,0,r);g.addColorStop(0,"rgba(255,255,255,.62)");g.addColorStop(.82,"rgba(255,255,255,.34)");g.addColorStop(1,"rgba(255,255,255,.85)");ctx.fillStyle=g;ctx.beginPath();ctx.arc(0,0,r*(1.25-.25*down),0,7);ctx.fill();}
  ctx.restore();
}
const mark=(take:string,n:number,k:string)=>takes[take]!.marks[clamp(Math.round(n),0,takes[take]!.frames-1)]![k]??[];

// ---------- 1–3 打字、碎开 ----------
function type(f:number,c:CanvasRenderingContext2D){
  const n=keys.filter(k=>k.frame<=f).length, full=PROMPT.join("").length; let left=E?Math.round(n*full/keys.length):n;
  const rows=PROMPT.map(l=>{const s=l.slice(0,Math.max(0,left));left-=l.length;return s;}).filter(Boolean);
  font(c,100); const maxW=Math.max(...rows.map(l=>c.measureText(l).width)), last=keys[n-1]!.frame;
  const size=Math.min(P(560,400),W*P(.88,.9)*100/(maxW+10),H*P(.8,.74)/(rows.length*1.08))*(f>=enter?1.06-.1*out((f-enter)/13):1)*(f<enter?hit(f-last):1);
  c.save();font(c,size);c.fillStyle=white;
  rows.forEach((l,i)=>{ const w=c.measureText(l).width,x=(W-w)/2,y=H*.5+(i-(rows.length-1)/2)*size*1.08+size*.35; c.fillText(l,x,y);
    if(i===rows.length-1&&f<enter&&(f-last<5||f%14<9)) c.fillRect(x+w+size*.04,y-size*.8,size*.055,size*.95); });
  c.restore();
}
const grains:{x:number;y:number;a:number;r:number;char:string}[]=[];
function deep(f:number){
  // 每敲一下，光亮一记，照出字后面那条大白鲨
  const last=keys.findLast(k=>k.frame<=f)!, glow=Math.exp(-(f-last.frame)/7), ent=f>=enter?1-ramp(f,enter,shatter)*.6:0, u=f/112;
  const a=fish(GROK,P(mix(.86,.3,u),mix(.98,.34,u)),P(mix(.6,.5,u),mix(.63,.52,u)),P(mix(1.02,1.5,u),mix(1.9,2.7,u)),-1,-.03,mix(.3,.62,u),3,{brightness:.42+.62*glow+.7*ent,swing:.07});
  sea(f,[a],{cell:12,light:.5+.42*glow+.7*ent,fog:.05,water:tint(DEEP,ABYSS,.3+.4*glow+.5*ent)}); wash("#030616",.3-.16*glow-.14*ent);
}
function fragments(f:number){
  const p=ramp(f,shatter,collapse), q=ramp(f,collapse,drop-1), scale=1-.985*smooth(q), turn=q*1.9+p*.06;
  ctx.save();ctx.textAlign="center";ctx.textBaseline="middle";ctx.font=`bold ${P(17,18)}px monospace`;ctx.translate(W/2,H/2);ctx.rotate(turn);
  for(const {x,y,a,r,char} of grains){ const d=(.04+.42*r*r)*1080*out(p*1.15); ctx.fillStyle=r>.62?"#8cf5e6":white; ctx.fillText(char,(x-W/2+d*Math.cos(a+p*.7))*scale,(y-H/2+d*Math.sin(a+p*.7))*scale); }
  ctx.restore();
}

// ---------- 4–5 四条鲨鱼冲出来 ----------
function burst(f:number){
  const age=f-drop, spread=.12+.88*out(age/9), post=age-56;
  const list=passes.map(({vendor,frame},i)=>{
    const id=vid(vendor!), dir=i===0||i===3?1:-1, run=into((f-frame+3)/17), idle=age*.0016;
    const x=.5+dir*(P([.15,.2,.11,.21],[.03,.12,-.02,.1])[i]!*spread+idle+1.95*run), y=.5+P([.25,-.2,.02,-.27],[.3,-.16,.075,-.33])[i]!*spread+run*(i%2?.12:-.16);
    const w=P([.72,.66,.86,.62],[1.18,1.05,1.36,.98])[i]!*spread+1.7*run;
    return fish(id,x,y,w,dir,i%2?.14:-.1,(id===CLAUDE?.6:.24)+.7*(1-spread)+.35*run,2+i*.55,{near:i===0||i===2,brightness:1.3});
  });
  if(post>=0){ list.push(fish(CLAUDE,P(1.03,.98)-post*.007,P(.1,.17),P(.95,1.6),-1,-.12,.5,3)); list.push(fish(CODEX,P(-.02,.02)+post*.0065,P(1.0,.9),P(1.05,1.75),1,.12,.28,2.4,{near:true})); list.push(fish(GEMINI,1.12-post*.006,P(.8,.72),P(.5,.85),-1,.05,.1,4.6)); }
  const top=sea(f,list,{cell:12,light:1.12}); if(age<5) wash(white,.7*(1-age/5));
  if(post>=0){ shade(.5,.5,.5,P(1.3,1.2),.0); if(!E) title(SAY.one,{x:.5,y:P(.27,.38),w:P(.8,.88),max:P(236,176),age:post,align:"center"}); else title(T?["One prompt.","A whole shoal","of agents."]:SAY.one,{x:.5,y:P(.3,.37),w:P(.84,.88),max:P(200,170),age:post,align:"center"}); }
  top();
}

// ---------- 6–8 每拍一家 ----------
const LINE=/^(Codex|Antigravity|Claude|Grok)/;
function rowOf(take:string,n:number,name:string):Box|null{ const r=mark(take,n,"row").find(m=>m[4].startsWith(name)&&LINE.test(m[4])); return r?[r[0],r[1],r[2],r[3]]:null; }
async function work(f:number){
  const i=vendors.findLastIndex(v=>v.frame<=f), bar=Math.floor(i/4), beat=i%4, age=f-vendors[i]!.frame, u=age/14, id=vid(vendors[i]!.vendor!), v=VENDORS[id]!, dir=beat%2?-1:1;
  const bg:Tint={...ABYSS,mid:blend(v.night,"#101830",id===GROK?.5:.12),lit:v.night,deep:blend(v.night,"#050918",.86)}, take=bar===1?P("split-mac","split-mac-tall"):"split-mac-tall", n=[62,96,132][bar]!+beat*6+age;
  const name=(y:number,max:number)=>{ ctx.save(); const size=Math.min(max,P(.9,.92)*W/measure(v.name)); font(ctx,size); const w=ctx.measureText(v.name).width; ctx.translate(W/2,y*H);ctx.scale(hit(age),hit(age));ctx.fillStyle=white;if(bar===2){ctx.shadowColor="#030616c0";ctx.shadowBlur=size*.2*S;}ctx.fillText(v.name,-w/2,size*.36);ctx.restore(); };
  const small=()=>title(SAY.all,P({x:.5,y:.87,w:.6,max:96,align:"center" as const},{x:.5,y:.075,w:.8,max:132,align:"center" as const}));
  if(bar===1){
    // 整个窗口，一拍一个角度，那家的鱼从屏后面游出来擦过镜头
    const a:Pose=P([{x:.45,y:.42,w:.64,yaw:.4,pitch:-.05},{x:.55,y:.42,w:.64,yaw:-.4,pitch:-.05},{x:.45,y:.42,w:.66,yaw:.3,pitch:.1},{x:.55,y:.42,w:.66,yaw:-.3,pitch:.1}],
      [{x:.5,y:.53,w:.98,yaw:.36,pitch:-.05},{x:.5,y:.53,w:.98,yaw:-.36,pitch:-.05},{x:.5,y:.53,w:1.02,yaw:.26,pitch:.1},{x:.5,y:.53,w:1.02,yaw:-.26,pitch:.1}])[beat]!;
    const body=fish(id,.5+dir*mix(-.18,.32,out(u)),P(.68,.74),P(mix(.72,.98,u),mix(1.15,1.6,u)),dir,-.06,.36,2.1,{near:true});
    const back=FOUR.filter(k=>k!==id).map((k,j)=>fish(k,.12+j*.38+u*.03,P(.12,.17)+j*.03,.24,1,0,.1,7));
    const top=sea(f,[body,...back],{water:bg,cell:12,light:1.15}); await show([mac(take,n,pose({...a,w:a.w*1.06},a,out(u*1.4)))],v.night); top(); shade(.5,1,.5,.72,P(.85,0)); small(); return;
  }
  const big=bar===2, body=fish(id,.5+dir*(big?mix(.16,.02,out(u)):mix(-.13,.05,out(u))),big?P(.5,.45):P(.5,.45),(big?P(1.2,2.3):P(.84,1.5))*(1+.07*u),dir,big?-.05:.12,id===CLAUDE?.55:big?.5:.24,big?2.3:3,{near:true,brightness:1.3});
  const top=sea(f,[body],{water:bg,cell:12,light:1.18}); if(!big) wash("#050918",.12); const word=()=>name(P(.165,.235),P(300,250)); if(big){ top(); word(); } else { word(); top(); }
  const box=rowOf(take,n,v.name); if(!box) throw Error(`第 ${n} 帧没有 ${v.name} 那一行`);
  const pad=10, c:Box=[box[0]-pad,box[1]-pad*.4,Math.min(box[2]+pad*2,L(440,510)),box[3]+pad*.8];
  const w=P(.62,.94)*(1+.015*u), y=P(.755,.735);
  await show([mac(take,n,{x:.5,y,w:w*(.94+.06*out(u*3)),yaw:dir*(big?-.1:.1)*(1-.5*u),pitch:.03},{crop:c,radius:13,bezel:2.5})],v.night); small();
}

// ---------- 9–10 停住，等人点头 ----------
function wire(y:number,strength:number,gap=0){
  ctx.save();ctx.strokeStyle=amber;ctx.lineWidth=P(5,6)+strength*5;ctx.shadowColor=amber;ctx.shadowBlur=(18+30*strength)*S;ctx.lineCap="round";
  for(const s of [-1,1]){ctx.beginPath();for(let k=gap;k<=1.02;k+=.004){const i=s*k*.5,beat=Math.sin(i*70)*Math.exp(-i*i*420);ctx.lineTo(W*(.5+i),H*y+strength*beat*P(130,120)+gap*60*Math.sin(k*40)*(1-k));}ctx.stroke();}
  ctx.restore();
}
const CARDPOSE=()=>{ const c=mark("ask-phone",0,"card")[0]!; const w=P(.5,.93), k=w*W/c[2], full=(390+22)*k/W, depth=3; // 卡片摆在画面里这个位置，整台手机该在哪儿
  const cx=P(.7,.5),cy=P(.6,.6); return {x:cx-(c[0]+c[2]/2-195)*k/W,y:cy-(c[1]+c[3]/2-422)*k/H,w:full,depth} as Pose; };
const HELD:Pose=P({x:.72,y:.52,w:.262,yaw:-.12,pitch:.02},{x:.5,y:.65,w:.58,yaw:-.07,pitch:.02});
async function hold(f:number){
  const u=smooth(ramp(f,pull,pull+30)), beat=Math.max(0,...events("heartbeat").map(({frame})=>f<frame?0:Math.exp(-(f-frame)/4)*(f-frame<14?1:0)));
  const a=fish(CODEX,P(mix(.2,.24,u),mix(.42,.6,u)),P(.8,mix(.33,.52,u)),P(mix(.56,.6,u),mix(.72,.9,u)),1,.04,.16,3,{swing:0,phase:1.2,brightness:.55+.35*beat});
  sea(freeze,[a],{water:tint(TINTS.ink.night,DEEP,.35),light:.5,cell:11}); wash("#030616",.25);
  const y=P(.6,.6); wire(y,beat);
  const n=f<allow?0:f-allow+30, s=hand("ask-phone",f<allow?20:n,pose(CARDPOSE(),HELD,u)); await show([s],amber);
  if(T&&u<1){ ctx.save();ctx.globalAlpha=1-u;const g=ctx.createLinearGradient(0,0,0,H*.42);g.addColorStop(0,"#050918");g.addColorStop(.62,"#050918f4");g.addColorStop(1,"#05091800");ctx.fillStyle=g;ctx.fillRect(0,0,W,H*.42);ctx.restore(); }
  title(SAY.ask,P({x:.05,y:.12,w:E?.34:.36,max:176},{x:.5,y:.07,w:.86,max:170,align:"center" as const}));
  const yes=mark("ask-phone",20,"yes")[0]!; const t=f-allow; if(t>=-12) { const near=smooth((t+12)/12); finger(s,yes[0]+yes[2]*.62+(1-near)*70,yes[1]+yes[3]/2+(1-near)*120,t<6?near:Math.max(0,1-(t-6)/5),t); }
}

// ---------- 11–12 过线，进手机 ----------
async function rush(f:number){
  const age=f-slam, p=f-phone;
  const say=()=>title(E?(T?["Away from your desk?","Run it from","your phone."]:["Away from","your desk?","Run it from","your phone."]):SAY.away,P({x:.05,y:E?.17:.27,w:E?.4:.42,max:E?140:196,age},{x:.5,y:.055,w:.9,max:E?112:168,age,align:"center" as const}));
  if(p<0){
    const v=out(age/16), list=[
      fish(CODEX,mix(-.12,P(.78,.72),v)+age*.006,P(.6,.56),P(mix(.9,1.25,v),mix(1.5,2.1,v)),1,.03,.42,2.1,{near:true}), fish(CLAUDE,mix(-.5,.46,v)+age*.007,P(.84,.8),P(1.0,1.6),1,.1,.5,2.5),
      fish(GEMINI,mix(-.3,.5,v)+age*.009,P(.36,.4),P(.8,1.2),1,-.05,.2,3.2), fish(GROK,mix(-.7,.24,v)+age*.008,P(.6,.68),P(.8,1.3),1,.02,.2,4)];
    const top=sea(f,list,{water:"reef",cell:12,light:1.15}); if(age<5) wash(amber,.75*(1-age/5)); if(age<12) wire(P(.6,.6),1.6*(1-age/12),ramp(age,0,11)); top(); if(!T) shade(0,.5,.6,.5,.55); else shade(.5,0,.5,.4,.6); say(); return;
  }
  const k=f>=apps[2]!.frame?3:f>=apps[1]!.frame?2:f>=apps[0]!.frame?1:0, since=f-[phone,...apps.map(a=>a.frame)][k]!;
  // 锁屏那一拍先见整台，再一下推到弹出来的那条提醒跟前
  const poses:Pose[]=P([{x:.72,y:1.15,w:.42,yaw:-.2,pitch:.04},{x:.735,y:.18,w:.5,yaw:.1,pitch:.02},{x:.73,y:.66,w:.36,yaw:-.2,pitch:.02},{x:.72,y:.56,w:.29,yaw:.2,pitch:-.03}],
    [{x:.5,y:1.11,w:.92,yaw:-.16,pitch:.04},{x:.5,y:.4,w:1.04,yaw:.08,pitch:.02},{x:.5,y:.75,w:.84,yaw:-.12,pitch:.02},{x:.5,y:.71,w:.72,yaw:.2,pitch:-.03}]);
  const to=poses[k]!, from:Pose=k===1?P({x:.72,y:.54,w:.27,yaw:.5,pitch:.02},{x:.5,y:.68,w:.68,yaw:.4,pitch:.02}):{...to,x:to.x+P(k?.1:.05,.12)*(k%2?-1:1),y:to.y+(k?.05:.5),depth:k?2.55:4.4,yaw:(to.yaw??0)*2.6,roll:k?0:.25}, u=out((since+1)/(k?8:11)), drift=since*.002;
  // 1 桌面小组件，2 锁屏上提醒弹下来，3 派出去的活，4 看电脑画面
  const s=real(k+1,20+since,{...pose(from,to,u),yaw:pose(from,to,u).yaw!+drift*(k%2?-1:1)});
  const list:Fish[]=[fish(CLAUDE,P(.1,.9)-since*.002,P(.86,.3),P(.55,.8),P(1,-1),.06,.2,4.4),fish(GROK,.95-p*.003,P(.16,.36),.36,-1,0,.1,6)];
  if(k===0){ // 四条鱼缩进屏里
    FOUR.forEach((id,i)=>{ const q=clamp((since-i*2)/13); if(q<1) list.push(fish(id,mix(P([.1,.34,.02,.5],[.05,.9,.1,.95])[i]!,to.x,smooth(q)),mix(P([.8,.14,.5,.95],[.4,.5,.95,.86])[i]!,P(.62,.72),smooth(q)),mix(P(.75,1.2),.05,q**.6),i===1&&T||i===3?-1:1,0,-.5*q+.2,mix(2,2.9,q),{near:true})); });
  } else if(k===3) list.push(fish(CODEX,P(.28,.2)+since*.007,P(.83,.93),P(.7,1.2),1,-.05,.3,2.4,{near:true}));
  const top=sea(f,list,{water:"reef",cell:12,light:1.08}); wash("#041418",.2); await show([s],"#a8fff0"); if(T){ ctx.save();const g=ctx.createLinearGradient(0,0,0,H*.36);g.addColorStop(0,"#052a30f0");g.addColorStop(.6,"#052a30d8");g.addColorStop(1,"#052a3000");ctx.globalAlpha=k===1?1:.0;ctx.fillStyle=g;ctx.fillRect(0,0,W,H*.36);ctx.restore(); }
  if(k===0&&since>=8&&since<24){ const [x,y]=stage.spot(s,201,170); ctx.save();ctx.strokeStyle="#dffcf6";ctx.lineWidth=5;ctx.globalAlpha=1-(since-8)/16;ctx.beginPath();ctx.arc(x,y,40+out((since-8)/16)*P(420,520),0,7);ctx.stroke();ctx.restore(); }
  top(); if(!T) shade(0,.5,.5,.5,.42,"2,20,24"); else shade(.5,0,.5,.3,.5,"2,20,24"); say();
}

// ---------- 13–14 手机管着整台 Mac ----------
async function control(f:number){
  const panel=tap-14, a=f-swipe, say=()=>title(T?SAY.hand:[flat(SAY.hand)],P({x:.045,y:.055,w:.62,max:E?116:132,age:a},{x:.5,y:.045,w:.9,max:E?128:176,age:a,align:"center" as const}));
  const take=f<panel?"pad":"power", n=f<panel?a:Math.round(f<dark?mix(1,15+ (dark-tap),ramp(f,panel,dark)):f<lit?mix(29,43,ramp(f,dark,lit)):43+(f-lit));
  // 两块屏放同一格：手机上按下去，Mac 才跟着变；熄屏那一下要正好黑在拍点上
  const macN=f<panel?a:f<dark?10:f<lit?Math.min(41,22+(f-dark)*2):Math.min(89,51+(f-lit)), wob=Math.sin(a*.05)*.02;
  const m=mac(`${take}-mac`,macN,P({x:.37,y:.6,w:.62,yaw:.17+wob,pitch:.02},{x:.5,y:.425,w:.93,yaw:.1+wob,pitch:.03})), s=hand(`${take}-phone`,n,P({x:.83,y:.53,w:.262,yaw:-.17+wob,pitch:.01,depth:2.75},{x:.64,y:.78,w:.54,yaw:-.13+wob,pitch:.02,depth:2.7}));
  // 换到「这台电脑」那一页，手机推近，按的是哪个钮看得清
  if(f>=panel){ const q=out((f-panel+1)/8), near=P({x:.822,y:.6,w:.3},{x:.63,y:.81,w:.64}); s.x=mix(s.x,near.x,q);s.y=mix(s.y,near.y,q);s.w=mix(s.w,near.w,q); }
  const enterU=out((a+1)/9); if(a<9){ s.y+=(1-enterU)*.3; m.x-=(1-enterU)*.12; }
  const off=f>=dark&&f<lit?1-.0*f:0, list=[fish(CLAUDE,P(1.02,1.0)-a*.004,P(.13,.56),P(.5,.8),-1,0,.2,4.6),fish(CODEX,-.1+a*.0085,P(.95,.6),P(.62,1.0),1,.05,.22,P(3.6,4.4)),fish(GEMINI,.1+a*.004,P(.3,.9),.4,1,0,.1,7)];
  sea(f,list,{light:off?.62:1.08,cell:12}); if(off) wash("#02040c",.35*clamp((f-dark+1)/3)); if(!off&&f>=lit&&f<lit+5) wash("#cfe0ff",.22*(1-(f-lit)/5));
  await show([m,s]);
  if(f<panel){ const p=takes["pad-phone"]!.fingers.filter(v=>v[0]<=a); for(let k=Math.max(0,p.length-9);k<p.length-1;k++) if(a-p[k]![0]<10) finger(s,p[k]![1],p[k]![2],.22*(k-p.length+10)/9,99,P(22,30)); const l=p.at(-1); if(l&&a-l[0]<6) finger(s,l[1],l[2],l[3]?1:1-(a-l[0])/6,l[3]?99:a-l[0]); }
  else { const d=mark("power-phone",10,"dim")[0]!, t=f>=lit-7?f-lit:f-tap, near=smooth((t+8)/8); if(t>=-8&&t<14) finger(s,d[0]+d[2]/2+(1-near)*40,d[1]+d[3]/2+(1-near)*70,t<5?near:Math.max(0,1-(t-5)/5),t); }
  say();
}

// ---------- 15–17 夜里 ----------
declare const MINUTES:number[];
async function dusk(f:number){
  const i=f-night, minute=MINUTES[i]!, sun=ramp(f,night,black-4), back=ramp(f,refill,resume+8);
  const w=f<black?tint(TINTS.ember.night,DEEP,smooth(sun)*.92):tint(DEEP,ABYSS,.55*back), gone=dims.filter(d=>d.frame<=f).length/8, up=lights.filter(d=>d.frame<=f).length/8;
  const off=f<refill?gone:1-up, moving=f<quota?1:f>=resume?1:0, go=f<quota?(f-night)*.004:f>=resume?.056+(f-resume)*.012:.056;
  // 停住的那条：身子还在，字一格一格灭掉
  const X=P(.17,.4)+go, Y=P(.86,.345)+(f>=black&&f<resume?.012*Math.sin(f*.05):0), size=P(.68,.94), more={near:true,swing:moving?.08:.012,phase:moving?undefined:2.1} as Partial<Fish>;
  const live=fish(CODEX,X,Y,size,1,.02,.26,2.5,{...more,off,brightness:1.3}), shell=fish(CODEX,X,Y,size*.985,1,.02,.26,2.503,{...more,color:"#31405f",brightness:.5});
  const list=off>0?[shell]:[]; if(off<1) list.push(live);
  // 03:00 那一下：水先亮一记，再从鱼头一格一格亮回去
  const surge=f>=refill?Math.exp(-(f-refill)/8):0;
  const top=sea(f,list,{water:w,light:f<black?mix(1.05,.45,sun):mix(.32,.85,back)+1.1*surge,cell:12,fog:.03}); wash("#02040c",f<black?.12*sun:.3-.22*back); if(surge>.02) wash(VENDORS[CODEX]!.night,.42*surge);
  // 手机从对话翻到「这台电脑」要空几帧，直接切过去
  const m=mac("night-mac",f>=black&&f<black+20?i+4:i,P({x:.38,y:.56,w:.56,yaw:.16,pitch:.02},{x:.46,y:.38,w:.84,yaw:.12,pitch:.03}),{bright:f<black?1:1}), s=hand("night-phone",i>26&&i<32?(i<30?26:32):i,P({x:.83,y:.51,w:.258,yaw:-.17,pitch:.01,depth:2.75},{x:.72,y:.66,w:.42,yaw:-.12,pitch:.02,depth:2.7}));
  // 鱼在 Mac 前面、手机后面
  const edge=f<black?"#ffb08a":"#7f9be0"; await show([m],edge); top(); await show([s],edge);
  const d=(mark("night-phone",black-night-8,"dim")[0]??mark("night-phone",black-night-3,"dim")[0]), t=f-(black-5); if(d&&t>=-8&&t<12){const near=smooth((t+8)/8);finger(s,d[0]+d[2]/2+(1-near)*40,d[1]+d[3]/2+(1-near)*60,t<4?near:Math.max(0,1-(t-4)/5),t);}
  // 时间轴：走过的一格一格留在后面，做着活的那几段是 Codex 的颜色
  const y=P(.945,.957)*H, x0=P(.05,.07)*W, x1=P(.72,.93)*W, whole=300, q=minute/whole, cells=P(84,56), step=(x1-x0)/cells, c=P(9,10);
  ctx.save(); for(let k=0;k<cells;k++){ const mm=k/cells*whole, passed=mm<=minute, busy=mm<10||mm>=240; ctx.globalAlpha=passed?1:.26; ctx.fillStyle=passed&&busy?VENDORS[CODEX]!.night:passed?"#6b7aa3":"#8b97b8"; ctx.fillRect(x0+k*step,y-c/2,step*.62,c); }
  ctx.fillStyle=white; const hx=x0+q*(x1-x0); ctx.fillRect(hx-2.5,y-c*1.8,5,c*3.6);
  const clockText=(()=>{const v=(23*60+Math.floor(minute+1e-6))%1440;return `${String(Math.floor(v/60)).padStart(2,"0")}:${String(v%60).padStart(2,"0")}`})(), size2=P(64,72); ctx.font=`600 ${size2}px Mono`;ctx.letterSpacing="-2px"; ctx.shadowColor="#030616";ctx.shadowBlur=16*S; const tw=ctx.measureText(clockText).width; ctx.globalAlpha=1; ctx.fillText(clockText,clamp(hx-tw/2,x0,x1-tw),y-c*3.2); ctx.restore();
  if(f>=quota) title(T?SAY.still:[flat(SAY.still)],P({x:.045,y:.05,w:.62,max:E?112:132,age:f-quota},{x:.5,y:.04,w:.9,max:E?128:168,age:f-quota,align:"center" as const}));
}

// ---------- 18 另一台 Mac ----------
async function pair(f:number){
  const age=f-second, ev=(k:string)=>takes["link-mac"]!.events.find(e=>e.at===k)!.frame, coded=ev("coded"), linked=ev("linked");
  const n=f<transfer?mix(coded+26,linked-2,ramp(f,second,transfer)):linked+(f-transfer), lightUp=out((age+1)/6), g=ramp(f,transfer,transfer+22);
  const pin=mark("link-other",n,"pin")[0]!;
  // 两台都只取要看的那一块：左边是连过去的那扇窗，右边是另一台上输数字的地方，六位数看得清
  const A=mac("link-mac",n,P({x:.285,y:.54,w:.52,yaw:.18,pitch:.02},{x:.48,y:.39,w:.9,yaw:.14,pitch:.03}),{crop:[147,95,896,576],radius:11}), B=mac("link-other",n,P({x:.765,y:.72,w:.46,yaw:-.2,pitch:.02,depth:2.8},{x:.54,y:.75,w:.92,yaw:-.12,pitch:-.02,depth:2.8}),{crop:[0,0,pin[0]+pin[2]+168,312],bright:lightUp});
  const list=[CODEX,GEMINI,CLAUDE].map((id,i)=>{ const q=clamp((f-transfer-i*3+2)/20), e=smooth(q); return {q,v:fish(id,P(mix(.16,.86,e),mix(.2,.72,e)),P(mix(.6,.6,e)-.2*Math.sin(Math.PI*e)+i*.1,mix(.34,.74,e)+i*.03),P(.62,1.0)*(.35+.65*Math.sin(Math.PI*clamp(q*.94+.03))),1,P(.35*Math.cos(Math.PI*e),-.9),.3,2.2,{near:true})}; }).filter(x=>x.q>0&&x.q<1).map(x=>x.v);
  list.push(fish(GROK,.1+age*.005,P(.93,.55),P(.45,.6),1,0,.12,5));
  const top=sea(f,list,{cell:12,light:1.02}); if(age<4) wash("#dfe8ff",.4*(1-age/4)); await show([A,B]); top();
  title(T?SAY.other:[flat(SAY.other)],P({x:.045,y:.055,w:.66,max:E?116:132,age},{x:.5,y:.045,w:.9,max:E?138:168,age,align:"center" as const}));
}

// ---------- 19 归队，21 天亮 ----------
const school:{u:number;v:number;size:number}[]=[];
// 横截面的起止位置定义背鳍、尾叉和胸鳍，行内错开半条鱼，保持轮廓连续
const bands=[[-1,.0,.033,.43,.471],[0,.021,.056,.435,.495],[1,.045,.091,.45,.513],[2,.075,.114,.44,.548],[3,.095,.13,.432,.584],[4,.112,.158,.325,.748],[5,.128,.887],[6,.147,.96],[7,.15,1],[8,.123,.994],[9,.103,.163,.319,.944],[10,.078,.134,.43,.84],[11,.05,.111,.528,.69],[12,.035,.066,.486,.605],[13,.451,.545],[14,.428,.488]];
for(const [row,...pairs] of bands) for(let j=0;j<pairs.length;j+=2){ const a=pairs[j]!,b=pairs[j+1]!,count=Math.ceil((b-a)/.11); for(let i=0;i<count;i++) school.push({u:a+(b-a)*(i+.5)/count,v:(row!-7)*.032,size:Math.max(j===0&&b<.2?.126:.103,(b-a)/count*1.55)}); }
function formation(f:number){
  const day=f>=dawn, age=f-(day?dawn:gather), punch=day?hit(age)-1:f>=giant?hit(f-giant)-1:0, zoom=(day?.86+age*.0022:.9+age*.0012)*(1+punch*.6), angle=T?-.958:-.075, width=zoom*(T?H*.86:W*1.02), drift=day?(age/56-.5)*.07:(age-40)*.0016;
  const swarm=school.map(({u,v,size},i)=>{
    const loose=day?0:1-out((age-random(i)*8)/22), th=random(i+564)*Math.PI*2, dx=(u-.5)*width, dy=(v+.014*Math.sin(f*.12+u*8)*(1-u))*width, id=i*5%9;
    const x=.5+drift+(dx*Math.cos(angle)-dy*Math.sin(angle))/W+loose*(Math.cos(th)*.72-.12), y=.5+(dx*Math.sin(angle)+dy*Math.cos(angle))/H+loose*Math.sin(th)*.7;
    return fish(id,x,y,size*width/W*(1+loose*.9),1,-Math.tan(angle)*(1-loose*.4)+.11*Math.sin(i),.09,2.6+random(i)*.52,{brightness:day?1.2:1.42,swing:.055,phase:f*.17+i,near:day,...(day?{color:VENDORS[id]!.day}:{})});
  });
  const top=sea(f,swarm,{water:day?TINTS.dawn.day:"abyss",cell:P(6,6),light:day?.86:1.06});
  if(day){ ctx.save();ctx.globalCompositeOperation="multiply";top();ctx.drawImage(front,0,0,W,H);ctx.restore(); if(age<5) wash("#ffffff",.8*(1-age/5)); } else if(age<4) wash("#dfe8ff",.3*(1-age/4));
}

// ---------- 20 交回来 ----------
async function report(f:number){
  const age=f-result, take=P("back-mac","back-mac-tall"), n=mix(36,120,ramp(f,result,dawn)), u=age/56;
  const list=[fish(CLAUDE,P(1.06,1.0)-age*.003,P(.9,.95),P(.66,1.2),-1,.04,.5,2.3,{near:true}),fish(CODEX,-.04+age*.006,P(.3,.3),.42,1,0,.15,5),fish(GEMINI,.2+age*.005,P(.92,.84),P(.4,.6),1,-.04,.1,5.2),fish(GROK,1.05-age*.005,P(.2,.22),.4,-1,0,.1,5.5)];
  const top=sea(f,list,{cell:12,light:1.12}); const s=mac(take,n,pose(P({x:.54,y:.76,w:.86,yaw:-.2,pitch:.05},{x:.52,y:.66,w:1.06,yaw:-.14,pitch:.04}),P({x:.52,y:.71,w:.78,yaw:-.1,pitch:.03},{x:.5,y:.64,w:.96,yaw:-.05,pitch:.02}),out(u*1.2)));
  await show([s]); top(); if(!T) shade(.5,0,.5,.3,.75); else shade(.5,0,.5,.25,.6);
  title(T?SAY.done:[flat(SAY.done)],P({x:.045,y:.045,w:.7,max:140,age},{x:.5,y:.05,w:.9,max:200,age,align:"center" as const}));
}

// ---------- 22 字标 ----------
function end(f:number){
  const age=f-logo, tail=(id:number,x:number,y:number,w:number,dir:number)=>fish(id,x+dir*age*.0032,y,w,dir,.04,.2,3.4,{color:VENDORS[id]!.day,near:true,brightness:1.15});
  const top=sea(f,P([tail(CLAUDE,.93,.16,.42,-1),tail(CODEX,.07,.86,.46,1),tail(GEMINI,.95,.88,.34,-1),tail(GROK,.08,.13,.32,1)],[tail(CLAUDE,.9,.17,.72,-1),tail(CODEX,.1,.86,.78,1),tail(GEMINI,.92,.76,.56,-1),tail(GROK,.1,.27,.5,1)]),{water:TINTS.dawn.day,light:.86,cell:P(9,9)});
  ctx.save();ctx.globalCompositeOperation="multiply";top();ctx.restore(); if(age<5) wash("#ffffff",.85*(1-age/5));
  if(E) title(["Shoal"],{x:.5,y:P(.26,.38),w:P(.6,.84),max:P(430,360),age,color:ink,align:"center"}); else title(T?["群游","Shoal"]:["群游 Shoal"],{x:.5,y:P(.29,.33),w:P(.74,.7),max:P(330,300),age,color:ink,align:"center"});
  if(age>=14) title(E&&T?["Mac and iPhone.","Free and open source."]:[SAY.free],{x:.5,y:P(.655,E?.6:.675),w:P(.7,.86),max:P(76,78),age:age-14,color:ink,align:"center"});
}

export async function init(){
  if(!far||!near) throw Error("WebGL2 不可用");
  const faces=await Promise.all(["800 64px Shoal","600 64px Mono"].map(x=>document.fonts.load(x,"A群游"))); if(faces.some(l=>!l.length)) throw Error("字体没载入");
  ctx.scale(S,S);stencil.scale(S,S); type(shatter-1,stencil);
  const data=stencil.getImageData(0,0,W*S,H*S).data, gap=P(12,13);
  for(let y=6;y<H;y+=gap) for(let x=6;x<W;x+=gap){ if(data[(Math.floor(y*S)*W*S+Math.floor(x*S))*4+3]!<110) continue; const i=grains.length; grains.push({x,y,a:random(i)*Math.PI*2,r:random(i+4782),char:":;t%SX8#@"[Math.floor(random(i+9824)*9)]!}); }
}
export async function draw(f:number){
  ctx.globalAlpha=1;
  if(f<shatter){deep(f);type(f,ctx);}
  else if(f<drop){sea(f,[],{cell:12,light:1.2-1.0*ramp(f,collapse,drop)});wash("#030616",.55*ramp(f,collapse,drop));fragments(f);}
  else if(f<vendors[0]!.frame)burst(f); else if(f<freeze)await work(f); else if(f<slam)await hold(f); else if(f<swipe)await rush(f); else if(f<night)await control(f);
  else if(f<second)await dusk(f); else if(f<gather)await pair(f); else if(f<result||f>=dawn&&f<logo)formation(f); else if(f<dawn)await report(f); else end(f);
  if(f>=vendors[0]!.frame&&f<dawn&&!(f>=gather&&f<result)&&!(T&&f>=phone&&f<swipe)){ ctx.save();ctx.font=`500 ${P(24,28)}px Shoal`;ctx.letterSpacing="0px";ctx.fillStyle="#e4eaffcc";ctx.textAlign="left";ctx.shadowColor="#030616";ctx.shadowBlur=8*S;ctx.fillText(L("真实界面，演示数据","Real interface, demo data"),P(34,40),H-P(20,26));ctx.restore(); }
  const blob=await new Promise<Blob>(r=>canvas.toBlob(b=>r(b!),"image/jpeg",.962)), res=await fetch("/frame/"+f,{method:"POST",body:blob}); if(!res.ok) throw Error("写帧失败 "+f);
}
export const poster=(quality:number)=>canvas.toDataURL("image/webp",quality/100);
