import { expect, it, vi } from "vitest";
import { members, TABLE, trayApis, trayMembers } from "./data";

vi.mock("./live", () => ({
  call: vi.fn().mockResolvedValue({}),
  A: { lanes: [], settings: {}, members: [
    { id: "api-a", kind: "api", base: "stitch", name: "Google Stitch", models: [], state: "ready", tool: true },
    { id: "api-b", kind: "api", base: "deepseek", models: [{id:"m"}, {id:"m2"}], state: "ready" },
    { id: "api-c", kind: "api", base: "other", tool: true },
  ] },
  rev: { members: 1 },
}));

it("Stitch 只进分工表的 API 备选池，不进总控和单独对话的候选", () => {
  expect(trayMembers()).toEqual(["api-a", "api-b"]);
  expect(trayApis().map(m => m.id)).toEqual(["api-a", "api-b"]);
  expect(members()).toEqual(["api-b"]);
});

vi.mock("./state", () => ({ S: { table: true, side: true } }));
vi.mock("./water-scroll", () => ({ listenScroll() {}, viewport() {} }));
vi.mock("./ascii-sharks/renderer", () => ({ AsciiRenderer: class { looks = new Map(); setFontFamily() {} } }));
vi.mock("./bits", () => ({ esc: String, logo: () => "", toggle: () => "" }));

it("画布上的 Stitch 拖入车道后，提交不带模型的成员", async () => {
  const events: Record<string, (e: object) => void> = {};
  const canvas = {
    querySelectorAll: () => [], style: {}, clientWidth: 1400, clientHeight: 900, setPointerCapture() {},
    addEventListener: (k: string, cb: (e: object) => void) => { events[k] = cb; },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  };
  vi.stubGlobal("document", { hidden: false, hasFocus: () => true, addEventListener() {}, querySelector: (q: string) => (q === "#tbar-spread" ? null : canvas), documentElement: { style: { setProperty() {} } } });
  vi.stubGlobal("MutationObserver",class { observe() {} });
  vi.stubGlobal("ResizeObserver",class { observe() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal("addEventListener", vi.fn());
  vi.useFakeTimers();
  try {
    const water = await import("./water"), { drawTable } = await import("./table"), { call } = await import("./live");
    TABLE.push({ id: "art", name: "设计", hint: "", how: "auto", team: [], spare: [] });
    water.layout();
    const { slots, grid, geo } = water;
    const host = { classList: { toggle() {} }, querySelector: () => ({ querySelector: () => ({}) }), parentElement: { style: { setProperty() {} } } } as unknown as HTMLElement;
    drawTable(host);
    expect(host.innerHTML).toContain("Google Stitch</b><small>出图</small>");
    const spot = slots.find(s => s.id === "api-a" && s.zone === "tray")!;
    events.pointerdown({ clientX: spot.x, clientY: spot.y });
    const to = { clientX: grid.team + 10, clientY: geo.TOP + 40 };
    events.pointermove(to);
    events.pointerup({ ...to, type: "pointerup" });
    expect(TABLE[0].team).toEqual([{ who: "api-a", model: "" }]);
    await vi.advanceTimersByTimeAsync(400);
    expect(call).toHaveBeenCalledWith("lanes.set", { lanes: [expect.objectContaining({ team: [{ who: "api-a", model: "" }] })] });

    // 堆叠清单已经显示厂商图标，窄版画布不应再保留对应鲨鱼。回到临界宽度后槽位和鲨鱼都恢复。
    expect(TABLE).toHaveLength(1);
    expect(TABLE[0]!.team).toEqual([{ who: "api-a", model: "" }]);
    canvas.clientWidth = 1279;
    water.layout(true);
    expect(water.slots).toEqual([]);
    expect(water.pool.sharks).toEqual([]);
    canvas.clientWidth = 1280;
    water.layout(true);
    const restored = water.slots.find(s => s.id === "api-a" && s.zone === "team");
    expect(restored).toBeDefined();
    const shark = water.pool.get(`${restored!.id}|${restored!.model}#art`);
    expect(shark).toBeDefined();
    expect(shark!.nodes[0]).toBeCloseTo(restored!.x);
    expect(shark!.nodes[1]).toBeCloseTo(restored!.y);

    // 拖到一半被系统打断：成员留在原处，也不往后台存。
    const saved = vi.mocked(call).mock.calls.length;
    events.pointerdown({ clientX: restored!.x, clientY: restored!.y });
    events.pointermove({ clientX: restored!.x + 300, clientY: 880 });
    events.pointercancel({ clientX: restored!.x + 300, clientY: 880, type: "pointercancel" });
    expect(TABLE[0]!.team).toEqual([{ who: "api-a", model: "" }]);
    await vi.advanceTimersByTimeAsync(400);
    expect(vi.mocked(call).mock.calls.length).toBe(saved);

    // 换到别的类时，手动设过的强度和速度都要跟着走，明确指定的标准速度也算。
    TABLE.length = 0;
    TABLE.push({ id: "a", name: "甲", hint: "", how: "auto", team: [{ who: "api-b", model: "m", effort: "high", fast: false }], spare: [] }, { id: "b", name: "乙", hint: "", how: "auto", team: [], spare: [] });
    water.move({ lane: "a", zone: "team", id: "api-b", model: "m" }, { lane: TABLE[1]!, zone: "spare" }, 0);
    expect(TABLE[0]!.team).toEqual([]);
    expect(TABLE[1]!.spare).toEqual([{ who: "api-b", model: "m", effort: "high", fast: false }]);
    const a = TABLE[0]!, b = TABLE[1]!, drag = { lane:"a", zone:"team" as const, id:"api-b", model:"m" };
    a.team = [b.spare.pop()!, {who:"api-a",model:""}];
    const original = structuredClone(a.team);
    b.team = [{who:"x",model:""}, {who:"y",model:""}, {who:"z",model:""}];
    water.move(drag, {lane:b,zone:"team"}, 0);
    expect.soft(a.team).toEqual(original);
    b.team = [{who:"api-b",model:"m"}];
    water.move(drag, {lane:b,zone:"team"}, 1);
    expect(b.team).toEqual([{who:"api-b",model:"m"},{...original[0],model:"m2"}]);
  } finally {
    TABLE.length = 0;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

/** 使用实际分工表的画布事件，模拟捕获后鼠标在窗口边缘放开。 */
it.each(["慢拖", "快拖", "边缘", "Esc", "连拖", "跨类", "进备选", "出备选", "移除", "备选池", "失去捕获", "窄窗", "画布同步"])("成员落点：%s", async kind => {
  vi.resetModules();
  const win = new EventTarget(), canvas = new EventTarget();
  let captured = false;
  const bounds = () => ({ left: 0, top: 0 });
  const classes = { toggle() {}, add() {}, remove() {}, contains: () => false };
  Object.assign(canvas, { closest: () => null, style: {}, clientWidth: 1440, clientHeight: 940, classList: classes,
    getBoundingClientRect: bounds, querySelectorAll: () => [], setPointerCapture() { captured = true; },
    hasPointerCapture: () => captured, releasePointerCapture() { captured = false; } });
  const doc = { hidden: false, hasFocus: () => true, addEventListener() {}, querySelector: () => canvas,
    querySelectorAll: () => [], body: { classList: classes }, documentElement: { style: { setProperty() {} } } };
  for (const [key,v] of Object.entries({ window:win, document:doc, PointerEvent:Event, addEventListener:win.addEventListener.bind(win),
    MutationObserver:class { observe() {} }, ResizeObserver:class { observe() {} }, matchMedia:()=>({matches:false,addEventListener(){}}) })) vi.stubGlobal(key,v);
  vi.useFakeTimers();
  try {
    const { TABLE } = await import("./data"), water = await import("./water"), { initTable } = await import("./table");
    const { call } = await import("./live");
    vi.mocked(call).mockClear();
    const a = {who:"api-b",model:"m",fast:false}, b = {who:"api-a",model:""};
    for (const id of ["a","b","c","d","e","f"]) TABLE.push({id,name:id,hint:"",how:"auto",team:[a,b],spare:[]});
    const row = TABLE[0]!;
    if(kind==="出备选") row.spare.push(row.team.shift()!);
    if(kind==="备选池") row.team.pop();
    const painted: string[][] = [];
    vi.spyOn(water, "stepWater").mockImplementation(() => {});
    vi.spyOn(water, "render").mockImplementation(() => {
      painted.push(water.slots.filter(s => s.lane === "a" && s.zone === "team").map(s => s.id));
    });
    initTable(vi.fn(), vi.fn());
    water.layout();
    const {grid:g,geo} = water;
    const fire = (type:string,x:number,y:number) => {
      const e = Object.assign(new Event(type,{cancelable:true}),{clientX:x,clientY:y,button:0,isPrimary:true,pointerId:7,key:"Escape"});
      if (type !== "pointerdown") win.dispatchEvent(e);
      if (!e.defaultPrevented && type !== "keydown") canvas.dispatchEvent(e);
    };
    const run = (back=false) => {
      const s=water.slots.find(x=>kind==="备选池"?x.zone==="tray"&&x.id===b.who:x.lane==="a"&&x.id===a.who)!;
      const x=kind==="进备选"?g.spare+10:kind==="边缘"?g.team+g.col+1:g.team+g.col*(back ? .5 : 1.5)+(back?9:-9);
      const y=kind==="移除"?g.tray+28:geo.TOP+g.h*(kind==="跨类"?1.4:.4);
      fire("pointerdown",s.x,s.y);
      if(!["快拖","跨类","进备选","出备选","移除","备选池"].includes(kind)) fire("pointermove",x,y);
      if(kind==="慢拖") water.layout();
      if(kind==="Esc") fire("keydown",x,y);
      if(kind==="失去捕获") fire("lostpointercapture",x,y);
      fire("pointerup",x,y);
    };
    if (kind === "窄窗") {
      const items = [0,1].map(i => ({
        classList: classes, getBoundingClientRect: () => ({left:i*120,right:i*120+110,top:0,bottom:44,width:110}),
      }));
      const zone = {dataset:{drop:"a/team"},querySelectorAll:()=>items};
      Object.assign(doc, {elementFromPoint:()=>({closest:()=>zone})});
      Object.assign(classes, {contains:(name:string)=>name==="stack" || name==="slot"});
      const el = Object.assign(items[0]!, {closest:(q:string)=>q.includes(".slot") ? items[0] : null,
        querySelector:()=>({dataset:{lane:"a",zone:"team",who:a.who,m:a.model}})});
      vi.stubGlobal("cancelAnimationFrame", vi.fn());
      const down = Object.assign(new Event("pointerdown"), {pointerId:7,button:0,isPrimary:true,clientX:20,clientY:20});
      Object.defineProperty(down,"target",{value:el});
      canvas.dispatchEvent(down);
      fire("pointerup",125,20);
    } else run();
    if (kind === "画布同步") expect(painted).toEqual([["api-a","api-b"]]);
    if(kind==="连拖"){expect(row.team).toEqual([b,a]);run(true)}
    await vi.advanceTimersByTimeAsync(300);
    if(["Esc","失去捕获"].includes(kind)){expect(row.team).toEqual([a,b]);expect(call).not.toHaveBeenCalled();return}
    if(kind==="跨类")expect(TABLE[1]!.team[1]).toEqual({...a,model:"m2"});
    if(kind==="进备选")expect(row.spare).toEqual([a]);
    if(kind==="出备选")expect(row.spare).toEqual([]);
    expect(row.team).toEqual(["移除","进备选","跨类"].includes(kind)?[b]:["连拖","备选池"].includes(kind)?[a,b]:[b,a]);
    expect(call).toHaveBeenLastCalledWith("lanes.set",{lanes:TABLE});
    const shown=water.slots.filter(s=>s.lane==="a"&&s.zone==="team").map(s=>s.id);
    expect(shown).toEqual(row.team.map(x=>x.who));
  } finally { vi.useRealTimers();vi.unstubAllGlobals() }
});
