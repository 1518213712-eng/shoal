import { missingResult } from "./flow/metrics";
// 项目总览：项目规模、消耗与额度、对话脉络、在别处开的对话。
import { askJobs } from "../../product/asks";
import "./home.css";
import type { RoutingNote } from "../../hub/src/pool/pool";
import { unread, total, type Effort, type Outside } from "../../product/contract";
import { EFFORT, project, runs, S, stateOf } from "./state";
import { t as tr } from "../../product/i18n";
import { adjustedLanes, recoveryText, ago, refresh, say, ai, apis, baseOf, cutOf, down, dry, dryWhy, effortsOf, workerLevels, family, here, leadAt, left, leftText, moment, nameOfModel, percent, provOf, resetOf, sessions, uses, whyDown, whyText, type Mark, type Project, type Sub, type Talk } from "./data";
import { A, call, link } from "./live";
import { dayName, kilo } from "./charts";
import { fold } from "./bits";
import { Figure, person } from "./person";
import { drawMap } from "./tracks";
import { colorOf, splash } from "./water";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q);
const logo = (id: string, n = 18) => `<img class="logo" data-ai="${baseOf(id)}" src="${esc(ai(id).icon)}" width="${n}" height="${n}" alt="">`;
const MORE = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.500 8h.01M8 8h.01M12.500 8h.01"/></svg>`;
/** 点击去哪儿，由外面接上。 */
export const nav = { talk: (_: Talk) => {}, sub: (_t: Talk, _u: Sub) => {}, mark: (_t: Talk, _m: Mark) => {} };

// 5×7 的点阵字，和鲨鱼身上的格子是同一种
const FONT: Record<string, number[]> = { 0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31], 3: [31, 2, 4, 2, 1, 17, 14], 4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14], 6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8], 8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 2, 12], ".": [0, 0, 0, 0, 0, 2, 2], k: [16, 16, 18, 20, 24, 20, 18], M: [17, 27, 21, 21, 17, 17, 17] };
export function matrix(text: string, px = 6) {
  let x = 0, out = "";
  const w = +(px - 0.8).toFixed(2);
  for (const ch of text) {
    const rows = FONT[ch] ?? FONT[0], from = ch === "." ? 3 : 0, n = ch === "." ? 2 : 5;
    rows.forEach((bits, r) => { for (let c = from; c < from + n; c++) if ((bits >> (4 - c)) & 1) out += `<rect x="${(x + c - from) * px}" y="${r * px}" width="${w}" height="${w}" class="y" style="--d:${(x + c + (6 - r)) * 12}ms"/>`; });
    x += n + 1;
  }
  const W = Math.max(0, (x - 1) * px), H = 7 * px;
  return `<svg class="matrix" style="margin-left:${text.startsWith("1") ? -px : 0}px" role="img" aria-label="${text}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out}</svg>`;
}

/** 数变了只翻变掉的那几格：不亮了的翻走，新亮的翻出来，没变的不动。 */
function flip(dd: HTMLElement, text: string) {
  const lit = () => new Map([...dd.querySelectorAll("rect:not(.off)")].map((r) => [`${r.getAttribute("x")},${r.getAttribute("y")}`, r]));
  const was = lit(); dd.innerHTML = matrix(text); const now = lit();
  for (const [at, r] of now) if (!was.has(at)) r.classList.add("on");
  for (const [at, r] of was) if (!now.has(at)) { r.setAttribute("class", "off"); dd.firstElementChild!.append(r); }
}

let figure: Figure | null = null;
const aim = { x: 0, y: 0 };
addEventListener("pointermove", (e) => { aim.x = (e.clientX / innerWidth) * 2 - 1; aim.y = (e.clientY / innerHeight) * 2 - 1; }, { passive: true });
/** 打字的时候，空项目里那个人身上的光走得快一点。 */
export const stir = () => { if (figure) figure.rush = Math.min(1, figure.rush + 0.3); };
let built = "";
export function leaveHome() { if (!built && !current) return; clearTimeout(owed); current = pending = built = ""; request++; figure?.end(); figure = null; }

// ---------- 总览 ----------
/** 模型和推理强度：「Opus 5.5 ▮▮▮▯▯ 高」。格子和输入栏里选强度的是同一种；强度调不了的模型只写名字。 */
function mix(who: string, model: string, effort: Effort, child = false): string {
  const can = child ? workerLevels(who, model) : effortsOf(who, model) ?? [], at = can.indexOf(effort);
  return `<span class="mx"><b>${esc(nameOfModel(who, model))}</b>${can.length > 1 ? `<span class="ef" title="${tr("推理强度{e}", { e: EFFORT(effort) })}">${at < 0 ? "" : `<i class="lv" aria-hidden="true">${can.map((_, i) => `<b class="${i <= at ? "y" : ""}"></b>`).join("")}</i>`}${EFFORT(effort)}</span>` : ""}</span>`;
}
/** 这个项目里每一家用了多少。自建 agent 算它底下那一家的。 */
interface Seat { id: string; tokens: number; now: boolean }
function seats(p: Project): Seat[] {
  const m = new Map<string, Seat>();
  for (const t of p.talks) {
    for (const [who, k] of Object.entries(t.tokens)) {
      const id = provOf(who), s = m.get(id) ?? { id, tokens: 0, now: false };
      s.tokens += k;
      s.now ||= t.subs.some((u) => u.job.who === who && u.state !== "done") || (who === t.boss && stateOf(t) !== "done");
      m.set(id, s);
    }
  }
  return [...m.values()].sort((a, b) => Number(b.id === p.boss) - Number(a.id === p.boss) || b.tokens - a.tokens);
}
const alive = (p: Project) => p.talks.filter((t) => t.gone !== "deleted");
function facts(p: Project, s: Seat[]): [string, string, string][] {
  const l = alive(p), on = l.filter((t) => !t.gone), f = on.filter((t) => t.from).length, kinds = uses(on).length;
  return [[tr("主对话"), String(on.length - f), f ? tr("另有 {n} 段追问", { n: f }) : ""], [tr("子任务"), String(l.reduce((n, t) => n + t.subs.length, 0)), tr("{n} 个子 agent 对话", { n: l.reduce((n, t) => n + sessions(t).length, 0) })], ["AI", String(s.length), tr("{n} 种模型配置", { n: kinds })], ["token", kilo(s.reduce((n, x) => n + x.tokens, 0)), p.spend.length ? tr("今天 {n}", { n: kilo(p.spend.at(-1)!) }) : ""]];
}
/** 近 14 天每天用了多少：一天一列点，用得越多亮得越高。今天那一列用总控的颜色。 */
function spark(list: number[]): string {
  const top = Math.max(...list, 1), H = 5, px = 7;
  return `<svg class="spark" width="${list.length * px - 1}" height="${H * px - 1}" role="img" aria-label="${tr("本项目近 14 天用量")}">${list.map((v, i) => {
    const n = v ? Math.max(1, Math.round((v / top) * H)) : 0;
    const label = `${dayName(list.length - 1 - i)} · ${kilo(v)} token`;
    let cells = ""; for (let r = 0; r < H; r++) cells += `<rect x="${i * px}" y="${(H - 1 - r) * px}" width="${px - 1}" height="${px - 1}"${r < n ? ` class="${i === list.length - 1 ? "y today" : "y"}"` : ""} title="${esc(label)}"/>`;
    return `<g tabindex="0" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title>${cells}</g>`;
  }).join("")}</svg>`;
}
/** 构成：一圈刻度围成的饼，每家一段，用各家自己的颜色；中间是总数。额度那边是横条，这边是圆，一眼分得开。 */
function pie(l: Seat[], sum: number): string {
  const R = 40, C = 2 * Math.PI * R, gap = l.length > 1 ? 2.4 : 0;
  let at = 0;
  const arcs = l.map((s) => { const len = (s.tokens / sum) * C, h = `<circle data-share="${esc(s.id)}" cx="50" cy="50" r="${R}" stroke="${colorOf(s.id)}" stroke-dasharray="${Math.max(0.6, len - gap).toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-at).toFixed(2)}"/>`; at += len; return h; }).join("");
  return `<div class="pie" role="img" aria-label="${esc(l.map((s) => `${ai(s.id).name} ${Math.round((s.tokens / sum) * 100)}%`).join(tr("、")))}"><svg viewBox="0 0 100 100" width="108" height="108" aria-hidden="true"><circle class="rest" cx="50" cy="50" r="${R}"/><g transform="rotate(-90 50 50)">${arcs}</g></svg><p><b>${kilo(sum)}</b><small>token</small></p></div>`;
}
/** 一家的额度：还剩几成、什么时候恢复；这会儿派不了的写为什么。拿不到的照实写，不估。 */
function quota(id: string): string {
  const n = left(id), at = resetOf(id), back = at ? `<small class="rs" title="${esc(recoveryText(at))}">${esc(recoveryText(at))}</small>` : "";
  const out = dry(id), tip = (why: string) => esc(`${why}${tr("。")}${tr("点击查看额度了解下一步")}`);
  if (down(id) && (!out || n === null)) return `<span class="qt low wide" title="${tip(whyDown(id))}" aria-label="${tip(whyDown(id))}"><small>${esc(whyDown(id))}</small></span>`;
  if (n === null) { const m = leftText(id); return `<span class="qt wide"><small>${m ? esc(tr("余额 {n}", { n: m })) : tr("官方未提供剩余额度")}</small></span>`; }
  return `<span class="qt${n < 20 || out ? " low" : ""}"${out ? ` title="${tip(dryWhy(id))}"` : ""}><s style="--p:${n}%"></s><small>${n <= 0 ? tr("已用尽") : tr(n < 5 ? "仅剩 {n}%" : "剩 {n}%", { n: percent(n) })}</small></span>${back}`;
}
/**
 * 两栏，各管各的：左边是这个项目自己花的（各家占多少画成饼，近 14 天每天多少），右边是这台电脑上各家的额度（所有项目合着用，画成横条）。
 * 原来两样排在同一行、都是横条，分不清哪个数是项目的、哪个是本机的。一直摊开放着，不用点开；细的去「额度」页看。
 */
function routing(p:Project) {
  const jobs = p.talks.flatMap(t=>t.raw.jobs).filter(j=>j.state === "done" && "route" in j)
    .map(j=>({j,r:(j as typeof j & {route:RoutingNote}).route}));
  if (!jobs.length) return "";
  const alt = jobs.filter(x=>x.r.alternate).length, swaps = jobs.reduce((a,x)=>a+x.r.swaps,0);
  const average = (reuse:boolean) => {
    const sample = jobs.filter(({r,j})=>!r.swaps && r.reused===reuse && total(j.tokens)>0);
    return sample.length ? kilo(Math.round(sample.reduce((a,x)=>a+total(x.j.tokens)-x.j.tokens.read,0)/sample.length)) + " (" + sample.length + ")" : "—";
  };
  const reused = jobs.filter(x=>x.r.insteadOf);
  const chosen = reused.slice().sort((a,b)=>b.j.from-a.j.from).slice(0,3).map(({j,r})=>
    "<li>"+esc(j.title)+" · "+tr("首选")+" "+esc(ai(r.insteadOf!).name)+" → "+tr("续用会话")+" "+esc(ai(r.who).name)+"</li>").join("");
  const detail = jobs.filter(x=>x.r.alternate).sort((a,b)=>b.j.from-a.j.from).slice(0,3).map(({j,r})=>
    "<li>"+esc(j.title)+" · "+esc(ai(r.who).name)+" / "+esc(ai(r.alternate!).name)+"</li>").join("");
  return fold("routing", `${tr("自动派单")} · ${jobs.length}`, `<p>${tr("每件平均新增 token（样本数）")}</p>
    <p>${tr("新开")} ${average(false)}&emsp;${tr("续用")} ${average(true)}</p>
    <p>${tr("仅计有用量、未换人的子任务，扣除缓存读取。任务难度可能不同。")}</p>
    <p>${tr("换人")} ${swaps} · ${tr("同负载有近期会话可选")} ${alt}</p>
    ${chosen ? "<p>"+tr("因续用改选")+" "+reused.length+"</p><ul>"+chosen+"</ul>" : ""}
    ${detail ? "<p>"+tr("实际首选 / 可续用的备选。仅作对比，按原规则派单。")+"</p><ul>"+detail+"</ul>" : ""}`, false, "routing");
}
function spend(p: Project, l: Seat[]): string {
  const sum = l.reduce((n, s) => n + s.tokens, 0);
  const mine = sum ? `<div class="mixed">${pie(l, sum)}<ul class="parts">${l.map((s) => `<li tabindex="0" data-share="${esc(s.id)}" style="--who:${colorOf(s.id)}"><span class="an">${logo(s.id, 16)}<b>${esc(ai(s.id).name)}</b>${s.now ? `<i class="spin" role="img" aria-label="${tr("在做")}"></i>` : ""}</span><b class="tk">${kilo(s.tokens)}</b><small class="pc">${Math.round((s.tokens / sum) * 100)}%</small></li>`).join("")}</ul></div>` : `<p class="none">${tr("暂无消耗")}</p>`;
  const trend = p.spend.length ? `<div class="trend" style="--who:${colorOf(p.boss)}"><small>${tr("近 14 天")}</small>${spark(p.spend)}<small>${tr("今天 {n}", { n: kilo(p.spend.at(-1)!) })}</small></div>` : "";
  // 额度是本机的：连着的每一家都列，不只列这个项目用过的；这个项目用过、现在连不上的也留着，写明为什么
  const ids = [...new Set([...here(), ...apis().map((m) => m.id), ...l.map((s) => s.id)])];
  // 有剩余额度、余额或者派不了的原因的各占一行；官方什么都没给的，每行都只重复同一句，合成最后一行
  const none = (id: string) => !down(id) && left(id) === null && !leftText(id), known = ids.filter((id) => !none(id)), rest = ids.filter(none);
  return `<div class="ledger">
    <div class="col"><div class="shead"><h3>${tr("本项目消耗")}</h3><small>${tr("仅统计此项目")}</small></div>${mine}${trend}${routing(p)}</div>
    <div class="col"><div class="shead"><h3>${tr("本机额度")}</h3><small>${tr("所有项目共用")}</small><span class="grow"></span><button type="button" class="pk" data-act="page" data-id="quota">${tr("查看额度")}</button></div>
      <ul class="accts">${known.map((id) => `<li style="--who:${colorOf(id)}"><span class="an">${logo(id, 16)}<b>${esc(ai(id).name)}</b></span>${quota(id)}</li>`).join("")}</ul>${rest.length ? `<p class="accts-rest"><small>${tr("官方未提供剩余额度")}</small>${rest.map((id) => `<span title="${esc(ai(id).name)}">${logo(id, 14)}<b>${esc(ai(id).name)}</b></span>`).join("")}</p>` : ""}</div></div>`;
}
/** 一件活（或者总控）停下来问过你的：没答的都列着；答过的少就一条条列，多了只说答了几次。 */
function quiz(list: [Mark, number][]): string[] {
  const done = list.filter(([m]) => m.reply), open = list.filter(([m]) => !m.reply);
  const one = ([m, i]: [Mark, number]) => `<li class="qa${m.reply ? "" : " pending"}" role="button" tabindex="0" data-mark="${i}" title="${moment(m.ms)}"><small>${tr("询问")}</small><span class="ax">${esc(m.text)}</span>${m.reply ? `<span class="re">${person(16)}${esc(m.reply)}</span>` : ""}</li>`;
  return [...(done.length > 2 ? [`<li class="qa"><small>${tr("询问")}</small><span class="re">${person(16)}${tr("答复 {n} 次询问", { n: done.length })}</span></li>`] : done.map(one)), ...open.map(one)];
}
/** 派出去的一件活：谁（官方图标）、用的哪个模型和推理强度、做什么、交回了没有。它停下来问你的，挂在它自己底下。点了进这件活的对话。 */
function waiting(talk: Talk, job?: string) {
  const asks = A.asks.filter(a => a.talk === talk.id && (!job || askJobs(a).includes(job)));
  if (!asks.some(a => a.kind === "choice")) return tr("等你确认");
  return asks.every(a => a.kind === "choice") ? tr("等你回答") : tr("等你处理");
}
function task(t: Talk, u: Sub, asks: [Mark, number][], same: boolean): string {
  const ask = A.asks.some((a) => askJobs(a).includes(u.id)), busy = u.state !== "done", n = u.who.split("^")[1];
  const st = ask ? `<em class="st ask">${waiting(t, u.id)}</em>` : busy ? `<em class="st run"><i class="spin" style="--who:${colorOf(u.who)}"></i>${esc(runs().find((r) => r.sub === u.id)?.now || tr("在做"))}</em>`
    : u.cut ? `<em class="st halt" title="${esc(whyText(u.cut))}">${tr("中断")} · ${esc(whyText(u.cut))}</em>` : missingResult(u.job) ? `<em class="st">${tr("未收到结果")}</em>` : `<em class="st back">${tr("已交回")}</em>`;
  const tipText = busy || !u.result ? "" : ` title="${esc(u.result)}"`, q = quiz(asks);
  return `<li><button type="button" class="task${same ? " same" : ""}" data-sub="${u.id}" data-t="${t.id}"${tipText}><span class="tw">${logo(u.who, 16)}<b>${esc(ai(u.job.who).name)}${n ? ` ${n}` : ""}</b></span>${mix(u.job.who, u.model, u.effort, true)}<span class="td">${esc(u.title)}</span>${st}</button>${q.length ? `<ul class="asks">${q.join("")}</ul>` : ""}</li>`;
}
/** 连续派活按第一件派出时的模型和强度合并显示；哪件活问的仍挂在那件活底下。 */
function route(t: Talk): string {
  const attrs = `data-line="${t.id}"${t.gone ? ' data-archived' : ""}`;
  const rows: { ms: number; cls: string; h: string }[] = [], boss = logo(t.boss);
  const row = (ms: number, cls: string, icon: string, label: string, body: string, at = -1) => rows.push({ ms, cls, h: `<li class="hop ${cls}" ${attrs}${at < 0 ? "" : ` role="button" tabindex="0" data-mark="${at}"`}${Number.isFinite(ms) ? ` title="${moment(ms)}"` : ""}><span class="hi">${icon}</span><b class="hl">${label}</b><div class="hb">${body}</div></li>` });
  // 哪件活问的归哪件活；没有主的（总控自己问的）留在上一层
  const asked = new Map<string, [Mark, number][]>();
  t.marks.forEach((m, i) => { if (m.kind === "ask" && m.sub && t.subs.some((u) => u.id === m.sub)) asked.set(m.sub, [...(asked.get(m.sub) ?? []), [m, i]]); });
  type Ev = { ms: number; mark?: [Mark, number]; job?: Sub };
  const evs: Ev[] = [
    ...t.marks.map((m, i): Ev => ({ ms: m.ms, mark: [m, i] })).filter((e) => !(e.mark![0].kind === "ask" && asked.get(e.mark![0].sub ?? "")?.some(([, i]) => i === e.mark![1]))),
    ...t.subs.map((u): Ev => ({ ms: u.job.from, job: u })),
  ].sort((a, b) => a.ms - b.ms);
  // 总控接手的一步：它用的模型和强度，这一回派了几件；紧挨着派出去的几件活收在它底下
  let hand: Sub[] | null = null, from = 0, led = false;
  const lead = (ms: number, jobs: Sub[]) => {
    led = true;
    const who = t.boss, { model, effort } = leadAt(t, ms);
    const more = jobs.length > 8 ? jobs.length - 7 : 0, seen = new Set<string>();
    const note = jobs.length ? tr("派发 {n} 项", { n: jobs.length }) : t.mode === "solo" ? tr("单独处理，不派发") : tr("未派发任务");
    row(ms, "boss", logo(who), tr(t.mode === "solo" ? "单独" : "总控"), `<p class="who"><b>${esc(ai(who).name)}</b>${mix(who, model, effort)}<small>${note}</small></p>${jobs.length ? `<ul class="tasks">${(more ? jobs.slice(0, 7) : jobs).map((u) => { const same = !!u.job.pair && seen.has(u.job.pair); if (u.job.pair) seen.add(u.job.pair); return task(t, u, asked.get(u.id) ?? [], same); }).join("")}${more ? `<li><small>${tr("还有 {n} 项", { n: more })}</small></li>` : ""}</ul>` : ""}`);
  };
  const flush = () => { if (hand) lead(from, hand); hand = null; };
  for (const e of evs) {
    if (e.job) { if (!hand) { hand = []; from = e.ms; } hand.push(e.job); continue; }
    flush();
    const [m, i] = e.mark!;
    if (m.kind === "say") row(m.ms, "you", person(18), tr("你"), `<p>${esc(m.text)}</p>`, i);
    else if (m.kind === "cut") row(m.ms, "halt", boss, tr("中断"), `<p><em class="st halt">${esc(whyText(m.why ?? "error"))}</em>${m.text ? esc(m.text) : ""}</p>`, i);
    else row(m.ms, m.reply ? "asked" : "pending", boss, tr("询问"), `<p class="qa"><span>${esc(m.text)}</span>${m.reply ? `<span class="re">${person(16)}${esc(m.reply)}</span>` : `<em class="st ask">${waiting(t)}</em>`}</p>`, i);
  }
  flush();
  // 一件都没派的对话，也要看得到总控用的是哪个模型：补在你开口之后
  if (!led) { const first = rows.find((r) => r.cls === "you"); lead((first?.ms ?? t.at) + 0.5, []); }
  rows.sort((x, y) => x.ms - y.ms);
  // 一步步都要你点头的对话里，答复会有几十条：连着三条以上的并成一行，只说你答了几次
  for (let i = 0; i < rows.length; i++) {
    let n = 0; while (rows[i + n]?.cls === "asked") n++;
    if (n > 2) { const ms = rows[i]!.ms; rows.splice(i, n, { ms, cls: "you", h: `<li class="hop you" ${attrs} title="${moment(ms)}"><span class="hi">${person(18)}</span><b class="hl">${tr("你")}</b><div class="hb"><p>${tr("答复 {n} 次询问", { n })}</p></div></li>` }); }
  }
  // 最后一步：还在做的写它这会儿在干什么，做完的写结论；断了的上面已经有一行
  const st = stateOf(t);
  if (st === "work") row(Infinity, "doing", boss, tr("在做"), `<p><em class="st run"><i class="spin" style="--who:${colorOf(t.boss)}"></i>${esc(runs().find((r) => r.id === t.boss && !r.sub)?.now || tr("在做"))}</em></p>`);
  else if (st === "done" && !cutOf(t) && t.end) row(Infinity, "closing", boss, tr("结论"), `<p>${esc(t.end)}</p>`);
  // 来回太多的只留头两步和最后几步，中间的进对话看
  const cut = rows.length > 10 ? rows.length - 8 : 0;
  const l = cut ? [...rows.slice(0, 2).map((r) => r.h), `<li class="hop gap" ${attrs}><span class="hi"></span><button type="button" class="hl" data-gap="${t.id}">${tr("中间 {n} 步，进入对话查看", { n: cut })}</button></li>`, ...rows.slice(-6).map((r) => r.h)] : rows.map((r) => r.h);
  return l.join("");
}
function node(group: Talk[], latest: Talk, all: boolean): string {
  const [t] = group, active = group.filter((x) => !x.gone), gone = !active.length;
  const pendingTalk = active.find((x) => stateOf(x) === "wait");
  const st = pendingTalk ? "wait" : active.some((x) => stateOf(x) === "work") ? "work" : "done";
  const cut = st === "done" && !t.gone ? cutOf(t) : undefined, fresh = !t.gone && unread(t.raw) && !cut;
  const badge = gone ? `<em class="st">${t.gone === "deleted" ? tr("已删除") : tr("已归档")}</em>` : pendingTalk ? `<em class="st ask">${waiting(pendingTalk)}</em>` : st === "work" ? `<em class="st run"><i class="spin"></i>${tr("在做")}</em>` : cut ? `<em class="st halt" title="${cut.why ? esc(whyText(cut.why)) : tr("中断")}">${tr("中断")}${cut.why ? ` · ${esc(whyText(cut.why))}` : ""}</em>` : "";
  const tokens = group.reduce((sum, x) => sum + Object.values(x.tokens).reduce((a, b) => a + b, 0), 0), mins = group.reduce((sum, x) => sum + x.mins, 0);
  // 用了自己那份分工的标一下：不然看不出这段为什么不是照分工表派的
  const when = [latest.when, mins ? tr("耗时 {n} 分钟", { n: mins }) : "", tokens ? `${kilo(tokens)} token` : "", active.some((x) => adjustedLanes(x.lanes, x.raw.stock)) ? tr("分工已调整") : ""].filter(Boolean).join(" · ");
  return `<li class="node${gone ? " gone" : st === "wait" ? " ask" : st === "work" ? " run" : ""}" data-line="${t.id}" style="--who:${colorOf(t.boss)}">
    <div class="nh"><button type="button" class="nt" data-open="${pendingTalk?.id ?? t.id}"><b class="t">${esc(t.title)}</b>${fresh ? `<em class="unread" role="img" aria-label="${tr("未读")}"></em>` : ""}${badge}</button><button class="ib" type="button" data-pop="row" data-id="${t.id}" aria-haspopup="menu" aria-label="${tr("对话操作")}">${MORE}</button></div>
    <small class="when">${when}</small>${active.reduce((n, x) => n + x.subs.length, 0) > 1 ? `<canvas class="nmap" data-map="${active.map((x) => x.id).join(" ")}" aria-hidden="true"></canvas>` : ""}${gone ? "" : `<ol class="route">${(all ? group : active).map(route).join("")}</ol>`}</li>`;
}
/** 每段对话标题下的小图：几家并行、谁还在做，一眼看完。指着下面哪一件，图里就只亮它那一道。 */
let mapAt = 0, mapNight = false, pointed = "";
const sized = new ResizeObserver(() => { mapAt = 0; });
function maps(all: boolean) {
  const talks = project().talks;
  for (const c of document.querySelectorAll<HTMLCanvasElement>(`.lineage ${all ? "" : ":is(.run, .ask) > "}.nmap`)) {
    const ids = c.dataset.map!.split(" "), subs = talks.filter((t) => ids.includes(t.id)).flatMap((t) => t.subs);
    if (subs.length) drawMap(c, subs, subs.some((u) => u.id === pointed) ? pointed : "", true);
  }
  mapAt = performance.now(); mapNight = S.night;
}
/** 主对话彼此平行，所以并排。只有一段对话里面才有先后，追问是接着说的话，过程接在同一列里。 */
function lineage(p: Project): string {
  const all = S.open.has("old:" + p.id), on = alive(p).filter((t) => !t.gone);
  const asks = on.filter((t) => stateOf(t) === "wait").length, busy = on.filter((t) => stateOf(t) === "work").length;
  const need = [asks ? `<span class="st ask">${tr("{n} 段等你处理", { n: asks })}</span>` : "", busy ? `<span>${tr("{n} 段正在做", { n: busy })}</span>` : ""].filter(Boolean).join(" · ");
  // 先去掉已删除的对话，找不到上文的追问就会成为独立的主对话。
  const groups: Talk[][] = [];
  for (const { t, depth } of family({ ...p, talks: alive(p) })) {
    if (!depth) groups.push([t]);
    else groups.at(-1)!.push(t);
  }
  const columns = groups.map(([top, ...kids]) => {
    const group = [top, ...kids.sort((a, b) => a.at - b.at)];
    return { group, waiting: group.some(x => !x.gone && stateOf(x) === "wait"), archived: group.every((x) => !!x.gone), latest: group.reduce((a, b) => a.touched >= b.touched ? a : b) };
  }).sort((a, b) => Number(b.waiting) - Number(a.waiting) || Number(a.archived) - Number(b.archived) || b.latest.touched - a.latest.touched);
  // 还有未归档追问的列保留过程，整列归档后只显示标题和用量。
  let n = 0, archived = 0, older = 0, html = "";
  for (const { group, latest, archived: folded } of columns) {
    if (folded) {
      archived++;
      if (!all && archived > 4) { older++; continue; }
    } else {
      n++;
      const active = group.filter((t) => !t.gone);
      if (!all && n > 8 && !active.some((t) => stateOf(t) !== "done" || unread(t.raw))) { older += group.length; continue; }
      if (!all) older += group.length - active.length;
    }
    html += node(group, latest, all);
  }
  // 删掉的 7 天内还能恢复，得有个地方找得到：收在「更早」里，展开后列在最后，带「已删除」标记，菜单里恢复
  const dead = p.talks.filter((t) => t.gone === "deleted");
  if (all) html += dead.map((t) => node([t], t, all)).join(""); else older += dead.length;
  return `<div class="shead"><h3>${tr("对话脉络")}</h3><small>${[need || tr("{n} 段主对话", { n }), archived ? tr("已归档 {n} 段", { n: archived }) : ""].filter(Boolean).join(" · ")}</small></div>
    <ol class="peers">${html || older ? html : `<li class="node nil"><p class="none">${tr("暂无对话")}</p></li>`}</ol>
    ${older || all ? `<button type="button" class="more" data-act="old" data-id="${p.id}" aria-expanded="${all}">${all ? tr("仅看最近") : tr("展开更早 {n} 段", { n: older })}</button>` : ""}`;
}
const lists = new Map<string, Outside[]>();
let current = "", pending = "", request = 0;
async function loadOutside() {
  const id = current;
  if (!id || S.page || document.hidden) return;
  const n = ++request;
  const list = await call("outside.list", { project: id }).then((r) => r.list, () => []);
  if (n !== request) return;
  lists.set(id, list);
  if (!S.page && project().id === id && !$("#talk .rename")) drawHome($("#talk")!, project());
}
addEventListener("focus", loadOutside);

function outside(id: string) {
  const list = lists.get(id);
  if (!list?.length) return "";
  const all = S.open.has("outside:" + id);
  return `<div class="shead"><h3>${tr("在别处开的对话")}</h3><small>${tr("在终端或桌面应用中开启，未接入")}</small></div>
    <ul>${(all ? list : list.slice(0, 6)).map((x) => `<li>${logo(x.who)}<div><b>${esc(x.title)}</b><small>${esc(ai(x.who).name)} · ${ago(x.at)}</small></div>${x.busy ? `<small>${tr("对方正在回复，稍后可接入")}</small>` : `<button type="button" class="pk" data-adopt="${esc(x.id)}" data-who="${esc(x.who)}">${tr("接入")}</button>`}</li>`).join("")}</ul>
    ${list.length > 6 ? `<button type="button" class="more" aria-expanded="${all}">${all ? tr("仅看最近") : tr("展开全部 {n} 段", { n: list.length })}</button>` : ""}`;
}
async function adopt(id: string, b: HTMLButtonElement) {
  const who = b.dataset.who!, native = b.dataset.adopt!;
  b.disabled = true;
  try {
    const r = await call("talk.adopt", { project: id, who, id: native });
    lists.set(id, lists.get(id)?.filter((x) => x.who !== who || x.id !== native) ?? []);
    if (current !== id || S.page) return;
    request++;
    // 接入的回执可能比新对话的推送先到，等列表里有了这段再进。
    pending = r.talk;
    refresh(); drawHome($("#talk")!, project());
  } catch (e) { b.disabled = false; say(e); }
}
const empty = (p: Project) => !p.talks.length && !lists.get(p.id)?.length;
const TODO_KEY = "shark-welcome-todo-closed";
const todoClosed = () => { try { return localStorage.getItem(TODO_KEY) === "1"; } catch { return false; } };
const readyAi = () => A.members.some((m) => (m.kind === "sub" || m.kind === "api") && m.state === "ready");
const todoItems = (p: Project) => {
  const connected = readyAi();
  return [
    { id: "connect", label: tr("连接 AI"), done: connected },
    { id: "project", label: tr("创建项目"), done: !!p.id },
    { id: "task", label: tr("发送第一项任务"), done: A.talks.length > 0 || p.talks.length > 0 },
    { id: "phone", label: tr("连接手机或 Mac（可选）"), done: A.remote.stage === "live", optional: true },
  ];
};
const todoHtml = (p: Project) => {
  const items = todoItems(p), required = items.filter((x) => !x.optional);
  if (!link.on || todoClosed() || required.every((x) => x.done)) return "";
  return `<section class="onboard-todo" aria-label="${tr("待办")}"><div class="todo-head"><b>${tr("接下来")}</b><button type="button" class="todo-close" data-act="todo" data-id="close" aria-label="${tr("关闭待办")}">×</button></div><ul>${items.map((x) => `<li class="${x.done ? "done" : ""}"><button type="button" data-act="todo" data-id="${x.done ? "noop" : x.id}"${x.done ? "disabled" : ""}><i aria-hidden="true">${x.done ? "✓" : ""}</i><span>${x.label}</span></button></li>`).join("")}</ul></section>`;
};
const key = (p: Project) => [p.id, p.name, p.desc, p.boss, empty(p) && S.who, empty(p) && S.solo, empty(p), todoHtml(p), empty(p) && [innerHeight, link.on && readyAi()], innerWidth, S.night, S.avatar, tr("今天")].join("|");
import { composingNew } from "./parts/new-view";
export function drawHome(box: HTMLElement, p: Project) {
  if (composingNew()) {
    leaveHome();
    if (box.firstChild) box.replaceChildren();
    return;
  }
  if (current !== p.id) {
    leaveHome(); current = p.id;
    if (current) void loadOutside();
  }
  const next = pending && p.talks.find((t) => t.id === pending);
  if (next) { pending = ""; return nav.talk(next); }
  const k = key(p);
  if (k === built) return update(p);
  if (built && $("#pop")?.hidden === false && !p.talks.length) {
    clearTimeout(owed);
    owed = window.setTimeout(() => { if (!S.page && current === p.id && !$("#talk .rename")) drawHome(box, project()); }, 240);
    return;
  }
  const again = built.split("|")[0] === p.id;
  figure?.end(); figure = null; built = k; delete box.dataset.at;
  if (empty(p)) {
    const lone = link.on && !readyAi(), todo = todoHtml(p);
    const connect = `<button type="button" class="btn ink" data-act="todo" data-id="connect">${tr("连接 AI")}</button>`;
    const line = p.id ? (S.who === "solo" ? tr("输入目标，交给 {name} 单独处理", { name: ai(S.solo).name }) : tr("输入目标，由 {name} 安排分工", { name: ai(p.boss).name })) : tr("选择一个文件夹作为首个项目");
    const go = p.id ? (lone ? connect : "") : `${lone ? connect : ""}<button type="button" class="btn${lone ? "" : " ink"}" data-panel="newp" aria-haspopup="dialog">${tr("新建项目")}</button>`;
    box.innerHTML = `<div class="empty"><canvas aria-hidden="true"></canvas><h2 id="name">${esc(p.name || tr("群游"))}</h2>${p.id ? `<small>${tr("暂无对话")}</small>` : ""}<p${lone ? ' class="warn"' : ""}>${lone ? tr("还没有连接 AI，任务无法执行") : line}</p>${go ? `<div class="empty-go">${go}</div>` : ""}${todo}</div>`;
    // 画像只用剩下的高度：矮窗口里先保证字、按钮和清单看得全。
    const canvas = box.querySelector("canvas")!, room = innerHeight - 296 - [...box.querySelectorAll<HTMLElement>(".empty > :not(canvas)")].reduce((n, e) => n + e.offsetHeight + parseFloat(getComputedStyle(e).marginTop) + 4, 0);
    canvas.hidden = room < 110;
    figure = canvas.hidden ? null : new Figure(canvas); figure?.size(Math.min(box.clientWidth, 760), Math.min(420, innerHeight * 0.48, room)); return;
  }
  const members = seats(p);
  box.innerHTML = `<div class="home${again ? " still" : ""}">
    <section class="about"><div><h2><span id="name">${esc(p.name)}</span><button class="ib" type="button" data-pop="proj" aria-haspopup="menu" aria-label="${tr("项目操作")}">${MORE}</button></h2><p><button type="button" class="desc" data-act="desc">${esc(p.desc || tr("添加项目简介，总控会优先读取"))}</button></p></div>
      <dl>${facts(p, members).map(([n, v, s], i) => `<div data-n="${v}"><dt><button type="button" data-jump="${i < 2 ? "lineage" : "spend"}">${n}</button></dt><dd>${matrix(v)}</dd><small>${s}</small></div>`).join("")}</dl></section>
    <section class="spend"></section><section class="lineage"></section><section class="outsideList"></section>${todoHtml(p)}</div>`;
  box.querySelector(".about dl")!.addEventListener("click", e => {
    const target = (e.target as HTMLElement).closest<HTMLElement>("[data-jump]")?.dataset.jump;
    if (!target) return;
    const section = box.querySelector<HTMLElement>("." + target)!;
    section.scrollIntoView({ block: "start" });
    section.querySelector<HTMLElement>("button, [tabindex]")?.focus({ preventScroll: true });
  });
  box.querySelector(".outsideList")!.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b) return;
    if (b.dataset.adopt) return void adopt(p.id, b);
    const k = "outside:" + p.id;
    if (S.open.has(k)) S.open.delete(k); else S.open.add(k);
    update(project());
    box.querySelector<HTMLElement>(".outsideList .more")?.focus({ preventScroll: true });
  });
  // 列上进主对话，过程里的行各自带着所属对话，派出去的活优先
  const tree = box.querySelector<HTMLElement>(".lineage")!;
  sized.disconnect(); sized.observe(tree);
  const point = (id = "") => { if (id !== pointed) { pointed = id; maps(true); } };
  for (const ev of ["pointerover", "focusin"]) tree.addEventListener(ev, (e) => point((e.target as HTMLElement).closest<HTMLElement>("[data-sub]")?.dataset.sub));
  for (const ev of ["pointerleave", "focusout"]) tree.addEventListener(ev, () => point());
  tree.addEventListener("keydown", (e) => {
    if (e.isComposing || (e.key !== "Enter" && e.key !== " ")) return;
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-mark]");
    if (!row) return;
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) row.click();
  });
  tree.addEventListener("click", (e) => {
    const on = e.target as HTMLElement;
    if (on.closest('[data-act="old"]')) return void setTimeout(() => update(project()), 0); // 展开、收起由外面那层记下，这里等它记完再重画
    if (on.closest("[data-pop], [data-act]")) return;
    const sub = on.closest<HTMLElement>("[data-sub]"), row = on.closest<HTMLElement>("[data-line]"), t = project().talks.find((x) => x.id === (sub?.dataset.t ?? on.closest<HTMLElement>(".nt")?.dataset.open ?? row?.dataset.line));
    if (!t) return;
    const m = t.marks[Number(on.closest<HTMLElement>("[data-mark]")?.dataset.mark ?? -1)];
    if (m && !sub) return nav.mark(t, m); // 点你说的那句、谁问的那句、断开的地方，直接到对话里的那一处
    if (e.detail) splash(e.clientX, e.clientY, colorOf(t.boss), 300);
    const u = sub && t.subs.find((x) => x.id === sub.dataset.sub);
    if (u) nav.sub(t, u); else nav.talk(t);
  });
  update(p, members);
}
let owed = 0;
function update(p: Project, initial?: Seat[]) {
  const box = $(".home");
  if (!box) return;
  const members = initial ?? seats(p);
  if (!initial) facts(p, members).forEach(([, v, s], i) => { const d = box.querySelectorAll<HTMLElement>(".about dl div")[i]; if (!d) return; const note = d.querySelector("small")!; if (note.textContent !== s) note.textContent = s; if (d.dataset.n !== v) { d.dataset.n = v; flip(d.querySelector("dd")!, v); d.classList.add("still"); } });
  // 各块都是算出一段字再比：没变就不动。变了要重画时，菜单正开着的先不动（不然它挂着的那个按钮没了），键盘焦点原来在哪一项还放回哪一项
  for (const [q, html] of [[".spend", spend(p, members)], [".lineage", lineage(p)], [".outsideList", outside(p.id)]] as const) {
    const e = box.querySelector<HTMLElement>(q); if (!e || e.dataset.h === html) continue;
    // 菜单还开着（或者正在收起）就先不重画；但要记着回头补上：在菜单里点了归档、恢复，数据推过来时菜单还没收完，不补这一下总览就一直是旧的
    if ((e.dataset.h || q === ".outsideList") && $("#pop")?.hidden === false) { clearTimeout(owed); owed = window.setTimeout(() => { if ($(".home")) update(project()); }, 240); continue; }
    const f = e.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null, line = f?.closest<HTMLElement>("[data-line]")?.dataset.line;
    const hop = `.hop[data-line="${line}"]`, mark = `[data-mark="${f?.dataset.mark}"]`;
    const back = !f ? "" : f.dataset.adopt ? `[data-adopt="${CSS.escape(f.dataset.adopt)}"][data-who="${CSS.escape(f.dataset.who!)}"]` : f.matches(".more") ? ".more" : f.dataset.sub ? `${hop} [data-sub="${f.dataset.sub}"]` : f.dataset.gap ? `[data-gap="${f.dataset.gap}"]`
      : line && f.dataset.mark !== undefined ? `${hop}${mark}, ${hop} ${mark}`
      : line ? `.node[data-line="${line}"] ${f.dataset.pop ? ".ib" : ".nt"}` : f.dataset.act ? `[data-act="${f.dataset.act}"]` : "";
    e.innerHTML = html; e.dataset.h = html;
    if (q === ".lineage") maps(true);
    if (back) e.querySelector<HTMLElement>(back)?.focus({ preventScroll: true });
  }
}
export function stepHome(dt: number, calm: boolean) {
  // 没人在做就不动；换了主题、换了宽窄全部重画
  const all = !mapAt || mapNight !== S.night;
  if (built && (all || performance.now() - mapAt > 1000)) maps(all);
  figure?.step(dt, { aim, who: colorOf(project().boss), night: S.night, still: calm });
}

// 两边共用成员 id，刷新统计时无需逐行重新绑定。
function highlightShare(target: EventTarget | null) {
  const id = target instanceof Element ? target.closest("[data-share]")?.getAttribute("data-share") : null;
  for (const item of document.querySelectorAll(".mixed [data-share]"))
    item.classList.toggle("linked", item.getAttribute("data-share") === id);
}
for (const ev of ["pointerover", "focusin", "pointerout", "focusout"])
  document.addEventListener(ev, (e) => {
    if (e.target instanceof Element && e.target.closest("[data-share]"))
      highlightShare(ev.endsWith("out") ? (e as FocusEvent).relatedTarget : e.target);
  });
