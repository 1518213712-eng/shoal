import { afterEach, expect, it, vi } from "vitest";
import type { Control } from "../../product/phone";
import { pointer } from "./pointer";

afterEach(() => {
  pointer.begin("",0,false);
  pointer.direct = false;
  pointer.onMove = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function setup() {
  vi.useFakeTimers();
  const el = () => ({style:{},closest:()=>null,append:vi.fn(),replaceChildren:vi.fn(),setAttribute:vi.fn(),
    addEventListener:vi.fn(),getBoundingClientRect:()=>rect});
  const rect = {width:400,height:300,left:12,top:25};
  const doc = {...el(),createElementNS:el};
  vi.stubGlobal("document",doc);
  vi.stubGlobal("addEventListener",vi.fn());
  vi.stubGlobal("window",{...el(),setTimeout,clearTimeout});
  const {StageController} = await import("./gesture");
  const stage = el(), pad = el(), surface = el();
  const out: Control[] = [];
  const g = new StageController(...[stage,pad,surface] as unknown as [HTMLElement,HTMLElement,HTMLElement], {
    onInput:e=>out.push(pointer.encode(e)),onActivity:vi.fn(),onZoomChange:vi.fn(),onDragChange:vi.fn(),onTapVisual:vi.fn(),onPointer:vi.fn()
  });
  pointer.begin("1",1,true);
  function touch(kind:string,...points:number[][]) {
    const target = g.getMode() === "trackpad" ? pad : stage;
    const touches = points.map(([x,y],identifier)=>({identifier,clientX:x+rect.left,clientY:y+rect.top}));
    target.addEventListener.mock.calls.find(([name])=>name===kind)![1]({currentTarget:target,target,touches,targetTouches:touches,preventDefault:vi.fn()});
  }
  return {g,touch,rect,out,surface,doc};
}

it("阈值前不动，越过不补死区，手指抬起的微动不算，双击和长按拖动仍可用",async()=>{
  const {touch,out}=await setup();
  touch("touchstart",[50,80]);
  touch("touchmove",[57,80]);
  expect(pointer.at.x).toBe(.5);
  vi.advanceTimersByTime(32);
  touch("touchmove",[58,80]);
  expect(pointer.at.x).toBeGreaterThan(.5);
  expect(pointer.at.x).toBeLessThan(.502);
  touch("touchmove",[90,80]);
  const x=pointer.at.x;
  touch("touchmove",[92,81]);
  vi.advanceTimersByTime(25);
  touch("touchend");
  vi.advanceTimersByTime(50);
  expect(pointer.at.x).toBe(x);
  for(let i=0;i<2;i++){ touch("touchstart",[50,80]); touch("touchend"); }
  expect(out.at(-1)).toMatchObject({k:"click",n:2,x});
  touch("touchstart",[50,80]);
  vi.advanceTimersByTime(400);
  touch("touchmove",[110,85]);
  touch("touchcancel");
  expect(out.slice(-3).map(e=>e.k)).toEqual(["down","drag","up"]);
});

it("双指右键和双指滚动有起止与抬手速度，再触即停",async()=>{
  const {touch,out}=await setup();
  touch("touchstart",[50,80],[150,80]);
  touch("touchend");
  expect(out.at(-1)).toMatchObject({k:"click",b:"right"});
  touch("touchstart",[50,80],[150,80]);
  touch("touchmove",[50,95],[150,95]);
  vi.advanceTimersByTime(17);
  touch("touchmove",[50,115],[150,115]);
  touch("touchend");
  expect(out.slice(-3).map(e=>"phase" in e && e.phase)).toEqual(["begin","change","end"]);
  expect(out.at(-1)).toMatchObject({vy:expect.any(Number)});
  touch("touchstart",[50,80]);
  expect(out.at(-1)).toMatchObject({phase:"cancel"});
});

it("放大平移和旋转后按渲染变换反算坐标，黑边不点",async()=>{
  const {g,touch,rect,out,surface}=await setup();
  g.setMode("direct");
  g.setScreenSize(2880,1800);
  touch("touchstart",[50,4]); touch("touchend");
  expect(out.some(e=>e.k==="click")).toBe(false);
  touch("touchstart",[150,150],[250,150]);
  touch("touchmove",[100,150],[300,150]);
  touch("touchend");
  touch("touchstart",[100,150],[300,150]);
  touch("touchmove",[130,160],[330,160]);
  touch("touchend");
  for (const [width,height] of [[400,300],[300,450],[640,300]]) {
    Object.assign(rect,{width,height});
    g.layout();
    vi.advanceTimersByTime(400);
    const style = surface.style as CSSStyleDeclaration;
    const [,tx,ty,z] = /translate3d\((.*)px, (.*)px, 0\) scale\((.*)\)/.exec(style.transform)!.map(Number);
    expect(z).toBe(2);
    touch("touchstart",[width/2,height/2]); touch("touchend");
    expect(out.at(-1)).toMatchObject({k:"click",x:(width/2-tx)/parseFloat(style.width)/z,y:(height/2-ty)/parseFloat(style.height)/z,snap:true});
  }
});

it("拖动中另一指按游戏键，直到画面那一指离开才松鼠标",async()=>{
  const {touch,out,doc}=await setup();
  touch("touchstart",[50,80]);
  vi.advanceTimersByTime(400);
  touch("touchmove",[110,85]);
  const start=doc.addEventListener.mock.calls.find(([name])=>name==="touchstart")![1];
  start({target:{closest:(s:string)=>s==="#game-keys"}});
  expect(out.at(-1)?.k).toBe("drag");
  touch("touchend");
  expect(out.at(-1)?.k).toBe("up");
});
