import { expect, it, vi } from "vitest";
import { lanesIn, saveLanes, TABLE } from "./data";
import { A, call } from "./live";
import { menu, tableMenus } from "./table";
import type { Opt } from "./pick";

vi.mock("./live", () => ({
  call: vi.fn().mockResolvedValue({}),
  A: {
    lanes: [],
    settings: {},
    members: [
      {
        id: "codex",
        kind: "sub",
        name: "GPT",
        state: "ready",
        models: [
          { id: "gpt-a", name: "GPT A", efforts: ["low", "high"], fast: "fast" },
          { id: "gpt-b", name: "GPT B", efforts: ["low", "high"], fast: "fast" },
        ],
      },
    ],
  },
  rev: { members: 1 },
}));
vi.mock("./state", () => ({
  S: { table: true, side: true },
  project: () => ({ id: "p" }),
  chief: () => "codex",
  EFFORT: String,
}));
vi.mock("./water-scroll", () => ({ listenScroll() {}, viewport() {} }));
vi.mock("./ascii-sharks/renderer", () => ({
  AsciiRenderer: class {
    setFontFamily() {}
  },
}));
vi.mock("./bits", () => ({ esc: String, logo: () => "", toggle: () => "", ic: () => "" }));
vi.mock("./water", () => ({ add() {}, grid() {}, geo: { W: 740 }, layout() {}, listenTable() {}, slots: [] }));

const lane = (model: string, fast?: boolean) => ({
  id: "review",
  name: "审查",
  hint: "挑错",
  how: "auto",
  team: [{ who: "codex", model, ...(fast === undefined ? {} : { fast }) }],
  spare: [],
});
const el = (model: string) =>
  ({ dataset: { lane: "review", zone: "team", who: "codex", m: model } }) as unknown as HTMLElement;

it("后台没推新的分工表：每秒重摆时不换掉手里这一份", () => {
  (A as { lanes: unknown[] }).lanes = [lane("gpt-a")];
  lanesIn();
  const first = TABLE[0];
  lanesIn();
  lanesIn();
  expect(TABLE[0]).toBe(first);
  (A as { lanes: unknown[] }).lanes = [lane("gpt-a")];
  lanesIn();
  expect(TABLE[0]).not.toBe(first);
});
it("换模型的菜单开着时分工表换成了新一份：点下去照样换上、存回后台", async () => {
  vi.useFakeTimers();
  (A as { lanes: unknown[] }).lanes = [lane("gpt-a")];
  lanesIn();
  let list: Opt[] = tableMenus.slotm!(el("gpt-a"));
  menu.open = (_, l) => {
    list = l;
  };
  list.find((o) => o.label === "模型")!.do();
  (A as { lanes: unknown[] }).lanes = [lane("gpt-a")];
  lanesIn();
  list.find((o) => o.label === "GPT B")!.do();
  expect(TABLE[0]!.team[0]!.model).toBe("gpt-b");
  await vi.advanceTimersByTimeAsync(400);
  expect(vi.mocked(call)).toHaveBeenCalledWith(
    "lanes.set",
    expect.objectContaining({ lanes: [expect.objectContaining({ team: [{ who: "codex", model: "gpt-b" }] })] }),
  );
  vi.useRealTimers();
});
it("分工表保存并重新接收时保留快速模式", async () => {
  vi.useFakeTimers();
  (A as { lanes: unknown[] }).lanes = [lane("gpt-a", true)];
  lanesIn();
  saveLanes();
  await vi.advanceTimersByTimeAsync(400);
  expect(vi.mocked(call)).toHaveBeenCalledWith(
    "lanes.set",
    expect.objectContaining({ lanes: [expect.objectContaining({ team: [{ who: "codex", model: "gpt-a", fast: true }] })] }),
  );
  (A as { lanes: unknown[] }).lanes = [lane("gpt-a", true)];
  lanesIn();
  expect(TABLE[0]!.team[0]!.fast).toBe(true);
  vi.useRealTimers();
});
it("添加成员：选厂商、选模型、选推理强度，三步走完才放进去；用过的模型点不了", async () => {
  vi.useFakeTimers();
  (A as { lanes: unknown[] }).lanes = [lane("gpt-a")];
  lanesIn();
  let list: Opt[] = tableMenus.add!(el(""));
  menu.open = (_, l) => {
    list = l;
  };
  const tap = (label: string) => list.find((o) => o.label === label)!.do();
  tap("GPT");
  expect(list.find((o) => o.label === "GPT A")!.disabled).toBe(true);
  tap("GPT B");
  expect(TABLE[0]!.team).toHaveLength(1);
  tap("返回");
  tap("GPT B");
  tap("high");
  expect(TABLE[0]!.team[1]).toEqual({ who: "codex", model: "gpt-b", effort: "high" });
  await vi.advanceTimersByTimeAsync(400);
  vi.useRealTimers();
});

const destination = vi.fn<() => ReturnType<typeof import("./act").target>>(() => ({ kind: "new" }));
vi.mock("./act", () => ({ target: () => destination() }));

it("未设和不支持的档位都由总控决定，同时标明分工来源", async () => {
  const { planHtml, planMenu, startPlan } = await import("./plan");
  const entry = lane("gpt-a");
  A.lanes = [{ ...entry, how: "auto" }];
  lanesIn();
  const initial = startPlan();
  const html = planHtml(initial, "");
  expect(html).toContain('aria-valuenow="0" aria-valuetext="由总控决定"');
  expect(html).not.toContain('class="y"');
  expect(html).toContain("来自分工表");
  const slot = initial.lanes[0]!.team[0]!;
  slot.effort = "max";
  expect(planHtml(initial, "")).toContain('aria-valuenow="0" aria-valuetext="由总控决定"');
  const menu = planMenu(initial.lanes[0]!, 0, vi.fn(), vi.fn());
  expect(menu[0]!.label).toBe("返回");
  const option = menu.find((o) => o.label === "由总控决定")!;
  expect(option.on).toBe(true);
  option.do();
  expect(slot).not.toHaveProperty("effort");
  TABLE[0]!.team[0]!.effort = "high";
  expect(planHtml(startPlan(), "")).toContain("来自分工表");
  slot.effort = "low";
  expect(planHtml(initial, "")).toContain("本段调整");
});

it("清除单项或全部强度后能跨后台刷新撤销，不碰速度", async () => {
  const { clearEfforts } = await import("./table");
  vi.useFakeTimers();
  const data = {
    ...lane("gpt-a", false),
    how: "auto" as const,
    spare: [{ who: "codex", model: "gpt-b", effort: "low" as const }],
  };
  A.lanes = [data];
  lanesIn();
  TABLE[0]!.team[0]!.effort = "high";
  const one = clearEfforts(el("gpt-a"))!;
  expect(TABLE[0]!.team[0]).toEqual({ who: "codex", model: "gpt-a", fast: false });
  expect(TABLE[0]!.spare[0]!.effort).toBe("low");
  one();
  const undo = clearEfforts()!;
  expect(TABLE[0]!.spare[0]).not.toHaveProperty("effort");
  A.lanes = [{ ...data, spare: [{ who: "codex", model: "gpt-b" }] }];
  await vi.advanceTimersByTimeAsync(400);
  undo();
  expect(TABLE[0]!.team[0]).toMatchObject({ effort: "high", fast: false });
  expect(TABLE[0]!.spare[0]!.effort).toBe("low");
  await vi.advanceTimersByTimeAsync(400);
  vi.useRealTimers();
});

it("速度在沿用、快速、标准之间切换，回到沿用时删除字段", async () => {
  const { planHtml, startPlan, cycleSpeed } = await import("./plan");
  const m = A.members[0]!;
  const before = m.harness;
  try {
    m.harness = "codex";
    A.lanes = [{ ...lane("gpt-a"), how: "auto" }];
    lanesIn();
    const p = startPlan(),
      s = p.lanes[0]!.team[0]!;
    for (const [speed, pressed] of [
      [undefined, "mixed"],
      [true, "true"],
      [false, "false"],
    ] as const) {
      expect(s.fast).toBe(speed);
      expect(planHtml(p, "")).toContain(`aria-pressed="${pressed}"`);
      cycleSpeed(s);
    }
    expect(s).not.toHaveProperty("fast");
    expect(planHtml(p, "")).toContain('data-act="resetPlan" disabled');
  } finally {
    m.harness = before;
  }
});

it("强度改回原值时，字段顺序变化不会被当成已调整", async () => {
  const { planHtml, startPlan } = await import("./plan");
  TABLE[0]!.team = [{ who: "codex", model: "gpt-a", effort: "high", fast: false }];
  const p = startPlan(),
    s = p.lanes[0]!.team[0]!;
  delete s.effort;
  expect(planHtml(p, "")).not.toContain('data-act="resetPlan" disabled');
  s.effort = "high";
  expect(planHtml(p, "")).toContain('data-act="resetPlan" disabled');
});

it("分工表的首选和备选都显示可点的强度，清空后移除全部重置按钮，没变化不重写", async () => {
  const { drawTable } = await import("./table");
  vi.stubGlobal("document", { querySelector: () => null });
  let html = "",
    writes = 0;
  const host = {
    classList: { toggle() {} },
    querySelector: () => null,
    firstChild: {},
    set innerHTML(value: string) {
      writes++;
      html = value;
    },
  } as unknown as HTMLElement;
  try {
    TABLE[0]!.team = [{ who: "codex", model: "gpt-a", effort: "persistent" }];
    TABLE[0]!.spare = [{ who: "codex", model: "gpt-b", effort: "low" }];
    drawTable(host);
    expect(html).not.toContain(">persistent</button>");
    expect(html.match(/data-act="clearEffort"/g)).toHaveLength(1);
    expect(html).toContain("全部改回由总控决定");
    drawTable(host);
    expect(writes).toBe(1);
    delete TABLE[0]!.team[0]!.effort;
    delete TABLE[0]!.spare[0]!.effort;
    drawTable(host);
    expect(html).not.toContain("全部改回由总控决定");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("保存分工失败且后台没有新推送时，保留选择供重试", async () => {
  vi.useFakeTimers();
  try {
    A.lanes = [{ ...lane("gpt-a"), how: "auto", team: [{ who: "codex", model: "gpt-a", effort: "low" }] }];
    lanesIn();
    vi.mocked(call).mockRejectedValueOnce(new Error("offline"));
    delete TABLE[0]!.team[0]!.effort;
    TABLE[0]!.team[0]!.fast = true;
    saveLanes();
    await vi.advanceTimersByTimeAsync(400);
    A.lanes = structuredClone(A.lanes);
    lanesIn();
    expect(TABLE[0]!.team[0]).toEqual({ who: "codex", model: "gpt-a", fast:true });
    saveLanes();
    await vi.advanceTimersByTimeAsync(400);
    expect(vi.mocked(call).mock.lastCall?.[0]).toBe("lanes.set");
  } finally {
    vi.useRealTimers();
  }
});

vi.mock("./parts/loop", () => ({ go() {} }));
vi.mock("./parts/panels", () => ({ openPop: vi.fn() }));

it("单项任务换到支持快速的新模型时保留明确指定的标准速度", async () => {
  const { taskSettingsMenu } = await import("./parts/workers");
  const { openPop } = await import("./parts/panels");
  const member = A.members[0]!,
    before = member.harness;
  try {
    member.harness = "codex";
    const anchor = {} as HTMLElement;
    const opts = taskSettingsMenu(
      anchor,
      { id: "talk" } as import("./data").Talk,
      {
        id: "job",
        who: "codex",
        model: "gpt-a",
        job: { worker: { fast: false } },
      } as import("./data").Sub,
    );
    opts.find((x) => x.label === "模型")!.do();
    const models = vi.mocked(openPop).mock.calls.at(-1)![1];
    models.find((x) => x.label === "GPT B")!.do();
    expect(vi.mocked(call)).toHaveBeenLastCalledWith("talk.plan", {
      talk: "talk",
      jobs: [{ job: "job", model: "gpt-b", effort: null }],
    });
  } finally {
    member.harness = before;
  }
});

it("分工表和新对话显示同一个 Persistent，全部改回由总控决定清掉两档", async () => {
  const { planHtml, startPlan } = await import("./plan");
  const { clearEfforts } = await import("./table");
  const member = A.members[0]!, before = member.harness, model = member.models[0]!, old = model.efforts;
  vi.useFakeTimers();
  try {
    member.harness = "codex";
    model.efforts = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"];
    const saved = { who:"codex", model:"gpt-a", effort:"persistent", fast:false };
    (A as { lanes: unknown[] }).lanes = [
      { ...lane("gpt-a"), team:[saved] },
      { ...lane("gpt-a"), id:"build", spare:[{ ...saved, effort:"ultra" }], team:[] },
    ];
    lanesIn();
    expect(TABLE[0]!.team[0]).toEqual(saved);
    const row = tableMenus.slotm!(el("gpt-a")).find(o => o.label === "推理强度")!;
    expect(row.hint).toBe("persistent");
    const html = planHtml(startPlan(), "");
    expect(html).toContain('aria-valuenow="7" aria-valuetext="persistent"');
    expect(html).toContain('data-persistent="true"');
    clearEfforts();
    await vi.advanceTimersByTimeAsync(400);
    const sent = vi.mocked(call).mock.calls.at(-1)![1] as { lanes: typeof TABLE };
    expect(sent.lanes[0]!.team[0]).toEqual({who:"codex", model:"gpt-a", fast:false});
    expect(sent.lanes[1]!.spare[0]).not.toHaveProperty("effort");
    expect(planHtml(startPlan(), "")).toContain('aria-valuenow="0" aria-valuetext="由总控决定"');
  } finally {
    member.harness = before;
    model.efforts = old;
    vi.useRealTimers();
  }
});

it("不支持的 Codex 专属档在菜单中置灰并说明原因", async () => {
  const { workerSlotMenu } = await import("./parts/workers");
  const member = A.members[0]!, before = member.harness;
  try {
    member.harness = "codex";
    const opts = workerSlotMenu({ who: "codex", model: "gpt-a" }, vi.fn(), vi.fn());
    for (const label of ["ultra", "persistent"])
      expect(opts.find(o => o.label === label)).toMatchObject({ disabled: true, hint: expect.stringContaining("不支持") });
  } finally {
    member.harness = before;
  }
});

it("连改两格和快速点回由总控决定，等待慢一拍的保存后再提交最新整表", async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(call).mockClear();
    let done!: () => void;
    vi.mocked(call).mockImplementationOnce(() => new Promise(resolve => { done = () => resolve({}); }));
    A.lanes = [{ ...lane("gpt-a"), how:"auto", team:[{who:"codex", model:"gpt-a"}, {who:"codex", model:"gpt-b"}] }];
    lanesIn();
    let opts: Opt[] = [];
    menu.open = (_, list) => { opts = list; };
    const set = (model: string, effort: string) => {
      tableMenus.slotm!(el(model)).find(o => o.label === "推理强度")!.do();
      opts.find(o => o.label === effort)!.do();
    };
    set("gpt-a", "high");
    await vi.advanceTimersByTimeAsync(400);
    set("gpt-b", "low");
    set("gpt-a", "low");
    set("gpt-a", "由总控决定");
    await vi.advanceTimersByTimeAsync(400);
    expect(call).toHaveBeenCalledTimes(1);
    done();
    await vi.advanceTimersByTimeAsync(1);
    expect(call).toHaveBeenCalledTimes(2);
    expect(vi.mocked(call).mock.lastCall?.[1]).toMatchObject({lanes:[{team:[
      {who:"codex",model:"gpt-a"}, {who:"codex",model:"gpt-b",effort:"low"},
    ]}]});
    expect(TABLE[0]!.team[0]).not.toHaveProperty("effort");
  } finally {
    vi.useRealTimers();
  }
});

it("分工状态和切换说明在英文界面可读", async () => {
  const { setLang, t } = await import("../../product/i18n");
  try {
    setLang("en");
    for (const key of ["已切换到单独", "已切换到分工", "切到单独后不再派新活，已派的照常交回，切到分工从下一轮开始。", "本段调整"])
      expect(t(key)).toMatch(/^[A-Za-z][^一-鿿]+$/);
  } finally {
    setLang("zh");
  }
});

it("发布回归 添加成员菜单把空模型当成第一项", () => {
  A.lanes = [{ ...lane("gpt-a"), how:"auto" }];
  lanesIn();
  TABLE[0]!.team[0]!.model = "";
  let list = tableMenus.add!(el(""));
  menu.open = (_, l) => { list = l; };
  list.find(o => o.label === "GPT")!.do();
  expect(list.find(o => o.label === "GPT A")!.disabled).toBe(true);
  expect(list.find(o => o.label === "GPT B")!.disabled).toBe(false);
});

it("分工回弹：连续松手不等前次返回，重开和失败重试保留最后一档，不写默认", async () => {
  const { applyPlan, startPlan, planHtml } = await import("./plan");
  A.lanes = [{ ...lane("gpt-a"), how:"auto" }];
  lanesIn();
  destination.mockReturnValue({ kind:"same", of:{ id:"one", boss:"codex" } as import("./data").Talk });
  const api = vi.mocked(call);
  api.mockClear();
  let finish!: () => void;
  api.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({}); })).mockRejectedValueOnce(new Error("offline"));
  try {
    const p = startPlan();
    expect(planHtml(p,"")).not.toContain('data-act="applyPlan"');
    p.lanes[0]!.team[0]!.effort = "low";
    const first = applyPlan(p,false);
    await Promise.resolve();
    p.lanes[0]!.team[0]!.effort = "high";
    const next = applyPlan(p,false);
    expect(startPlan().lanes[0]!.team[0]!.effort).toBe("high");
    finish();
    await Promise.all([first,next]);
    const retry = startPlan();
    expect(retry.lanes[0]!.team[0]!.effort).toBe("high");
    expect(planHtml(retry,"")).toContain('data-act="retryPlan" data-talk="one">重试');
    await applyPlan(retry,false);
    expect(api.mock.calls.map(([name]) => name)).toEqual(["talk.plan","talk.plan","talk.plan"]);
    expect(api.mock.calls.map(([,arg]) => (arg as {lanes:typeof TABLE}).lanes[0]!.team[0]!.effort)).toEqual(["low","high","high"]);
    expect(TABLE[0]!.team[0]).not.toHaveProperty("effort");
  } finally { destination.mockReturnValue({kind:"new"}); }
});
it("分工回弹：同一成员的两种模型可调整顺序，不串强度", async () => {
  const { planMenu } = await import("./plan");
  const l = { ...lane("gpt-a"), how:"auto" as const, team:[{who:"codex",model:"gpt-a",effort:"low" as const},{who:"codex",model:"gpt-b",effort:"high" as const}] };
  planMenu(l,1,vi.fn(),vi.fn()).find(o=>o.label==="上移")!.do();
  expect(l.team.map(x=>[x.model,x.effort])).toEqual([["gpt-b","high"],["gpt-a","low"]]);
});

it("分工来源：总览、按钮和每格区分未调、默认变化、调过、恢复及老记录", async () => {
  const { adjustedLanes } = await import("./data");
  const { planButton, planHtml, startPlan } = await import("./plan");
  A.lanes = [{ ...lane("gpt-a"), how: "auto" }];
  lanesIn();
  const initial = structuredClone(TABLE);
  function check(lanes: typeof TABLE, stock: true | undefined, badge: boolean) {
    destination.mockReturnValue({ kind: "same", of: { id: "source", boss: "codex", lanes, raw: { stock, lanes } } as import("./data").Talk });
    expect(adjustedLanes(lanes, stock)).toBe(badge);
    expect(planButton().title.includes("分工已调整")).toBe(badge);
    const panel = planHtml(startPlan(), "");
    expect(panel.includes("本段调整")).toBe(badge);
    return panel;
  }
  try {
    check(initial, true, false);
    TABLE[0]!.team[0]!.effort = "high";
    expect(check(initial, true, false)).not.toContain('data-act="resetPlan" disabled');
    const mine = structuredClone(initial);
    mine[0]!.team[0]!.effort = "low";
    check(mine, undefined, true);
    check(TABLE, true, false);
    check(initial, undefined, true);
    check(TABLE, undefined, false);
  } finally { destination.mockReturnValue({ kind: "new" }); }
});

it.each([true,false])("拖强度时 Esc 只撤销当前手势，放手不保存，分工格=%s", async plan => {
  const win=new EventTarget(), pop=new EventTarget(), s=new EventTarget();
  let k="0";
  Object.assign(s,{ownerDocument:{defaultView:win},dataset:{names:"低|高|最高",...(plan?{planLane:"0",planIndex:"0"}:{})},
    style:{getPropertyValue:()=>k,setProperty:(_:string,x:string)=>{k=x}},
    setPointerCapture(){},hasPointerCapture:()=>true,releasePointerCapture(){},focus(){},
    querySelectorAll:()=>[],setAttribute(){},classList:{add(){},remove(){}},
    getBoundingClientRect:()=>({left:0,width:232})});
  Object.assign(pop,{closest:(q:string)=>q===".effort"?s:null});
  const dispatchEvent=vi.fn();
  vi.stubGlobal("window",win);
  vi.stubGlobal("document",{querySelector:(q:string)=>q==="#pop"?pop:null,dispatchEvent});
  vi.stubGlobal("getComputedStyle",()=>({getPropertyValue:()=>"16"}));
  vi.stubGlobal("CustomEvent",Event);
  try{
    const {initPop}=await import("./pop");
    initPop();
    const e=(type:string,x:number)=>Object.assign(new Event(type,{cancelable:true}),{key:"Escape",pointerId:3,button:0,isPrimary:true,clientX:x});
    pop.dispatchEvent(e("pointerdown",16));
    win.dispatchEvent(e("pointermove",216));s.dispatchEvent(e("pointermove",216));
    expect(k).toBe("2");
    win.dispatchEvent(e("keydown",0));
    win.dispatchEvent(e("pointerup",216));s.dispatchEvent(e("pointerup",216));
    expect(k).toBe("0");expect(dispatchEvent).not.toHaveBeenCalled();
  }finally{vi.unstubAllGlobals()}
});
