// 一个项目的总览：等你点头的、正在做的、最近的对话、额度。直接摆在水上，靠线和留白分开。和 App 的 Overview 一样。
import type { Desk, DeskMember, DeskTalk } from "../../../product/desk";
import type { Win } from "../../../product/contract";
import { button, el, face, icon, lang, small, t, type Word } from "./base";
import { desk } from "./api";
import { blocks, clean, countOf, holdText, moment, quotaOf, stand, stoppable, whyText } from "./facts";
import { clock } from "../look/marks";
import { dye } from "../fish";
import { formatRelativeTime } from "../progress";
import { TEXT } from "../text";

/** 最近的先列这么多段。 */
const MOST = 8;
export interface Digest { asking: DeskTalk[]; working: DeskTalk[]; recent: DeskTalk[]; members: DeskMember[] }
/** 派出去的活在等人，这一段也算在等你。 */
const wants = (s: DeskTalk) => s.state === "ask" || s.state === "work" && countOf(s).ask > 0;
export function digest(project: string, from: Pick<Desk, "talks" | "members">): Digest {
  const talks = from.talks.filter(s => s.project === project && !s.gone).sort((a, b) => b.since - a.since), used = new Set(talks.flatMap(s => [s.who, ...s.jobs.map(j => j.who)]));
  return { asking: talks.filter(wants), working: talks.filter(s => s.state === "work" && !wants(s)), recent: talks.filter(s => s.state !== "work" && !wants(s)),
    members: from.members.filter(m => used.has(m.id) && quotaOf(m) !== undefined) };
}
/** 是零的不写。 */
export const summary = (d: Digest) => ([[d.asking.length + d.working.length + d.recent.length, "{n} 段对话"], [d.working.length, "{n} 段在做"], [d.asking.length, "{n} 段等你"]] as [number, Word][])
  .filter(([n]) => n).map(([n, word]) => t(word, { n })).join(" · ");
const PERIOD: Record<Win["name"], Word> = { "2h": "2 小时", "5h": "5 小时", day: "每天", week: "每周", month: "每月" };
type Kind = "asking" | "working" | "recent";
function status(s: DeskTalk, kind: Kind): [string, string?] {
  if (kind === "asking") return [s.state === "ask" && clean(s.now) || t("等你点头"), "warn"];
  if (kind === "working") {
    const team = s.jobs.filter(j => stand(j) === "work");
    return [clean(s.now) || (team.length ? t("{n} 在做", { n: team.length }) + " · " + team[0]!.title : t("思考中"))];
  }
  if (s.state === "hold") return [holdText(s.wait?.until), "warn"];
  if (s.state === "cut") return [whyText(s.why) || t("断了"), "warn"];
  return s.unread ? [t("有新结果"), "fresh"] : [t("已完成")];
}
function ago(at: number) {
  const n = el("time"), stamp = () => { const text = formatRelativeTime(at, Date.now(), TEXT[lang]); if (n.textContent !== text) n.textContent = text; };
  stamp();
  n.addEventListener("beat", stamp);
  return n;
}
/** leaving 是在这个项目里新开、却没发出去的那几句。 */
export function overview(s: DeskTalk, all: boolean, leaving: Node, open: (id: string) => void, more: () => void): Node[] {
  const project = desk.projects.find(p => p.id === s.project), d = digest(s.project, desk), sum = summary(d), gaps = blocks(s);
  const out: Node[] = [el("header", "over-head", el("h2", "", project?.name ?? t("总览")), ...(sum ? [small(sum)] : [])), leaving];
  for (const { title, hint } of gaps) out.push(el("div", "over-note", el("h3", "", title), ...(hint ? [el("p", "", hint)] : [])));
  if (!sum && !gaps.length) out.push(el("div", "over-note", el("h3", "", t("还没有对话")), el("p", "", t("在下面写下要做的事，就会在这个项目里开始第一段。"))));
  function row(talk: DeskTalk, kind: Kind) {
    const [text, tone = ""] = status(talk, kind), from = stoppable(talk) && talk.from || talk.since, when = kind === "recent" ? ago(talk.since) : clock(from);
    const b = button([talk.title, text].join(", "), () => open(talk.id), "over-row", face(talk.face, talk.state === "work"), el("span", "grow", el("b", "", talk.title), el("small", "sub " + tone, text)), when);
    b.dataset.key = talk.id;
    return b;
  }
  const section = (word: Word, rows: Node[]) => { if (rows.length) out.push(el("section", "over", el("h3", "section-name", t(word)), ...rows)); };
  section("等你点头的", d.asking.map(x => row(x, "asking")));
  section("正在做的", d.working.map(x => row(x, "working")));
  const rest = d.recent.length - MOST, recent: Node[] = (all ? d.recent : d.recent.slice(0, MOST)).map(x => row(x, "recent"));
  if (rest > 0) {
    const b = button(all ? t("收起") : t("更早的 {n} 段", { n: rest }), more, "fold");
    b.dataset.key = "earlier";
    recent.push(b);
  }
  section("最近的对话", recent);
  section("额度", d.members.map(m => {
    const left = quotaOf(m)!, win = m.wins!.filter(w => w.name in PERIOD).sort((a, b) => a.left - b.left)[0]!;
    const bar = dye(el("i", "fuel"), m.face);
    for (let i = 0; i < 7; i++) bar.append(el("i", i < left * 7 / 100 ? "on" : ""));
    return el("div", "over-row", face(m.face), el("span", "grow", el("b", "", m.name), small([t(PERIOD[win.name]), win.reset ? t("{at} 恢复", { at: moment(win.reset) }) : ""].filter(Boolean).join(" · "))),
      bar, el("small", "sub left" + (left < 15 ? " warn" : ""), t("剩 {n}%", { n: Math.round(left) })));
  }));
  return out;
}
/** 对话页顶上的项目名，点一下回总览。 */
export function crumb(project: string, home: () => void) {
  const p = desk.projects.find(x => x.id === project);
  return p && el("div", "crumb", button(t("回到「{name}」的总览", { name: p.name }), home, "", el("span", "", icon("left"), el("b", "", p.name))));
}
