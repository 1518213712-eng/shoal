// 水里的几块屏：和鱼共用一个镜头（在 0,0,3，正对原点，视角 40 度），有厚度、有透视。屏里只贴真软件的画面。
export interface Pose {
  /** 画面里的位置和宽，都是 0 到 1；depth 是离镜头多远，鱼也用这把尺子。 */
  x:number; y:number; w:number; depth?:number;
  yaw?:number; pitch?:number; roll?:number;
}
export interface Slab extends Pose {
  url:string;
  /** 原图按多宽多高排的版；crop 是只露其中一块，同一套坐标。 */
  size:[number,number]; crop?:[number,number,number,number];
  /** 圆角、边框，按排版的点算。 */
  radius:number; bezel:number; bright?:number; alpha?:number;
}
const TAN = Math.tan(Math.PI/9);
const VERT = `#version 300 es
in vec2 q; uniform vec2 half_; uniform vec3 at; uniform mat3 turn; uniform float back,ratio,pad; out vec2 p;
void main(){ p=q*(half_+pad); vec3 w=at+turn*vec3(p,-back); float d=3.-w.z; gl_Position=vec4(w.x/(${TAN.toFixed(9)}*ratio),w.y/${TAN.toFixed(9)},0.,d); }`;
const FRAG = `#version 300 es
precision highp float; in vec2 p; out vec4 o;
uniform vec2 half_; uniform float round_,edge,face,bright,alpha; uniform vec4 crop; uniform sampler2D pic; uniform vec3 rim; uniform float slope;
float box(vec2 v,vec2 h,float r){ vec2 d=abs(v)-h+r; return length(max(d,0.))+min(max(d.x,d.y),0.)-r; }
void main(){
  float outer=box(p,half_,round_), aa=max(fwidth(outer),1e-6), a=clamp(.5-outer/aa,0.,1.); if(a<=0.) discard;
  vec2 in_=half_-edge; float inner=box(p,in_,max(round_-edge,.0001)), s=clamp(.5-inner/aa,0.,1.);
  // 侧面深，朝光的上沿亮一道
  vec3 c=mix(vec3(.018,.022,.036),rim*.55,.18+.3*clamp(p.y/half_.y,0.,1.));
  if(face>.5){
    float lip=smoothstep(aa*2.6,0.,abs(outer+aa*1.4)); c=vec3(.012,.014,.022)+rim*lip*(.32+.5*clamp(.5+p.y/half_.y*.5,0.,1.));
    vec2 uv=crop.xy+(vec2(p.x,-p.y)/in_*.5+.5)*crop.zw;
    vec3 t=texture(pic,uv).rgb*bright;
    // 玻璃上一道很淡的水光，黑着的时候才看得出它还在
    float glint=smoothstep(.34,0.,abs(p.x/half_.x*.8+p.y/half_.y*.5-.5+slope*1.2)); t+=rim*glint*(.03+.05*(1.-smoothstep(0.,.12,dot(t,vec3(.33)))));
    c=mix(c,t,s);
  }
  a*=alpha; o=vec4(c*a,a);
}`;
type Shape = { half:[number,number]; at:[number,number,number]; turn:number[] };

export function createStage(canvas:HTMLCanvasElement,W:number,H:number){
  const g = canvas.getContext("webgl2",{alpha:true,premultipliedAlpha:true,antialias:true,preserveDrawingBuffer:true})!;
  const prog = g.createProgram()!;
  for(const [k,s] of [[g.VERTEX_SHADER,VERT],[g.FRAGMENT_SHADER,FRAG]] as const){ const sh=g.createShader(k)!; g.shaderSource(sh,s); g.compileShader(sh); if(!g.getShaderParameter(sh,g.COMPILE_STATUS)) throw Error(g.getShaderInfoLog(sh)!); g.attachShader(prog,sh); }
  g.bindAttribLocation(prog,0,"q"); g.linkProgram(prog); if(!g.getProgramParameter(prog,g.LINK_STATUS)) throw Error(g.getProgramInfoLog(prog)!);
  g.useProgram(prog); const u=(n:string)=>g.getUniformLocation(prog,n);
  g.bindBuffer(g.ARRAY_BUFFER,g.createBuffer()); g.bufferData(g.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0,2,g.FLOAT,false,0,0);
  g.enable(g.BLEND); g.blendFunc(g.ONE,g.ONE_MINUS_SRC_ALPHA);
  const wide=g.getExtension("EXT_texture_filter_anisotropic"), shelf=new Map<string,WebGLTexture>();
  async function load(url:string){
    const old=shelf.get(url); if(old){ shelf.delete(url); shelf.set(url,old); return old; }
    const r=await fetch(url); if(!r.ok) throw Error("没有画面 "+url);
    const bitmap=await createImageBitmap(await r.blob()), t=g.createTexture()!;
    g.bindTexture(g.TEXTURE_2D,t); g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,bitmap); bitmap.close(); g.generateMipmap(g.TEXTURE_2D);
    for(const [k,v] of [[g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_LINEAR],[g.TEXTURE_MAG_FILTER,g.LINEAR],[g.TEXTURE_WRAP_S,g.CLAMP_TO_EDGE],[g.TEXTURE_WRAP_T,g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D,k!,v!);
    if(wide) g.texParameterf(g.TEXTURE_2D,wide.TEXTURE_MAX_ANISOTROPY_EXT,8);
    shelf.set(url,t); if(shelf.size>7){ const [k,v]=shelf.entries().next().value!; g.deleteTexture(v); shelf.delete(k); }
    return t;
  }
  function shape(s:Slab):Shape{
    const d=s.depth??3, h=2*d*TAN, w=s.w*h*W/H, c=s.crop??[0,0,...s.size], a=(c[3]+2*s.bezel)/(c[2]+2*s.bezel);
    const [y,p,r]=[s.yaw??0,s.pitch??0,s.roll??0], [cy,sy,cp,sp,cr,sr]=[Math.cos(y),Math.sin(y),Math.cos(p),Math.sin(p),Math.cos(r),Math.sin(r)];
    // 先转自己，再俯仰，再左右偏；按列排
    const X=[cy*cr+sy*sp*sr, cp*sr, -sy*cr+cy*sp*sr], Y=[-cy*sr+sy*sp*cr, cp*cr, sy*sr+cy*sp*cr], Z=[sy*cp,-sp,cy*cp];
    return {half:[w/2,w*a/2],at:[(s.x-.5)*h*W/H,(.5-s.y)*h,3-d],turn:[...X,...Y,...Z]};
  }
  /** 屏里某一点落在画面的哪儿。x、y 用原图排版的坐标。 */
  function spot(s:Slab,x:number,y:number):[number,number]{
    const {half,at,turn:m}=shape(s), c=s.crop??[0,0,...s.size], k=half[0]*2/(c[2]+2*s.bezel);
    const px=(x-c[0]-c[2]/2)*k, py=-(y-c[1]-c[3]/2)*k, v=[0,1,2].map(i=>at[i]!+m[i]!*px+m[3+i]!*py), d=3-v[2]!;
    return [W*(.5+v[0]!/(d*TAN*W/H)/2),H*(.5-v[1]!/(d*TAN)/2)];
  }
  async function draw(list:Slab[],rim:[number,number,number]){
    const pics:WebGLTexture[]=[]; for(const s of list) pics.push(await load(s.url));
    g.viewport(0,0,canvas.width,canvas.height); g.clearColor(0,0,0,0); g.clear(g.COLOR_BUFFER_BIT);
    list.forEach((s,i)=>{
      const {half,at,turn}=shape(s), c=s.crop??[0,0,...s.size], k=half[0]*2/(c[2]+2*s.bezel);
      g.bindTexture(g.TEXTURE_2D,pics[i]!);
      g.uniform2f(u("half_"),...half); g.uniform3f(u("at"),...at); g.uniformMatrix3fv(u("turn"),false,turn);
      g.uniform1f(u("ratio"),W/H); g.uniform1f(u("pad"),half[0]*.01); g.uniform1f(u("round_"),s.radius*k); g.uniform1f(u("edge"),s.bezel*k);
      g.uniform4f(u("crop"),c[0]/s.size[0],c[1]/s.size[1],c[2]/s.size[0],c[3]/s.size[1]); g.uniform1f(u("bright"),s.bright??1); g.uniform1f(u("alpha"),s.alpha??1);
      g.uniform3f(u("rim"),...rim); g.uniform1f(u("slope"),(s.yaw??0)+(s.x-.5)*.6);
      const thick=half[0]*(s.size[0]<500?.085:.03);
      for(let n=12;n>=0;n--){ g.uniform1f(u("back"),thick*n/12); g.uniform1f(u("face"),n?0:1); g.drawArrays(g.TRIANGLE_STRIP,0,4); }
    });
  }
  return {draw,spot};
}
