import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Desk, DeskItem, DeskJob, DeskTalk } from "../../../product/desk";
import type { Note } from "../../../product/contract";
import { setLang, t as desktop } from "../../../product/i18n";
import { ui } from "../gen";

const NOW = new Date(2026, 11, 24, 18, 30).getTime(), DAY = 864e5;
let F: typeof import("./facts"), api: typeof import("./api"), base: typeof import("./base");
const desk = (more: Partial<Desk> = {}): Desk => ({
  mac: { name: "Studio", os: "macOS", app: "1" }, lang: "zh", night: false, talks: [], projects: [{ id: "p", name: "P", boss: "codex" }],
  members: [
    { id: "codex", name: "Codex", face: "openai", ready: true, models: [{ id: "m-v3", name: "Atlas Three", efforts: ["low", "high"] }] },
    { id: "claude", name: "Claude", face: "claude", ready: true, models: [{ id: "one", name: "One" }] },
  ], ...more,
});
beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  vi.stubGlobal("document", { getElementById: () => null, addEventListener() {}, documentElement: { style: { setProperty() {} } } });
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("location", { search: "" });
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  F = await import("./facts"); api = await import("./api"); base = await import("./base");
  api.replace(desk());
  base.language("zh");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const job = (more: Partial<DeskJob>): DeskJob => ({ id: "j", who: "codex", face: "openai", name: "Codex", title: "T", state: "work", ...more });
const talk = (more: Partial<DeskTalk> = {}): DeskTalk => ({ id: "t", project: "p", title: "T", face: "openai", boss: "Codex", who: "codex", perm: "ask", state: "work", since: NOW, jobs: [], ...more });
const item = (x: object) => ({ id: "i", at: NOW, ...x }) as DeskItem;

it("五种状态各归各的，只有真交回才算交回", () => {
  const list = [job({}), job({ state: "done" }), job({ state: "cut", why: "you" }), job({ state: "cut", why: "quota" }), job({ hold: { until: NOW + 36 * 36e5 } }), job({ state: "ask" }), job({ state: "future" as never })];
  expect(list.map(F.stand)).toEqual(["work", "back", "lost", "lost", "held", "ask", undefined]);
  expect(list.map(F.jobText)).toEqual(["在做", "已交回", "已手动停止", "额度已用尽", "等待额度恢复，预计 12 月 26 日 06:30", "待确认", ""]);
  // 等到几点、为什么断了都写在状态那一格，标题下面不再写一遍
  expect([list[2]!, list[4]!].map(j => F.jobNow({ ...j, now: "x" }))).toEqual(["", ""]);
  expect(F.tally(F.countJobs(list))).toBe("1 已交回 · 1 在做 · 1 等你确认 · 1 等额度 · 2 没做完");
  expect(F.jobText(job({ state: "cut" }))).toBe("未做完");
});
it("数都用电脑给的总数，没给才数手里这几件", () => {
  const count = { back: 2, work: 6, ask: 0, held: 1, lost: 3 }, s = talk({ count, jobs: [job({}), job({})], more: 10 });
  expect(F.countOf(s)).toBe(count);
  expect(F.running([s, talk({ state: "ask" }), talk({ state: "done", jobs: [job({ state: "done" })] })])).toBe(7);
  expect(F.countOf(talk({ jobs: [job({}), job({ state: "done" })] }))).toEqual({ back: 1, work: 1, ask: 0, held: 0, lost: 0 });
});
it("计时等你点头时不跳，老版电脑这时不写", () => {
  const from = NOW - 36e5;
  expect(F.since(talk({ from }))).toBe(from);
  expect(F.since(talk({ state: "ask", from }))).toBe(from);
  expect(F.since(talk({ state: "ask" }))).toBeUndefined();
  expect(F.since(talk({ since: from }))).toBe(from);
  expect(F.since(talk({ state: "done", since: from }))).toBeUndefined();
});
it("额度取剩得最少的那个窗口，不认识的窗口不算", () => {
  const of = (...left: [string, number][]) => F.quotaOf({ ...desk().members[0]!, wins: left.map(([name, left]) => ({ name, left })) as never });
  expect(of(["5h", 92], ["week", 0], ["month", 45])).toBe(0);
  expect(of(["5h", 92], ["future", 3])).toBe(92);
  expect(of()).toBeUndefined();
});
it("时间：今天只写几点，别的日子带几月几日", () => {
  expect(F.moment(NOW)).toBe("18:30");
  expect(F.moment(NOW - DAY)).toBe("12 月 23 日 18:30");
  expect([30000, 90000, 3784000].map(F.span)).toEqual(["30 秒", "1 分 30 秒", "1 小时 3 分"]);
  base.language("en");
  expect(F.moment(NOW + DAY)).toBe("12/25 18:30");
});
it.each([
  [{ k: "older", n: 37 }, "更早的 37 条没有读进来", "37 earlier entries were not loaded"],
  [{ k: "swap", from: "kimi", to: "codex", why: "quota" }, "Kimi 额度已用尽，已由 Codex 接替", "Kimi: Out of quota. Codex takes over"],
  [{ k: "lead", from: "codex", to: "codex", model: "m-v3", effort: "high" }, "总控调整为 Codex · Atlas Three，推理强度高", "Lead now runs Codex · Atlas Three, reasoning effort High"],
  [{ k: "lead", from: "claude", to: "gone", model: "x-1", effort: "future" }, "总控由 Claude 更换为 gone · x-1", "Lead changed from Claude to gone · x-1"],
  [{ k: "bring", notes: 2, files: 1, talk: "旧" }, "已载入共同记忆：2 条、1 个文件，承接「旧」的结论", "Loaded shared memory: 2 notes, 1 file, Continuing from conclusions of “旧”"],
  [{ k: "renew", used: 1 }, "上下文已满，已带上前文结论新开对话", "Context full. Started a new chat with prior conclusions"],
  [{ k: "compact" }, "上下文已自动压缩", "Context compacted automatically"],
  [{ k: "back" }, "应用曾中途退出，已自动继续", "The app closed midway. Work has resumed"],
  [{ k: "future" }, "", ""],
])("旁注 %o", (n, zh, en) => {
  expect(F.noteText(n as Note)).toBe(zh);
  base.language("en");
  expect(F.noteText(n as Note)).toBe(en);
});
it("这些话和桌面词典里的一样，中英都是", () => {
  const all = Object.keys(ui) as (keyof typeof ui)[], mine = all.slice(all.indexOf("{n} 没做完"), all.indexOf("{n} 个文件") + 1);
  expect(mine.length).toBeGreaterThan(40);
  setLang("en");
  const off = mine.filter(k => desktop(k) !== ui[k]);
  setLang("zh");
  expect(off).toEqual([]);
});
it("步骤、派活、看文件用的新词也和桌面一样", () => {
  const words = ["读取", "修改", "运行", "搜索", "查询", "思考", "调用", "读 {n} 个文件", "改 {n} 个文件", "运行 {n} 条命令", "搜索 {n} 次", "查网页 {n} 次", "调用 {n} 个工具", "{n} 步失败", "前面还有 {n} 步", "此步骤失败", "展开全文", "收起", "思考中", "不等了，改派给其他成员", "接着说…", "向 {name} 描述你的任务", "补充要求，或调整方向…"] as const;
  setLang("en");
  const off = words.filter(k => desktop(k) !== ui[k]);
  setLang("zh");
  expect(off).toEqual([]);
});
it("输入框的提示分三种，放不下才换短的", () => {
  const boss = { boss: "Claude" };
  expect(F.hintText(talk({ ...boss, id: "", state: "done" }))).toBe("向 Claude 描述你的任务");
  expect((["done", "cut", "hold"] as const).map(state => F.hintText(talk({ ...boss, state })))).toEqual(["接着说…", "接着说…", "接着说…"]);
  expect((["work", "ask"] as const).map(state => F.hintText(talk({ ...boss, state })))).toEqual(["补充要求，或调整方向…", "补充要求，或调整方向…"]);
  // 还没有能用的 AI 时没有名字可写
  expect(F.hintText(talk({ id: "", state: "done", boss: "" }))).toBe("说点什么");
  const width = (s: string) => s.length * 16;
  expect(F.fitting("补充要求，或调整方向…", width, 176)).toBe("补充要求，或调整方向…");
  expect(F.fitting("补充要求，或调整方向…", width, 175)).toBe("说点什么");
});
it("正在做的是这一回合最后一组步骤", () => {
  const list = [item({ id: "a", t: "steps", list: [], at: 5 }), item({ id: "b", t: "steps", list: [], at: 20 }), item({ id: "c", t: "say", text: "x", at: 30 })];
  expect([undefined, 0, 20, 21].map(from => F.activeSteps(list, from))).toEqual([undefined, "b", "b", undefined]);
});
it("只拨了开关的，只说开关", () => {
  const was = { k: "lead", from: "codex", to: "codex", model: "m-v3", effort: "high" } as const;
  expect(F.noteText({ ...was, fast: true }, was)).toBe("已开启快速模式");
  expect(F.noteText(was, { ...was, fast: true })).toBe("已改回标准速度");
  const items = [item({ id: "a", t: "note", note: was }), item({ id: "b", t: "say", text: "x" }), item({ id: "c", t: "note", note: { ...was, fast: true } })];
  expect(F.leadBefore(items, items[2]!)).toBe(was);
});
it("不认识的种类跳过，其余照常", () => {
  const items = [item({ t: "future" }), item({ t: "note", note: { k: "future" } }), item({ t: "steps", list: [{ verb: "future" }] }), item({ t: "steps", list: [{ verb: "future" }, { verb: "run", what: "x" }] }),
    item({ t: "end", ms: 500, jobs: 0, files: 0 }), item({ t: "end", ms: 61000, jobs: 0, files: 0 }), item({ t: "say", text: "" }), item({ t: "say", text: "ok" }), item({ t: "note", note: { k: "older", n: 3 } })];
  expect(F.shown(items)).toEqual([items[8], items[3], items[5], items[7]]);
  expect(F.stepsOf((items[3] as unknown as { list: never[] }).list)).toHaveLength(1);
  expect(["low", "xhigh", "ultra", "persistent", "max", "future", undefined].map(F.effortName)).toEqual(["低", "很高", "Ultra", "Persistent", "最高", "", ""]);
  expect(F.effortsOf(["low", "future" as never])).toEqual(["low"]);
  expect(F.whyText("future")).toBe("");
  expect(F.quotaOf({ ...desk().members[0]!, wins: [{ name: "5h", left: 92 }, { name: "week", left: 0 }, { name: "month", left: 45 }] })).toBe(0);
  expect(F.quotaOf({ ...desk().members[0]!, wins: [{ name: "future" as never, left: 1 }] })).toBeUndefined();
  expect(F.quotaOf(desk().members[0]!)).toBeUndefined();
});
it("停着的那次中断画在最底下，接着做过的留在原处", () => {
  const a = item({ id: "a", t: "cut", why: "you", text: "", done: true }), b = item({ id: "b", t: "cut", why: "net", text: "" });
  expect(F.pausedAt(talk({ state: "cut" }), [a, b])).toBe(b);
  expect(F.pausedAt(talk({ state: "cut" }), [b, a])).toBeUndefined();
  expect(F.pausedAt(talk(), [a, b])).toBeUndefined();
  expect(F.shown([a, b], b)).toEqual([a]);
});
it("发不了话的三种各说各的", () => {
  const fresh = talk({ id: "" }), say = (d: Partial<Desk>, s = fresh) => { api.replace(desk(d)); return F.blocks(s).map(x => x.title); };
  const off = (...states: ("login" | "missing" | "checking" | undefined)[]) => desk().members.map((m, i) => ({ ...m, ready: false, state: states[i] }));
  expect(say({})).toEqual([]);
  expect(say({ projects: [] })).toEqual(["先在电脑上建一个项目"]);
  expect(F.blocks(fresh)[0]!.hint).toBe("打开「Studio」上的群游，点左边栏「项目」旁的加号");
  expect(say({ members: off("missing", "missing") })).toEqual(["电脑上还没有能用的 AI"]);
  expect(say({ members: off("login", "missing") })).toEqual(["Codex 要在电脑上重新登录"]);
  // 老版电脑不说是哪一种；正在检查的那几秒不说「没有」
  expect(say({ members: off() })).toEqual(["电脑上还没有能用的 AI"]);
  expect(say({ members: off("checking") })).toEqual([]);
  // 已有的对话只看它自己的总控，老版电脑照旧让它发
  expect(say({ members: off("login") }, talk())).toEqual(["Codex 要在电脑上重新登录"]);
  expect(say({ members: off() }, talk())).toEqual([]);
});
it("旧版电脑不能当成记忆撤掉了", () => {
  expect(api.modern()).toBe(false);
  api.replace(desk({ projects: [{ id: "p", name: "P", boss: "codex", at: 1 }] }));
  expect(api.modern()).toBe(true);
});
it("手机传上去的文件只写原名，自己带短横线的名字不动", () => {
  expect(F.fileName("/x/pasted/ba3f89ad-a5b6-43be-b71d-785d3f772105-断线前挂上的.bin")).toBe("断线前挂上的.bin");
  expect(F.fileName("/x/2026-12-25-会议.md")).toBe("2026-12-25-会议.md");
});

it("额度按可用和最紧窗口排序，估算、用完和没有数据分开", async () => {
  const { quotaBoard, speech, percent, quotaValue, canRefresh } = await import("./quota");
  const d = desk(), m = d.members[0];
  expect(canRefresh(d)).toBe(false);
  expect(percent(F.quotaOf(m))).toBe("—");
  expect(speech(m)).not.toContain("0%");
  expect(percent(.01)).toBe("<0.1%");
  m.wins = [{ name:"5h",left:67,reset:NOW },{ name:"week",left:12,reset:NOW,guess:true }];
  expect(speech(m)).toContain("12%");
  expect(speech(m)).toContain("预计");
  const board = quotaBoard([{...m,ready:false,id:"off"},m,{...d.members[1],wins:[{name:"day",left:0,reset:NOW}]}]);
  expect(board.subs.map(x => x.id)).toEqual(["claude","codex","off"]);
  expect(board.summary).toContain("用完了");
  base.language("en");
  expect(quotaValue(0)).toBe("Used up");
  expect(speech(m)).toContain("12% left");
  expect(quotaBoard([{...m,kind:"api",money:{unit:"USD",left:0}}]).apis[0].money?.left).toBe(0);
});

it("额度按本地日期、半小时和语言缩写", async () => {
  const {quotaTime,stale,tokenCount} = await import("./quota");
  base.language("zh");
  const now = new Date(2026,11,30,23,59);
  expect([30,31,32,37,39].map(day => quotaTime(+new Date(2026,11,day,9),now))).toEqual(["09:00","明天 09:00","周五 09:00","1月6日","1月8日"]);
  expect(stale(1,1800000)).toBe(false);
  expect(stale(1,1800001)).toBe(true);
  expect([tokenCount(13000),tokenCount(240000000)]).toEqual(["1.3 万","2.4 亿"]);
  expect([tokenCount(13000,true),tokenCount(240000000,true)]).toEqual(["13K","240M"]);
});
it("搜索去掉围栏、表格和标题记号，长文保留命中", async () => {
  const {snippet} = await import("./search");
  const hit = snippet("## 标题\n| --- |\n```js\n" + "正文".repeat(80) + "**Codex**\n```","codex");
  expect(hit.plain).not.toMatch(/[|#*`-]|js/);
  expect(hit.match).toBe("Codex");
  expect(hit.before.length).toBeLessThan(8);
  expect(snippet("**标题**","标题").plain).toBe(snippet("标题","标题").plain);
});

it("额度按展示成员各发一次 id，跳过刷新中，单家失败不阻断，禁止连点", async () => {
  const {quotaBoard,QuotaRefresh} = await import("./quota");
  const [a,b] = desk().members;
  const {rows} = quotaBoard([a,{...b,kind:"api"},{...a,id:"busy",refreshing:true},{...b,id:"hidden",state:"missing"},a]);
  const refresh = new QuotaRefresh();
  const send = vi.fn(async ({id}: {id:string}) => { if (id === a.id) throw Error(); });
  const first = refresh.run(rows,send);
  expect(refresh.busy(rows)).toBe(true);
  await refresh.run(rows,send);
  await first;
  expect(send.mock.calls).toEqual([[{id:a.id}],[{id:b.id}]]);
  expect(refresh.failed).toBe(false);
  expect(refresh.busy(rows)).toBe(false);
  expect(refresh.busy([{...a,refreshing:true},b])).toBe(true);
  refresh.sync(rows);
  expect(refresh.busy([{...a,refreshing:true},b])).toBe(false);
  await refresh.run(rows,async () => { throw Error(); });
  expect(refresh.failed).toBe(true);
  const empty = new QuotaRefresh();
  await empty.run([{...a,refreshing:true}],send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(empty.failed).toBe(false);
});
