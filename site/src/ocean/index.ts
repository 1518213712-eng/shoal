import { TINTS, type Hue, type Tint } from "../../../shared/waters";
import { mesh, profiles, unit, cross, type Vec } from "./mesh";
import * as shaders from "./glsl";
import { createPool, type Pool } from "./pool";

export type { Vec, Pool };
export type { Shade, Ring } from "./pool";
export interface Fish {
  kind: keyof typeof profiles;
  color: string;
  position: Vec;
  direction: Vec;
  size: number;
  roll?: number;
  swing?: number;
  phase?: number;
  brightness?: number;
  off?: number;
  gather?: number;
  near?: boolean;
}
export interface Frame {
  time: number;
  water?: Hue | Tint;
  light?: number;
  fog?: number;
  camera: { position: Vec; target: Vec; fov: number; up?: Vec };
  fish: Fish[];
  points?: [number,number][];
  /** 给了就画软件里那片格子水，代替原来的水。 */
  pool?: Pool;
}
export interface Options { cell?: number; layer?: "all"|"near"|"far"; preserve?: boolean }

function basis(forward:Vec, up:Vec) {
  const f=unit(forward);
  let r=cross(f,up);
  if(Math.hypot(...r)<.0001) r=cross(f,Math.abs(f[2])<.9?[0,0,1]:[1,0,0]);
  r=unit(r);
  return [f,cross(r,f),r];
}

function atlas() {
  const c=document.createElement("canvas"), chars=":;t%SX8#@%;tS:.',oo°";
  c.width=32*chars.length;
  c.height=32;
  const ctx=c.getContext("2d")!;
  ctx.font="bold 32px monospace";
  ctx.textAlign="center";
  for(let i=0;i<chars.length;i++) ctx.fillText(chars[i],16+i*32,26);
  return c;
}

export function createOcean(canvas:HTMLCanvasElement, options:Options={}) {
  const gl=canvas.getContext("webgl2",{alpha:true,antialias:false,preserveDrawingBuffer:!!options.preserve});
  if(!gl) return null;
  const g=gl, cleanup:(()=>void)[]=[];
  function program(v:string,f:string) {
    const p=g.createProgram()!;
    for(const [type,src] of [[g.VERTEX_SHADER,v],[g.FRAGMENT_SHADER,f]] as const) {
      const shader=g.createShader(type)!;
      g.shaderSource(shader,shaders.header+src);
      g.compileShader(shader);
      if(!g.getShaderParameter(shader,g.COMPILE_STATUS)) throw Error(g.getShaderInfoLog(shader)!);
      g.attachShader(p,shader);
      g.deleteShader(shader);
    }
    g.linkProgram(p);
    if(!g.getProgramParameter(p,g.LINK_STATUS)) throw Error(g.getProgramInfoLog(p)!);
    cleanup.push(()=>g.deleteProgram(p));
    const locations=new Map<string,WebGLUniformLocation|null>();
    return {p, u:(key:string)=>{
      if(!locations.has(key)) locations.set(key,g.getUniformLocation(p,key));
      return locations.get(key)!;
    }};
  }
  const water=program(shaders.screen,shaders.water), skin=program(shaders.body,shaders.skin), print=program(shaders.letters,shaders.print);
  const surfaces=new Map<Fish["kind"],{vao:WebGLVertexArrayObject; count:number}>();
  function geometry(kind:Fish["kind"]) {
    const old=surfaces.get(kind);
    if(old) return old;
    const {data,indices}=mesh(kind), vao=g.createVertexArray()!;
    g.bindVertexArray(vao);
    for(const [type,values] of [[g.ARRAY_BUFFER,data],[g.ELEMENT_ARRAY_BUFFER,indices]] as const) {
      const b=g.createBuffer();
      g.bindBuffer(type,b);
      g.bufferData(type,values,g.STATIC_DRAW);
      cleanup.push(()=>g.deleteBuffer(b));
    }
    for(let i=0;i<3;i++){
      g.enableVertexAttribArray(i);
      g.vertexAttribPointer(i,i===2?1:3,g.FLOAT,false,28,i*12);
    }
    cleanup.push(()=>g.deleteVertexArray(vao));
    const result={vao,count:indices.length};
    surfaces.set(kind,result);
    return result;
  }
  const fb=g.createFramebuffer(), depth=g.createRenderbuffer(), tex=g.TEXTURE_2D;
  cleanup.push(()=>{g.deleteFramebuffer(fb);g.deleteRenderbuffer(depth)});
  g.bindFramebuffer(g.FRAMEBUFFER,fb);
  g.useProgram(print.p);
  for(const [i,name] of ["colors","info","atlas","cloud"].entries()){
    const t=g.createTexture();
    cleanup.push(()=>g.deleteTexture(t));
    g.activeTexture(g.TEXTURE0+i);
    g.bindTexture(tex,t);
    g.uniform1i(print.u(name),i);
    for(const param of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER]) g.texParameteri(tex,param,i===2?g.LINEAR:g.NEAREST);
    if(i<2) g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0+i,tex,t,0);
    if(i===0) g.texParameteri(tex,g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_NEAREST);
    for(const param of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T]) g.texParameteri(tex,param,g.CLAMP_TO_EDGE);
    if(i===2) g.texImage2D(tex,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,atlas());
    if(i===3) g.texImage2D(tex,0,g.RG32F,1,1,0,g.RG,g.FLOAT,null);
  }
  g.bindRenderbuffer(g.RENDERBUFFER,depth);
  g.framebufferRenderbuffer(g.FRAMEBUFFER,g.DEPTH_ATTACHMENT,g.RENDERBUFFER,depth);
  g.drawBuffers([g.COLOR_ATTACHMENT0,g.COLOR_ATTACHMENT1]);
  let w=0,h=0,cols=0,rows=0,cell=0;
  let pool:ReturnType<typeof createPool>|undefined;
  function resize(width=canvas.width,height=canvas.height,step=options.cell??7) {
    if(w===width&&h===height&&cell===step) return;
    w=canvas.width=width;
    h=canvas.height=height;
    cell=Math.max(1,step);
    cols=Math.ceil(w/cell);
    rows=Math.ceil(h/cell);
    g.renderbufferStorage(g.RENDERBUFFER,g.DEPTH_COMPONENT24,cols*2,rows*2);
    for(let i=0;i<2;i++){
      g.activeTexture(g.TEXTURE0+i);
      g.texImage2D(tex,0,g.RGBA8,cols*2,rows*2,0,g.RGBA,g.UNSIGNED_BYTE,null);
    }
  }
  resize();
  function draw(frame: Frame) {
    const camera=frame.camera, [f,y,r]=basis(camera.target.map((v,i)=>v-camera.position[i]) as Vec,camera.up??[0,1,0]);
    const tint=typeof frame.water==="object"?frame.water:TINTS[frame.water??"abyss"].night;
    function rgb(loc:WebGLUniformLocation|null,color:string) {
      const n=parseInt(color.slice(1),16);
      g.uniform3f(loc,(n>>16)/255,((n>>8)&255)/255,(n&255)/255);
    }
    function use({p,u}:typeof water) {
      g.useProgram(p);
      g.uniform2f(u("size"),w,h);
      g.uniform1f(u("time"),frame.time);
      g.uniform1f(u("light"),frame.light??1);
      for(const k of ["lit","mid","bg","deep"] as const) rgb(u(k),tint[k]);
    }
    g.bindFramebuffer(g.FRAMEBUFFER,fb);
    g.viewport(0,0,cols*2,rows*2);
    g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT);
    g.enable(g.DEPTH_TEST);
    use(skin);
    const u=skin.u;
    g.uniform3fv(u("eye"),camera.position);
    g.uniformMatrix3fv(u("view"),false,[r[0],y[0],f[0],r[1],y[1],f[1],r[2],y[2],f[2]]);
    g.uniform1f(u("zoom"),1/Math.tan(camera.fov*Math.PI/360));
    g.uniform1f(u("fog"),frame.fog??.14);
    for(const fish of frame.fish) {
      if(options.layer==="near"&&!fish.near || options.layer==="far"&&fish.near) continue;
      const geo=geometry(fish.kind), p=profiles[fish.kind];
      const [x,up,z]=basis(fish.direction,[0,1,0]), roll=fish.roll??0;
      const a=Math.cos(roll), b=Math.sin(roll);
      g.uniformMatrix3fv(u("model"),false,[...x,...up.map((v,i)=>a*v+b*z[i]),...z.map((v,i)=>a*v-b*up[i])]);
      g.uniform3fv(u("center"),fish.position);
      rgb(u("tint"),fish.color);
      g.uniform1f(u("lengthScale"),fish.size);
      g.uniform1f(u("ripple"),fish.swing===0?0:frame.time);
      g.uniform1f(u("swing"),fish.swing??.09);
      g.uniform1f(u("phase"),fish.phase??frame.time*3);
      g.uniform1f(u("power"),fish.brightness??1);
      g.uniform1f(u("gather"),fish.gather??1);
      g.uniform1f(u("off"),fish.off??0);
      g.uniform1f(u("eyeS"),p.eye*.01);
      g.uniform1f(u("gill"),p.gill*.01);
      g.uniform1f(u("span"),p.hammer??0);
      g.uniform1i(u("pattern"),["","tiger","zebra","whale"].indexOf(fish.kind));
      g.bindVertexArray(geo.vao);
      g.drawElements(g.TRIANGLES,geo.count,g.UNSIGNED_SHORT,0);
    }
    g.bindVertexArray(null);
    g.disable(g.DEPTH_TEST);
    g.bindFramebuffer(g.FRAMEBUFFER,null);
    g.activeTexture(g.TEXTURE0);
    g.generateMipmap(tex);
    g.viewport(0,0,w,h);
    if(options.layer!=="near"&&frame.pool){
      if(!pool){pool=createPool(g);cleanup.push(()=>pool!.dispose())}
      pool.draw(frame.pool,frame.time,w,h);
    }else if(options.layer!=="near"){
      use(water);
      g.drawArrays(g.TRIANGLES,0,3);
    } else g.clear(g.COLOR_BUFFER_BIT);
    use(print);
    const points=frame.points;
    if(points?.length){
      const height=Math.ceil(points.length/1024), pixels=new Float32Array(height*2048);
      points.forEach(([x,y],i)=>{pixels[2*i]=x;pixels[2*i+1]=h-y});
      g.activeTexture(g.TEXTURE3);
      g.texImage2D(tex,0,g.RG32F,1024,height,0,g.RG,g.FLOAT,pixels);
    }
    g.uniform1i(print.u("count"),points?.length??0);
    g.uniform1i(print.u("front"),Number(options.layer==="near"));
    g.uniform2i(print.u("grid"),cols,rows);
    g.uniform1f(print.u("cell"),cell);
    g.enable(g.BLEND);
    g.blendFuncSeparate(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA,g.ONE,g.ONE_MINUS_SRC_ALPHA);
    g.drawArrays(g.POINTS,0,cols*rows);
    g.disable(g.BLEND);
  }
  return {draw,resize,dispose(){for(const free of cleanup.splice(0)) free()}};
}
