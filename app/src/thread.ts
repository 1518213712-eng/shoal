import { decisions } from "./decisions";
import { hasStart, hasEnd, returned, missingResult, workPath, paths } from "./flow/metrics";
// 一条线上的内容怎么画：主对话一条，每个子 agent 的对话一条，画法是同一套。
import type { Item, Lead, Note, Step, Verb } from "../../product/contract";
import { lang, t } from "../../product/i18n";
import { latin } from "../../product/prose";
import { ai, jobChoice, cutOf, holdText, resetTime, effortsOf, jobsBefore, kb, leadAt, moment, date, hm, day, nameOfModel, sessions, span, tick, tidy, whoName, whyText, type Session, type Sub, type Talk } from "./data";
import { fileLink, filesOf, sentFilesHtml } from "./files";
import { cutBox, cutMid, pausePiece } from "./cut";
import { cleanTerminalText, inline, md } from "./md";
import { esc, ic, pieceLogo as logo, pair, spin, type Piece } from "./bits";

import { EFFORT, project, runs, S, stepParts } from "./state";
import { callName } from "./trace";
import { colorOf } from "./water";
import { rev, link, loadFailed, loadingOlder, loadSlow, need, partial } from "./live";

/** 自己发的长话只露开头，别把别人的回复挤出去。 */
const mine = (id: string, text: string) => {
  const clean = cleanTerminalText(text), lines = clean.split("\n"), long = lines.length > 12 || clean.length > 120, open = S.open.has(id);
  return `<p class="say${long && !open ? " short-message" : ""}">${clean.split("\n").map(inline).join("\n")}</p>${long ? `<button type="button" class="unfold" data-act="open" data-id="${esc(id)}" aria-expanded="${open}">${open ? t("收起") : t("展开全部")}</button>` : ""}`;
};

export const sesName = (s: Session) => `${callName(s.who)}${s.many ? ` ${s.ses}` : ""}`;
export const runOf = (u: Sub) => runs().find((r) => r.sub === u.id);
export const subWaitText = (u: Sub) => jobChoice(u.id) ? t("等你回答") : t("等你确认");
export const subWait = (u: Sub) => u.state === "wait" || runOf(u)?.status === "wait";
export const isExt = (k: Talk, u: Sub) => !!u.job.ext || !!k.raw.ses.find((x) => x.id === u.sid)?.ext;
/** 手里什么都没有。一闪就到的不说，免得每次打开都闪一行字。 */
const loading = (id:string): Piece[] => !loadFailed(id) && !loadSlow(id) ? [] : [dim("load", loadFailed(id)
  ? `${t("对话暂时无法加载")} <button type="button" class="btn" data-act="retryThread" data-id="${esc(id)}">${t("重新加载对话")}</button>` : t("正在加载对话"))];
const dim = (k: string, h: string): Piece => ({ k, h: `<p class="dim">${h}</p>` });
const files = sentFilesHtml;
const mi = (k: Talk, at: number, kind: "say" | "ask" | "cut", who?: string) => { const n = k.marks.findIndex((m) => m.kind === kind && Math.abs(m.ms - at) < 1500 && (!who || m.text === who)); return n < 0 ? "" : ` data-m="${n}"`; };
const clock = (from: number) => tick(Date.now() - from);

/** 估算思考引文在对话列里是否超过 6 行（按一行约 44 个汉字宽）。 */
function thinkLong(text: string): boolean {
  const lines = text.split("\n");
  if (lines.length > 6) return true;
  let total = 0;
  for (const ln of lines) {
    let w = 0;
    for (const ch of ln) w += ch.charCodeAt(0) > 127 ? 1 : 0.55;
    total += Math.max(1, Math.ceil(w / 44));
  }
  return total > 6;
}

/** 一步：成没成，点开看它拿到了什么。思考带正文时直接展示成引文。 */
function line(s: Step, who: string): string {
  if (s.verb === "think") {
    const thought = cleanTerminalText(s.out ?? "").trim();
    if (thought) {
      const long = thinkLong(thought), open = S.open.has(s.id);
      return `<li class="think-li"><blockquote class="think-q${long && !open ? " clamp" : ""}">${esc(thought)}</blockquote>${long ? `<button type="button" class="think-more" data-act="open" data-id="${s.id}" aria-expanded="${open}">${open ? t("收起") : t("展开全文")}</button>` : ""}</li>`;
    }
    const body = `${s.ok === undefined ? spin(who) : s.ok ? `<i class="ok1"></i>` : `<i class="no1" title="${t("此步骤失败")}"></i>`}<span>${t("思考")}</span>`;
    return `<li class="${s.ok === false ? "bad" : ""}"><p>${body}</p></li>`;
  }
  const open = S.open.has(s.id), [verb, what] = stepParts(s), label = pair([cleanTerminalText(verb), cleanTerminalText(what)]), failed = s.ok === false;
  const detail = s.out ? cleanTerminalText(s.out) : "";
  const why = detail.trim().split("\n")[0]?.slice(0,120) || t("没有返回错误详情");
  const elapsed = timings.get(s.id) ?? 0;
  const body = `${ic(actionIcon[s.verb])}<span>${label}</span><i class="step-result">${s.ok === undefined ? spin(who) : ic(failed ? "close" : "check")}${elapsed >= 1000 ? `<time>${tick(elapsed)}</time>` : ""}</i>${failed ? `<small class="step-fail" title="${esc(why)}">${esc(why)}</small>` : ""}`;
  return `<li title="${esc(cleanTerminalText(s.what))}" data-step="${esc(s.id)}" class="${failed ? "bad" : ""}">${s.out ? `<button type="button" data-act="open" data-id="${s.id}" aria-expanded="${open}">${body}</button>${open ? `<pre>${esc(detail)}</pre>` : ""}` : `<p>${body}</p>`}</li>`;
}

const actionIcon: Record<Verb, string> = { read: "file", edit: "edit", run: "terminal", search: "search", web: "web", think: "more", tool: "gear" };
const VERB_ORDER: Verb[] = ["think", "read", "edit", "run", "search", "web", "tool"];
const TOP_ORDER: Verb[] = ["read", "edit", "run", "search", "web", "tool", "think"];
const verbLabel = (v: Verb, n: number) => ({
  think: t("思考"),
  read: t("读 {n} 个文件", { n }),
  edit: t("改 {n} 个文件", { n }),
  run: t("运行 {n} 条命令", { n }),
  search: t("搜索 {n} 次", { n }),
  web: t("查网页 {n} 次", { n }),
  tool: t("调用 {n} 个工具", { n }),
})[v];

function summarizeSteps(list: Step[]): { text: string; icon: string } {
  const counts = new Map<Verb, number>();
  for (const s of list) counts.set(s.verb, (counts.get(s.verb) ?? 0) + 1);
  const parts = VERB_ORDER.filter((v) => (counts.get(v) ?? 0) > 0).map((v) => verbLabel(v, counts.get(v)!));
  let top: Verb = "tool", best = 0;
  for (const v of TOP_ORDER) {
    const n = counts.get(v) ?? 0;
    if (n > best) { best = n; top = v; }
  }
  return { text: parts.join(" · "), icon: actionIcon[top] };
}

// 合约只给开始时刻。仅对亲眼见过从运行到完成的步骤记录用时。
const timings = new Map<string, number>();
function observeStep(step: Step) {
  if (step.ok === undefined) timings.set(step.id, -1);
  else if (timings.get(step.id) === -1) timings.set(step.id, Date.now()-step.at);
  if (timings.size > 2048) timings.delete(timings.keys().next().value!);
}

// 记录上一帧仍在跑的步骤组，收起成一行概括时淡入不跳。
const liveSteps = new Set<string>();
function steps(i: Extract<Item, { t: "steps" }>, who: string, live: boolean): string {
  const open = S.open.has(i.id), bad = i.list.filter((s) => s.ok === false).length;
  i.list.forEach(observeStep);
  if (live) {
    liveSteps.add(i.id);

    const done = i.list.filter(s => s.ok !== undefined);
    if (!done.length) return "";
    const more = done.length - 4;
    return `<div class="steps stepflow">${more > 0 ? `<button type="button" data-act="open" data-id="${i.id}" aria-expanded="${open}">${open ? t("收起") : t("前面还有 {n} 步", { n: more })}${ic(open ? "down" : "right")}</button>` : ""}<ol>${(open ? done : done.slice(-4)).map(s=>line(s,who)).join("")}</ol></div>`;
  }
  const settled = liveSteps.delete(i.id);
  const { text, icon } = summarizeSteps(i.list);
  return `<div class="steps${settled ? " settled" : ""}"><button type="button" class="sum-btn" data-act="open" data-id="${i.id}" aria-expanded="${open}"><span class="sum-ic">${ic(icon)}</span><span class="sum-txt">${esc(text)}</span>${bad ? `<small class="amber">${t("{n} 步失败", { n: bad })}</small>` : ""}<span class="chev">${ic("right")}</span></button>${open ? `<ol>${i.list.map((s) => line(s, who)).join("")}</ol>` : ""}</div>`;
}

/** 对话正在跑时最下面那一行：保留单一 span 和 time 给 bits.ts 增量更新，避免每秒重播呼吸和虚线动效。 */
function running(who: string, from: number, now: string | undefined, group?: Item, busyJobs: Sub[] = []): Piece {
  const active = group?.t === "steps" ? group.list.findLast(s=>s.ok === undefined) : undefined;
  if (active) from = active.at;
  if (busyJobs.length && !active) {
    const uniq = [...new Map(busyJobs.map((u) => [u.job.who, u])).values()];
    const icons = uniq.slice(0, 4).map((u) => logo(u.who, 14)).join("");
    const names = uniq.map((u) => ai(u.job.who).name).join(t("、"));
    return {
      k: "now",
      h: `<div class="runline"><em class="run-vis"><i class="run-boss breathe">${logo(who, 16)}</i><i class="run-dots" aria-hidden="true"><b></b><b></b><b></b><b></b><b></b><b></b></i><i class="run-crew">${icons}</i></em><span>${esc(t("等 {names} 交回", { names }))}</span><time>${clock(from)}</time></div>`,
    };
  }
  const step = active;
  if (step && step.ok === undefined) {
    const name = cleanTerminalText(step.what);
    now = { read: t("正在读 {name}", { name }), edit: t("正在改 {name}", { name }), run: t("正在运行 {name}", { name }), search: t("正在搜索"), web: t("正在查网页"), think: t("在想"), tool: name }[step.verb];
  }
  return {
    k: "now",
    h: `<div class="runline"><em class="run-vis"><i class="run-boss breathe">${logo(who, 16)}</i></em><span>${esc(cleanTerminalText(now || t("在想")))}</span><time>${clock(from)}</time></div>`,
  };
}

const activeGroup = (l: Item[], from: number) => l.findLast((i) => i.t === "steps" && i.at >= from);

// 流式输出只让末尾新增的纯文本淡入，避免整段重画闪一下，也不拆断标签和实体。
// 消息从历史缓存淘汰时，渲染结果也必须能释放。相同长度的修订仍然需要重画。
const streamCache = new WeakMap<Item, { text:string; html:string; lang:string; streaming:boolean }>();
function speech(i: Extract<Item, { t: "say" }>, live: boolean): string {
  const streaming = !!(live && i.live), prev = streamCache.get(i);
  if (prev && prev.text === i.text && prev.lang === lang() && prev.streaming === streaming) return prev.html;
  const source=cleanTerminalText(i.text), base = md(source,false,0,streaming);
  const lat = latin(source) ? " lat" : "", html = streaming ? `<div class="say streaming${lat}">${base}</div>` : `<div class="say${lat}">${base}</div>`;
  // 越长的越不能省：旁边每来几个字就重画一次，长回复每次从头解析最费
  streamCache.set(i, {text:i.text, html, lang:lang(), streaming});
  return html;
}

/** was：这条说明之前，总控用的是哪个模型、开着什么。 */
function note(n: Note, was?: Lead): string {
  switch (n.k) {
    case "renew": return t("上下文已满，已带上前文结论新开对话");
    case "compact": return t("上下文已自动压缩");
    case "back": return t("应用曾中途退出，已自动继续");
    case "older": return t("更早的 {n} 条没有读进来", { n: n.n });
    case "swap": return t("{a} {why}，已由 {b} 接替", { a: ai(n.from).name, b: ai(n.to).name, why: whyText(n.why) });
    case "lead": {
      if ("mode" in n && (n.mode === "solo" || n.mode === "split"))
        return n.mode === "solo" ? t("已切换到单独") : t("已切换到分工");
      const m = nameOfModel(n.to, n.model), can = (effortsOf(n.to, n.model)?.length ?? 0) > 1, to = can ? t("{name} · {model}，推理强度{e}", { name: ai(n.to).name, model: m, e: EFFORT(n.effort) }) : t("{name} · {model}", { name: ai(n.to).name, model: m });
      // 只拨了开关的，说开关就够；连模型都没换还写一遍「调整为」，看不出改了什么
      const same = !!was && was.who === n.to && was.model === n.model && was.effort === n.effort;
      const flips = [!!was?.ultracode !== !!n.ultracode ? (n.ultracode ? t("已开启 ultracode") : t("已关闭 ultracode")) : "", was && !!was.fast !== !!n.fast ? (n.fast ? t("已开启快速模式") : t("已改回标准速度")) : ""].filter(Boolean);
      const moved = n.from !== n.to ? t("总控由 {a} 更换为 {to}", { a: ai(n.from).name, to }) : same && flips.length ? "" : t("总控调整为 {to}", { to });
      return [moved, ...flips].filter(Boolean).join(t("，"));
    }
    case "bring": return [n.notes || n.files ? t("已载入共同记忆：{list}", { list: kb(n.notes, n.files) }) : "", n.talk ? t("承接「{title}」的结论", { title: n.talk }) : ""].filter(Boolean).join(t("，"));
  }
}
function notePiece(id: string, n: Note, sub = false, was?: Lead): Piece {
  if (n.k === "compact") {
    // 中文按「万」、英文按「k」说，同一个数各写各的
    const tip = n.before ? (lang() === "en" ? t("压缩前约 {n} token", { n: `${Math.round(n.before / 1000)}k` }) : t("压缩前约 {n} 万 token", { n: (n.before / 10000).toFixed(1).replace(/\.0$/, "") })) : "";
    return { k: id, h: `<p class="rule-note"${tip ? ` title="${esc(tip)}"` : ""}><span>${esc(t("上下文已自动压缩"))}</span></p>` };
  }
  if (n.k === "older") {
    return { k: id, h: `<p class="rule-note"><span>${esc(t("更早的 {n} 条没有读进来", { n: n.n }))}</span></p>` };
  }
  const icon = sub ? (n.k === "swap" ? "swap" : "right") : (n.k === "bring" ? "book" : n.k === "swap" || n.k === "lead" ? "swap" : "right");
  return dim(id, `${ic(icon)}${esc(note(n, was))}`);
}

function duration(ms: number) {
  const seconds = Math.round(ms / 1000);
  if (seconds && seconds % 3600 === 0) return t("{n} 小时", { n: seconds / 3600 });
  if (seconds && seconds % 60 === 0 && seconds < 3600) return t("{n} 分钟", { n: seconds / 60 });
  return span(ms);
}
const ended = (i: Extract<Item, { t: "end" }>) => [t("耗时 {t}", { t: duration(i.ms) }), i.jobs ? t("派发 {n} 项任务", { n: i.jobs }) : "", i.files ? t("修改 {n} 个文件", { n: i.files }) : ""].filter(Boolean).join(t("，"));

/** 额度用完停着的：等到几点，和改主意的按钮。 */
const moveBtn = (k: Talk, u: Sub) => `<button type="button" data-act="move" data-id="${u.id}" data-t="${k.id}">${t("不等了，改派给其他成员")}</button>`;
/** 正在做的、排着的都能单独停；等着你点头的也一样。 */
const stopBtn = (k: Talk, u: Sub) => `<button type="button" class="jstop" data-act="halt" data-id="${u.id}" data-t="${k.id}" title="${t("停止这项任务")}" aria-label="${esc(t("停止「{title}」", { title: u.title }))}"><i class="sq"></i></button>`;
/** 一组活做到哪儿了：几件交回来、几件在做、几件等你。没有的那几样不提。 */
export function tally(l: Sub[]): string {
  const n = { back: 0, missing: 0, work: 0, ask: 0, held: 0, lost: 0 };
  for (const u of l) n[u.cut ? "lost" : u.state === "done" ? returned(u.job) ? "back" : "missing" : subWait(u) ? "ask" : u.job.hold ? "held" : "work"]++;
  return [n.missing && t("{n} 未收到结果", { n: n.missing }), n.back && t("{n} 已交回", { n: n.back }), n.work && t("{n} 在做", { n: n.work }), n.ask && (l.some(u => jobChoice(u.id)) ? t("{n} 项等你处理", { n: n.ask }) : t("{n} 等你确认", { n: n.ask })), n.held && t("{n} 等额度", { n: n.held }), n.lost && t("{n} 没做完", { n: n.lost })].filter(Boolean).join(" · ");
}
/**
 * 派出去的一组活。顶部是派给几位、交回来几位；每行一件，行底是它的航迹。
 * 秒表、正在干什么、航迹每一刻都在变，都由 tracks.ts 直接改在原地：这里拼出来的只跟着状态变，
 * 不然整张卡片每秒换一遍，停在上面的鼠标和键盘位置都会丢。
 */
// 正文逐字到达时派活卡通常没有变化。模型、权限和任务更新会递增 rev.n。
const teamCache=new WeakMap<Item,{key:string;html:string}>();
function teamHtml(k:Talk,i:Extract<Item,{t:"team"}>) {
  const key=[rev.n,lang(),S.night,S.open.has(i.id),S.open.has("groups-"+i.id),i.jobs.join(",")].join("/");
  const hit=teamCache.get(i);
  if (hit?.key===key) return hit.html;
  const html=team(k,i.jobs,i.id);
  teamCache.set(i,{key,html});
  return html;
}
function team(k: Talk, ids: string[], key: string): string {
  // 旧版恢复偶尔会把同一条 team 事件重复送达。job id 是唯一键，显示层折叠重复项，
  // 原始事件仍留在记录里，便于下次恢复继续使用。
  const l = [...new Set(ids)].map((id) => k.subs.find((u) => u.id === id)).filter((u): u is Sub => !!u);
  if (!l.length) return "";

  const t0 = Math.min(...l.filter(u=>hasStart(u.job)).map((u) => u.job.from)), t1 = Math.max(...l.map((u) => u.job.to ?? u.job.from));
  const complete = l.every(u => returned(u.job));
  const expanded = S.open.has(key);
  const total = l.every(u => hasEnd(u.job)) ? t("用时 {t}", { t: duration(t1-t0) }) : "";
  const summary = complete ? `<button type="button" class="team-summary" data-act="open" data-id="${esc(key)}" aria-expanded="${expanded}">${logo(k.boss,16)}${t("{n} 件都交回了",{n:l.length})}${total ? " · "+total : ""}${ic(expanded ? "down" : "right")}</button>` : "";
  if (complete && !expanded) return `<div class="team">${summary}</div>`;
  const sum = !complete ? tally(l) : l.length > 1 && t1 > t0 ? t("全部交回，共 {t}", { t: tick(t1 - t0) }) : "";
  const grouped = l.length>8 && !S.open.has("groups-"+key);
  const groupToggle = l.length>8 ? `<button class="fl-expand" type="button" data-act="open" data-id="groups-${esc(key)}" aria-expanded="${!grouped}">${grouped?t("查看 {n} 件",{n:l.length}):t("收起")}</button>` : "";
  const head = `<div class="team-h">${logo(k.boss, 16)}<span>${esc(ai(k.boss).name)} · ${t("总控")}</span><small class="tk-sum">${esc(sum)}</small>${groupToggle}</div>`;
  const axis = `<section class="fl-lead"><span>${Number.isFinite(t0)?moment(t0):""}</span><div class="fl-axis"></div><time class="tk-end"></time></section>`;
  if (grouped) {
    const groups=paths(l.map(u=>u.job)).map(group=>{
      const j=group[0], name=ai(j.who).name;
      return `<button type="button" class="fl-person" data-act="open" data-id="groups-${esc(key)}" style="--who:${colorOf(j.who)}" title="${esc(group.map(x=>x.title).join(" · "))}"><span>${logo(j.who,16)}${esc(name)}</span><canvas class="trk" data-job="${esc(j.id)}" data-group="${esc(JSON.stringify(group.map(x=>x.id)))}" role="img" aria-label="${esc(name)} · ${t("{n} 件",{n:group.length})}"></canvas><span>${t("{n} 件",{n:group.length})}</span></button>`;
    }).join("");
    return `<div class="team fl-team">${summary}${head}${axis}${groups}</div>`;
  }
  const rows = l.map((u, n) => {
    const wait = subWait(u), working = u.state === "work" && !wait && !u.job.hold;
    const icon = working ? `<i class="breathe" style="--bp:-${(800 + n * 350) % 1600}ms">${logo(u.who, 20)}</i>` : logo(u.who, 20);
    const name = whoName(u.who), model = u.model ? nameOfModel(u.job.who, u.model) : "", showModel = !!model && model !== name;
    const long = hasEnd(u.job) ? u.job.to! - u.job.from : -1, when = long < 0 ? "" : ` title="${esc(t("{a} 到 {b}，用时 {t}", { a: moment(u.job.from), b: moment(u.job.to!), t: duration(long) }))}"`;
    const hold = !wait && u.state === "work" ? u.job.hold : undefined;
    const status = hold
      ? `<em class="jm-st" title="${esc(holdText(hold.until))}">${t("等待额度恢复")}</em>`
      : wait
      ? `<em class="jm-st jm-wait" title="${subWaitText(u)}" aria-label="${subWaitText(u)}"><i class="jm-dot"></i></em>`
      : u.state === "work"
        ? `<em class="jm-st jm-work">${spin(u.who)}<time data-since></time></em>`
        : u.cut
          ? `<em class="jm-st jm-cut amber"${when}>${ic("close")}<span>${esc(whyText(u.cut))}</span></em>`
          : !returned(u.job) ? `<em class="jm-st">${t("未收到结果")}</em>`
          : `<em class="jm-st jm-ok"${when || ` title="${t("已交回")}"`}>${ic("check")}${long < 0 ? "" : `<time>${tick(long)}</time>`}</em>`;
    const first = gist(u.result), can = u.state !== "done" && !u.job.ext;
    const res = u.state === "done" && !u.cut ? (first ? esc(first) : !returned(u.job) ? t("未收到结果") : "") : "";
    const title = [esc(name),showModel?esc(model):"",esc(u.title),res].filter(Boolean).join(" · ");
    const track=hasStart(u.job) ? `<canvas class="trk" data-job="${esc(u.id)}" role="img" aria-label="${title}"></canvas>` : "<span></span>";
    return `${can ? '<div class="jline">' : ""}<button type="button" class="jrow" data-act="sub" data-job="${esc(u.id)}" data-id="${esc(u.id)}" data-t="${esc(k.id)}" style="--who:${colorOf(u.who)};--i:${n}" title="${title}"><span class="jm-top">${icon}<span class="jm-who">${esc(name)}</span><span class="jm-title">${esc(u.title)}</span></span>${track}${status}${u.state !== "done" && !hold ? '<small class="jm-res jm-now"></small>' : ""}</button>${can ? `${stopBtn(k,u)}</div>` : ""}${hold ? `<p class="jm-hold"><span>${esc(holdText(hold.until))}</span>${moveBtn(k,u)}</p>` : ""}`;
  }).join("");
  return `<div class="team fl-team">${summary || head}${axis}${rows}</div>`;
}

/** 回复里提到的文件接在这段话下面；还在往外写的时候先不找。 */
const got = (out: Piece[], i: Extract<Item, { t: "say" }>, live: boolean, eager: boolean) => { const h = live && i.live ? "" : filesOf(i,eager); if (h) out.push({ k: `${i.id}f`, h }); };

/** 主对话。 */
function historyStart(id: string, l: Item[], limit: number, out: Piece[]) {
  const start = Math.max(0, l.length - limit), more = partial(id);
  // 只取了末尾时不知道前面还有几条，不写数
  if (start || more) out.push({k:"older", h: more && loadingOlder(id)
    ? `<button type="button" class="btn earlier" disabled>${t("正在加载更早的消息")}</button>`
    : `<button type="button" class="btn earlier" data-act="olderItems">${t("加载更早的消息")}${more ? "" : ` · ${start}`}</button>`});
  return start;
}
/** 只有一轮的最后一段正文提供整段操作，工具步骤和思考不带进引用。 */
const formatters=new Map<string,Intl.DateTimeFormat>();
function fullTime(at:number) {
  const locale=lang();
  if (!formatters.has(locale)) formatters.set(locale,new Intl.DateTimeFormat(locale,{dateStyle:"short",timeStyle:"medium"}));
  return formatters.get(locale)!.format(at);
}
const receipts=new WeakMap<Item,{key:string;piece:Piece}>();
function receipt(k:Talk, part:Extract<Item,{t:"say"}>, end?:Extract<Item,{t:"end"}>):Piece {
  const lead=leadAt(k,part.at), label=ai(lead.who).name;
  const key=[rev.n,lang(),k.raw.rounds.at(-1)?.from,part.at,lead.model,label,end?.ms,end?.jobs,end?.files,day(part.at)].join("/");
  const cached=receipts.get(part);
  if (cached?.key===key) return cached.piece;
  const when = day(part.at);
  const stamp = when === t("今天") ? hm(part.at) : (when === t("昨天") ? when : date(part.at)) + " " + hm(part.at);
  const round = end && k.raw.rounds.findLast(r => r.from <= part.at);
  const paths = end?.files && round ? [...new Set(k.raw.jobs.filter(j => j.from >= round.from && j.to && j.to <= end.at).flatMap(j => j.files.map(f => workPath(f,j.dir || project().raw?.path))))] : [];
  const known = end && paths.length && paths.length === end.files;
  const stats = end && (end.jobs || end.files || end.ms >= 60000) ? ended(known ? {...end,files:0} : end) : "";
  const changes = known ? `<details class="reply-files"><summary>${t("修改 {n} 个文件", {n:paths.length})}</summary>${paths.map(f => fileLink(f,tidy(f,project().raw?.path ?? ""))).join("")}</details>` : "";
  const copy=t("复制回复"), quote=t("引用到输入框");
  const piece={k:part.id+"-receipt",h:`<div class="receipt" data-latest="${part.at >= (k.raw.rounds.at(-1)?.from ?? Infinity)}"><span class="origin" title="${esc(nameOfModel(lead.who,lead.model))}">${logo(lead.who,14)}${esc(label)}</span><time title="${fullTime(part.at)}">${stamp}</time>${stats ? `<span class="result-stats">${esc(stats)}</span>` : ""}
    ${changes}<span class="actions"><button type="button" data-act="copyReply" data-id="${esc(part.id)}" title="${copy}" aria-label="${copy}"><svg viewBox="0 0 16 16" class="ic" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10 3.5V3Q10 2 9 2H3Q2 2 2 3v6q0 1 1 1h.5"/></svg></button><button type="button" data-act="quoteReply" data-id="${esc(part.id)}" title="${quote}" aria-label="${quote}"><svg viewBox="0 0 16 16" class="ic" aria-hidden="true"><path d="M5.7 5 2.4 8l3.3 3M2.5 8h7.3c2 0 3-1.2 3-3V3.4"/></svg></button></span></div>`};
  receipts.set(part,{key,piece});
  return piece;
}

function record(title:string, result:string, at:number, anchor="") {
  return `<div class="answer-line"${anchor}><b>${esc(result)}</b> · <span title="${esc(title)}">${esc(title)}</span> · <time>${moment(at)}</time></div>`;
}
function dateLine(l: Item[], idx:number, out:Piece[]) {
  const cur = l[idx]!, prev = l[idx-1];
  if (prev && cur.at > prev.at && cur.at >= new Date(prev.at).setHours(24,0,0,0)) {
    out.push({k:cur.id+"day",h:`<p class="turn date"><span>${new Date(cur.at).toLocaleDateString(lang())}</span></p>`});
  }
}
let observed = "", quietSince = 0;
document.addEventListener("click", e => {
  if ((e.target as Element).closest("[data-wait-more]")) {
    quietSince = Date.now();
    (e.target as Element).closest(".quiet-turn")?.remove();
  }
});
function waiting(k: Talk, l: Item[], from: number, now: string | undefined): Piece[] {
  const tail = l.at(-1), step = tail?.t === "steps" && tail.list.at(-1);
  const key = [k.id,from,tail?.id,tail?.t === "say" && tail.text.length,
    step && step.id,step && step.ok,now,...k.subs.map(u => [u.id,u.state,u.steps,u.job.trail?.at])].join("/");
  const time = Date.now();
  if (observed !== key || !link.on || document.hidden) { observed = key; quietSince = time; }
  if (time - quietSince < 90000) return [];
  return [{k:"quiet",h:`<p class="dim quiet-turn"><span>${t("90 秒没有动静")}</span><button type="button" data-act="pauseWork">${t("停止")}</button><button type="button" data-wait-more>${t("再等等")}</button></p>`}];
}
export function talkPieces(k: Talk, limit = 120, end = Infinity): Piece[] {
  const l = need(k.id); if (!l) return loading(k.id);
  if (k.state !== "work" || k.raw.pause || k.raw.quotaWait) observed = "";
  const live = k.state !== "done", out: Piece[] = [], last = cutOf(k);
  const from = k.raw.rounds.at(-1)?.from ?? k.at, active = k.state === "work" ? activeGroup(l, from) : undefined;
  const start = historyStart(k.id, l, limit, out);
  const receipts = decisions.page(k.id, start || partial(k.id) ? l[start]?.at ?? Infinity : -Infinity, l[end]?.at ?? Infinity);
  let cursor = 0;
  function merge(before: number) {
    while (cursor < receipts.length && receipts[cursor]!.at < before) {
      const d = receipts[cursor++]!;
      const label = d.action === "no" ? t("拒绝") : d.action === "always" ? t("本项目始终允许") :
        d.action === "talk" ? t("这段对话里都允许") : t("允许一次");
      out.push({ k:d.id, h:record(d.title,label,d.at) });
    }
  }
  for (let idx = start; idx < l.length && idx < end; idx++) {
    if (cursor < receipts.length) merge(l[idx]!.at);
    const i = l[idx]!;
    dateLine(l,idx,out);
    switch (i.t) {
      case "me": if (i.wait) break; if (i.mid) out.push({ k: `${i.id}m`, h: `<small class="midx">${t("执行中插入")}</small>` }); out.push({ k: i.id, h: `<div class="me"${mi(k, i.at, "say")}>${mine(i.id, i.text)}${i.files?.length ? files(i.files) : ""}</div>` }); break;
      case "say": {
        out.push({ k: i.id, h: speech(i, k.state === "work") });
        got(out, i, k.state === "work",idx>=l.length-28);
        const next=l[idx+1];
        if (!(i.live && k.state==="work") && (!next || next.t==="end" || next.t==="me" || next.t==="cut")) {
          if (next?.t === "end" && cursor < receipts.length) merge(next.at);
          out.push(receipt(k,i,next?.t==="end" ? next : undefined));
          if (next?.t==="end") idx++;
        }
        break;
      }
      case "steps": { const h = steps(i,k.boss,i === active); if (h) out.push({ k:i.id,h }); break; }
      case "team": { const h = teamHtml(k,i); if (h) out.push({ k: i.id, h }); break; }
      case "picked": out.push({ k:i.id,h:record(i.ask,i.text,i.at,mi(k,i.at,"ask",i.ask.slice(0,80))) }); break;
      case "note": {
        const piece = notePiece(i.id, i.note, false, i.note.k === "lead" ? k.leads[k.leads.findLastIndex((x) => x.at <= i.at) - 1] : undefined);
        if (i.note.k === "older") out.unshift(piece); else out.push(piece);
        break;
      }
      case "cut": {
        if (i.why === "quota" && !i.done && k.raw.quotaWait && i === l.findLast(x => x.t === "cut")) {
          const at = k.raw.quotaWait.until;
          const next = at ? t("预计 {at} 恢复，届时自动接着做", { at: resetTime(at) }) : t("恢复时间未知，每半小时重试一次");
          out.push({ k: i.id, h: `<p class="jm-hold own"><span>${t("等待额度恢复")} · ${esc(next)}</span><button type="button" data-act="resume">${t("现在接着做")}</button><button type="button" data-act="unwait">${t("不等了")}</button></p>` });
          break;
        }
        const hasAfter = live || l.slice(idx + 1).some((x) => !(x.t === "me" && x.wait));
        if (i.why === "you" && hasAfter) out.push(cutMid(i.id, mi(k, i.at, "cut")));
        else out.push(cutBox(i.id, whyText(i.why), i.at, i.text, !i.done && !live && !!last && i === l.findLast((x) => x.t === "cut"), mi(k, i.at, "cut")));
        break;
      }
      case "memo": { const on = project().memo.some((x) => x.id === i.kept); out.push({ k: i.id, h: `<p class="dim memo-in">${ic("book")}<span>${on ? `${t("已记入共同记忆：")}${esc(i.text)}` : t("未记入共同记忆")}</span>${on ? `<button type="button" data-act="unkeep" data-id="${i.kept}">${t("撤销记录")}</button>` : ""}</p>` }); }
    }
  }
  merge(Infinity);
  if (end < l.length) return out;
  const paused = pausePiece(k);
  if (paused) return [...out, paused];
  if (k.state === "work" && !k.raw.quotaWait) {
    const me = runs().find((r) => r.id === k.boss && !r.sub);
    const all = k.subs.filter((u) => u.state === "work"), busyJobs = all.filter((u) => !u.job.hold);
    if (all.length && !busyJobs.length && (!me || me.status === "think")) return out;
    const now = me?.status !== "think" ? me?.now : "";
    out.push(running(k.boss, from, now, busyJobs.length && me?.status === "think" ? undefined : active, busyJobs), ...waiting(k,l,from,now));
  }
  return out;
}

/** 总控和一个子 agent 的对话窗口：同一个对话里接过的活依次排下来，满了就指向新开的那个。 */
export function subPieces(k: Talk, u: Sub, limit = 120, end = Infinity): Piece[] {
  observed = "";
  const all = sessions(k), s = all.find((x) => x.sid === u.sid)!, next = all.find((x) => x.who === s.who && x.ses === s.ses + 1), prev = all.find((x) => x.who === s.who && x.ses === s.ses - 1), l = need(s.sid);
  const ext = isExt(k, u);
  const elapsed = hasEnd(u.job) && !missingResult(u.job) ? duration(u.job.to! - u.job.from) : hasStart(u.job) && u.state === "work" ? `<time data-room-clock></time>` : "";
  const stats = [missingResult(u.job) ? t("未收到结果") : "", elapsed, t("{n} 步", { n: u.steps })].filter(Boolean).join(" · ");
  const out: Piece[] = [{ k: "room", h: `<div class="room" style="--who:${colorOf(s.who)}">${logo(s.who, 28)}<span><b>${esc(sesName(s))}</b><small>${stats}</small><small>${esc(t("{model}，由 {boss} 调度", { model: nameOfModel(u.job.who, u.model), boss: ai(k.boss).name }))}</small></span><p><small>${t("上下文 {n}%", { n: s.ctx })}</small><i class="gauge" style="--p:${s.ctx}%"></i></p></div>` }];
  if (u.state === "done" && (u.result || u.job.files.length)) {
    const changes = u.job.files.length ? `<details class="reply-files"><summary>${t("看改动")}</summary>${u.job.files.map(f => fileLink(workPath(f,u.job.dir || project().raw?.path),tidy(f, project().raw?.path ?? ""))).join("")}</details>` : "";
    out.push({k:"room-result", h:`<div class="room-result">${esc(gist(u.result))}${changes}</div>`});
  }
  if (ext) out.push({ k: "ext-note", h: `<p class="dim ext-note">${t("在别处派的活，从对话记录里读到，只能看")}</p>` });
  if (!l) return [...out, ...loading(s.sid)];
  const headLen = out.length;
  if (prev?.full) out.push({ k: "from", h: `<p class="turn"><span>${t("上一段上下文已达 {n}%，此段承接其结论新开", { n: prev.ctx })}</span></p>` });
  // 这条线里总控说的每一句是一件活，按先后对上
  const last = s.jobs.at(-1)!, r = runOf(last), active = last.state === "work" ? activeGroup(l, last.job.from) : undefined;
  const start = historyStart(s.sid, l, limit, out);
  let n = partial(s.sid) ? jobsBefore(s.jobs, l) - 1 : -1, job: Sub | undefined;
  for (let i=0; i<start; i++) { const it=l[i]!; if (it.t==="say" && it.by) n++; }
  if (n>=0) job = s.jobs[Math.min(n, s.jobs.length-1)];
  for (let idx = start; idx < l.length && idx < end; idx++) {
    const i = l[idx]!;
    dateLine(l,idx,out);
    if (i.t === "say" && i.by) {
      const first = n < 0; job = s.jobs[Math.min(++n, s.jobs.length - 1)];
      if (!first) out.push({ k: `${i.id}t`, h: `<p class="turn"><span>${(job?.job.ext ? t("又派了一件") : t("沿用当前对话，已派发新任务"))}</span></p>` });
      out.push({ k: `${i.id}b`, h: `<p class="from">${logo(k.boss, 16)}${esc(ai(k.boss).name)}<time>${moment(i.at)}</time></p>` });
      const clean = cleanTerminalText(i.text), long = clean.length > 600 && !S.open.has(i.id);
      out.push({ k: i.id, h: `<div class="me left" data-job="${job?.id ?? ""}"><div class="say${latin(clean) ? " lat" : ""}">${md(long ? `${clean.slice(0, 480)}…` : clean)}</div>${clean.length > 600 ? `<button type="button" class="unfold" data-act="open" data-id="${i.id}">${long ? t("展开全部") : t("收起")}</button>` : ""}</div>` });
      out.push({ k: `${i.id}w`, h: `<p class="from">${logo(s.who, 16)}${esc(callName(s.who))}</p>` });
      continue;
    }
    if (i.t === "say") { out.push({ k: i.id, h: speech(i, last.state === "work") }); got(out, i, last.state === "work",idx>=l.length-28); }
    else if (i.t === "steps") { const h = steps(i,s.who,i === active); if (h) out.push({ k:i.id,h }); }
    else if (i.t === "picked") out.push({k:i.id,h:record(i.ask,i.text,i.at)});
    else if (i.t === "note") {
      const piece = notePiece(i.id, i.note, true);
      if (i.note.k === "older") out.splice(headLen, 0, piece); else out.push(piece);
    }
    else if (i.t === "cut") {
      const hasAfter = last.state === "work" || idx < l.length - 1;
      if (i.why === "you" && hasAfter) out.push(cutMid(i.id));
      else out.push(cutBox(i.id, whyText(i.why), i.at, i.text, false));
    }
    else if (i.t === "end") {
      const current = job ?? u;
      const label = missingResult(current.job) ? t("未收到结果")
        : returned(current.job) ? t("交回给 {boss}", { boss: esc(ai(k.boss).name) }) + t("，") + ended(i) : ended(i);
      out.push({ k: i.id, h: `<p class="end">${label}</p>` });
    }
  }
  if (end < l.length) return out;
  if (last.job.files.length && last.state === "done") out.push({ k: "files", h: `<p class="dim flist">${ic("file")}<span>${last.job.files.map((f) => fileLink(workPath(f,last.job.dir || project().raw?.path), tidy(f, project().raw?.path ?? ""))).join(t("、"))}</span></p>` });
  if (last.job.hold) out.push({ k: "hold", h: `<p class="jm-hold own"><span>${esc(holdText(last.job.hold.until))}</span>${last.state === "work" ? moveBtn(k, last) : ""}</p>` });
  else if (last.state === "work") out.push(running(s.who, last.job.from, r?.called ? t("任务派发中") : r?.status === "think" ? "" : r?.now, active));
  if (next) out.push({ k: "next", h: `<button type="button" class="next" data-act="sub" data-id="${next.jobs[0]!.id}" data-t="${k.id}">${s.full ? t("当前对话上下文已满，后续内容见 {name}", { name: esc(sesName(next)) }) : t("后续内容见 {name}", { name: esc(sesName(next)) })}${ic("right")}</button>` });
  return out;
}

// 派活结论取第一句有内容的话：转述的工人常先写一行「Codex 输出：」「Codex 的输出如下（原文）：」，跳过这类开头和标题
function gist(text: string) {
  const lines = cleanTerminalText(text).split("\n").map((x) => x.replace(/[#*`>|]/g, "").replace(/^\s*[-•]\s*/, "").trim()).filter(Boolean);
  return lines.find((x) => !(/[:：]$/.test(x) && x.length <= 40) && !/^-{3,}$/.test(x)) ?? lines[0] ?? "";
}
