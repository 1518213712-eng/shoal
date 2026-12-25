import type { SharkKind } from "../../../app/src/ascii-sharks/world";

export type Vec = [number, number, number];
export const cross = (a: Vec, b: Vec): Vec => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
export const unit = (a: Vec): Vec => a.map(x => x / (Math.hypot(...a) || 1)) as Vec;
const diff = (a: Vec, b: Vec) => a.map((x,i) => x-b[i]) as Vec;

// 沿鼻尖到尾柄的半宽采样，胸鳍用前根、后根、尖端、展长。比例取自 ascii-sharks。
type Profile = {
  width: number[]; wing: number[]; dorsal: Vec; second: number; tail: number;
  hammer?: number; eye: number; gill: number; depth: number;
};
export const profiles: Record<SharkKind,Profile> = {
  classic: {width:[0,34,66,91,106,86,54,30,19],wing:[15,43,55,26],dorsal:[33,47,16],second:71,tail:21,eye:11,gill:19,depth:1},
  mako: {width:[0,14,39,79,100,78,48,23,14],wing:[18,40,50,21],dorsal:[34,45,12],second:76,tail:19,eye:13,gill:20,depth:.91},
  tiger: {width:[0,64,88,101,114,93,60,34,19],wing:[15,42,53,25],dorsal:[33,46,14],second:71,tail:19,eye:9,gill:19,depth:1.02},
  greathammer: {width:[26,40,41,65,106,82,51,28,18],wing:[16,38,49,24],dorsal:[24,45,19],second:68,tail:23,hammer:.21,eye:4,gill:15,depth:.86},
  hammerhead: {width:[30,45,46,66,101,79,50,28,18],wing:[17,40,50,22],dorsal:[28,44,14],second:70,tail:18,hammer:.17,eye:7,gill:16,depth:.85},
  whale: {width:[74,109,121,127,122,105,85,61,28],wing:[17,36,52,30],dorsal:[47,57,13],second:74,tail:27,eye:5,gill:11,depth:.85},
  zebra: {width:[0,51,74,89,96,53,22,25,16],wing:[12,30,36,19],dorsal:[36,44,8],second:49,tail:0,eye:7,gill:13,depth:.76},
  nurse: {width:[0,73,85,94,105,76,49,26,27],wing:[16,34,40,17],dorsal:[50,58,8],second:63,tail:0,eye:6,gill:14,depth:.79},
  thresher: {width:[0,54,70,87,56,18,12,12,7],wing:[12,27,36,20],dorsal:[24,32,11],second:45,tail:0,eye:7,gill:11,depth:.98},
};

export function mesh(kind: SharkKind) {
  const p = profiles[kind], data:number[] = [], indices:number[] = [];
  const stations = [0,.04,.09,.17,.30,.43,.55,.68,.84];
  function width(s:number) {
    const i = Math.max(1,stations.findIndex(v=>v>=s));
    const t = (s-stations[i-1])/(stations[i]-stations[i-1]);
    return (p.width[i-1]*(1-t)+p.width[i]*t)*.001;
  }
  // 各部件都是椭圆截面扫出的曲面，差分求法线；着色时按视线翻面。
  function loft(part:number, rings:number, sides:number, at:(u:number,a:number)=>Vec) {
    const base = data.length/7;
    for(let i=0;i<=rings;i++) for(let j=0;j<sides;j++) {
      const u=i/rings, a=j*Math.PI*2/sides;
      const du=diff(at(Math.min(1,u+.005),a),at(Math.max(0,u-.005),a));
      const da=diff(at(u,a+.01),at(u,a-.01));
      data.push(...at(u,a),...unit(cross(du,da)),part);
      if(i===rings) continue;
      const k=base+i*sides+j, l=base+i*sides+(j+1)%sides;
      indices.push(k,l,k+sides,l,l+sides,k+sides);
    }
  }
  const end = p.tail ? .84 : kind==="thresher" ? .5 : kind==="zebra" ? .56 : .73;
  loft(0,68,32,(u,a)=>{
    const s=end*u, w=width(s);
    const h=w*p.depth*(.55+.45*Math.min(1,s/.22));
    return [.5-s, .008*Math.sin(s*7)+h*Math.sin(a), w*Math.cos(a)];
  });
  if(p.hammer) loft(2,42,20,(u,a)=>{
    const v=u*2-1, k=Math.abs(v), great=kind==="greathammer";
    const sweep=great ? .006*k+.014*Math.exp(-k*k*120) : .035*k*k;
    const f=1-.28*Math.sin(k*3.5);
    return [.458-sweep+.043*f*Math.cos(a),.028*f*Math.sin(a)-.009*k,v*p.hammer!];
  });
  // 平头和锤头的端盖
  if(kind==="whale") loft(0,10,32,(u,a)=>[.5+.006*(1-u),.0346*u*Math.sin(a),.074*u*Math.cos(a)]);
  for(const sign of [-1,1]) {
    if(p.hammer) loft(2,10,20,(u,a)=>[.458-(kind==="greathammer"?.006:.035)+.047*u*Math.cos(a),.031*u*Math.sin(a)-.009,sign*(p.hammer!+.008*(1-u))]);
    const [front,back,tip,span]=p.wing.map(x=>x*.01);
    const round=kind==="nurse"||kind==="zebra";
    loft(1,20,14,(u,a)=>{
      const z=.04+(span-.04)*u, taper=round?Math.sqrt(1-u):1-u;
      const mid=(front+back)*.5;
      const s=mid+(tip-mid)*(round?u*.7:u*u*.5+u*.5);
      return [.5-s+(back-front)*.44*taper*Math.cos(a),-.012-u*.068+.019*Math.sin(a)*taper,sign*z];
    });
    const root=kind==="thresher"?.37:kind==="zebra"?.42:kind==="nurse"?.45:.57;
    loft(1,9,10,(u,a)=>[.5-root-.04-u*.08+.05*(1-u)*Math.cos(a),-.018-u*.029+.009*(1-u)*Math.sin(a),sign*(.018+.064*u)]);
  }
  function blade(root:number, chord:number, tip:number, y:number, reach:number, curve:number) {
    loft(1,24,12,(u,a)=>{
      const taper=Math.pow(1-u,1.68);
      const s=root+(tip-root)*u+curve*Math.sin(u*Math.PI);
      return [.5-s+chord*taper*Math.cos(a),y+reach*u,.016*taper*Math.sin(a)];
    });
  }
  const [start,stop,height]=p.dorsal.map(x=>x*.01);
  const mid=(start+stop)*.5, y=width(mid)*p.depth*.72;
  blade(mid,(stop-start)*.6,stop+.028,y,height+.018,-.043);
  blade(p.second*.01+.022,.038,p.second*.01+.075,width(p.second*.01)*.52,kind==="nurse"?.07:.046,0);
  if(p.tail) {
    const h=p.tail*.01;
    blade(.854,.062,1,-.01,h,-.029);
    blade(.854,.062,kind==="mako"?.99:.956,.004,-h*(kind==="mako"?.91:.64),-.012);
  } else if(kind==="thresher") {
    blade(.49,.048,1,0,.31,.078);
    blade(.49,.04,.58,0,-.089,0);
  } else {
    loft(1,32,12,(u,a)=>[.5-end-u*(1-end),.074*u*u+(.021+.022*Math.sin(u*3.14))*Math.sqrt(1-u)*Math.sin(a),.021*(1-u)*Math.cos(a)]);
  }
  return {data:new Float32Array(data), indices:new Uint16Array(indices)};
}
