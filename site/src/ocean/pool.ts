// 软件里那片水：4×6 的格子、水面线、光束、光网。官网背景用它，屏里屏外才是同一片水。
// 只有 Frame.pool 给了才走这里，原来的水和短片一帧都不受影响。
// 光先按「一格一个像素」算进小画布，再放大印上格子缝；整屏只有几万个像素要算，高分屏也不费。
import type { Tint } from "../../../shared/waters";

export interface Shade extends Tint { top: string; night: boolean }
export interface Ring { x: number; y: number; r: number; k: number; color: string }
export interface Pool {
  /** 水面离画面顶上多远，CSS 像素。越往下潜越是负数。 */ surface: number;
  tint: Shade;
  /** 换水色时从点的地方漫开：圆里头已经是 to。 */ flood?: { x: number; y: number; r: number; to: Shade };
  /** 0–1，水面以上露出来的是「俯视的一网光」。开场用。 */ over?: number;
  /** 鼠标那盏灯。 */ lamp?: { x: number; y: number; k: number };
  /** 一圈波纹；r 为负时是一团光，-r 是它的大小。 */ rings?: Ring[];
  /** 有字的地方光收着点：左、上、右、下。 */ quiet?: [number, number, number, number];
  /** 一个 CSS 像素是几个实际像素。 */ ratio?: number;
  light?: number;
}

const MOST = 6;
const HEAD = "#version 300 es\nprecision highp float;\nprecision highp int;\n";
const VERT = HEAD + "void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}";
const CELLS = HEAD + `
out vec4 o;
uniform vec2 grid;
uniform float sky,t,over,flood,light;
uniform vec3 A[6],B[6],lamp;
uniform vec2 night,at;
uniform vec4 ring[${MOST}],quiet;
uniform vec3 ringC[${MOST}];
const vec2 CELL=vec2(4.,6.);
float h1(float n){return fract(sin(n)*43758.5453);}
vec2 h2(vec2 p){return fract(sin(vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3))))*43758.5453);}
float n1(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h1(i),h1(i+1.),f);}
float web(vec2 p,float t){
  vec2 g=floor(p),f=fract(p);float a=8.,b=8.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    vec2 q=vec2(float(x),float(y)),k=6.2831*h2(g+q),s=.5+.4*vec2(sin(t+k.x),cos(t*1.17+k.y));float d=length(q+s-f);
    if(d<a){b=a;a=d;}else if(d<b)b=d;
  }
  return 1.-smoothstep(0.,.26,b-a);
}
float cell2(vec2 a){return 3.*a.y+2.*a.x-4.*a.x*a.y;}
float bayer(vec2 c){vec2 a=mod(floor(c),4.);return(4.*cell2(mod(a,2.))+cell2(floor(a/2.))+.5)/16.;}
float part(float a,float b,float v){return clamp((v-a)/(b-a),0.,1.);}
void main(){
  vec2 c=vec2(gl_FragCoord.x,grid.y-gl_FragCoord.y),p=c*CELL,wh=grid*CELL;
  float grain=bayer(c);
  bool flip=length(p-at)<flood+grain*46.-23.;
  // 0 底 1 深 2 浓 3 水 4 光 5 面板
  vec3 K[6];for(int i=0;i<6;i++)K[i]=flip?B[i]:A[i];
  float dark=flip?night.y:night.x;
  vec2 q=p;float sum=0.;vec3 tint=vec3(0.);
  for(int i=0;i<${MOST};i++){
    vec2 d=p-ring[i].xy;float r=length(d)+.01;
    if(ring[i].z<0.){float k=exp(-dot(d,d)/(2.*ring[i].z*ring[i].z))*ring[i].w;sum+=k;tint+=ringC[i]*k;continue;}
    float k=max(0.,1.-abs(r-ring[i].z)/46.)*ring[i].w;q+=d/r*k*26.;k*=k;sum+=k;tint+=ringC[i]*k;
  }
  // 水面线：八格一段，两道浪叠着走
  float x=floor(p.x/8.)*8.;
  float line=sky-8.+floor((3.*sin(x*.018+t*1.1)+2.*sin(x*.043-t*.8))/2.+.5)*2.;
  float dy=p.y-line,d=p.y-sky;
  vec3 col;
  if(dy<0.){
    float up=clamp(1.+d/clamp(sky,60.,260.),0.,1.);
    up=floor(up*24.+grain)/24.;
    vec3 a=mix(K[5],K[0],dark),b=mix(mix(K[5],K[4],.16),mix(K[0],K[2],.75),dark),e=mix(mix(K[5],K[4],.72),mix(K[3],K[4],.16),dark);
    col=mix(mix(a,b,part(0.,.6,up)),e,part(.6,1.,up));
    if(over>0.){
      // 还在水面上往下看：满屏的光网，离得近，格子也大
      float w=web(p/190.+vec2(t*.07,0.),t*.8)*.7+web(p/96.+3.1,t)*.4;w*=w;
      vec3 seen=mix(K[1],K[3],.45+.25*sin(p.x*.004+p.y*.006));
      float lv=floor(min(w,1.)*6.+grain)/6.;
      col=mix(col,mix(seen,K[4],lv*.62),over);
    }
  }else if(dy<6.){
    float glint=pow(max(0.,sin(x*.006-t*.45)),10.);
    col=mix(K[3],K[4],.66+.34*glint);
  }else{
    // 往下一层层沉：水、浓、深、底
    col=mix(mix(K[3],K[4],mix(.2,.3,dark)),K[3],part(-6.,3.,d));
    col=mix(col,mix(K[3],K[2],.72),part(3.,30.,d));
    col=mix(col,K[2],part(30.,70.,d));
    col=mix(col,mix(K[2],K[1],.2),part(70.,360.,d));
    col=mix(col,K[1],part(360.,900.,d));
    col=mix(col,dark>.5?mix(K[1],K[0],.5):mix(K[1],K[3],.1),part(900.,2600.,d));
    float depth=max(0.,d)/900.;
    vec2 v=q-vec2(wh.x*.72,sky-wh.y*.62);float a=atan(v.x,v.y);
    float shaft=pow(n1(a*13.+t*.06)*.6+n1(a*31.-t*.1)*.4,2.4)*(exp(-depth*1.25)+.10);
    float z=mix(62.,132.,min(1.,depth*.5));
    vec2 w0=vec2(q.x,q.y-sky);
    float w=web(w0/z+vec2(t*.035,0.),t*.5)*.62+web(w0/(z*.58)+7.3,t*.66)*.38;w*=w;
    float l=shaft*1.0+w*(.75*exp(-depth*7.)+.16*exp(-depth*.7)+.07);
    vec2 m=p-lamp.xy;l+=lamp.z*exp(-dot(m,m)/26000.)*(.1+.85*w);
    float hush=smoothstep(quiet.x-90.,quiet.x+30.,p.x)*(1.-smoothstep(quiet.z-30.,quiet.z+90.,p.x))*smoothstep(quiet.y-60.,quiet.y,p.y)*(1.-smoothstep(quiet.w,quiet.w+60.,p.y));
    l*=(1.-.72*hush)*light;sum*=1.-.55*hush;
    sum+=l;tint+=K[4]*l;
    float lv=floor(min(sum,1.)*6.+grain)/6.;
    float flow=.5+.5*sin(q.x*.011-t*.5+sin(w0.y*.013+t*.16)*1.7);
    float dots=step(mod(c.x,5.),1.)*step(mod(c.y,3.),1.)*(.03+flow*flow*flow*.09);
    float k=lv*mix(.30,.42,dark)+dots*(1.-hush);
    vec3 tc=tint/max(.001,sum);
    col=mix(mix(col,tc,k),col+tc*k,dark);
  }
  o=vec4(col,dy>0.?mix(.15,.42,dark):0.);
}`;
const PRINT = HEAD + `
out vec4 o;uniform sampler2D cells;uniform vec2 px;uniform float high,thin;
void main(){
  vec2 p=vec2(gl_FragCoord.x,high-gl_FragCoord.y);ivec2 c=ivec2(p/px),s=textureSize(cells,0);
  vec4 v=texelFetch(cells,ivec2(c.x,s.y-1-c.y),0);vec2 f=mod(p,px);
  // 格子缝：和软件一样，左边和上边各一根细线
  float gap=max(step(f.x,thin),step(f.y,thin))*v.a;
  o=vec4(v.rgb*(1.-gap*.42),1.);
}`;

const rgb = (hex: string) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
const six = (s: Shade) => new Float32Array([s.bg, s.deep, s.top, s.mid, s.lit, s.panel].flatMap(rgb));

export function createPool(g: WebGL2RenderingContext) {
  const make = (frag: string) => {
    const p = g.createProgram()!;
    for (const [type, src] of [[g.VERTEX_SHADER, VERT], [g.FRAGMENT_SHADER, frag]] as const) {
      const s = g.createShader(type)!; g.shaderSource(s, src); g.compileShader(s);
      if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw Error(g.getShaderInfoLog(s)!);
      g.attachShader(p, s); g.deleteShader(s);
    }
    g.linkProgram(p);
    if (!g.getProgramParameter(p, g.LINK_STATUS)) throw Error(g.getProgramInfoLog(p)!);
    const at = new Map<string, WebGLUniformLocation | null>();
    return { p, u: (k: string) => { if (!at.has(k)) at.set(k, g.getUniformLocation(p, k)); return at.get(k)!; } };
  };
  const cells = make(CELLS), print = make(PRINT), fb = g.createFramebuffer(), tex = g.createTexture();
  let cols = 0, rows = 0;
  return {
    draw(pool: Pool, time: number, w: number, h: number) {
      const ratio = pool.ratio ?? 1, cw = Math.max(1, Math.round(4 * ratio)), ch = Math.max(1, Math.round(6 * ratio));
      const nc = Math.ceil(w / cw), nr = Math.ceil(h / ch);
      g.activeTexture(g.TEXTURE4); g.bindTexture(g.TEXTURE_2D, tex);
      if (nc !== cols || nr !== rows) {
        cols = nc; rows = nr;
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, cols, rows, 0, g.RGBA, g.UNSIGNED_BYTE, null);
        for (const k of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, k, g.NEAREST);
      }
      g.bindFramebuffer(g.FRAMEBUFFER, fb);
      g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, tex, 0);
      g.viewport(0, 0, cols, rows);
      const { u } = cells, to = pool.flood?.to ?? pool.tint, rings = new Float32Array(MOST * 4), colors = new Float32Array(MOST * 3);
      (pool.rings ?? []).slice(-MOST).forEach((r, i) => { rings.set([r.x, r.y, r.r || 1, r.k], i * 4); colors.set(rgb(r.color), i * 3); });
      g.useProgram(cells.p);
      g.uniform2f(u("grid"), cols, rows); g.uniform1f(u("sky"), pool.surface); g.uniform1f(u("t"), time % 3600); g.uniform1f(u("over"), pool.over ?? 0); g.uniform1f(u("light"), pool.light ?? 1);
      g.uniform3fv(u("A"), six(pool.tint)); g.uniform3fv(u("B"), six(to)); g.uniform2f(u("night"), +pool.tint.night, +to.night);
      g.uniform1f(u("flood"), pool.flood?.r ?? -1e4); g.uniform2f(u("at"), pool.flood?.x ?? 0, pool.flood?.y ?? 0);
      g.uniform3f(u("lamp"), pool.lamp?.x ?? 0, pool.lamp?.y ?? 0, pool.lamp?.k ?? 0);
      g.uniform4fv(u("ring"), rings); g.uniform3fv(u("ringC"), colors); g.uniform4f(u("quiet"), ...(pool.quiet ?? [-9e3, -9e3, -8e3, -8e3]));
      g.drawArrays(g.TRIANGLES, 0, 3);
      g.bindFramebuffer(g.FRAMEBUFFER, null); g.viewport(0, 0, w, h);
      g.useProgram(print.p); g.uniform1i(print.u("cells"), 4); g.uniform2f(print.u("px"), cw, ch); g.uniform1f(print.u("high"), h); g.uniform1f(print.u("thin"), Math.max(1, Math.round(ratio * .8)));
      g.drawArrays(g.TRIANGLES, 0, 3);
      g.activeTexture(g.TEXTURE0);
    },
    dispose() { g.deleteProgram(cells.p); g.deleteProgram(print.p); g.deleteFramebuffer(fb); g.deleteTexture(tex); }
  };
}
