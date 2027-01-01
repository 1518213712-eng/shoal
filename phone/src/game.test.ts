import { externalKeys } from "./external";
import { afterEach, expect, it, vi } from "vitest";
import { direction, gameKeys } from "./game";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("九格，包括四角、空心和方向键", () => {
  const grid = (arrow: boolean) => Array.from({length:9}, (_,i) => direction(i,arrow));
  expect(grid(false)).toEqual([
    ["KeyW","KeyA"],["KeyW"],["KeyW","KeyD"],
    ["KeyA"],[],["KeyD"],
    ["KeyS","KeyA"],["KeyS"],["KeyS","KeyD"],
  ]);
  expect(grid(true)).toEqual([
    ["ArrowUp","ArrowLeft"],["ArrowUp"],["ArrowUp","ArrowRight"],
    ["ArrowLeft"],[],["ArrowRight"],
    ["ArrowDown","ArrowLeft"],["ArrowDown"],["ArrowDown","ArrowRight"],
  ]);
});

const press = (code: string, down = true) => ({k:"press",code,down});

function setup() {
  vi.useFakeTimers();
  const win = Object.assign(new EventTarget(), { setInterval, clearInterval });
  vi.stubGlobal("window",win);
  function node() {
    return {
      dataset:{}, hidden:true, append:vi.fn(), setAttribute:vi.fn(), removeAttribute:vi.fn(),
      querySelector:()=>({}), contains:()=>true, setPointerCapture:vi.fn(),
      getBoundingClientRect:()=>({left:0,top:0,width:150,height:150}),
      onclick:vi.fn(), onpointercancel:vi.fn(), onpointerdown:vi.fn(), onpointerup:vi.fn(), onpointermove:vi.fn(),
    };
  }
  const nodes = new Map<string,ReturnType<typeof node>>();
  const by = (id:string) => {
    if (!nodes.has(id)) nodes.set(id,node());
    return nodes.get(id)!;
  };
  const doc = Object.assign(new EventTarget(), {hidden:true,getElementById:by,createElement:node});
  vi.stubGlobal("document",doc);
  const messages:unknown[]=[];
  const game=gameKeys(m=>messages.push(m),()=>true,()=>{});
  const area=by("game-keys"), toggle=by("btn-game"), change=by("game-layout");
  game.render(true,false,"zh");
  toggle.onclick();
  const point=(pointerId:number,clientX:number,clientY=25)=>({pointerId,clientX,clientY,target:by("game-pad"),preventDefault:vi.fn()});
  return {area,toggle,change,game,win,doc,messages,point};
}

it("旧电脑不显示，系统键盘临时收起游戏键",()=>{
  const {game,toggle,area}=setup();
  game.render(undefined,false,"zh");
  expect(toggle.hidden).toBe(true);
  expect(area.hidden).toBe(true);
  game.render(true,true,"zh");
  expect(area.hidden).toBe(true);
  game.render(true,false,"zh");
  expect(area.hidden).toBe(false);
});

it("滑过两角保持 W，两指重叠到最后才松开",()=>{
  const {area,point,messages}=setup();
  area.onpointerdown(point(1,25));
  area.onpointermove(point(1,125));
  area.onpointerdown(point(2,75));
  area.onpointerup(point(1,125));
  expect(messages).toEqual([press("KeyW"),press("KeyA"),press("KeyA",false),press("KeyD"),press("KeyD",false)]);
  area.onpointerup(point(2,75));
  expect(messages.at(-1)).toEqual(press("KeyW",false));
});

it("两指按下，每半秒逐键续期",()=>{
  const {area,point,messages}=setup();
  area.onpointerdown(point(1,75));
  area.onpointerdown(point(2,125,75));
  vi.advanceTimersByTime(499);
  const pair=[press("KeyW"),press("KeyD")];
  expect(messages).toEqual(pair);
  vi.advanceTimersByTime(501);
  expect(messages).toEqual([...pair,...pair,...pair]);
});

it.each(["pointercancel","blur","pagehide","orientationchange","visibilitychange","viewchange","close","switch","keyboard","disconnect","leave"])("%s 立即松开且停止续期",reason=>{
  const {area,point,messages,win,doc,game,toggle,change}=setup();
  area.onpointerdown(point(1,125));
  if(reason==="pointercancel")area.onpointercancel();
  else if(reason==="switch")change.onclick();
  else if(reason==="close")toggle.onclick();
  else if(reason==="keyboard")game.render(true,true,"en");
  else if(reason==="disconnect")game.render(undefined,false,"en");
  else if(reason==="leave")game.release();
  else (["visibilitychange","viewchange"].includes(reason)?doc:win).dispatchEvent(new Event(reason));
  expect(messages).toEqual([press("KeyW"),press("KeyD"),press("KeyW",false),press("KeyD",false)]);
  area.onpointermove(point(1,25));
  vi.advanceTimersByTime(1500);
  expect(messages).toHaveLength(4);
});

function event(code: string, down = true, metaKey = false, repeat = false) {
  return { code, type: down ? "keydown" : "keyup", metaKey, repeat,
    preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() } as unknown as KeyboardEvent;
}

for (const k of ["press", "raw"] as const) {
  function keys(platform = "MacIntel") {
    vi.stubGlobal("navigator", { platform, maxTouchPoints: 0 });
    const { game, messages } = setup();
    const handle = k === "press" ? game.keyboard : externalKeys(key => messages.push(key)).handle;
    return { messages, key: (...args: Parameters<typeof event>) => handle(event(...args)) };
  }
  const pair = (code: string) => [true,false].map(down => ({ k, code, down }));
  const [cmd, end] = pair("MetaLeft");

  it(k + " ⌘C 不等 C 松开，之后两秒不再发送", () => {
    const { key, messages } = keys();
    key("MetaLeft",true,true);
    key("KeyC",true,true);
    expect(messages).toEqual([cmd,...pair("KeyC")]);
    key("MetaLeft",false);
    vi.advanceTimersByTime(2000);
    expect(messages).toEqual([cmd,...pair("KeyC"),end]);
  });

  it(k + " ⌘⇧Z 保持 Shift，连续两次 ⌘V，迟到的松开不重复发", () => {
    const { key, messages } = keys();
    key("MetaLeft",true,true);
    key("ShiftLeft",true,true);
    key("KeyZ",true,true);
    key("ShiftLeft",false,true);
    key("KeyV",true,true);
    key("KeyV",true,true);
    key("MetaLeft",false);
    key("KeyV",false);
    const [shift,up] = pair("ShiftLeft");
    expect(messages).toEqual([cmd,shift,...pair("KeyZ"),up,...pair("KeyV"),...pair("KeyV"),end]);
  });

  it.each(["MacIntel","Win32","Linux x86_64"])(k + " %s 大写锁定每次切换只发一对", platform => {
    const { key, messages } = keys(platform);
    key("CapsLock");
    key("CapsLock",true,false,true);
    vi.advanceTimersByTime(1000);
    expect(messages).toEqual(pair("CapsLock"));
    key("CapsLock",false);
    if (platform !== "MacIntel") {
      expect(messages).toEqual(pair("CapsLock"));
      key("CapsLock");
      key("CapsLock",false);
    }
    expect(messages).toEqual([...pair("CapsLock"),...pair("CapsLock")]);
  });
}

it("松开 ⌘ 收回先按的字母，手指按住的 W 仍独立续期",()=>{
  const {area,point,messages,game}=setup();
  area.onpointerdown(point(1,75));
  game.keyboard(event("KeyW"));
  game.keyboard(event("KeyA"));
  game.keyboard(event("MetaRight",true,true));
  game.keyboard(event("KeyC",true,true));
  game.keyboard(event("MetaRight",false));
  expect(messages.splice(0)).toEqual([press("KeyW"),press("KeyA"),press("MetaRight"),
    press("KeyC"),press("KeyC",false),press("KeyA",false),press("MetaRight",false)]);
  vi.advanceTimersByTime(2000);
  expect(messages.splice(0)).toEqual(Array(4).fill(press("KeyW")));
  area.onpointerup(point(1,75));
  expect(messages).toEqual([press("KeyW",false)]);
});

it.each(["dark","locked"])("%s 时松开并阻断，恢复后旧触点和自动重复不能重新按下",state=>{
  const {area,point,messages,game}=setup();
  area.onpointerdown(point(1,75));
  game.keyboard(event("KeyD"));
  game.render(true,false,"zh",{dark:state==="dark",locked:state==="locked"});
  expect(messages.splice(0)).toEqual([press("KeyW"),press("KeyD"),press("KeyD",false),press("KeyW",false)]);
  area.onpointerdown(point(2,25));
  game.keyboard(event("KeyC"));
  vi.advanceTimersByTime(2000);
  game.render(true,false,"zh",{dark:false,locked:false});
  area.onpointermove(point(1,75));
  area.onpointermove(point(2,75));
  game.keyboard(event("KeyD",true,false,true));
  game.keyboard(event("KeyC",false));
  vi.advanceTimersByTime(2000);
  expect(messages).toEqual([]);
  area.onpointerdown(point(3,75));
  game.keyboard(event("KeyD"));
  expect(messages).toEqual([press("KeyW"),press("KeyD")]);
});
