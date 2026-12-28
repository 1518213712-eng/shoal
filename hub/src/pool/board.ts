import { askJobs } from "../../../product/asks";
import type { Ask, Item, Job, Member, Project, Push, Talk, Verb, Why } from "../../../product/contract";
import { t } from "../../../product/i18n";
import { pulse } from "./store";
import type { PhoneDetail, PhoneJob, PhoneState, PhoneTalk } from "../../../shared/remote";

interface Source {
  talks: Talk[];
  projects: Project[];
  asks: Ask[];
  thread(id: string): Item[] | undefined;
  member(id: string): Member | undefined;
  now: number;
}

const verbs: Record<Verb, string> = { read: "读", edit: "改", run: "运行", search: "搜索", web: "查网页", think: "思考", tool: "调用" };
const reasons: Record<Why, string> = { you: "已手动停止", lead: "由总控停止", quota: "额度已用尽", net: "网络中断", quit: "应用已退出", login: "需要重新登录", error: "发生错误", plan: "当前套餐不支持" };

function clip(text: string, limit: number) {
  // 只展开可能用到的部分，避免截断代理对。
  return text.length <= limit ? text : Array.from(text.slice(0, limit * 2)).slice(0, limit).join("");
}

function doing(last: Item | undefined, jobs: Job[]) {
  const step = last?.t === "steps" && last.list.at(-1);
  if (step && step.ok === undefined) return (t(verbs[step.verb]) + " " + clip(step.what, 60)).trim();
  if (last?.t === "say" && last.live) return t("正在输出");
  const n = jobs.filter(j => j.state === "work").length;
  return n ? t("等 {n} 件活交回", { n }) : t("思考中");
}

function visible(o: Source) {
  const projects = new Map(o.projects.filter(p => !p.quiet).map(p => [p.id, p.name]));
  const asking = new Set(o.asks.map(a => a.talk));
  const active = (k: Talk) => k.state === "work" || asking.has(k.id);
  return o.talks.filter(k => !k.gone && !k.from && projects.has(k.project) && (active(k) || k.touched >= o.now - 86400000))
    .sort((a, b) => Number(active(b)) - Number(active(a)) || b.touched - a.touched)
    .slice(0, 12).map(k => ({ k, project: projects.get(k.project)! }));
}

function summary(o: Source, k: Talk, project: string, items: Item[]) {
  const face = (m?: Member) => (m?.agent ? o.member(m.agent.of)?.base : m?.base) ?? "";
  const boss = o.member(k.boss);
  const asks = o.asks.filter(a => a.talk === k.id);
  const waiting = new Set(asks.flatMap(askJobs));
  const jobState = (j: Job): PhoneState => waiting.has(j.id) ? "ask" : j.state !== "done" ? "work" : j.cut ? "cut" : "done";
  const busy = (j: Job) => j.state !== "done" || waiting.has(j.id);
  const jobs = [...k.jobs].sort((a, b) => Number(busy(b)) - Number(busy(a)) || b.from - a.from);
  const job = (j: Job): PhoneJob => {
    const m = o.member(j.who);
    return { who: j.who, name: m?.name ?? j.who, face: face(m), title: clip(j.title, 60), state: jobState(j) };
  };
  const last = items.at(-1);
  const newest = k.jobs.reduce<Job | undefined>((prev, j) => !prev || j.from >= prev.from ? j : prev, undefined);
  const why = last?.t === "cut" && !last.done ? last.why : newest?.cut;
  const state = asks.length ? "ask" : k.state === "work" ? "work" : why ? "cut" : "done";
  const talk: PhoneTalk = {
    id: k.id, title: k.title, project, boss: boss?.name ?? k.boss, face: face(boss),
    model: boss?.models.find(m => m.id === k.model)?.name ?? k.model,
    state, since: state === "work" ? k.rounds.at(-1)?.from ?? k.touched : k.touched,
    now: state === "ask" ? clip(asks[0].title, 80) : state === "work" ? k.quotaWait ? t("等待额度恢复") : doing(last, jobs) : why ? t(reasons[why]) : undefined,
    jobs: jobs.slice(0, 4).map(job), more: jobs.length > 4 ? jobs.length - 4 : undefined,
    end: k.end && clip(k.end, 140),
  };
  return { talk, jobs, job };
}

export function phoneBoard(o: Source): PhoneTalk[] {
  return visible(o).map(({ k, project }) => summary(o, k, project, o.thread(k.id) ?? []).talk);
}

export function phoneDetail(o: Source, id: string): PhoneDetail | undefined {
  const entry = visible(o).find(e => e.k.id === id);
  if (!entry) return;
  const items = o.thread(id) ?? [];
  const { talk, jobs, job } = summary(o, entry.k, entry.project, items);
  const all = jobs.slice(0, 12).map(j => {
    const info = job(j);
    return info.state === "done" && j.result ? { ...info, result: clip(j.result, 200) } : info;
  });
  const steps: PhoneDetail["steps"] = [];
  let last: string | undefined;
  for (let i = items.length - 1; i >= 0 && (steps.length < 6 || last === undefined); i--) {
    const item = items[i];
    if (item.t === "steps" && steps.length < 6) {
      steps.unshift(...item.list.slice(steps.length - 6).map(({ verb, what, ok }) => ({ verb, what: clip(what, 80), ok })));
    }
    if (item.t === "say" && last === undefined) {
      last = clip(item.text.replace(/!?\[([^\[\]]*)\]\([^)]*\)/g, "$1").replace(/[#*\x60>]/g, "").replace(/^[ \t]+/gm, "").trim(), 1500);
    }
  }
  return { ...talk, steps, all, last };
}

/** 界面不看派活时写给它的全文：一件几 KB，一段对话能有两百件。全文是子线里总控说的那句话。 */
const brief = (j: Job): Job => ({ ...j, task: "" });
export const lean = (k: Talk): Talk => ({ ...k, jobs: k.jobs.map(brief) });

interface Told { at: number; pulse: string; keys: Map<string, string>; jobs: Map<string, string> }
/**
 * 一段对话的状态怎么推给窗口：头一次发整份，之后只发变了的字段和活。
 * 用量、航迹这些一直在变的攒 300 毫秒发一次，做完了、等你点头这类马上发。
 */
export class TalkFeed {
  private readonly told = new Map<string, Told>();
  private readonly waits = new Map<string, NodeJS.Timeout>();
  constructor(private readonly send: (p: Push) => void, private readonly gap = 300) {}
  push(k: Talk) {
    const was = this.told.get(k.id), now = pulse(k), wait = was && now === was.pulse ? was.at + this.gap - Date.now() : 0;
    if (wait > 0) {
      if (!this.waits.has(k.id)) this.waits.set(k.id, setTimeout(() => this.flush(k), wait));
      return;
    }
    this.flush(k, now);
  }
  private flush(k: Talk, now = pulse(k)) {
    clearTimeout(this.waits.get(k.id));
    this.waits.delete(k.id);
    const was = this.told.get(k.id), keys = new Map<string, string>(), jobs = new Map<string, string>();
    for (const [key, v] of Object.entries(k)) if (key !== "jobs" && v !== undefined) keys.set(key, JSON.stringify(v));
    for (const j of k.jobs) jobs.set(j.id, JSON.stringify(brief(j)));
    this.told.delete(k.id);
    this.told.set(k.id, { at: Date.now(), pulse: now, keys, jobs });
    if (this.told.size > 8) this.told.delete(this.told.keys().next().value!);
    const had = was && [...was.jobs.keys()], ids = [...jobs.keys()];
    // 活只会往后加。少了、换了先后、有重号的，按 id 补说不清，发整份
    if (!was || !had || jobs.size !== k.jobs.length || had.some((id, i) => ids[i] !== id)) return this.send({ t: "talk", talk: lean(k) });
    const set = Object.fromEntries(Object.entries(k).filter(([key]) => keys.has(key) && keys.get(key) !== was.keys.get(key))) as Partial<Talk>;
    const drop = [...was.keys.keys()].filter((key) => !keys.has(key)), moved = k.jobs.filter((j) => jobs.get(j.id) !== was.jobs.get(j.id)).map(brief);
    if (drop.length || moved.length || Object.keys(set).length) this.send({ t: "talk-part", id: k.id, set, ...(drop.length ? { drop } : {}), ...(moved.length ? { jobs: moved } : {}) });
  }
  drop(id: string) {
    clearTimeout(this.waits.get(id));
    this.waits.delete(id);
    this.told.delete(id);
  }
  /** 有新窗口连上：它拿到的是现在的整份，和上次推的对不上，之后重新从整份发起。 */
  reset() {
    for (const id of [...this.told.keys(), ...this.waits.keys()]) this.drop(id);
  }
}
