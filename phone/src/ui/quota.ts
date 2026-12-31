import type { Desk, DeskMember } from "../../../product/desk";
import type { Win } from "../../../product/contract";
import { dye, quotaFish } from "../fish";
import { call, desk } from "./api";
import { button, close, el, face, icon, lang, panel, small, t, type Word } from "./base";
import { quotaOf } from "./facts";

type Reading = DeskMember;
export const canRefresh = (d: Desk) => d.quota === true;
export const periods: Record<Win["name"], Word> = { "2h": "2 小时", "5h": "5 小时", day: "每天", week: "每周", month: "每月" };
const wins = (m: Reading) => (m.wins ?? []).filter(w => Object.hasOwn(periods, w.name) && Number.isFinite(w.left));
export const percent = (n?: number) => n == null || !Number.isFinite(n) ? "—" : n > 0 && n < .1 ? "<0.1%" : Number(Math.min(100, Math.max(0, n)).toFixed(1)) + "%";
export const quotaValue = (n?: number) => n === 0 ? t("已用完") : percent(n);
export function quotaTime(ms: number, now = new Date(), en = lang === "en") {
  const d = new Date(ms), locale = en ? "en-US" : "zh-CN";
  const date = (v: Date) => Date.UTC(v.getFullYear(),v.getMonth(),v.getDate());
  const diff = (date(d)-date(now))/86400000;
  const clock = d.toTimeString().slice(0,5);
  if (!diff) return clock;
  if (diff === 1) return t("明天 {at}",{at:clock});
  if (diff > 1 && diff < 7) return d.toLocaleDateString(locale,{weekday:"short"}) + " " + clock;
  return d.toLocaleDateString(locale,{month:"short",day:"numeric"});
}
export function tokenCount(n: number, en = lang === "en") {
  const scale = en ? n >= 1e6 ? 1e6 : 1e3 : n >= 1e8 ? 1e8 : 1e4;
  if (n < scale) return String(n);
  const value = Number((n/scale).toFixed(1));
  return en ? value + (scale === 1e6 ? "M" : "K") : t(scale === 1e8 ? "{n} 亿" : "{n} 万",{n:value});
}
export const stale = (at: number, latest: number) => at > 0 && latest-at >= 1800000;
const readAt = (m: Reading) => m.money?.at ?? m.quota?.at ?? 0;
function recovery(w: Win, full = false) {
  if (!w.reset || w.reset <= 0) return "";
  const at = quotaTime(w.reset);
  if (full) return t(w.guess ? "预计 {at} 恢复" : "{at} 恢复",{at:lang === "en" && /^\d\d:/.test(at) ? "at " + at : at});
  return w.guess ? t("预计 {at}",{at}) : at;
}
function headline(m: Reading,w: Win) {
  const period = t(({day:"今天的额度",week:"本周的额度",month:"本月的额度","2h":"2 小时内","5h":"5 小时内"} as const)[w.name]).replace(/的额度$/,"");
  return t(w.left <= 0 ? "{name} {period}的额度用完了" : w.left < 20 ? "{name} {period}只剩 {value}" : "{name} {period}还剩 {value}",{name:m.name,period,value:percent(w.left)});
}
export function lack(m: Reading) {
  if (m.state === "login" || m.quota?.need) return t("请在电脑上重新登录");
  if (m.state === "checking" || m.refreshing) return t("正在刷新");
  if (!m.ready) return t("暂时用不了");
  if (m.money?.note) return m.money.note;
  if (m.quota?.none) return m.kind === "api" ? t("不提供余额") : t("未开通套餐");
  return m.kind === "api" ? t("未读到余额") : t("未读到额度");
}
export function speech(m: Reading, w = wins(m).sort((a,b) => a.left-b.left)[0]) {
  return w ? [m.name, t(periods[w.name]) + " " + (w.left <= 0 ? t("已用完") : t("还剩 {value}", { value: percent(w.left) })), recovery(w,true)].filter(Boolean).join(lang === "en" ? ", " : "，") : m.name + " · " + lack(m);
}
export function quotaBoard(members: Reading[]) {
  const subs = members.filter(m => m.kind !== "api" && m.state !== "missing")
    .sort((a,b) => Number(b.ready)-Number(a.ready) || (quotaOf(a) ?? 101)-(quotaOf(b) ?? 101));
  const apis = members.filter(m => m.kind === "api").sort((a,b) => (a.money?.left ?? Infinity)-(b.money?.left ?? Infinity));
  const first = subs.find(m => m.ready && quotaOf(m) != null);
  const tight = first && wins(first).sort((a,b) => a.left-b.left)[0];
  const enough = subs.every(m => m.ready && (quotaOf(m) ?? -1) >= 20);
  const summary = !first || !tight ? t("暂无可用的订阅读数") : enough ? t("各家额度都够用") : headline(first,tight);
  const latest = Math.max(0,...subs.concat(apis).map(readAt));
  const days: number[] = [];
  for (const m of members) if (m.days?.length === 7) m.days.forEach((n,i) => days[i] = (days[i] ?? 0) + n);
  return { subs, apis, rows: subs.concat(apis), summary, days, first, tight, enough, latest };
}
export function quotaEntry() {
  const rows = quotaBoard(desk.members).subs.filter(m => quotaOf(m) != null).slice(0, 6);
  const badges = el("span","quota-badges");
  for (const m of rows) {
    const n = quotaOf(m)!;
    badges.append(el("span", n < 20 ? "low" : "", face(m.face), percent(n)));
  }
  return button([t("额度"), ...rows.map(m => speech(m))].join(", "), openQuota, "quota", el("span","sub",t("额度")), badges, icon("right"));
}
function card(m: Reading, latest: number) {
  const title = el("h3", "", face(m.face), m.name);
  if (m.plan) title.append(small(m.plan));
  const box = dye(el("article","quota-card",title),m.face), n = quotaOf(m);
  box.dataset.member = m.id;
  if (m.kind === "api") {
    box.append(el("b","balance",m.money?.left != null ? m.money.left + " " + (m.money.unit ?? "") : "— · " + lack(m)));
  } else if (n == null) box.append(el("div","", "— · " + lack(m)));
  else {
    for (const w of wins(m)) {
      const line = el("div","quota-window",el("span","",t(periods[w.name])));
      const bar = el("i",w.left < 20 ? "low" : "");
      bar.style.width = Math.max(0, Math.min(100, w.left)) + "%";
      line.append(el("div","quota-track",bar),el("span",w.left < 20 ? "low" : "",percent(w.left)),small(recovery(w)));
      line.setAttribute("role","img");
      line.setAttribute("aria-label",speech(m,w));
      box.append(line);
    }
    if (!m.ready) box.append(small(lack(m)));
  }
  const at = readAt(m);
  if (stale(at,latest)) box.append(small(t("{at} 读取",{at:quotaTime(at)})));
  if (m.refreshError?.why) box.append(el("span","low",m.refreshError.why));
  return box;
}


export class QuotaRefresh {
  pending = false;
  failed = false;
  private submitted = new Set<string>();

  sync(rows: Reading[]) {
    if (this.pending) return;
    const active = new Set(rows.filter(m => m.refreshing).map(m => m.id));
    for (const id of this.submitted) if (!active.has(id)) this.submitted.delete(id);
  }

  busy(rows: Reading[]) {
    // 电脑可能先回执再推送，别让其他设备发起的单家刷新挡住其余成员。
    return this.pending || rows.some(m => m.refreshing && this.submitted.has(m.id))
      || (rows.length > 0 && rows.every(m => m.refreshing));
  }

  async run(rows: Reading[], send: (arg: {id: string}) => Promise<unknown>) {
    if (this.busy(rows)) return;
    this.submitted = new Set(rows.filter(m => !m.refreshing).map(m => m.id));
    this.failed = false;
    if (!this.submitted.size) return;
    this.pending = true;
    try {
      const results = await Promise.allSettled([...this.submitted].map(async id => send({id})));
      this.failed = results.every(r => r.status === "rejected");
    } finally { this.pending = false; }
  }
}

export function openQuota() {
  const body = panel(t("额度"),close), head = body.previousElementSibling!;
  body.classList.add("quota-page");
  const refresh = button(t("刷新"), () => void check(), "tool quota-refresh", icon("refresh"), el("span","",t("刷新")));
  const notice = el("div","quota-notice");
  notice.setAttribute("role","status");
  head.append(refresh);
  let start: number | undefined;
  const batch = new QuotaRefresh();
  function status() {
    const {rows} = quotaBoard(desk.members);
    batch.sync(rows);
    const busy = batch.busy(rows);
    refresh.hidden = !canRefresh(desk);
    refresh.disabled = busy || !rows.length;
    notice.textContent = batch.failed ? t("刷新失败，请检查电脑连接") : "";
    const label = busy ? t("正在刷新") : t("刷新");
    refresh.setAttribute("aria-label",label);
    refresh.lastElementChild!.textContent = label;
  }
  async function check() {
    if (!canRefresh(desk)) return;
    const result = batch.run(quotaBoard(desk.members).rows, arg => call("member.check",arg));
    status();
    await result;
    status();
  }
  body.ontouchstart = e => { start = body.scrollTop <= 0 && e.touches.length === 1 ? e.touches[0].clientY : undefined; };
  body.ontouchend = e => {
    if (start != null && e.changedTouches[0].clientY - start > 72 && body.scrollTop <= 0) void check();
    start = undefined;
  };
  const cards = new Map<string,{data:string;node:HTMLElement}>();
  function current() {
    const top = body.scrollTop, { subs, apis, summary, days, first, tight, enough, latest } = quotaBoard(desk.members);
    const hero = el("div","quota-hero");
    if (first && tight) hero.append(quotaFish(first.face,tight.left));
    hero.append(el("strong","",summary));
    if (!enough && tight && recovery(tight,true)) hero.append(small(recovery(tight,true)));
    const list: Node[] = [hero,notice];
    if (latest) list.push(small(t("{at} 读取",{at:quotaTime(latest)})));
    function section(title: Word, rows: Reading[]) {
      if (!rows.length) return;
      list.push(el("h3","section-name",t(title)));
      for (const m of rows) {
        const data = JSON.stringify([m,stale(readAt(m),latest),new Date().toDateString()]);
        if (cards.get(m.id)?.data !== data) cards.set(m.id,{data,node:card(m,latest)});
        list.push(cards.get(m.id)!.node);
      }
    }
    section("订阅",subs); section("API",apis);
    if (days.length) {
      const chart = el("div","quota-chart");
      chart.setAttribute("role","img");
      chart.setAttribute("aria-label",days.join(", "));
      for (const n of days) {
        const bar = el("i");
        bar.style.height = 100*n/Math.max(1,...days)+"%";
        chart.append(bar);
      }
      list.push(el("h3","section-name",t("最近 7 天用量")),chart,small(t("今天 {n} token",{n:tokenCount(days[6])})));
    }
    status();
    body.replaceChildren(...list);
    body.scrollTop = top;
  }
  body.addEventListener("quota-change", current);
  current();
}
