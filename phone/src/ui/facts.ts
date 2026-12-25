// 电脑给的是代号和数，在这里变成人话。字和数法照桌面的 app/src/thread.ts、data.ts。
// 新版电脑会多出手机不认识的种类：认不出来的一律回空，由画的那头跳过那一格。
import type { DeskItem, DeskJob, DeskMember, DeskTalk, JobCount } from "../../../product/desk";
import type { Effort, Note, Step, Why, Win } from "../../../product/contract";
import { cleanTerminalText } from "../../../product/prose";
import { desk } from "./api";
import { t, type Glyph, type Word } from "./base";

type Lead = Extract<Note, { k: "lead" }>;
const pick = <T>(map: Record<string, T>, key?: string): T | undefined => key !== undefined && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
export const clean = (s = "") => cleanTerminalText(s);

// ---------- 时间，都按手机的时区 ----------
const two = (n: number) => String(n).padStart(2, "0");
export function moment(at: number) {
  const d = new Date(at), time = two(d.getHours()) + ":" + two(d.getMinutes());
  return d.toDateString() === new Date().toDateString() ? time : t("{m} 月 {d} 日", { m: d.getMonth() + 1, d: d.getDate() }) + " " + time;
}
export function span(ms: number) {
  const s = Math.round(ms / 1000), m = Math.floor(s / 60);
  return s < 60 ? t("{n} 秒", { n: s }) : m < 60 ? t("{m} 分 {s} 秒", { m, s: s % 60 }) : t("{h} 小时 {m} 分", { h: Math.floor(m / 60), m: m % 60 });
}
export const holdText = (until?: number) => until ? t("等待额度恢复，预计 {at}", { at: moment(until) }) : t("等待额度恢复");

// ---------- 名字 ----------
const WHY: Record<Why, Word> = { you: "已手动停止", lead: "由总控停止", quota: "额度已用尽", net: "网络中断", quit: "应用已退出", login: "需要重新登录", error: "发生错误", plan: "当前套餐不支持" };
export const whyText = (why?: string) => { const word = pick(WHY, why); return word ? t(word) : ""; };

export const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"];
const LEVEL: Record<string, Word> = { low: "低", medium: "中", high: "高", xhigh: "很高", max: "最高" };
/** Ultra 和 Persistent 是 Codex 自己的叫法，两种语言都不翻。 */
export const effortName = (e?: string) => { const word = pick(LEVEL, e); return word ? t(word) : e === "ultra" ? "Ultra" : e === "persistent" ? "Persistent" : ""; };
export const effortsOf = (list?: Effort[]) => (list ?? []).filter(e => EFFORTS.includes(e));

const member = (id: string): DeskMember | undefined => desk?.members.find(m => m.id === id);
/** 同一家开第二个对话时编号带 ^2，指定了模型的带 ~模型。 */
const bare = (id: string) => id.split("^")[0]!.split("~")[0]!;
const HOUSES: Record<string, string> = { claude: "Claude", codex: "Codex", openai: "Codex", gemini: "Gemini", antigravity: "Antigravity", grok: "Grok", xai: "Grok", opencode: "OpenCode", kimi: "Kimi", qwen: "Qwen", minimax: "MiniMax" };
export const nameOf = (id: string) => member(bare(id))?.name ?? pick(HOUSES, bare(id)) ?? id;
export const faceOf = (id: string) => member(bare(id))?.face ?? bare(id);
export const modelOf = (who: string, id = "") => member(bare(who))?.models.find(m => m.id === id)?.name ?? id;

// ---------- 额度 ----------
const WINS: Win["name"][] = ["2h", "5h", "day", "week", "month"];
/** 几个窗口里剩得最少的那个说了算。没有就不画这一家。 */
export function quotaOf(m: DeskMember) {
  const left = (m.wins ?? []).filter(w => WINS.includes(w.name) && Number.isFinite(w.left)).map(w => w.left);
  return left.length ? Math.max(0, Math.min(100, ...left)) : undefined;
}

// ---------- 派出去的活 ----------
/** 这件活到底怎么样了。先后和桌面 tally 一样：断了的先算，真交回才是 back。 */
export function stand(j: DeskJob): keyof JobCount | undefined {
  return j.state === "cut" || j.why ? "lost" : j.state === "done" ? "back" : j.state === "ask" ? "ask" : j.state === "work" ? j.hold ? "held" : "work" : undefined;
}
export function countJobs(list: DeskJob[]): JobCount {
  const n: JobCount = { back: 0, work: 0, ask: 0, held: 0, lost: 0 };
  for (const j of list) { const k = stand(j); if (k) n[k]++; }
  return n;
}
/** 几件交回、几件在做，每一处都问这里。老版电脑没有总数，就数手里这几件。 */
export const countOf = (s: DeskTalk) => s.count ?? countJobs(s.jobs);
export function tally(n: JobCount) {
  const words: [keyof JobCount, Word][] = [["back", "{n} 已交回"], ["work", "{n} 在做"], ["ask", "{n} 等你确认"], ["held", "{n} 等额度"], ["lost", "{n} 没做完"]];
  return words.filter(([k]) => n[k]).map(([k, word]) => t(word, { n: n[k] })).join(" · ");
}
/** 停下来会断掉几件：总控自己在忙也算一件。 */
export const running = (list: DeskTalk[]) => list.reduce((sum, s) => { const n = countOf(s); return sum + Math.max(Number(s.state === "work" || s.state === "ask"), n.work + n.ask); }, 0);
/** 整段能不能停：等你点头、等额度时也能。 */
export const stoppable = (s: DeskTalk) => s.state === "work" || s.state === "ask" || s.state === "hold";
/** 这一回合从什么时候起。老版电脑只有在做时的 since 才是开工时间，等你点头时给的是别的时间，宁可不写。 */
export const since = (s: DeskTalk) => stoppable(s) ? s.from ?? (s.state === "work" ? s.since : undefined) : undefined;
export const jobText = (j: DeskJob) => {
  const k = stand(j);
  return k === "back" ? t("已交回") : k === "work" ? t("在做") : k === "ask" ? t("待确认") : k === "held" ? holdText(j.hold!.until) : k === "lost" ? whyText(j.why) || t("未做完") : "";
};
/** 标题下面那行：在干什么、交回的第一句。等到几点、为什么断了写在状态那一格，这里不重复。 */
export function jobNow(j: DeskJob) {
  if (stand(j) === "held" || j.why) return "";
  const now = clean(j.now);
  return stand(j) === "back" && /^(?:已检查|已完成|done|ok|completed)[。.]?$/i.test(now) ? "" : now;
}

// ---------- 旁注 ----------
/** was：这条之前总控用的是哪个模型、开着什么。 */
export function noteText(n: Note, was?: Lead): string {
  switch (n.k) {
    case "renew": return t("上下文已满，已带上前文结论新开对话");
    case "compact": return t("上下文已自动压缩");
    case "back": return t("应用曾中途退出，已自动继续");
    case "older": return t("更早的 {n} 条没有读进来", { n: n.n });
    case "swap": return t("{a} {why}，已由 {b} 接替", { a: nameOf(n.from), why: whyText(n.why), b: nameOf(n.to) });
    case "lead": {
      const put = { name: nameOf(n.to), model: modelOf(n.to, n.model), e: effortName(n.effort) };
      const can = effortsOf(member(n.to)?.models.find(m => m.id === n.model)?.efforts).length > 1 && put.e;
      const to = !put.model ? put.name : can ? t("{name} · {model}，推理强度{e}", put) : t("{name} · {model}", put);
      // 只拨了开关的，说开关就够；连模型都没换还写一遍「调整为」，看不出改了什么
      const same = !!was && was.to === n.to && was.model === n.model && was.effort === n.effort;
      const flips = [!!was?.ultracode !== !!n.ultracode ? t(n.ultracode ? "已开启 ultracode" : "已关闭 ultracode") : "", was && !!was.fast !== !!n.fast ? t(n.fast ? "已开启快速模式" : "已改回标准速度") : ""].filter(Boolean);
      const moved = n.from !== n.to ? t("总控由 {a} 更换为 {to}", { a: nameOf(n.from), to }) : same && flips.length ? "" : t("总控调整为 {to}", { to });
      return [moved, ...flips].filter(Boolean).join(t("，"));
    }
    case "bring": {
      const list = [n.notes ? t("{n} 条", { n: n.notes }) : "", n.files ? t("{n} 个文件", { n: n.files }) : ""].filter(Boolean).join(t("、"));
      return [list && t("已载入共同记忆：{list}", { list }), n.talk && t("承接「{title}」的结论", { title: n.talk })].filter(Boolean).join(t("，"));
    }
    default: return "";
  }
}
export const noteIcon = (n: Note, sub = false): Glyph => n.k === "swap" || n.k === "lead" && !sub ? "swap" : n.k === "bring" && !sub ? "book" : "right";
/** 夹在正文中间、两边带线的那两种。 */
export const ruled = (n: Note) => n.k === "compact" || n.k === "older";
export const endText = (i: { ms: number; jobs: number; files: number }) =>
  [t("耗时 {t}", { t: span(i.ms) }), i.jobs ? t("派发 {n} 项任务", { n: i.jobs }) : "", i.files ? t("修改 {n} 个文件", { n: i.files }) : ""].filter(Boolean).join(t("，"));

// ---------- 正文 ----------
const VERBS: Record<Step["verb"], Word> = { read: "读取", edit: "修改", run: "运行", search: "搜索", web: "查询", think: "思考", tool: "调用" };
export const verbName = (v: string) => { const word = pick(VERBS, v); return word ? t(word) : ""; };
/** 动作和对象接成一句，两头都是汉字就不空格，和桌面 bits.ts 的 pair 一样。 */
export const pair = (a: string, b: string) => a + (!b || /^[一-鿿]/.test(b) && /[一-鿿]$/.test(a) ? "" : " ") + b;
export const stepsOf = (list: Step[]) => list.filter(s => pick(VERBS, s.verb));
/** 正在做的那一组：这一回合里最后一组步骤。from 是这一回合从什么时候起，没在做就不给。 */
export const activeSteps = (items: DeskItem[], from?: number) => from === undefined ? undefined : items.filter(i => i.t === "steps" && i.at >= from).at(-1)?.id;

/** 这一条画不画。不认识的种类，和没话可说的，都不占地方。 */
function worth(i: DeskItem): boolean {
  switch (i.t) {
    case "me": return !!i.text || !!i.files?.length;
    case "say": return !!i.text || !!i.live;
    case "steps": return i.list.some(s => pick(VERBS, s.verb));
    case "team": return i.jobs.length > 0;
    case "picked": case "memo": case "cut": return true;
    case "note": return !!noteText(i.note);
    // 不到一分钟，又没派活没改文件的，不写
    case "end": return !!(i.jobs || i.files || i.ms > 60000);
    default: return false;
  }
}
/** 停在哪儿：最后那次没接着做的中断。它画在最底下，带着按钮。 */
export const pausedAt = (s: DeskTalk, items: DeskItem[]) => {
  if (s.state !== "cut" && s.state !== "hold") return;
  const last = items.filter(i => i.t === "cut").at(-1);
  return last?.t === "cut" && !last.done ? last : undefined;
};
/** 要画的那几条。「更早的没读进来」不管记在哪儿，都在最上面。 */
export function shown(items: DeskItem[], paused?: DeskItem) {
  const list = items.filter(i => i !== paused && worth(i)), old = (i: DeskItem) => i.t === "note" && i.note.k === "older";
  return list.some(old) ? [...list.filter(old), ...list.filter(i => !old(i))] : list;
}
/** 在它之前最近一次换总控，用来说清这次改了什么。 */
export function leadBefore(items: DeskItem[], at: DeskItem) {
  for (let i = items.indexOf(at) - 1; i >= 0; i--) { const x = items[i]!; if (x.t === "note" && x.note.k === "lead") return x.note; }
}

// ---------- 输入框里的提示 ----------
/** 和桌面一样分三种。width 量一句话有多宽，room 是一行放得下多宽，超了就换短的。 */
export function hintText(s: DeskTalk) {
  return s.state === "work" || s.state === "ask" ? t("补充要求，或调整方向…") : s.id ? t("接着说…") : s.boss ? t("向 {name} 描述你的任务", { name: s.boss }) : t("说点什么");
}
export const fitting = (hint: string, width: (text: string) => number, room: number) => width(hint) > room ? t("说点什么") : hint;

// ---------- 发不了话的时候 ----------
/** 为什么发不了，一样一段：说清缺什么、去哪儿补。空的就是能发。 */
export function blocks(s: DeskTalk): { title: string; hint?: string }[] {
  const out: { title: string; hint?: string }[] = [], mac = desk.mac.name;
  if (!s.id && !desk.projects.length) out.push({ title: t("先在电脑上建一个项目"), hint: t("打开「{mac}」上的群游，点左边栏「项目」旁的加号", { mac }) });
  // 已有的对话只看它自己的总控；新对话有一位能用就行
  const boss = s.id ? member(s.who) : undefined;
  if (boss ? boss.ready : desk.members.some(m => m.ready)) return out;
  const login = (boss ? [boss] : desk.members).filter(m => m.state === "login");
  if (login.length) out.push({ title: t("{name} 要在电脑上重新登录", { name: login.map(m => m.name).join(t("、")) }) });
  // 正在检查的那几秒不说「没有」；老版电脑不说是哪一种，已有的对话照旧让它发，由电脑回话
  else if (boss ? boss.state === "missing" || boss.state === "off" : !desk.members.some(m => m.state === "checking"))
    out.push({ title: t("电脑上还没有能用的 AI"), hint: t("打开「{mac}」上的群游，在「设置」里安装或登录", { mac }) });
  return out;
}
/** 手机传上去的文件存盘时前面加了一串编号免得重名，那串不给人看。 */
/** 手机传上来的存在数据目录里，名字前面加了一串编号；给人看的是原来的名字。项目里的文件照写路径。 */
export const pathName = (path: string) => path.startsWith("/") ? fileName(path) : path;
export const fileName = (path: string) => (path.split("/").pop() ?? path).replace(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}-/, "");
