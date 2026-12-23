// 水里的光：水面漏下来的光束、贴着水面和池底的光网、鼠标那盏潜水灯、在做事的鲨鱼周围的亮。
// 一个像素就是池子里的一格（和鲨鱼身上的格子对齐），亮度按抖动矩阵分成几级，所以看上去是格子在亮，不是一团柔光。
// 整个窗口才几万格，着色器几乎不花显卡。拿不到 WebGL、上下文丢了就不画，水面还是原来的样子。
const MOST = 6;
const VERT = "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
// String.raw：里面的中文是注释，不是界面上的字，词典检查见到这种写法会跳过
const FRAG = String.raw`precision highp float;
uniform vec2 uGrid,uCell;uniform float uT,uBusy,uNight,uSky;uniform vec3 uLamp,uBase;uniform vec2 uQuiet;
uniform vec4 uRing[${MOST}],uGlow[${MOST}];uniform vec3 uRingC[${MOST}],uGlowC[${MOST}];
float h1(float n){return fract(sin(n)*43758.5453);}
vec2 h2(vec2 p){return fract(sin(vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3))))*43758.5453);}
float n1(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h1(i),h1(i+1.),f);}
// 光网：离得最近的两个浮动的点一样远的地方，就是亮线
float web(vec2 p,float t){
  vec2 g=floor(p),f=fract(p);float a=8.,b=8.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    vec2 o=vec2(float(x),float(y)),k=6.2831*h2(g+o),s=.5+.4*vec2(sin(t+k.x),cos(t*1.17+k.y));float d=length(o+s-f);
    if(d<a){b=a;a=d;}else if(d<b)b=d;
  }
  return 1.-smoothstep(0.,.26,b-a);
}
float cell2(vec2 a){return 3.*a.y+2.*a.x-4.*a.x*a.y;}
float bayer(vec2 c){vec2 a=mod(floor(c),4.);return(4.*cell2(mod(a,2.))+cell2(floor(a/2.))+.5)/16.;}
void main(){
  vec2 c=vec2(gl_FragCoord.x,uGrid.y-gl_FragCoord.y),p=c*uCell,q=p,wh=uGrid*uCell;
  if(p.y<uSky){gl_FragColor=vec4(0.);return;}
  float depth=(p.y-uSky)/max(1.,wh.y-uSky),sum=0.;vec3 tint=vec3(0.);
  // 波纹扫过的地方把光往外推，光网跟着弯
  for(int i=0;i<${MOST};i++){
    vec2 d=p-uRing[i].xy;float r=length(d)+.01,k=max(0.,1.-abs(r-uRing[i].z)/40.)*uRing[i].w;
    q+=d/r*k*26.;k*=k;sum+=k;tint+=uRingC[i]*k;
  }
  for(int i=0;i<${MOST};i++){
    vec2 d=(p-uGlow[i].xy)*vec2(1.,1.35);float k=exp(-dot(d,d)/(2.*uGlow[i].z*uGlow[i].z))*uGlow[i].w;
    sum+=k;tint+=uGlowC[i]*k;
  }
  vec2 v=q-vec2(wh.x*.8,-wh.y*.62);float a=atan(v.x,v.y);
  float shaft=pow(n1(a*13.+uT*.06)*.6+n1(a*31.-uT*.1)*.4,2.4)*exp(-depth*2.3);
  float z=mix(62.,116.,depth);
  float w=web(q/z+vec2(uT*.035,0.),uT*.5)*.62+web(q/(z*.58)+7.3,uT*.66)*.38;w*=w;
  float top=exp(-depth*7.),low=smoothstep(.62,1.,depth);
  float light=shaft*(.58+.6*uBusy)+w*(.75*top+.4*low+.07)*(.6+.5*uBusy);
  vec2 l=p-uLamp.xy;light+=uLamp.z*exp(-dot(l,l)/22000.)*(.1+.85*w);
  // 中间那一栏有字，光收着点；两边放开
  float hush=smoothstep(uQuiet.x-10.,uQuiet.x+30.,p.x)*(1.-smoothstep(uQuiet.y-50.,uQuiet.y,p.x));light*=1.-.68*hush*step(1.,uQuiet.y);
  sum+=light;tint+=uBase*light;
  if(sum<.02){gl_FragColor=vec4(0.);return;}
  float lv=floor(min(sum,1.)*6.+bayer(c))/6.;
  float alpha=lv*mix(.30,.42,uNight);
  gl_FragColor=vec4(tint/sum*alpha,alpha);
}`;

export interface Light { /** 圆心、半径（波走到哪儿了）、强弱、颜色 0–255。 */ x: number; y: number; r: number; k: number; c: [number, number, number] }
export interface Scene { t: number; night: boolean; /** 光的颜色，0–1。 */ base: [number, number, number]; /** 有字的那一栏，左右两条边；光在这里压暗。 */ quiet: [number, number]; busy: number; sky: number; lamp: { x: number; y: number; k: number }; rings: Light[]; glows: Light[] }

export class Deep {
  readonly canvas = document.createElement("canvas");
  private gl: WebGLRenderingContext | null = null;
  private at: Record<string, WebGLUniformLocation | null> = {};
  private cell: [number, number] = [4, 6];
  /** 画得出来没有。 */
  ok = false;

  constructor() {
    this.canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.ok = false; });
    this.canvas.addEventListener("webglcontextrestored", () => this.build());
    this.gl = this.canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
    this.build();
  }

  private build() {
    const gl = this.gl; if (!gl) return;
    const part = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const p = gl.createProgram()!;
    gl.attachShader(p, part(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, part(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { this.ok = false; return; }
    gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(p, "a"); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    for (const n of ["uGrid", "uCell", "uT", "uBusy", "uNight", "uSky", "uLamp", "uBase", "uQuiet", "uRing", "uGlow", "uRingC", "uGlowC"]) this.at[n] = gl.getUniformLocation(p, n);
    this.ok = true;
  }

  size(cols: number, rows: number, cw: number, ch: number) {
    this.cell = [cw, ch];
    if (this.canvas.width !== cols) this.canvas.width = cols;
    if (this.canvas.height !== rows) this.canvas.height = rows;
  }

  draw(s: Scene) {
    const { gl, at, canvas } = this;
    if (!gl || !this.ok || !canvas.width) return;
    const four = (l: Light[]) => { const v = new Float32Array(MOST * 4), c = new Float32Array(MOST * 3); l.slice(-MOST).forEach((x, i) => { v.set([x.x, x.y, Math.max(1, x.r), x.k], i * 4); c.set(x.c.map((n) => n / 255), i * 3); }); return [v, c] as const; };
    const [rv, rc] = four(s.rings), [gv, gc] = four(s.glows);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(at.uGrid!, canvas.width, canvas.height); gl.uniform2f(at.uCell!, ...this.cell);
    // 时间绕圈，免得开一整天以后 sin 的精度不够、光开始跳
    gl.uniform1f(at.uT!, s.t % 3600); gl.uniform1f(at.uBusy!, s.busy); gl.uniform1f(at.uNight!, s.night ? 1 : 0); gl.uniform1f(at.uSky!, s.sky);
    gl.uniform3f(at.uLamp!, s.lamp.x, s.lamp.y, s.lamp.k);
    gl.uniform3f(at.uBase!, ...s.base); gl.uniform2f(at.uQuiet!, ...s.quiet);
    gl.uniform4fv(at.uRing!, rv); gl.uniform3fv(at.uRingC!, rc); gl.uniform4fv(at.uGlow!, gv); gl.uniform3fv(at.uGlowC!, gc);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
