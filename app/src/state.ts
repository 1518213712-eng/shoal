import { missingResult } from "./flow/metrics";
// 界面自己的状态：正在看哪儿、下一句怎么说。后台的数据在 live.ts，换算成画面要的在 data.ts。
import { askJobs } from "../../product/asks";
import { codexOnly, EFFORTS, type Effort, type Mode, type Step, type Verb } from "../../product/contract";
import { t } from "../../product/i18n";
import { A, latest, rev, stepsBefore, threads } from "./live";
import { ai, cutOf, effortsOf, here, holdText, LEADS, member, members, modelsOf, poolOf, PROJECTS, TABLE, whoOf, type Lane, type Project, type State, type Sub, type Talk } from "./data";

export type Status = "idle" | "think" | "work" | "wait" | "visit" | "done" | "missing" | "fail";
/** 池子里这会儿游着的一条。id 是鲨鱼的名字，sub 是它手上那件活，n 是做了几步。 */
export interface Run { id: string; by?: string; sub?: string; status: Status; now: string; n: number; called?: boolean; wait?: string; /** 停着等额度。 */ hold?: boolean }
export type Page = "" | "memo" | "table" | "skills" | "settings" | "quota" | "pair" | "tray";
/** ultracode 只跟着这一段对话，不进 picks：换一段要重新开，和 Claude Code 自己的「仅本次会话」一致。 */
export interface Pick { model: string; effort: Effort; fast?: boolean; ultracode?: boolean }

const KEEP = "shark-ui";
export type ThemeMode = "dark" | "light" | "auto";
const THEME_MODE = "shark-theme-mode";
export const themeMode = (): ThemeMode => {
  try {
    const v = localStorage.getItem(THEME_MODE);
    if (v === "dark" || v === "light" || v === "auto") return v;
  } catch { /* 私有浏览器可能禁止本地存储，沿用后台设置。 */ }
  return A.settings.theme === "light" ? "light" : "dark";
};
export const systemNight = () => matchMedia("(prefers-color-scheme: dark)").matches;
export function saveThemeMode(mode: ThemeMode) {
  try { localStorage.setItem(THEME_MODE, mode); } catch { /* 本窗口仍会跟随当前选择。 */ }
}
const kept = (() => { try { return (JSON.parse(localStorage.getItem(KEEP) ?? "{}") ?? {}) as Partial<{ picks: Record<string, Pick>; mode: Mode; project: string; pool: boolean; side: boolean; avatar: "a" | "b"; sure: boolean }>; } catch { return {}; } })();
export const S = {
  // 下一句话交给谁：分工（总控按分工表派），或者单独一个
  who: "split" as "split" | "solo", solo: "codex",
  /** 下一句话说到哪儿：接着这段说，还是另开一段。 */
  next: null as { who: string; pick: Pick } | null,
  own: null as { talk: string; who: string; pick: Pick } | null,
  draft: null as { key: string; boss?: string; lanes?: Lane[] } | null,
  to: "same" as "same" | "new",
  mode: kept.mode ?? "ask", picks: kept.picks ?? {}, /** 「全部自动」第一次选的时候讲清楚过了。 */ sure: kept.sure === true,
  night: themeMode() === "auto" ? systemNight() : themeMode() === "dark", page: "" as Page, pool: kept.pool ?? true, side: kept.side ?? true, avatar: (kept.avatar === "b" ? "b" : "a") as "a" | "b", motion: false,
  project: kept.project ?? "", talk: null as string | null, sub: null as string | null,
  open: new Set<string>(),
  hover: "", files: [] as string[],
  get table() { return this.page === "table"; },
};
export function keep() {
  try { localStorage.setItem(KEEP, JSON.stringify({ picks: S.picks, mode: S.mode, project: S.project, pool: S.pool, side: S.side, avatar: S.avatar, sure: S.sure })); }
  catch { /* 存储已满或被系统关闭，仍然保留本窗口里的选择。 */ }
}

/** 还没有项目时的空位，省得到处判断有没有。 */
const NONE: Project = { id: "", name: "", path: "", desc: "", boss: "claude", pinned: false, quiet: false, lost: false, keep: true, memo: [], talks: [], spend: [] };
export const project = (): Project => PROJECTS.find((p) => p.id === S.project) ?? PROJECTS.find((p) => !p.quiet) ?? PROJECTS[0] ?? { ...NONE, boss: LEADS.find((id) => member(id)?.state === "ready") ?? "claude" };
/** 这个项目的总控：建项目时选，以后也能换；换了只管新开的对话。 */
export const chief = () => project().boss;
export const talk = (): Talk | undefined => project().talks.find((k) => k.id === S.talk);
export const sub = (): Sub | undefined => talk()?.subs.find((u) => u.id === S.sub);
export const stateOf = (k: Talk): State => k.state;
/** 正看着的这段在不在跑。 */
export const running = () => { const k = talk(); return !!k && k.state !== "done"; };

// ---------- 用哪个模型、想多深 ----------

export const EFFORT = (e: Effort) => ({ low: t("低"), medium: t("中"), high: t("高"), xhigh: t("很高"), max: t("最高"), ultra: "Ultra", persistent: "Persistent" })[e];
const selectableEfforts = (id: string, model: string): Effort[] | undefined => {
  const m = member(id), base = m?.kind === "agent" ? member(m.agent!.of) ?? m : m;
  const declared = base?.kind === "sub" && base.harness === "codex" ? base.models.find(x => x.id === model)?.efforts : effortsOf(id, model);
  // 外部会话可能已经使用了新档位，而本机模型清单还没刷新。保留实际记录的 Persistent 供两边继续显示一致。
  const current = ownPick();
  return current?.who === id && current.pick.model === model && current.pick.effort === "persistent" && declared && !declared.includes("persistent")
    ? [...declared, "persistent"] : declared;
};
/** 这个模型能调的几档；一档都没有就是调不了。 */
export const steps = (id: string): Effort[] => selectableEfforts(id, pickOf(id).model) ?? [];
/** 续聊时换的模型和强度只跟着这段对话，不改新对话的默认。 */
export const ownPick = () => {
  const k = talk();
  if (S.to !== "same" || !k) return S.next;
  return S.own?.talk === k.id ? S.own : { who: k.boss, pick: { model: k.model, effort: k.effort, fast: k.fast, ultracode: k.ultracode } };
};
export function pickOf(id: string): Pick {
  const current = ownPick(), saved = S.picks[id];
  const g = member(id)?.agent, l = modelsOf(id), was = current?.who === id ? current.pick :
    saved && { model: saved.model, effort: saved.effort, fast: saved.fast }, model = g?.model ?? (was && (!l.length || l.includes(was.model)) ? was.model : l[0] ?? ""), can = selectableEfforts(id, model), want = was?.effort ?? g?.effort ?? (id === "claude" ? "high" : "medium");
  if (codexOnly(want) && (was?.model !== model || !can?.includes(want)))
    return { model, effort: can?.find(e => e === "medium") ?? can?.find(e => !codexOnly(e)) ?? "medium" };
  const regular = can?.filter(e => !codexOnly(e));
  const effort = !can?.length || can.includes(want) ? want : regular?.filter(e => EFFORTS.indexOf(e) <= EFFORTS.indexOf(want)).at(-1) ?? regular?.[0] ?? "medium";
  return { model, effort, ...(was?.model === model && was.fast !== undefined ? { fast: was.fast } : {}), ...(was?.model === model && was.ultracode ? { ultracode: true } : {}) };
}
/** 排进了分工表的。 */
export const listed = () => members().filter((id) => TABLE.some((l) => [...l.team, ...l.spare].some((s) => s.who === id)));
export const crew = () => here().filter((id) => id !== chief() && listed().some((x) => poolOf(x) === id));

// ---------- 池子里此刻谁在做什么 ----------

const VERB = (v: Verb) => ({ read: t("读取"), edit: t("修改"), run: t("运行"), search: t("搜索"), web: t("查询"), think: t("思考"), tool: t("调用") })[v];
export const stepText = (s: Step) => `${VERB(s.verb)} ${s.what}`;
export const stepParts = (s: Step): [string, string] => [VERB(s.verb), s.what];
/** 活正在路上（小鱼还没游到）、带着结果往回游的。只是动画，后台早就派了、早就收到了。 */
export const coming = new Set<string>(), going = new Set<string>();
/** 刚做完的那段多留几秒再沉底。 */
export const linger = { id: "", until: 0 };
export const beat = { n: 0 };
/**
 * 池子里这会儿游着的是哪段对话。进了一段对话，就只认这一段：它在跑才有，不拿项目里别的对话来顶——
 * 不然点进一段做完的，右边游着的却是另一段的人。在总览里（没进哪一段）才是这个项目里最近还在跑的。
 */
export const board = (): Talk | undefined => {
  const l = project().talks;
  if (S.talk) {
    const current = l.find(k => k.id === S.talk);
    return current && (current.state !== "done" || (linger.id === current.id && performance.now() < linger.until)) ? current : undefined;
  }
  return l.find(k => k.state !== "done") ?? (performance.now() < linger.until ? l.find(k => k.id === linger.id) : undefined);
};
export const liveHere = () => !!board();

const doing = (sid: string): { status: Status; now: string } => {
  const x = latest.get(sid); if (x?.step && x.step.ok === undefined) return { status: "work", now: stepText(x.step) };
  return x && performance.now() - x.say < 1600 ? { status: "work", now: t("正在输出") } : { status: "think", now: t("思考中") };
};
let key = "", list: Run[] = [];
export function runs(): Run[] {
  const k = board(), now = `${rev.n}|${rev.stream}|${rev.members}|${S.project}|${k?.id ?? ""}|${k?.state ?? ""}|${beat.n}|${Math.floor(performance.now() / 800)}`;
  if (now === key) return list;
  key = now; list = [];
  if (!k) return list;
  const from = k.raw.rounds.at(-1)?.from ?? k.at, subs = k.subs.filter((u) => u.state !== "done" || u.job.from >= from), busy = subs.filter((u) => u.state !== "done").length;
  const ask = A.asks.find((a) => a.talk === k.id && !askJobs(a).length), d = doing(k.id), cut = cutOf(k);
  const n = threads.get(k.id)?.reduce((a, i) => a + (i.t === "steps" && i.at >= from ? i.list.length : 0), stepsBefore(k.id, from)) ?? 0;
  list.push({ id: k.boss, n, ...(k.state === "done" ? { status: cut ? "fail" : "think", now: cut ? t("已停止") : t("已完成") } : ask ? { status: "wait", now: ask.title, wait: ask.id } : k.raw.quotaWait ? { status: "think", now: holdText(k.raw.quotaWait.until), hold: true } : d.status === "work" ? d : busy ? { status: "think", now: t("等待 {n} 份结果", { n: busy }) } : d) });
  for (const u of subs) {
    const q = A.asks.find((a) => askJobs(a).includes(u.id)), e = doing(u.sid);
    const r: Run = { id: u.who, by: k.boss, sub: u.id, n: u.steps, ...(going.has(u.id) ? { status: "visit", now: u.result } : u.state === "done" ? { status: u.cut ? "fail" : missingResult(u.job) ? "missing" : "done", now: u.result } : q ? { status: "wait", now: q.title, wait: q.id } : u.job.hold ? { status: "think", now: holdText(u.job.hold.until), hold: true } : e), ...(coming.has(u.id) ? { called: true } : {}) };
    const i = list.findIndex((x) => x.id === r.id); if (i > 0) list[i] = r; else list.push(r); // 同一条鲨鱼接了下一件，只看手上这件
  }
  return list;
}
export const modelOf = (id: string) => (id.includes("~") ? ai(id).model : ai(whoOf(id)).model);
