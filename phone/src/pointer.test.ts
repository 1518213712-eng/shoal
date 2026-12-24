import { afterEach, expect, it, vi } from "vitest";
import { PointerLayer, PointerSession } from "./pointer";

afterEach(() => vi.unstubAllGlobals());

it("重挂时只有一个透传手势的图层，按热点比例画箭头、文字和手形", () => {
  const node = {style:{}, setAttribute:vi.fn(), append:vi.fn(), replaceChildren:vi.fn(), remove:vi.fn()};
  const make = vi.fn(() => node);
  vi.stubGlobal("document", {createElementNS:make});
  const a = {append:vi.fn()}, b = {append:vi.fn()};
  const layer = new PointerLayer().attach(a as unknown as HTMLElement);
  layer.attach(b as unknown as HTMLElement);
  expect(make).toHaveBeenCalledTimes(1);
  for (const shape of ["arrow","hand","text"] as const) layer.show({x:.25,y:.5},shape);
  expect(node.replaceChildren).toHaveBeenCalledTimes(3);
  expect(node.style).toMatchObject({left:"25%",top:"50%",pointerEvents:"none",display:"block"});
  layer.hide();
  expect(node.style).toMatchObject({display:"none"});
  layer.detach();
  expect(node.remove).toHaveBeenCalled();
});

it("小偏差逐帧收敛，点击冻结所见位置，大偏差立即对齐，拒收旧序号和旧屏", () => {
  let next = () => {};
  vi.stubGlobal("requestAnimationFrame", (f:()=>void) => { next=f; return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => { next=()=>{}; });
  const session = new PointerSession();
  session.begin("2",1,true);
  session.encode({k:"move", dx:.1,dy:0});
  const ack = {epoch:1,seq:1,x:.61,y:.5,shape:"hand" as const};
  session.report({...ack,seq:0,x:1});
  expect(session.at.x).toBe(.6);
  session.report(ack);
  next();
  expect(session.at.x).toBeCloseTo(.602,5);
  const click = session.encode({k:"click",b:"left"});
  next();
  expect(click).toMatchObject({x:session.at.x,seq:2,snap:false});
  session.report({...ack,seq:2,x:.2});
  expect(session.at.x).toBe(.2);
  session.begin("1",2,false);
  session.report({...ack,seq:0});
  expect(session.at.x).toBe(.5);
});

it("新协议跨通道按下、拖到屏幕外、松手，吸附只用于触屏并能关", () => {
  const p = new PointerSession();
  p.begin("1",1,true);
  expect(p.encode({k:"down",b:"left"})).toMatchObject({seq:1,x:.5,y:.5});
  expect(p.encode({k:"move",dx:1,dy:-1})).toMatchObject({k:"drag",x:1,y:0,seq:2,after:1});
  expect(p.encode({k:"up",b:"left"})).toMatchObject({x:1,y:0,seq:3});
  p.direct = true;
  expect(p.encode({k:"click",b:"left"})).toMatchObject({snap:true});
  p.snap = false;
  expect(p.encode({k:"click",b:"left"})).toMatchObject({snap:false});
  p.begin("",0,false);
  expect(p.encode({k:"click",b:"left"})).toEqual({k:"click",b:"left"});
});

it("页面反向滚动时，松手后的惯性也反向",()=>{
  const p=new PointerSession();
  p.begin("1",1,true);
  const e={k:"scroll",dx:0,dy:-.1,originalX:0,originalY:.1,phase:"begin"} as const;
  p.encode(e);
  expect(p.encode({k:"scroll",dx:0,dy:0,phase:"end",vx:0,vy:2})).toMatchObject({phase:"end",vy:-2});
});
