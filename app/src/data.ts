import { missingResult } from "./flow/metrics";
// 界面看的样子。后台存的是时间戳和记录，这里换算成画面要的：谁、什么颜色、在时间轴的哪儿、还剩多少。
import { askJobs } from "../../product/asks";
import { keysOf, nth } from "../../product/names";
import { savedWorkerEffort, codexOnly, total, type WorkerSlot, type Effort, type Item, type Job, type WorkerLane as RawLane, type Lead, type Member, type Memo as RawMemo, type Project as RawProject, type Talk as RawTalk, type Why, type Win } from "../../product/contract";
import { lang, t } from "../../product/i18n";
import type { SharkKind } from "./ascii-sharks/world";
import { writePlan, writingPlan } from "./parts/plan-writes";
import { A, call, rev } from "./live";
import claude from "../icons/claude.png";
import openai from "../icons/openai.png";
import antigravity from "../icons/antigravity.png";
import gemini from "../icons/gemini.png";
import opencode from "../icons/opencode.png";
import kimi from "../icons/kimi.png";
import qwen from "../icons/qwen.png";
import xai from "../icons/xai.svg";
import minimax from "../icons/minimax.svg";
import workbuddy from "../icons/workbuddy.svg";
import zcode from "../icons/zcode.svg";
import zhipu from "../icons/zhipu.png";
import doubao from "../icons/doubao.png";
import deepseek from "../icons/deepseek.png";
import openrouter from "../icons/openrouter.png";
import siliconflow from "../icons/siliconflow.png";
import relayIcon from "../public/icons/api.svg";

// ---------- 谁是谁 ----------

export interface Ai { id: string; color: string; name: string; icon: string; kind: SharkKind; fishName: string; model: string; vendor: string }
type Look = Omit<Ai, "model" | "id">;
const LOOKS: Record<string, Look> = {
  claude: { color: "#e07a55", name: "Claude", icon: claude, kind: "greathammer", fishName: "大锤头鲨", vendor: "Anthropic" },
  codex: { color: "#12ab86", name: "Codex", icon: openai, kind: "mako", fishName: "灰鲭鲨", vendor: "OpenAI" },
  antigravity: { color: "#4186f5", name: "Antigravity", icon: antigravity, kind: "thresher", fishName: "长尾鲨", vendor: "Google" },
  gemini: { color: "#4186f5", name: "Gemini", icon: gemini, kind: "thresher", fishName: "长尾鲨", vendor: "Google" },
  stitch: { color: "#4186f5", name: "Stitch", icon: gemini, kind: "thresher", fishName: "长尾鲨", vendor: "Google" },
  opencode: { color: "#b5ab94", name: "OpenCode", icon: opencode, kind: "tiger", fishName: "虎鲨", vendor: "OpenCode" },
  grok: { color: "#dfe2ea", name: "Grok", icon: xai, kind: "classic", fishName: "大白鲨", vendor: "xAI" },
  kimi: { color: "#27b2ff", name: "Kimi", icon: kimi, kind: "zebra", fishName: "豹纹鲨", vendor: "月之暗面" },
  qwen: { color: "#7466ff", name: "千问", icon: qwen, kind: "whale", fishName: "鲸鲨", vendor: "阿里云" },
  minimax: { color: "#f0416f", name: "MiniMax", icon: minimax, kind: "nurse", fishName: "护士鲨", vendor: "MiniMax" },
  workbuddy: { color: "#6be0b0", name: "WorkBuddy", icon: workbuddy, kind: "hammerhead", fishName: "锤头鲨", vendor: "腾讯" },
  zcode: { color: "#c3c9d6", name: "ZCode", icon: zcode, kind: "zebra", fishName: "豹纹鲨", vendor: "智谱" },
  zhipu: { color: "#3f6bff", name: "智谱", icon: zhipu, kind: "classic", fishName: "大白鲨", vendor: "智谱" },
  doubao: { color: "#36c5d8", name: "豆包", icon: doubao, kind: "nurse", fishName: "护士鲨", vendor: "字节跳动" },
  deepseek: { color: "#5a78ff", name: "DeepSeek", icon: deepseek, kind: "whale", fishName: "鲸鲨", vendor: "DeepSeek" },
  openrouter: { color: "#9aa4ff", name: "OpenRouter", icon: openrouter, kind: "thresher", fishName: "长尾鲨", vendor: "OpenRouter" },
  siliconflow: { color: "#a66bff", name: "硅基流动", icon: siliconflow, kind: "mako", fishName: "灰鲭鲨", vendor: "硅基流动" },
  custom: { color: "#8fa3b8", name: "API", icon: relayIcon, kind: "zebra", fishName: "豹纹鲨", vendor: "API" },
};
/** 自带这几家订阅的顺序（名字是九家时起的）。 */
const NINE = ["claude", "codex", "gemini", "grok", "opencode", "kimi", "qwen", "minimax", "workbuddy", "zcode"];
/** 厂商表里的 id 和图标对不上的几家。 */
const VENDOR: Record<string, string> = { anthropic: "claude", openai: "codex", xai: "grok", moonshot: "kimi" };
const faceOf = (id: string) => { const k = VENDOR[id] ?? id; return LOOKS[k] ? k : "custom"; };
export const vendorLook = (id: string) => ({ id: faceOf(id), icon: LOOKS[faceOf(id)]!.icon });

/**
 * 界面里认一条鲨鱼用的名字：成员，或者「成员~模型」——总控把活派给自家人时用的是另一个模型、另一个对话，得是另一条鲨鱼；
 * 末尾的 ^2 是同一位同时开着的第二个对话：一条鲨鱼没法同时在两处游。
 */
const parse = (id: string) => { const [a] = id.split("^"), [who, model] = a!.split("~"); return { who: who!, model }; };
export const whoOf = (id: string) => parse(id).who;
export const member = (id: string): Member | undefined => A.members.find((m) => m.id === whoOf(id));
export const baseOf = (id: string): string => faceOf(member(id)?.base ?? whoOf(id));
/** 池子里按「哪一位」认鲨鱼，用的是成员 id：订阅 Gemini 现在外观叫 antigravity，成员 id 仍是 gemini。 */
export const poolOf = (id: string): string => { const b = baseOf(id); return b === "antigravity" ? "gemini" : b; };
let made = -1; const seen = new Map<string, Ai>();
export function ai(id: string): Ai {
  if (made !== rev.members) { seen.clear(); made = rev.members; }
  let a = seen.get(id);
  if (!a) {
    const { who, model } = parse(id), m = member(id), l = LOOKS[baseOf(id)]!;
    a = { ...l, id, name: m?.name ?? t(l.name), model: nameOfModel(who, model ?? m?.agent?.model ?? m?.models[0]?.id ?? ""), vendor: m?.kind === "agent" ? t("自建（基于 {name}）", { name: ai(m.agent!.of).name }) : m?.kind === "api" ? `API · ${m.plan ?? t(l.vendor)}` : t(l.vendor), fishName: t(l.fishName) };
    seen.set(id, a);
  }
  return a;
}
const real = (m: Member): Member => (m.kind === "agent" ? A.members.find((x) => x.id === m.agent!.of) ?? m : m);
export const modelsOf = (id: string): string[] => { const m = member(id); return m ? (m.kind === "agent" ? [m.agent!.model] : m.models.map((x) => x.id)) : []; };
export const nameOfModel = (who: string, id: string): string => { const m = A.members.find((x) => x.id === who); return (m && real(m).models.find((x) => x.id === id)?.name) || id || t("默认模型"); };
export const effortsOf = (who: string, model: string) => {
  const m = member(who), list = m && real(m).models.find((x) => x.id === model)?.efforts;
  return m?.kind === "sub" && m.harness === "codex" ? list : list?.filter(x => !codexOnly(x));
};
export const workerBase = (who: string) => {
  const m = member(who);
  return m?.agent ? member(m.agent.of) : m;
};
export const workerLevels = (who: string, model: string): Effort[] => {
  const base = workerBase(who);
  return base ? effortsOf(base.id, model) ?? [] : [];
};
export const slotLevel = (s: Slot) => savedWorkerEffort(workerBase(s.who), s.model || modelsOf(s.who)[0] || "", s.effort);
/** 子 agent 在界面上怎么叫：一律叫它那一家的名字（自建 agent 叫它自己的名字）；同一位同时开着第二个对话，后面带序号。用的哪个模型另外写，不拿模型名当名字。 */
export const whoName = (key: string) => ai(whoOf(key)).name + nth(key);
/** 归到哪一家：自建 agent 算它底下那一家的，API 各算各的。 */
export const provOf = (id: string): string => { const m = member(id); return m?.kind === "agent" ? m.agent!.of : whoOf(id); };
/** 这个模型的推理强度调不调得了。调不了的不显示强度：后台记的那一档只是个默认值，没真用上。 */
export const hasEffort = (who: string, model: string) => (effortsOf(who, model)?.length ?? 0) > 1;
/** 连着的订阅，池子里一家一条。 */
export const here = () => NINE.filter((id) => { const m = member(id); return m?.kind === "sub" && !m.tool && !A.settings.hidden?.includes(id) && m.state !== "missing" && m.state !== "login" && m.state !== "off"; });
export const LEADS = ["claude", "codex", "gemini", "grok"];
/** 群游自己能不能起它干活。ZCode 的命令行没有逐步批准，只能排进分工表、由外面的会话去派，单独对话里不列。 */
export const canRun = (id: string) => member(id)?.harness !== "zcode";
export const subs = () => A.members.filter((m) => m.kind === "sub" && !A.settings.hidden?.includes(m.id));
export const apis = () => A.members.filter((m) => m.kind === "api");
export const agents = () => A.members.filter((m) => m.kind === "agent");
/** 总控和单独对话仍然只能选能跑命令行的成员。 */
export const members = () => [...here(), ...apis().filter((m) => !m.tool).map((m) => m.id), ...agents().filter((m) => m.agent!.call).map((m) => m.id)];

export const trayApis = () => apis().filter((m) => !m.tool || m.base === "stitch");
export const trayMembers = () => [...here(), ...trayApis().map(m => m.id), ...agents().filter(m => m.agent!.call).map(m => m.id)];

// ---------- 额度 ----------

const tight = (m: Member): Win | undefined => m.wins?.slice().sort((a, b) => a.left - b.left)[0];
export const tightest = tight;
const refused = (m: Member) => (real(m).spent ?? 0) > Date.now();
/** 官方给的剩余（0–100），几个窗口里取最紧的那个。被官方拒过又没给数字的算 0；不知道、没有上限的是 null。 */
export function left(id: string): number | null {
  const m = member(id); if (!m) return null;
  const r = real(m); if (r.money) return r.money.left !== undefined && r.money.left <= 0 ? 0 : null;
  return tight(r)?.left ?? (refused(m) ? 0 : null);
}
/** 见底：剩不到 5%，或者刚被官方以额度为由拒过。和后台用同一条线，见底就不派。 */
export const dry = (id: string) => { const m = member(id); return !!m && (refused(m) || (left(id) ?? 100) < 5); };
/** 见底了为什么不派。数字各页都照官方的写，不到 0 就不说「已用尽」。 */
export const dryWhy = (id: string, win = "") => {
  const n = left(id) ?? 0;
  return n <= 0 ? t("已用尽") : n >= 5 ? t("官方刚以额度为由拒绝过") : win ? t("{win}剩不到 5%，先不派活", { win }) : t("剩不到 5%，先不派活");
};
/** 百分数各页同一种写法：整数写整数，不然留一位，免得同一份额度这页 41%、那页 41.3%。 */
export const percent = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, ""));
/** 这会儿派不了：没登录、连不上，或者见底了。 */
export const down = (id: string) => { const m = member(id); return !m || real(m).state !== "ready" || dry(id); };
export const jobChoice = (id: string) => A.asks.some(a => a.kind === "choice" && askJobs(a).includes(id));
export const recoveryText = (at: string) => /后$/.test(at) ? t("{at}恢复", { at }) : t("{at} 恢复", { at });
export const resetOf = (id: string) => { const m = member(id); if (!m) return ""; const r = real(m), at = (r.spent ?? 0) > Date.now() ? r.spent : tight(r)?.reset; return at ? until(at) : ""; };
/** 为什么派不了，一句短的。 */
export const whyDown = (id: string) => {
  const m = member(id); if (!m) return t("已移除"); const r = real(m);
  if (r.state === "login") return t("未登录"); if (r.state === "missing") return t("未安装"); if (r.state === "off") return r.why ?? t("无法连接"); if (r.state === "checking") return t("正在检查");
  const at = resetOf(id); return dry(id) ? (at ? recoveryText(at) : dryWhy(id)) : "";
};
export const WIN = (w: Win) => ({ "2h": t("2 小时"), "5h": t("5 小时"), day: t("今天"), week: t("本周"), month: t("本月") })[w.name];
export const leftText = (id: string) => { const m = member(id), n = left(id); if (m && real(m).money?.left !== undefined) return money(real(m).money!); return n === null ? "" : `${percent(n)}%`; };
const SIGN: Record<string, string> = { USD: "$", CNY: "¥", RMB: "¥", EUR: "€", GBP: "£" };
/** 各家给的单位有的是符号，有的是三个字母的代码：认得的换成符号，不认得的和数字隔开一格。 */
export const money = (m: { left?: number; unit: string }) => {
  if (m.left === undefined) return "—";
  const code = m.unit.toUpperCase(), unit = SIGN[code] ?? (/^[A-Z]+$/.test(code) ? `${code} ` : m.unit);
  return `${m.left < 0 ? "-" : ""}${unit}${Math.abs(m.left).toFixed(2)}`;
};

// ---------- 时间 ----------

const p2 = (n: number) => String(n).padStart(2, "0");
const DAY = 864e5, zero = (at: number) => { const d = new Date(at); d.setHours(0, 0, 0, 0); return d.getTime(); };
const daysAgo = (at: number) => Math.round((zero(Date.now()) - zero(at)) / DAY);
export const date = (at: number) => { const d = new Date(at); return t("{m} 月 {d} 日", { m: d.getMonth() + 1, d: d.getDate() }); };
export const hm = (at: number) => { const d = new Date(at); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const WEEK = () => [t("周日"), t("周一"), t("周二"), t("周三"), t("周四"), t("周五"), t("周六")];
export const day = (at: number) => { const n = daysAgo(at); return n <= 0 ? t("今天") : n === 1 ? t("昨天") : n < 7 ? WEEK()[new Date(at).getDay()]! : date(at); };
export const ago = (at: number) => { const m = Math.floor((Date.now() - at) / 60000); return m < 1 ? t("刚刚") : m < 60 ? t("{n} 分钟前", { n: m }) : daysAgo(at) <= 0 ? t("{n} 小时前", { n: Math.floor(m / 60) }) : day(at); };
/** 时间轴上的时刻：不是今天的带上日子。 */
export const moment = (at: number) => (daysAgo(at) <= 0 ? hm(at) : `${day(at)} ${hm(at)}`);
export const until = (at: number) => { const m = Math.max(1, Math.round((at - Date.now()) / 60000)); return m < 60 ? t("{n} 分钟后", { n: m }) : m < 360 ? m % 60 === 0 ? t("{h} 小时后", { h: m / 60 }) : t("{h} 小时 {m} 分后", { h: Math.floor(m / 60), m: m % 60 }) : daysAgo(at) === 0 ? hm(at) : daysAgo(at) === -1 ? t("明天 {at}", { at: hm(at) }) : daysAgo(at) > -7 ? `${WEEK()[new Date(at).getDay()]} ${hm(at)}` : date(at); };
/** 秒表的样子：在做的和做完的写法一样，一列里对得齐、比得出长短。 */
export const tick = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)), two = (n: number) => String(n).padStart(2, "0"); return `${s < 3600 ? "" : `${Math.floor(s / 3600)}:`}${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`; };
export const span = (ms: number) => { const s = Math.round(ms / 1000); return s < 60 ? t("{n} 秒", { n: s }) : s < 3600 ? s % 60 === 0 ? t("{m} 分钟", { m: s / 60 }) : t("{m} 分 {s} 秒", { m: Math.floor(s / 60), s: s % 60 }) : Math.floor(s / 60) % 60 === 0 ? t("{h} 小时", { h: Math.floor(s / 3600) }) : t("{h} 小时 {m} 分", { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) }); };

// ---------- 分工表 ----------

/** 分工表里的一格：谁、用哪个模型、几档推理强度（不写就是总控每次按难度定）。同一家可以排在好几类里，各用各的模型。 */
export type Slot = WorkerSlot & { model: string };
export interface Lane extends Omit<RawLane, "team" | "spare"> { team: Slot[]; spare: Slot[] }
export const MOST = 3;
export const TABLE: Lane[] = [];
// 来回拖动后字段的写入顺序可能不同，只比会派给谁和怎么派。
export const selection = (s: Slot) => [s.who, s.model, s.effort, s.fast];
const signature = (lanes: Lane[]) =>
  JSON.stringify(lanes.map(({ id, how, team, spare }) => [id, how, team.map(selection), spare.map(selection)]));
export const sameLanes = (a: Lane[], b: Lane[]) => a === b || signature(a) === signature(b);
export const adjustedLanes = (lanes?: Lane[], stock?: boolean) => !!lanes && !stock && !sameLanes(lanes, TABLE);

const fill = (s: WorkerSlot): Slot => {
  const model = s.model || modelsOf(s.who)[0] || "";
  const effort = savedWorkerEffort(workerBase(s.who), model, s.effort);
  return { who: s.who, model, ...(effort ? { effort } : {}), ...(typeof s.fast === "boolean" ? { fast: s.fast } : {}) };
};
/** 后台来的一份分工，换成画面用的：类名翻成当前语言，每一格补上模型。 */
const dress = (l: RawLane): Lane => ({ ...l, name: t(l.name), hint: t(l.hint), team: l.team.map(fill), spare: l.spare.map(fill) });
export const slot = (who: string, model?: string): Slot => fill({ who, ...(model ? { model } : {}) });

/** 名字在屏幕上是翻过的，存回去要还成原文。 */
const plain = (l: Lane) => { const o = A.lanes.find((x) => x.id === l.id); return o ? { name: o.name, hint: o.hint } : {}; };
/** 后台推来新的分工表。自己刚改、还没存完的时候不接，免得手里的活跳回去。 */
// 只在后台真推来一份新的、或换了语言时才重建：有对话在跑时界面每秒重摆一次，
// 每次都换掉的话，弹出的菜单、拖到一半的格子拿着的就是旧的那份，点了改不到（2026-12-19 用户撞到的「换模型点了没反应」）
let lanesWere: unknown, lanesLang = "";
export function lanesIn() {
  if (writingPlan() || (A.lanes === lanesWere && lang() === lanesLang)) return;
  lanesWere = A.lanes; lanesLang = lang();
  TABLE.splice(0, TABLE.length, ...A.lanes.map(dress));
}
/** 存回后台时的样子：名字在屏幕上是翻过的，要还成原文。给「这段对话自己的分工」用。 */
export const rawLanes = (l: Lane[]) => l.map((x) => ({ ...x, ...plain(x), team: x.team.map((s) => ({ ...s })), spare: x.spare.map((s) => ({ ...s })) }));
let fail = (_: string) => {};
export const onFail = (f: typeof fail) => { fail = f; };
export function errorText(e: unknown) {
  const m = e instanceof Error ? e.message : String(e);
  return m === "offline" ? t("未连接后台服务，请稍后重试") : m === "请求超时" ? t("请求超时") : m;
}
export const say = (e: unknown) => fail(errorText(e));
export function saveLanes() {
  const lanes = rawLanes(TABLE);
  void writePlan("", async () => {
    await call("lanes.set", { lanes });
    // HTTP 回执可能先于推送，别从上一次的快照重建。
    lanesWere = A.lanes;
  });
}
/** 这会儿真要派，会派给谁：用不了的跳过，由备选按顺序补上。 */
export function sends(l: Lane): Slot[] {
  const ok = l.team.filter((s) => !down(s.who)), back = l.spare.filter((s) => !down(s.who));
  return l.how === "all" ? [...ok, ...back.slice(0, l.team.length - ok.length)] : ok.length ? ok : back.slice(0, 1);
}

// ---------- 项目 → 总控 → 主对话（和它的追问）→ 子 agent 的对话 ----------

export type State = "wait" | "work" | "done";
/** 总控派出去的一件活。a、b 是它在这段对话里从哪儿派出、到哪儿交回（0–1）。ses 是用那个 agent 的第几个对话。 */
export interface Sub { id: string; who: string; title: string; state: State; result: string; steps: number; a: number; b: number; ses: number; sid: string; ctx: number; full: boolean; model: string; effort: Effort; fast?: boolean; cut?: Why; job: Job }
/**
 * 恢复旧记录时，极少数版本可能把同一个 job 行写进数组两次。job id 是派活时生成的唯一键，
 * 因此只折叠完全相同的 id，保留原始 Talk 供恢复和审计使用，也不会合并用户故意重复派出的两件活。
 */
export const uniqueJobs = (jobs: Job[]): Job[] => {
  const seen = new Set<string>();
  return jobs.filter((job) => !seen.has(job.id) && (seen.add(job.id), true));
};
/** 人介入的时刻：开口、补一句，谁停下来问，或者断在这里。sub：是哪件活问的（总控自己问的没有）。 */
export interface Mark { at: number; ms: number; kind: "say" | "ask" | "cut"; who: string; text: string; reply?: string; why?: Why; sub?: string }
export const whyText = (w: Why): string => ({ you: t("已手动停止"), lead: t("由总控停止"), quota: t("额度已用尽"), net: t("网络中断"), quit: t("应用已退出"), login: t("需要重新登录"), error: t("发生错误"), plan: t("当前套餐不支持") })[w];
export interface Talk {
  id: string; project: string; title: string; boss: string; mode: "split" | "solo"; model: string; effort: RawTalk["effort"]; fast?: boolean; ultracode?: boolean; perm: RawTalk["perm"];
  /** 总控先后用过的模型和推理强度（至少一条，第一条是开头的）。总控是谁一段对话里不换，一直是 boss；model、effort 是下一轮要用的。 */
  leads: Lead[];
  /** 这段对话自己的分工；没有就是照分工表。 */
  lanes?: Lane[];
  from?: { id: string; at: number }; gone?: "archived" | "deleted";
  state: State; when: string; at: number; touched: number; mins: number; ctx: number;
  subs: Sub[]; marks: Mark[]; rounds: [number, number][]; end: string; tokens: Record<string, number>; raw: RawTalk;
  /** 时间轴上的位置换回真的时刻。 */
  clock(f: number): number;
}
/** 那个时刻总控用的是哪个模型、几档强度。 */
export const leadAt = (k: Talk, ms: number): Lead => k.leads.findLast((l) => l.at <= ms) ?? k.leads[0]!;
/** 断了还没接着做的：最后一回合断在那儿。 */
export const cutOf = (k: Talk) => (k.state === "done" && k.marks.at(-1)?.kind === "cut" ? k.marks.at(-1) : undefined);

/**
 * 时间轴的尺子。干活的时候按真时间走（长的压一压），中间没人说话的空档只留一小截，
 * 不然隔一晚上再接着说，前一天的全挤成一条缝。
 */
function ruler(k: RawTalk, now: number) {
  const live = k.state !== "done", l = k.rounds.length ? k.rounds.map((r) => [r.from, Math.max(r.from + 1000, r.to ?? now)] as [number, number]) : [[k.at, Math.max(k.at + 1000, k.touched)] as [number, number]];
  const w = l.map(([a, b]) => Math.pow(b - a, 0.7)), sum = w.reduce((a, b) => a + b, 0), gap = l.length > 1 ? Math.min(sum * 0.06, (sum * 0.3) / (l.length - 1)) : 0, all = sum + gap * (l.length - 1), end = live ? 0.97 : 1;
  const at: [number, number, number, number][] = []; let x = 0;
  l.forEach(([a, b], i) => { at.push([a, b, (x / all) * end, ((x + w[i]!) / all) * end]); x += w[i]! + gap; });
  const f = (ms: number) => {
    if (ms <= at[0]![0]) return at[0]![2];
    for (let i = 0; i < at.length; i++) { const [a, b, u, v] = at[i]!; if (ms <= b) return ms >= a ? u + ((ms - a) / (b - a)) * (v - u) : u; }
    return at.at(-1)![3];
  };
  const back = (q: number) => { for (const [a, b, u, v] of at) if (q <= v) return q <= u ? a : a + ((q - u) / (v - u)) * (b - a); return at.at(-1)![1]; };
  return { f, back, rounds: at.map(([, , u, v]) => [u, v] as [number, number]), ms: l.reduce((n, [a, b]) => n + b - a, 0) };
}
const cache = new WeakMap<RawTalk, { at: number; v: Talk; seen: number }>();
function look(k: RawTalk): Talk {
  const now = Date.now(), tick = k.state === "done" ? 0 : Math.floor(now / 1000), had = cache.get(k);
  if (had && had.at === tick && had.seen === rev.members) return had.v;
  const r = ruler(k, now), by = new Map(k.ses.map((s) => [s.id, s])), keyOf = keysOf(k), jobs = uniqueJobs(k.jobs);
  const up = k.from && A.talks.find((x) => x.id === k.from!.id);
  const mine: Lead = { at: k.at, who: k.boss, model: k.model, effort: k.effort, fast: k.fast, ultracode: k.ultracode }, leads = k.leads?.length ? k.leads : [mine];
  const v: Talk = {
    id: k.id, project: k.project, title: k.title, boss: k.boss, mode: k.mode, model: k.model, effort: k.effort, fast: k.fast, ultracode: k.ultracode, perm: k.perm,
    leads, ...(k.lanes ? { lanes: k.lanes.map(dress) } : {}),
    ...(k.from ? { from: { id: k.from.id, at: up ? ruler(up, now).f(k.from.at) : 1 } } : {}), ...(k.gone ? { gone: k.gone } : {}),
    state: k.state, when: k.state === "done" ? ago(k.touched) : t("现在"), at: k.at, touched: k.touched, mins: Math.max(1, Math.round(r.ms / 60000)), ctx: mainPct(k.used, k.cap),
    subs: jobs.map((j): Sub => { const s = by.get(j.ses); return { id: j.id, who: keyOf(j), title: j.title, state: j.state, result: j.result ?? "", steps: j.steps, a: r.f(j.from), b: r.f(j.to ?? now), ses: s?.n ?? 1, sid: j.ses, ctx: s ? subPct(s.used, s.cap) : 0, full: !!s?.full, model: s?.model ?? "", effort: s?.codexEffort ?? s?.effort ?? "medium", ...(s?.fast ? { fast: true } : {}), ...(j.cut ? { cut: j.cut } : {}), job: j }; }),
    marks: k.marks.map((m) => { const j = m.kind === "ask" ? askedBy(k, m) : undefined; return { at: r.f(m.at), ms: m.at, kind: m.kind, who: m.who === "me" ? k.boss : j ? keyOf(j) : markWho(k, m.who), text: m.text, ...(m.reply ? { reply: m.reply } : {}), ...(m.why ? { why: m.why } : {}), ...(j ? { sub: j.id } : {}) }; }),
    rounds: r.rounds, end: k.end ?? "", tokens: Object.fromEntries(Object.entries(k.tokens).map(([id, x]) => [id, total(x)])), raw: k, clock: r.back,
  };
  // 正等着你回的，也是一个时刻：后台等你答了才记
  for (const q of A.asks) if (q.talk === k.id) {
    const ids = new Set(askJobs(q)), targets = jobs.filter(j => ids.has(j.id));
    const mark = { at: r.f(q.at), ms: q.at, kind: "ask" as const, text: q.title };
    if (!targets.length) v.marks.push({ ...mark, who: k.boss });
    for (const j of targets) v.marks.push({ ...mark, who: keyOf(j), sub: j.id });
  }
  if (k.state !== "done") v.marks.sort((a, b) => a.ms - b.ms);
  cache.set(k, { at: tick, v, seen: rev.members });
  return v;
}
/** 这一问是哪件活问的。新记录里写着；旧记录没写，按「谁问的、当时它手上是哪件」对：总控那一家自己也接了活时分不清，算总控问的。 */
const askedBy = (k: RawTalk, m: RawTalk["marks"][number]): Job | undefined => (m.job ? k.jobs.find((j) => j.id === m.job) : m.who === k.boss || m.who === "me" ? undefined : k.jobs.filter((j) => j.who === m.who && j.from <= m.at && (j.to ?? Infinity) >= m.at - 2000).at(-1));
const markWho = (k: RawTalk, who: string) => (k.jobs.some((j) => j.who === who) && who !== k.boss ? who : k.boss);
/** 主对话的 cap 已是实际窗口，只有子会话的 cap 是复用线。 */
function mainPct(used: number, cap: number) {
  if (!Number.isFinite(used) || !Number.isFinite(cap) || used <= 0 || cap <= 0) return 0;
  return Math.min(100, Math.round(100 * used / cap));
}
const subPct = (used: number, cap: number) => (cap ? Math.min(100, Math.round((used / cap) * A.settings.full)) : 0);

/** 共同记忆里的一条：一句话，或者一个文件。 */
export interface Memo extends RawMemo { when: string; name: string }
export interface Project {
  id: string; name: string; path: string; desc: string; boss: string; pinned: boolean; quiet: boolean; lost: boolean; keep: boolean;
  memo: Memo[]; talks: Talk[]; raw?: RawProject; /** 最近 14 天每天用的，最后一个是今天。 */ spend: number[];
}
export const DAYS = 14;
export const dayKey = (back: number) => { const d = new Date(Date.now() - back * DAY); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
/** 项目里的文件只写文件名，外面的写短路径。 */
export const tidy = (file: string, dir = "") => (dir && file.startsWith(`${dir}/`) ? file.slice(dir.length + 1) : file.replace(/^\/Users\/[^/]+/, "~"));
const draw = (p: RawProject, talks: RawTalk[]): Project => {
  const l = Array.from({ length: DAYS }, (_, i) => p.spend[dayKey(DAYS - 1 - i)] ?? 0);
  return {
    id: p.id, name: p.name, path: tidy(p.path), desc: p.desc ?? "", boss: p.boss, pinned: !!p.pinned, quiet: !!p.quiet, lost: !!p.lost, keep: p.keep, raw: p, spend: l.some((x) => x) ? l : [],
    memo: p.memo.map((m) => ({ ...m, when: day(m.at), name: m.file ? tidy(m.text, p.path) : m.text })),
    talks: talks.sort((a, b) => b.at - a.at).map(look),
  };
};
export const PROJECTS: Project[] = [];
let drawn = "";
/** 后台的数据变了，或者正在做的往前走了一秒，重新摆一遍。 */
export function refresh(): boolean {
  const live = A.talks.some((k) => k.state !== "done"), k = `${rev.n}|${live ? Math.floor(Date.now() / 1000) : Math.floor(Date.now() / 60000)}`;
  if (k === drawn) return false;
  drawn = k;
  const byProject = new Map<string, RawTalk[]>();
  for (const talk of A.talks) {
    let list = byProject.get(talk.project);
    if (!list) byProject.set(talk.project, list = []);
    list.push(talk);
  }
  PROJECTS.splice(0, PROJECTS.length, ...A.projects.map(p=>draw(p, byProject.get(p.id) ?? []))); lanesIn();
  return true;
}
/** 新对话一开头要带上多少。一条话很短，一个文件估一千来字。 */
export function load(p: Project) { const on = p.memo.filter((m) => !m.off), files = on.filter((m) => m.file).length, notes = on.length - files, n = on.reduce((a, m) => a + (m.file ? 60 : m.text.length), 0); return { notes, files, pct: on.length ? Math.max(1, Math.round((n / 200000) * 100)) : 0 }; }

/** 「3 条、2 个文件」。 */
export const kb = (notes: number, files: number) => [notes ? t("{n} 条", { n: notes }) : "", files ? t("{n} 个文件", { n: files }) : ""].filter(Boolean).join(t("、"));

/** 一个子 agent 的一个对话：里面可能接了好几件活。full 是塞满了，后面会新开。 */
export interface Session { who: string; ses: number; sid: string; jobs: Sub[]; ctx: number; full: boolean; many: boolean }
export function sessions(k: Talk): Session[] {
  const out: Session[] = [];
  for (const u of k.subs) {
    const s = out.find((x) => x.sid === u.sid);
    if (s) { s.jobs.push(u); s.ctx = u.ctx; } else out.push({ who: u.who, ses: u.ses, sid: u.sid, jobs: [u], ctx: u.ctx, full: u.full, many: false });
  }
  for (const s of out) s.many = out.some((x) => x.who === s.who && x.sid !== s.sid);
  return out;
}
/** 只取了末尾时，前面已经接过几件：派活那句话和那件活开工是同一刻，按时间对。 */
export function jobsBefore(jobs: { job: { from: number } }[], l: Item[]): number {
  const by = l.find((i) => i.t === "say" && i.by), at = by?.at ?? l[0]?.at ?? Infinity, n = jobs.filter((u) => u.job.from <= at + 2000).length;
  return Math.max(0, by ? n - 1 : n);
}
/**
 * 一个项目的对话怎么排：按主对话排，主对话在前，它的追问紧跟在后面；删掉的只留一个位置。
 * 不按总控分：一段对话中途能换总控，归到谁名下都不对。「单独」也不另列，它就是那一位自己做、没有派活。
 */
export interface Limb { t: Talk; depth: number }
export function family(p: Project): Limb[] {
  const kids = (id: string) => p.talks.filter((k) => k.from?.id === id), tops = p.talks.filter((k) => !k.from || !p.talks.some((x) => x.id === k.from!.id));
  const deep = (k: Talk, d: number): Limb[] => [{ t: k, depth: d }, ...kids(k.id).flatMap((x) => deep(x, 1))];
  return tops.flatMap((k) => deep(k, 0));
}
/** 用过的一种配置：哪一家、哪个成员、哪个模型、推理强度几档。lead 是用它当总控的对话有几段，jobs 是派给它几件活。 */
export interface Use { key: string; prov: string; who: string; model: string; effort?: Effort; lead: number; jobs: number; tokens: number; /** 这会儿在做的、等你的有几个。 */ busy: number; wait: number; /** 其中需要回答的选择题。 */ choices?: number; /** 停着等额度恢复的有几个，最早几点。 */ hold: number; until?: number; /** 接的活里断了的。 */ cut: number; missing?: number }
/** 这几段对话里用过哪些模型、各用的什么推理强度。总控和它派出去的分开记：同一家可以是总控用大模型、干活用小模型。 */
export const useKey = (who: string, model: string, effort: Effort) => `${who}|${model}|${hasEffort(who, model) ? effort : ""}`;
/** 同一批对话、数据没变，就不重算：池子每次重排都要问一遍，对话多了从头数很慢。 */
let usedFor = "", usedOut: Use[] = [];
export function uses(talks: Talk[]): Use[] {
  const sig = `${rev.n}|${rev.members}|${talks.length}|${talks.map((k) => `${k.id}${k.state}${k.subs.length}`).join()}`;
  if (sig === usedFor) return usedOut;
  usedFor = sig; usedOut = count(talks); return usedOut;
}
function count(talks: Talk[]): Use[] {
  const m = new Map<string, Use>();
  function pending(u: Use, choice: boolean) {
    u.wait++;
    if (choice) u.choices = (u.choices ?? 0) + 1;
  }
  const at = (who: string, model: string, effort: Effort) => { const e = hasEffort(who, model) ? effort : undefined, key = useKey(who, model, effort); let u = m.get(key); if (!u) m.set(key, (u = { key, prov: provOf(who), who, model, ...(e ? { effort: e } : {}), lead: 0, jobs: 0, tokens: 0, busy: 0, wait: 0, hold: 0, cut: 0 })); return u; };
  for (const k of talks) {
    if (k.gone === "deleted") continue;
    let mine = k.tokens[k.boss] ?? 0;
    for (const u of k.subs) {
      const x = at(u.job.who, u.model, u.effort), n = total(u.job.tokens);
      x.jobs++; x.tokens += n; if (u.job.who === k.boss) mine -= n;
      const ask = A.asks.find(q => askJobs(q).includes(u.id));
      if (ask) pending(x, ask.kind === "choice");
      else if (u.job.hold) { x.hold++; if (u.job.hold.until) x.until = Math.min(x.until ?? Infinity, u.job.hold.until); } else if (u.state !== "done") x.busy++;
      if (u.cut) x.cut++;
      else if (missingResult(u.job)) x.missing = (x.missing ?? 0) + 1;
    }
    // 总控：这段对话里先后当过的每一位各记一段；这会儿在做、在等你的算在眼下这一位头上
    const b = at(k.boss, k.model, k.effort), led = new Set([b, ...k.leads.map((l) => at(l.who, l.model, l.effort))]);
    for (const x of led) x.lead++;
    b.tokens += Math.max(0, mine);
    for (const who of new Set(k.leads.map((l) => l.who))) if (who !== k.boss) at(who, k.leads.findLast((l) => l.who === who)!.model, k.leads.findLast((l) => l.who === who)!.effort).tokens += Math.max(0, (k.tokens[who] ?? 0) - k.subs.filter((u) => u.job.who === who).reduce((n, u) => n + total(u.job.tokens), 0));
    const ask = A.asks.find(q => q.talk === k.id && !askJobs(q).length);
    if (ask) pending(b, ask.kind === "choice");
    else if (k.raw.quotaWait) {
      b.hold++;
      const at = k.raw.quotaWait.until;
      if (at) b.until = Math.min(b.until ?? Infinity, at);
    } else if (k.state !== "done") b.busy++;
  }
  return [...m.values()];
}
/** 额度用完停着的：等到几点。 */
export const resetTime = (at: number) => daysAgo(at) === 0 ? hm(at) : `${date(at)} ${hm(at)}`;
export const holdText = (until?: number) => (until ? t("等待额度恢复，预计 {at}", { at: resetTime(until) }) : t("等待额度恢复"));
export type { Why };
