import {createOcean} from '../../src/ocean'
import {VENDORS as vendors} from '../../src/vendors'
import score from '../score/cues.json'
import noto from '../../../dist/fonts-src/noto/NotoSansSC[wght].ttf'
import archivo from '../../../dist/fonts-src/archivo/Archivo[wdth,wght].ttf'

const {cues}=score.douyin
const group=type=>cues.filter(c=>c.type===type)
const shark=group('shark'), pass=group('pass'), keys=group('key')
const order=pass.map(c=>vendors.findIndex(v=>v.id===c.vendor))
const ink='#050918',white='#f2f6ff',amber='#ffd23f'
const canvas=()=>document.createElement('canvas'), out=canvas(), sea=canvas()
const ctx=out.getContext('2d',{alpha:false})
const clamp=t=>Math.min(1,Math.max(0,t)), ease=t=>1-(1-clamp(t))**3
const lerp=(a,b,t)=>a+(b-a)*t
let scale,ocean,f
window.start=async ratio=>{
 scale=ratio
 for(const [font,url,settings] of [['Noto',noto,{weight:'900'}],['Archivo',archivo,{weight:'800',variationSettings:'"wdth" 125'}]]){
   const face=new FontFace(font,'url('+url+')',settings)
   document.fonts.add(await face.load())
 }
 out.width=1080*scale;out.height=1920*scale
 ctx.scale(scale,scale)
 ctx.imageSmoothingQuality='high'
 ocean=createOcean(sea,{preserve:true})
 if(!ocean)throw Error('WebGL2 不可用')
 ocean.resize(out.width,out.height,14*scale)
}
function box(x,y,w,h,r,color,line,width=3){
 ctx.beginPath();ctx.roundRect(x,y,w,h,r)
 if(color){ctx.fillStyle=color;ctx.fill()}
 if(line){ctx.strokeStyle=line;ctx.lineWidth=width;ctx.stroke()}
}
function text(str,x,y,size,max=830,color=white,shadow=false,align='center'){
 ctx.save()
 ctx.textAlign=align;ctx.textBaseline='middle'
 function set(){ctx.font='800 '+size+'px Archivo, Noto';ctx.letterSpacing=-size*.04+'px'}
 set()
 if(ctx.measureText(str).width>max){size*=max/ctx.measureText(str).width;set()}
 if(shadow){
  ctx.shadowColor='#020616e6';ctx.shadowBlur=22*scale;ctx.shadowOffsetY=8*scale
  ctx.lineJoin='round';ctx.lineWidth=size*.056;ctx.strokeStyle='#05091888';ctx.strokeText(str,x,y)
 }
 ctx.fillStyle=color;ctx.fillText(str,x,y);ctx.restore()
}
function hit(t){return t>=0&&t<4?[1.09,1.04,.98,1][t]:1}
function title(str,y,size,at){text(str,500,y,size*hit(f-at),826,'white',true)}
function fish(i,x,y,length,dx=1,dy=.12,z=.28,roll=.15,extras={}){
 const v=vendors[i],u=2*3*Math.tan(Math.PI/9)/1920
 return {kind:v.kind,color:v.night,position:[(x-540)*u,(960-y)*u,0],direction:[dx,dy,z],size:length*u,roll,brightness:1.19,swing:.062,...extras}
}
function water(fish=[],water='abyss',time=f/30,points){
 ocean.draw({time,water,fish,points,camera:{position:[0,0,3],target:[0,0,0],fov:40},fog:.025,light:1.08})
 ctx.drawImage(sea,0,0,1080,1920)
}
function tint(hex,power){
 return '#'+hex.slice(1).match(/../g).map(n=>Math.round(parseInt(n,16)*power).toString(16).padStart(2,'0')).join('')
}
function wash(y1,y2,color='#050918aa'){
 const g=ctx.createLinearGradient(0,y1,0,y2)
 g.addColorStop(0,color.slice(0,7)+'00');g.addColorStop(.43,color);g.addColorStop(1,color.slice(0,7)+'00')
 ctx.fillStyle=g;ctx.fillRect(0,Math.min(y1,y2),1080,Math.abs(y2-y1))
}
function opening(t){
 const fish4=pass.map(({frame,pan},k)=>{
  const d=t-frame,a=clamp((d+15)/25),impact=Math.exp(-((d/7)**2))
  const x=540+pan*(lerp(-215,205,a)-impact*[232,310,263,285][k])
  return fish(order[k],x,[918,1128,1358,1560][k]+impact*([35,0,0,-190][k]),[900,920,900,820][k]+impact*[730,610,510,660][k],
   pan,.18+.12*impact,k===2?1:.35+impact*.31,k===2?1.04:.26,{phase:k+t*.14,brightness:1.1+.28*impact})
 })
 water(fish4,'abyss',t/30)
 wash(0,815,'#05091880')
 text('我让 4 个 AI',500,405,157,824,'white',true)
 text('同时给我打工',500,588,144,824,'white',true)
}
function cursor(x,y,p=1){
 ctx.save();ctx.translate(x,y);ctx.scale(p,p);ctx.rotate(-.25)
 ctx.shadowColor=ink;ctx.shadowBlur=12*scale
 const arrow=new Path2D('M0 0 L0 85 L20 66 L34 98 L52 90 L38 58 L66 57Z')
 ctx.fillStyle=ink;ctx.strokeStyle='white';ctx.lineWidth=9;ctx.lineJoin='round'
 ctx.stroke(arrow);ctx.fill(arrow);ctx.restore()
}
function chaos(){
 const events=cues.filter(c=>c.window), k=events.findLastIndex(c=>c.frame<=f)
 const ev=events[k],delta=f-ev.frame,freeze=f>=154
 const stress=clamp((Math.min(154,f)-56)/98)**2
 const windows=order.map((i,j)=>{
  const sign=j%2?1:-1,row=j>1?1:-1
  const tick=Math.min(f,154)
  return {x:525+sign*(240-stress*90)+stress*95*Math.sin(j+tick*.29),
   y:1060+row*(210-stress*90)+stress*90*Math.cos(2*j+tick*.25),
   rot:sign*(.06+stress*.55*Math.sin(tick*.23+j)),v:vendors[i],j}
 })
 water()
 const active=ev.window-1
 const stack=[...windows].sort((a,b)=>+((freeze?3:active)===a.j)-+((freeze?3:active)===b.j))
 for(const {x,y,rot,v,j} of stack){
  ctx.save();ctx.translate(x,y);ctx.rotate(rot)
  const s=freeze?1:active===j?1.08+stress*.13:1
  ctx.scale(s,s)
  ctx.shadowColor='#0009';ctx.shadowBlur=36*scale
  box(-266,-205,532,410,32,'#0f1733',v.night,7)
  ctx.shadowBlur=0
  text(v.name,-218,-136,50,420,white,false,'left')
  box(-223,-76,448,5,2,v.night)
  for(let r=0;r<3;r++){
   if(r===0||r<k/4)text('再改一版',0,4+r*71,54,410,r===0?white:'#9ab8ff')
   else box(-200,-10+r*71,360-r*66,22,9,'#23335e')
  }
  ctx.restore()
 }
 title('以前：来回复制粘贴',398,101,56)
 if(f>=112)title('打工的其实是我',539,119,112)
 const a=windows[active],b=windows[(active+1)%4]
 const u=ev.type==='copy'?clamp(delta/(events[k+1].frame-ev.frame)):0
 const x=freeze?495:lerp(a.x,b.x,u),y=freeze?1065:lerp(a.y,b.y,u)-Math.sin(u*Math.PI)*164
 if(!freeze){
  box(x-190,y-58,380,116,14,'#3a5bff','white',4)
  text('再改一版',x,y,75,352)
 }
 cursor(x+110,y+30,delta===0?.74:1)
 box(345,1435,320,130,23,white)
 text(ev.type==='copy'?'⌘ C':'⌘ V',505,1496,88,280,ink)
}
async function take(name,ms){
 const i=new Image()
 const n=Math.round(Math.round(ms*.03)*100/3)
 i.src='/'+name+'-zh/'+String(n).padStart(6,'0')+'.jpg'
 await i.decode()
 return (x,y,w,h,X,Y,W,r=0)=>{
  const H=W*h/w
  ctx.save()
  if(r){box(X,Y,W,H,r);ctx.clip()}
  ctx.drawImage(i,3*x,3*y,3*w,3*h,X,Y,W,H);ctx.restore()
 }
}
async function typing(){
 const n=keys.filter(c=>c.frame<=f).length
 const u=clamp((f-252)/22)
 const glyphs=canvas()
 glyphs.width=840;glyphs.height=68
 const mask=glyphs.getContext('2d')
 mask.font='900 54px Noto';mask.fillText(keys.map(c=>c.name).join(''),0,55)
 const alpha=mask.getImageData(0,0,840,68).data,pts=[]
 for(let y=0;y<68;y+=3)for(let x=0;x<840;x+=3)
  if(alpha[4*(y*840+x)+3]>128)pts.push([(136+x)*scale,(948+y)*scale])
 const lane=[790,1000,1230,1450]
 water(f<252?[]:order.map((v,j)=>fish(v,515,lane[j],900,j%2?-1:1,.1,.22,v===0?.95:.12,{gather:clamp(u*.82+.18*ease((f-264)/9)),brightness:1.25})),'abyss',f/30,pts)
 if(f<252){
  const img=await take('tall',f>=245?3400:700+n*1867/14)
  const W=253*3.44
  img(13,1123,253,145,78,725,W,36)
  if(f>=245){
   img(647,1208,61,61,715,1040,191,88)
   cursor(820,1147,.78)
  }
 }
 title('现在：',411,156,168);title('我只说一句',585,160,168)
}
async function dispatch(){
 const cues=group('vendor'),idx=cues.findLastIndex(c=>c.frame<=f)
 const j=idx%4,v=order[j],dt=f-cues[idx].frame,phase=Math.floor(idx/4)
 const y=[974,965,995][phase]
 water([fish(v,530-(phase===1?-1:1)*(108-(dt-6)*6),y,(phase===0?920:1090)*hit(dt),phase===1?-1:1,.1,v===0?.92:.36,v===0?1.16:.22)])
 const labels=['Codex 写代码','Gemini 查资料','Claude 改文案','Grok 出主意']
 for(let k=0;k<=Math.min(3,idx);k++){
  const active=j===k
  if(active)box(85,322+k*112,820,115,20,tint(vendors[v].night,.51))
  text(labels[k],500,377+k*112,(active?108:97)*(active?hit(dt):1),800,'white',true)
 }
 const img=await take('tall',21900+phase*260)
 const [x,ty,w]=[[18,520,296],[18,592,116],[18,664,329],[35,770,202]][j]
 const width=Math.min(828,w*3.05)
 img(x,ty,w,66,500-width/2,1185,width,20)
}
async function quota(){
 if(f<490){
  const dim=group('dim').filter(c=>c.frame<=f).length
  water([fish(2,627,964,1130,-1,.2,.43,.28,{off:dim*.12})],'ember')
  for(let j=0;j<8;j++)box(106+j*102,1280,89,43,7,j<8-dim?'#ff9a62':'#331036')
  text('Antigravity',500,685,90,780,white,true)
 }else if(f<532){
  water([],'ember')
  const img=await take('quota-tall',Math.min(5766,3500+(f-490)*80))
  img(12,949,322,236,81,654,838,36)
  const s=ease((f-490)/28),x=lerp(810,420,s),y=lerp(1370,1140,s)
  if(f>=518)box(90,1062,806,155,18,null,'#ff9a62',8)
  cursor(x,y,f>=518&&f<522?.7:1)
 }else{
  water([fish(0,409,893,1060,1,.14,.81,1)],'ember')
  const img=await take('quota-tall',6600+(f-532)*55)
  img(18,585,330,67,63,1160,890,24)
 }
 title('这家额度用完',410,134,448)
 if(f>=490)title('点一下换下一家',555,120,490)
}
async function approve(){
 water([],'ink',0)
 const img=await take('tall',24000)
 const second=f>=616
 const w=second?276:328
 ctx.save();ctx.filter='grayscale(100%)'
 img(11,944,w,224,81,655,838,40)
 ctx.restore()
 const beat=group('heartbeat').findLast(c=>c.frame<=f)
 const pulse=beat?Math.exp(-(f-beat.frame)/5):0
 ctx.shadowColor=amber;ctx.shadowBlur=scale*(10+32*pulse)
 box(0,632,1080,6+6*pulse,0,amber)
 if(second)box(107,1128,675,168,30,null,amber,7)
 ctx.shadowBlur=0
 title('要动我电脑？',377,133,560)
 if(second)title('先问我',519,143,616)
}
async function phone(){
 const t=f-686
 if(f>=728){
  const a=(f-728)/56
  water([fish(1,310+a*395,1190-465*ease(a),1090+a*220,1,.55-.45*a,.48,.21),
   fish(2,985-650*a,1500-448*ease(a),935,-1,.26,.26,.14),
   fish(0,28+459*a,1680-300*a,920,1,.29,.75,1.1)],'reef')
  box(0,1692+ease(a)*260,1080,9,0,white)
  title('躺床上也能批',390,138,672)
  return
 }
 water([],'reef')
 const img=await take('phone',t<0?1400+t*93:Math.min(4000,1400+t*38))
 const zoom=f<700?2.24:2.42,X=500-195*zoom,Y=1312-739*zoom
 ctx.save()
 box(X-17,542,390*zoom+34,1650,80,ink,'#9ab8ff',6)
 box(X,560,390*zoom,1540,66);ctx.clip()
 img(0,0,390,844,X,Y,390*zoom)
 ctx.restore()
 if(f>=700){
  const rise=ease((f-700)/28)
  box(0,1370+322*rise,1080,9,0,white)
 }
 if(t<14){
  ctx.save()
  const d=(t/14)**2
  ctx.translate(640+295*d,1295+375*d);ctx.rotate(-.56)
  ctx.fillStyle='#f0ba97';ctx.strokeStyle=ink;ctx.lineWidth=8
  const hand=new Path2D('M-84 950 L-84 296 Q-128 172 -80 25 C-70 -95 65 -90 82 16 L105 242 Q302 232 448 525 L600 1020Z')
  ctx.fill(hand);ctx.stroke(hand)
  box(-59,-25,118,126,52,'#ffdcca','#df9e7e',4)
  ctx.restore()
  if(t>=0)box(628-t*10,1280-t*10,30+20*t,30+20*t,200,null,'white',7)
 }
 title('躺床上也能批',390,138,672)
}
function lineup(){
 const i=shark.findLastIndex(c=>c.frame<=f),cue=shark[i],id=vendors.findIndex(v=>v.id===cue.vendor)
 const v=vendors[id],d=f-cue.frame,sign=i%2?1:-1,hammer=id===0||id===8
 const fish1=fish(id,540+sign*((d-6)*5-(hammer?175:128)),892,(hammer?1040:1100)+d*6,sign,.17,hammer?.96:.32,hammer?1.32:.21)
 water([fish1],{bg:tint(v.night,.15),deep:tint(v.night,.2),mid:tint(v.night,.75),lit:v.night})
 wash(0,705,'#05091899')
 if(f<896){title('每个 AI 都是',389,120,784);title('一条鲨鱼',538,148,784)}
 else title('你用的是哪条？',405,118,896)
 text(v.name,500,1170,145*hit(d),826,'white',true)
 text(cue.name.split('·')[1],500,1318,98,800,white,true)
}
// 以鼻尖向右的侧影排队，背鳍、胸鳍和尾叉分别沿着自己的轴收拢。
const school=[]
function row(x,y,n,step,dy,size,angle=0){
 for(let j=0;j<n;j++)school.push([x+j*step,y+j*dy,size,angle])
}
row(-238,-98,7,88,0,178)
row(-300,-45,9,91,0,180)
row(-390,5,11,89,0,178)
row(-263,56,9,88,0,180)
row(-151,102,5,95,-1,166)
row(34,-134,4,-13,-45,140,-1.36)
row(99,-147,3,-27,-39,136,-1.1)
row(-38,-143,2,8,-50,128,-1.45)
row(185,118,4,-45,51,147,2.18)
row(125,121,3,-44,48,138,2.18)
row(-382,-30,5,-25,-56,147,-1.99)
row(-360,-45,3,-23,-51,125,-1.96)
row(-368,31,2,-41,66,128,2.1)
row(-397,40,3,-32,47,145,2.2)
function finale(){
 if(f>=1092)return opening(f-1120)
 const p=ease((f-952)/44),q=clamp((f-1064)/28)**2
 const s=.85+.1*ease((f-992)/70)+q*3
 const a=.18
 const flock=school.map(([x,y,len,angle],i)=>{
  const r=(1-p)*760+q*2100
  const b=i*2.4
  return fish((i*5+Math.floor(i/5))%9,528+s*(x*Math.cos(a)+y*Math.sin(a))+r*Math.cos(b),
   930+s*(y*Math.cos(a)-x*Math.sin(a))+r*Math.sin(b),len*s,Math.cos(angle-a),-Math.sin(angle-a),.09,.08,{phase:i+f*.15,swing:.028})
 })
 if(f>=1076){
  const m=clamp((f-1076)/16)
  for(const [k,id] of order.entries())flock.push(fish(id,540-pass[k].pan*(715-500*m),[918,1128,1358,1560][k],m*710+190,pass[k].pan,.18,k===2?1:.35,k===2?1.04:.26))
 }
 water(flock,'abyss',(f-1120)/30)
 if(f>=1008&&f<1092){
  title('群游 Shoal',402,146,1008)
  title('免费开源，Mac 能用',1350,98,1008)
 }
}
window.draw=async frame=>{
 f=Math.max(0,frame)
 if(frame===-1){
  water([fish(1,322,905,1310,1,.24,.45,.19),fish(2,693,1057,846,-1,.12,.25,.13),
   fish(0,270,1255,708,1,.14,.91,1.23),fish(3,839,1362,628,-1,.16,.26,.18)])
  wash(0,845)
  title('我让 4 个 AI',425,158,0);title('同时给我打工',590,144,0)
 }
 else if(f<56)opening(f)
 else if(f<168)chaos()
 else if(f<280)await typing()
 else if(f<448)await dispatch()
 else if(f<560)await quota()
 else if(f<672)await approve()
 else if(f<784)await phone()
 else if(f<952)lineup()
 else finale()
 if(frame===-1)text('群游 Shoal',500,1579,119,812,'white',true)
 else text('界面为演示数据',90,287,31,320,white,true,'left')
 return out.toDataURL('image/jpeg',.985).split(',')[1]
}
