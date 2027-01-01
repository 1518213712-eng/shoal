import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { Remote } from "./remote";
import { input, rawCodes } from "./validate";

it("KeyboardEvent.code 表与 Swift 虚拟键码一一对应", () => {
  const source = readFileSync("native/input/Raw.swift", "utf8");
  const table = source.split("let rawCodes:")[1].split("\n]")[0];
  const pairs = [...table.matchAll(/"(\w+)":\s*(\d+)/g)].map(m => [m[1], Number(m[2])]);
  expect(pairs.length).toBeGreaterThan(110);
  expect(Object.fromEntries(pairs)).toEqual(rawCodes);
  for (const code of Object.keys(rawCodes)) {
    for (const state of [{ down: true }, { down: false }, { down: true, again: true }]) {
      expect(input({ k: "raw", code, ...state })).toBe(true);
    }
  }
});

it("拒绝未知键、非布尔、抬起时重复和夹带字段", () => {
  for (const bad of [{ code: "constructor" }, { code: "__proto__" }, { code: "A" }, { code: 0 }, { code: "KeyA " },
    { down: 1 }, { down: undefined }, { down: "false" }, { again: false }, { again: 1 }, { again: undefined },
    { down: false, again: true }, { mods: [] }, { seq: 1 }, { extra: true }]) {
    expect(input({ k: "raw", code: "KeyA", down: true, ...bad })).toBe(false);
  }
});

function receiver() {
  const writes: {k:string;down?:boolean;s?:string}[] = [], send = vi.fn();
  const r = Object.assign(Object.create(Remote.prototype), {
    conn:{send}, s:{stage:"live",perms:{input:true},phone:{link:"direct"}}, pressed:new Set(), pressUntil:new Map(), keysEnabled:true, eyes:true,
    helper:{}, epoch:1, now:()=>1000, delivered:new WeakMap(), times:[], touch:vi.fn(),
    write:(e:typeof writes[number])=>writes.push(e)
  });
  return {r,writes,send};
}

it("短断先收到抬键，等按下后按序执行且只确认一次进度", () => {
  const {r,writes,send} = receiver();
  const raw = (down:boolean)=>({k:"raw",code:"ShiftLeft",down});
  r.action(raw(false),2,1);
  r.action(raw(true),1,1);
  r.action(raw(true),1,1);
  expect(writes.map(e=>e.down)).toEqual([true,false]);
  expect(send).toHaveBeenCalledWith({t:"applied",epoch:1,id:2});
  expect(r.pressed.size).toBe(0);
});

it("旧轮次的文字键盘和点击均拒绝", () => {
  const {r,writes} = receiver();
  r.epoch = 2;
  for (const [i,e] of [{k:"text",s:"a"},{k:"raw",code:"ShiftLeft",down:true},{k:"click",b:"left"}].entries()) r.action(e,i+1,1);
  expect(writes).toEqual([]);
});

it("缺号只等三百毫秒，先松开再继续，迟到的丢掉", () => {
  vi.useFakeTimers();
  try {
    const {r,writes} = receiver();
    r.action({k:"raw",code:"ShiftLeft",down:true},1,1);
    r.action({k:"text",s:"b"},3,1);
    vi.advanceTimersByTime(299);
    expect(writes).toHaveLength(1);
    vi.advanceTimersByTime(1);
    r.action({k:"text",s:"a"},2,1);
    expect(writes.map(e=>e.k)).toEqual(["raw","release","text"]);
    expect(r.pressed.size).toBe(0);
  } finally { vi.useRealTimers(); }
});

it("首次重拨后迟到应答不打断定时重试", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("document",{getElementById:()=>null});
  vi.stubGlobal("window",{setTimeout});
  vi.stubGlobal("location",{search:""});
  try {
    const { CaptureHost: Host } = await import("../../../shell/capture/capture");
    const h = Object.assign(Object.create(Host.prototype), {
      answered:false,tries:0,sessionSeq:1,relayActive:true,pendingIce:[],
      activeStream:{getVideoTracks:()=>[{}]},pcAt:performance.now(),
      closePeer:vi.fn(),setupPeer:()=>{h.pc={connectionState:"connecting",setRemoteDescription:vi.fn()};}
    });
    await h.redial();
    expect(h.seekTimer).toBeDefined();
    await h.handleRtc({type:"answer",sdp:"fake"});
    expect(h.seekTimer).toBeDefined();
  } finally { vi.useRealTimers(); vi.unstubAllGlobals(); }
});

const press = (code: string, down = true) => ({ k: "press" as const, code, down });

it("按住与文字、鼠标共用顺序，未知键位不阻塞确认", () => {
  const {r,writes,send} = receiver();
  const sequence = [press("KeyW"), {k:"text",s:"A"}, press("constructor"), {k:"click",b:"left"},
    press("KeyW"), press("KeyW",false)];
  for (const i of [5,2,1,3,0,4]) {
    expect(input(sequence[i])).toBe(true);
    r.action(sequence[i],i+1,1);
  }
  expect(writes).toEqual(sequence.filter((_,i)=>i!==2));
  expect(send).toHaveBeenLastCalledWith({t:"applied",epoch:1,id:6});
  for (const bad of [{down:1},{code:13},{again:true},{mods:[]},{seq:1}]) {
    expect(input({...press("KeyW"),...bad})).toBe(false);
  }
});

it("未允许、只读、暂停、无辅助功能权限都不能按，限流时仍可松手", () => {
  const {r,writes} = receiver();
  for (const disable of [()=>r.s.stage="ready",()=>r.eyes=false,()=>r.s.phone.idle=true,()=>r.s.perms.input=false]) {
    disable();
    for (const e of [press("ShiftLeft"),{k:"text",s:"W"},{k:"click",b:"left"}]) r.action(e);
    Object.assign(r,{eyes:true,s:{stage:"live",phone:{},perms:{input:true}}});
  }
  expect(writes).toEqual([]);
  r.action(press("KeyW"));
  r.times = Array(400).fill(1000);
  r.action(press("KeyW",false));
  expect(writes).toEqual([press("KeyW"),press("KeyW",false)]);
});

it("熄屏全松后续期不点亮，松手再按或过期才点亮", () => {
  const {r} = receiver();
  let now = 1000;
  r.now = () => now;
  r.light = vi.fn();
  r.action(press("KeyW"));
  r.mac = {dark:true};
  r.release();
  for (let i=0;i<5;i++) {
    now += 500;
    r.action(press("KeyW"));
  }
  expect(r.light).not.toHaveBeenCalled();
  r.action(press("KeyW",false));
  r.action(press("KeyW"));
  r.action(press("KeyW"));
  expect(r.light).toHaveBeenCalledTimes(1);
  now += 1500;
  r.action(press("KeyW"));
  expect(r.light).toHaveBeenCalledTimes(2);
});
