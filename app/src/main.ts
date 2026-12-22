import "./style.css";
import "./side.css";
import "./polish.css";
import "./composer.css";
import { unread } from "../../product/contract";
import type { Calls, Effort, Mode, WorkerSlot } from "../../product/contract";
import { quickTier } from "../../product/speed";
import { codexOnly } from "../../product/contract";
import { t as tr } from "../../product/i18n";
import { A, call, connect, link, retryThread, rev, shell, threads } from "./live";
import { ai, baseOf, cutOf, down, effortsOf, family, hasEffort, here, holdText, kb, LEADS, canRun, left, load, member, members, modelsOf, moment, nameOfModel, onFail, PROJECTS, provOf, refresh, say, sessions, agents, uses, useKey, whoName, whoOf, whyDown, whyText, type Mark, type Project, type Sub, type Talk } from "./data";
import { board, chief, EFFORT, keep, listed, liveHere, pickOf, project, running, runs, S, stateOf, steps, sub, talk, themeMode, systemNight, saveThemeMode, type Page, type Run } from "./state";
import { due } from "./pace";
import { answer, halt, move, asking, queue, resume, send, stop, target, ui, unsay } from "./act";
import { colorOf, drawFin, geo, hot, layout, listen, paint, pool, render, resize, rows, splash, stepWater, zones } from "./water";
import { glass } from "./glass";
import { drawHome, leaveHome, nav, stepHome, stir } from "./home";
import { callName } from "./trace";
import { revealEarlier, watchPlayers } from "./files";
import { drawOutline, placeOutline, wireOutline } from "./outline";
import { kilo } from "./charts";
import { headSrc, person } from "./person";
import { askerOf, askHtml, askKey, askLine, ticked, tooSoon, wireAsk } from "./ask";
import { closeMemo, openMemo, redrawMemo } from "./memo";
import type { Opt } from "./pick";
import { drawTable, flip, initTable, tableMenus, unslot, menu } from "./table";
import { applyPlan, planButton, planHtml, planMenu, startPlan, type Plan } from "./plan";
import { closePop, initPop, openWith, popOpen, reopen, still } from "./pop";
import { closeMotion, openMotion, stepMotion } from "./motion";
import { closeQuota, openQuota, redrawQuota, stepQuota } from "./quota";
import { closePair, openPair, redrawPair, stepPair } from "./pair";
import { closeSettings, openSettings, redrawSettings, setWelcomeOpener, setupTool, loginTool } from "./settings";
import { dismissWelcome, reopenWelcome, savedWelcomeStep, saveWelcomeStep, shouldShowWelcome, type WelcomeAccount, type WelcomeData, type WelcomeLang } from "./welcome";
import { closeWelcomeView, renderWelcome } from "./welcome-view";
import { setLang } from "../../shared/i18n";
import { closeSkills, openSkills, redrawSkills } from "./skills";
import { $, $$, brk, dot, esc, finMark, ic, logo, mark, patch, seg, sideBtn } from "./bits";
import { subPieces, subWait, talkPieces } from "./thread";
import { onCmd } from "./cmd";
import { draftFileHtml, forgetLocalImage, onFiles, rememberLocalImage, sentFilesHtml } from "./files";
import { makeDraftStorage, type DraftValue } from "./drafts";
import { compactModel as shortenModel } from "./compact-model";

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const demoMode = new URLSearchParams(location.search).has("demo");

// 左边上半列项目，下半按主对话分组，没点开时追问也算在同一行。
// 只展开正在看的那一段，按派活列出，复用同一个子对话的几件活也能分别定位。
const archiveButton = (id: string, project: boolean) => {
  const label = project ? tr("归档项目") : tr("归档");
  return `<button class="ib quickarc" type="button" data-act="${project ? "archiveProject" : "archiveTalk"}" data-id="${esc(id)}" title="${label}" aria-label="${label}">${ic("archive")}</button>`;
};
function drawSide() {
  if ($("#side .rename")) return;
  const p = project(), hidden = (x: Project) => x.talks.filter((t) => t.gone === "archived").length;
  const fresh = `<em class="unread" title="${tr("未读")}"></em>`;
  const config = (name: string, who: string, model: string, effort: Effort) => {
    const text = esc([name, nameOfModel(who, model), hasEffort(who, model) ? EFFORT(effort) : ""].filter(Boolean).join(" · "));
    return `<small title="${text}">${text}</small>`;
  };
  const kids = (t: Talk) => {
    if (!t.subs.length) return "";
    const jobs = [...t.subs].sort((a, b) => a.job.from - b.job.from), all = S.open.has("jobs:" + t.id);
    const more = jobs.length > 12 ? `<li><button type="button" class="more" data-act="jobs" data-id="${t.id}" aria-expanded="${all}">${all ? tr("收起") : tr("显示全部 {n} 项", { n: jobs.length })}</button></li>` : "";
    const rows = (all ? jobs : jobs.slice(-12)).map((u) => {
      const status = subWait(u) ? `<em class="wait" title="${tr("待确认")}">${finMark}</em>` : u.job.hold ? `<em class="held" title="${esc(holdText(u.job.hold.until))}">${tr("等额度")}</em>` : u.state === "work" ? mark("work") : u.cut ? `<em class="brk" title="${esc(whyText(u.cut))}"></em>` : "";
      return `<li><button type="button" class="kid${S.sub === u.id ? " on" : ""}" data-act="sub" data-id="${u.id}" data-t="${t.id}" title="${esc(u.title)}">${logo(u.who, 14)}<span>${esc(u.title)}</span>${status}${config(whoName(u.who), u.job.who, u.model, u.effort)}</button></li>`;
    }).join("");
    return `<ol>${more}${rows}</ol>`;
  };
  const trow = (t: Talk, follow: boolean, group: Talk[] = [t]) => {
    const open = S.talk === t.id, st = group.some((x) => stateOf(x) === "wait") ? "wait" : group.some((x) => stateOf(x) === "work") ? "work" : "done";
    const icons = open ? [] : [...new Set(group.flatMap((x) => x.subs.map((u) => baseOf(u.who))))];
    const badgeNames = icons.map((id) => ai(id).name).join("、");
    const badges = icons.length ? `<u class="talk-badges" title="${esc(badgeNames)}">${icons.slice(0, 2).map((id) => logo(id, 14)).join("")}${icons.length > 2 ? `<b>+${icons.length - 2}</b>` : ""}</u>` : "";
    const status = st === "done" && cutOf(t) ? brk() : mark(st), unseen = group.some((x) => unread(x.raw) && !cutOf(x));
    const info = open ? `<small title="${esc(nameOfModel(t.boss,t.model)+" · "+EFFORT(t.effort))}">${esc(ai(t.boss).name)} · ${t.mode === "solo" ? tr("单独") : tr("总控")} · ${moment(t.raw.touched)}</small>` : "";
    // 追问这一行要说清它是什么：不标的话，看着就是主对话底下凭空多出来的一行
    const up = follow ? p.talks.find((x) => x.id === t.from?.id) : undefined, tag = follow ? `<em class="tag" title="${esc(up ? tr("从「{title}」延伸的追问，承接其结论", { title: up.title }) : tr("追问"))}">${tr("追问")}</em>` : "";
    const rowTitle = [t.title, badgeNames].filter(Boolean).join(" · ");
    return `<li${follow ? ' class="bend"' : ""}><button type="button" class="talk${open && !S.sub ? " on" : ""}" data-act="talk" data-id="${t.id}" title="${esc(rowTitle)}">${logo(t.boss, 14)}${tag}<span class="talk-title" title="${esc(t.title)}">${esc(t.title)}</span>${badges}${status || unseen ? `<span class="talk-status">${status}${unseen ? fresh : ""}</span>` : ""}${info}</button>${archiveButton(t.id, false)}${open ? kids(t) : ""}</li>`;
  };
  const tree = (x: Project) => {
    const f = family(x), all = S.open.has("old:" + x.id), a = load(x);
    let older = 0;
    const live = (l: typeof f, limit: number) => {
      // 追问跟着主对话；上一级归档后，留下的追问自己算一组。
      const groups: { rows: Talk[]; at: number; keep: boolean }[] = [], byId = new Map<string, typeof groups[number]>();
      for (const { t } of l) {
        if (t.gone) continue;
        let g = t.from && byId.get(t.from.id);
        if (!g) { g = { rows: [], at: t.touched, keep: false }; groups.push(g); }
        g.rows.push(t); byId.set(t.id, g); g.at = Math.max(g.at, t.touched);
        if (t.state !== "done" || unread(t.raw) || t.id === S.talk) g.keep = true;
      }
      const html = groups.sort((a, b) => b.at - a.at).map((g, i) => {
        if (i >= limit && !g.keep) { older += g.rows.length; if (!all) return ""; }
        if (!g.rows.some((t) => t.id === S.talk)) return trow(g.rows[0]!, false, g.rows);
        return g.rows.map((t, j) => trow(t, j > 0)).join("");
      }).join("");
      return { html, n: groups.length };
    };
    const main = live(f, 10), n = main.n;
    return `<h2>${tr("对话")}<small>${n ? tr("{n} 段", { n }) : ""}</small><button class="ib" type="button" data-act="new" aria-label="${tr("新建主对话")}" title="${tr("新建主对话")}">${ic("plus")}</button></h2>
      <div class="scroll"><button type="button" class="chief mem-in${S.page === "memo" ? " on" : ""}" data-act="page" data-id="memo">${ic("book")}<span>${tr("共同记忆")}</span><small>${x.memo.length ? kb(a.notes, a.files) || tr("均未启用") : tr("空")}</small></button>
      <ul class="ts">${main.html || `<li class="none">${tr("暂无对话")}</li>`}</ul>
      ${older ? `<button type="button" class="more" data-act="old" data-id="${x.id}" aria-expanded="${all}">${all ? tr("仅看最近") : tr("展开更早 {n} 段", { n: older })}</button>` : ""}
      ${hidden(x) ? `<button type="button" class="more" data-act="project" data-id="${x.id}">${tr("已归档 {n}", { n: hidden(x) })}</button>` : ""}</div>`;
  };
  const prow = (x: Project) => {
    const st = x.talks.filter((t) => !t.gone).map(stateOf), n = st.filter((v) => v === "wait").length, on = x.id === p.id;
    // 项目名前面是它的总控：谁在管这个项目，一眼看得到
    const projectStatus = x.lost ? `<em class="brk" title="${tr("文件夹路径已失效")}"></em>` : n ? `<em class="wait">${finMark}${n}</em>` : st.includes("work") ? mark("work") : !on && x.talks.some((t) => unread(t.raw)) ? fresh : "";
    return `<li data-proj="${x.id}" class="${on ? "on" : ""}"><button class="pname" type="button" data-act="project" data-id="${x.id}" aria-current="${on}" title="${esc(`${x.path}\n${tr("总控 {name}", { name: ai(x.boss).name })}`)}">${logo(x.boss, 16)}<span class="proj-title" title="${esc(x.name)}">${esc(x.name)}</span>${projectStatus ? `<span class="talk-status">${projectStatus}</span>` : ""}</button>${x.quiet ? "" : archiveButton(x.id, true)}</li>`;
  };
  const activity = (x: Project) => x.talks.reduce<number | undefined>((at, t) => t.gone ? at : Math.max(at ?? t.touched, t.touched), undefined) ?? x.raw?.at ?? 0;
  const sorted = PROJECTS.map((x) => ({ x, at: activity(x) })).sort((a, b) => Number(b.x.pinned) - Number(a.x.pinned) || b.at - a.at).map(({ x }) => x);
  const quiet = sorted.filter((x) => x.quiet), showQuiet = S.open.has("quiet"), keepTop = [$("#side .pscroll")?.scrollTop ?? 0, $("#side .scroll")?.scrollTop ?? 0];
  // 左下角只摆前六家的余量条，两行排满；谁用尽了、几点恢复，点进额度页看
  const known = here().filter((id) => left(id) !== null).slice(0, 6);
  const held = document.activeElement?.closest("#side") ? still(document.activeElement as HTMLElement) : ""; // 整棵树重画，键盘停在哪一条要还回去
  const html = `<header><h1 aria-label="${tr("群游")}">${person(26)}</h1><button class="ib" type="button" data-act="theme" aria-label="${S.night ? tr("切换为浅色") : tr("切换为深色")}" title="${S.night ? tr("切换为浅色") : tr("切换为深色")}">${ic(S.night ? "sun" : "moon")}</button><button class="ib" type="button" data-act="find" aria-label="${tr("搜索项目与对话")}" title="⌘K">${ic("search")}</button></header>
    ${A.asks.length ? `<button type="button" class="pending" data-act="pending"><em class="wait">${finMark}</em><span>${tr("{n} 项待确认", { n: A.asks.length })}</span></button>` : ""}
    <section class="zone projs"><h2>${tr("项目")}${quiet.length ? `<button class="archive-toggle" type="button" data-act="quiet" aria-expanded="${showQuiet}">${showQuiet ? tr("收起已归档项目") : tr("已归档项目（{n}）", { n: quiet.length })}</button>` : ""}<button class="ib" type="button" data-panel="newp" aria-haspopup="dialog" aria-label="${tr("新建项目")}">${ic("plus")}</button></h2>
    <div class="pscroll"><ul class="ps">${sorted.filter((x) => !x.quiet).map(prow).join("") || (quiet.length ? "" : `<li class="none">${tr("暂无项目。点击右上角加号选择文件夹")}</li>`)}${showQuiet ? quiet.map(prow).join("") : ""}</ul>
    </div></section>
    ${p.id ? `<section class="zone talks" aria-label="${esc(tr("对话"))}">${tree(p)}</section>` : `<span class="grow"></span>`}
    <footer><button type="button" class="fuel${S.page === "quota" ? " on" : ""}" data-act="page" data-id="quota"><b>${tr("额度")}</b>${known.map((id) => `<i title="${esc(tr("{name} 剩 {n}%", { name: ai(id).name, n: left(id)! }))}">${logo(id, 13)}<s style="--who:${colorOf(id)};--p:${left(id)}%"></s></i>`).join("")}</button>
      <div class="utilities">${([
        ["table",tr("分工表"),"split"], ["skills",tr("技能"),"skills"],
        ["pair",tr("手机"),"phone"], ["settings",tr("设置"),"gear"]
      ] as const).map(([page,name,image])=>`<button type="button" class="pk${S.page === page ? " on" : ""}${page === "pair" && A.remote.stage === "live" ? " lit" : ""}" data-act="page" data-id="${page}" aria-pressed="${S.page===page}" title="${esc(name)}">${ic(image)}<span>${esc(name)}</span></button>`).join("")}</div></footer>`;
  const box = $("#side .in");
  if (box.dataset.h !== html) { box.innerHTML = html; box.dataset.h = html; for (const [i, q] of ["#side .pscroll", "#side .scroll"].entries()) { const e = document.querySelector(q); if (e) e.scrollTop = keepTop[i]!; } if (held) $(`#side ${held}`)?.focus({ preventScroll: true }); }
  slide();
}
/**
 * 点池子里的鲨鱼或一行：在跑的去看它手上这件；没在跑的（做完了、收起来停在标题里的）去看它在这段里最近做的那一件，
 * 总控那一家就回主对话。原来只认在跑的，对话一做完，点哪条都没反应。
 */
function openShark(id: string) {
  const b = board(), r = id.startsWith("u:") ? undefined : runs().find((x) => x.id === id);
  if (b && r) return see(b.id, r.sub ?? null);
  const k = S.talk ? talk() : undefined, list = k ? [k] : [...project().talks].filter((x) => !x.gone).sort((x, y) => y.at - x.at);
  const prov = provOf(id.split(/[|#^]/)[0]!), fits = id.startsWith("u:") ? ((who: string, model: string, effort: Effort) => useKey(who, model, effort) === id.slice(2)) : ((who: string) => provOf(who) === prov);
  for (const t of list) {
    const u = t.subs.findLast((x) => fits(x.job.who, x.model, x.effort));
    if (u) return see(t.id, u.id);
    if (fits(t.boss, t.model, t.effort)) return see(t.id, null);
  }
}
/** 选中的那一条是一块会滑动的玻璃，不是每行各画一个底。 */
function slide() {
  const g = $("#side .glide"), on = S.page === "memo" ? document.querySelector<HTMLElement>("#side .mem-in") : S.page ? null : document.querySelector<HTMLElement>("#side .kid.on") ?? document.querySelector<HTMLElement>("#side .talk.on") ?? document.querySelector<HTMLElement>("#side .ps .on > .pname"), o = $("#side").getBoundingClientRect(), v = (on?.closest(".scroll, .pscroll") ?? $("#side")).getBoundingClientRect();
  if (!on) { g.style.opacity = "0"; return; }
  const b = on.getBoundingClientRect();
  g.style.cssText = `opacity:${b.top < v.top - 4 || b.bottom > v.bottom + 4 ? 0 : 1};top:${b.top - o.top}px;left:${b.left - o.left}px;width:${b.width}px;height:${b.height}px`;
}

// ---------- 顶上一行：我在哪 ----------
let naming = false;
function compactFolder(path:string) {
  const names = path.split("/").filter(Boolean);
  return names.length > 2 ? "… / " + names.slice(-2).join(" / ") : path;
}
function drawHead() {
  if (naming) return;
  const p = project(), t = talk();
  const adopted = t?.raw.adopted ? `<small class="tag" title="${tr("在终端或桌面应用中开启，后接入群游")}">${tr("外部接入")}</small>` : "";
  const away = t?.raw.away ? `<small class="tag amber" title="${tr("这段对话正在终端或桌面应用里回复，等那边说完再发")}">${tr("正在别处回复")}</small>` : "";
  const handoff = t?.raw.native ? `<button class="ib" type="button" data-panel="handoff" aria-haspopup="dialog" aria-label="${tr("在别处打开")}" title="${tr("在别处打开")}">${ic("swap")}</button>` : "";
  const html = `<button class="ib only-s" type="button" data-act="side" aria-label="${tr("项目与对话")}">${ic("side")}</button>${sideBtn(S.side)}` + (t
    ? `<button class="back" type="button" data-act="project" data-id="${p.id}" title="${esc(p.name)}">${ic("left")}<span>${esc(p.name)}</span></button><span class="sl">/</span><b class="cur" id="name" title="${esc(t.title)}">${esc(t.title)}</b>${adopted}${away}${handoff}<button class="ib" type="button" data-pop="talk" aria-haspopup="menu" aria-label="${tr("对话操作")}">${ic("more")}</button>`
    : `${p.path ? `<button type="button" class="path" data-act="copyFolder" title="${tr("复制路径")} · ${esc(p.raw?.path ?? p.path)}"><svg viewBox="0 0 18 18" class="ic" aria-hidden="true"><path d="M2 4q0-1 1-1h4l2 2h6q1 0 1 1v8H2z M2 7h14"/></svg><span>${esc(compactFolder(p.path))}</span></button>` : ""}`) +
    `<span class="grow"></span>${link.on ? "" : `<small class="off1">${link.ever ? tr("后台服务已断开，正在重连") : tr("正在连接后台服务")}</small>`}`;
  const pond = document.body.classList.contains("show-pond"), tip = pond ? tr("收起池子") : tr("展开池子");
  put($("#head"),html+(t ? `<button class="only-s ib" data-act="pond" aria-label="${tip}" title="${tip}" aria-expanded="${pond}"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1 7q2 2 4 0t4 0t4 0l2 .5M1 11q2 2 4 0t4 0t4 0l2 .5M3 4q3 .5 6-3l1 3"/></svg></button>` : ""));
  drawCrew(t);
}
/** 内容没变就不动它：正在点的按钮、正在选的字都不会被换掉。 */
const put = (el: HTMLElement, html: string) => { if (el.dataset.h === html) return false; el.innerHTML = html; el.dataset.h = html; return true; };
/** 这段对话里都有谁：总控在前，后面是它派出去的每个子 agent 对话，点一下就切过去。 */
function drawCrew(t?: Talk) {
  const el = $("#crew");
  el.hidden = !t;
  if (!t) return;
  // 独立会话没有可切换的成员，模型和档位在输入栏已经可见。
  if (!t.subs.length) { el.hidden = true; return; }
  const role = t.mode === "solo" ? tr("单独") : tr("总控");
  const head = `<button type="button" class="${S.sub ? "" : "on"}" data-act="talk" data-id="${t.id}">${logo(t.boss, 16)}<b>${esc(ai(t.boss).name)}</b><small>${role}</small></button>`;
  const subs = sessions(t).map((s) => {
    const last = s.jobs.at(-1)!, selected = s.jobs.find((x) => x.id === S.sub);
    const name = whoName(s.who) + (s.many ? ` · ${tr("子会话 {n}", { n: s.ses })}` : ""), model = nameOfModel(last.job.who, last.model), task = last.title || tr("未命名任务"), contextLabel = tr("上下文占用 {n}%", { n: s.ctx });
    const status = s.jobs.some(subWait) ? `<em class="wait" title="${tr("待确认")}">${finMark}</em>` : s.jobs.some((x) => x.state === "work") ? mark("work") : last.cut ? `<em class="cut-status" title="${esc(whyText(last.cut))}">${esc(whyText(last.cut))}</em>` : "";
    const label = `${name} · ${model} · ${tr("任务")}: ${task}`;
    return `<button type="button" class="${selected ? "on" : ""}" data-act="sub" data-id="${(selected ?? last).id}" data-t="${t.id}" style="--who:${colorOf(s.who)}" title="${esc(label)}" aria-label="${esc(label)}">${logo(s.who, 16)}<span class="crew-label"><b>${esc(name)}</b><small>${esc(model)}</small><em class="crew-task">${esc(task)}</em></span>${status}<i class="lvl" role="img" style="--p:${s.ctx}%" title="${esc(contextLabel)}" aria-label="${esc(contextLabel)}"></i></button>`;
  }).join("");
  if (put(el, head + (subs ? ic("split") + subs : ""))) el.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  crewEdges();
}
/** 子 agent 多了排不下：左右能滑（滚轮的上下也算），哪边还有就在哪边淡出一截，提示还能往那边滑。 */
function crewEdges() {
  const el = $("#crew"), more = el.scrollWidth - el.clientWidth;
  el.dataset.l = String(more > 1 && el.scrollLeft > 1); el.dataset.r = String(more > 1 && el.scrollLeft < more - 1);
}
$("#crew").addEventListener("scroll", crewEdges, { passive: true });
$("#crew").addEventListener("wheel", (e) => {
  const el = e.currentTarget as HTMLElement;
  if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
  e.preventDefault(); el.scrollLeft += e.deltaY;
}, { passive: false });
addEventListener("resize", crewEdges);

// ---------- 中间：对话 ----------
let stick = true, flash = "", visibleItems = 120;
wireOutline(() => { stick = false; });
function fitOutline() {
  // 成员栏占不下的窗口，以及工作中需要水道的时段，不占用池子。
  const y = Math.max(geo.TOP, ...zones.filter(z=>z.key!=="idle").map(z=>z.rect.y1)) + 18;
  const width = !S.page && S.talk && S.pool && !S.sub && !liveHere() ? geo.W-geo.PL : 0;
  placeOutline(y,width,geo.H-y-108);
}
function drawTalk() {
  const box = $("#talk"), t = talk(), u = sub(), p = project();
  document.body.dataset.view = u ? "sub" : t ? "talk" : "home";
  if (!t) { drawOutline(box,false); $("#jumpLatest").hidden = true; if ($("#talk .rename")) return; delete box.dataset.at; drawHome(box, p); watchPlayers(box); return; }
  leaveHome();
  const at = `${t.id}/${u ? u.sid : ""}`, fresh = box.dataset.at !== at, sc = $("#chat");
  if (fresh) visibleItems = 120;
  if (flash) visibleItems = Infinity;
  box.dataset.at = at;
  patch(box, u ? subPieces(t, u, visibleItems) : talkPieces(t, visibleItems), fresh);
  if (u) decorateWorkerRoom(u);
  watchPlayers(box);
  drawOutline(box, !u && !liveHere() && S.pool && geo.W-geo.PL >= 184);
  fitOutline();
  const ready = threads.has(u ? u.sid : t.id), to = flash && ready ? box.querySelector<HTMLElement>(flash) : null;
  if (to) { flash = ""; stick = false; sc.scrollTop = to.offsetTop - sc.clientHeight * 0.3; to.classList.remove("kept"); to.classList.add("flash"); return; }
  if (stick) sc.scrollTop = sc.scrollHeight;
  updateJump();
}

// ---------- 要你拿主意的 ----------
let asked = "", askId = "";
function drawAsk() {
  const a = asking(), el = $("#ask"), t = a && project().talks.find((x) => x.id === a.talk);
  const key = [a?.id, S.talk, S.sub, a ? A.asks.length : 0, [...ticked.set].join(), geo.finX.join(), A.settings.lang, S.night].join("/");
  if (key === asked) return;
  asked = key;
  el.dataset.question = a?.id ?? "";
  const on = !!a, html = a ? (S.talk ? askHtml : askLine)(a, t) : "", fresh = !!a && askId !== a.id + !!S.talk;
  if (html && put(el, html)) wireAsk(el, fresh);
  askId = a ? a.id + !!S.talk : "";
  // 问你的那条停到问题右边。输入框往上长要一会儿，位置按长完以后算
  const full = on && !!el.querySelector(".ask"), was = !!geo.ask, dock = $("#dock").getBoundingClientRect(), boxTop = dock.bottom - ($("#box").offsetHeight - ($("#recipient").hidden ? 0 : $("#recipient").offsetHeight)), q = el.querySelector<HTMLElement>(".q"), L = dock.width < 480 ? 92 : 176;
  document.documentElement.style.setProperty("--lift", `${on ? el.scrollHeight : 0}px`);
  geo.ask = full && q && a ? { who: askerOf(a, t), x: dock.right - 30 - L, y: boxTop - el.scrollHeight + Math.max(46, q.offsetHeight * 0.5), L } : null;
  if (was !== !!geo.ask || full) layout();
  $("#askw").classList.toggle("on", on); $("#dock").classList.toggle("hot", on); (el as HTMLElement & { inert: boolean }).inert = !on;
  $("#fins").innerHTML = "";
  const up = runs().filter((r) => r.status === "wait" && r.id !== geo.ask?.who);
  geo.finX.forEach((x, i) => {
    const b = document.createElement("div");
    b.className = "fin"; b.style.right = `${geo.W - x + 4}px`;
    const c = document.createElement("canvas"); drawFin(c, colorOf(up[i]?.id ?? project().boss)); b.append(c);
    $("#fins").append(b);
  });
  if (stick && S.talk) { const c = $("#chat"); c.scrollTop = c.scrollHeight; }
}

// ---------- 输入框 ----------
const MODES = (): [Mode, string, string][] => [["ask", tr("动手前问我"), tr("修改文件、运行命令前询问")], ["edits", tr("自动改文件"), tr("直接修改文件，运行命令前询问")], ["plan", tr("只出方案"), tr("只输出方案，不修改文件")], ["bypass", tr("全部自动"), tr("修改文件、运行命令均不询问")]];
const hintOf = (m: string) => (/fable|astra/.test(m) ? tr("能力最强，额度消耗最快") : /opus/.test(m) ? tr("复杂任务与总控") : /sonnet/.test(m) ? tr("日常开发") : /haiku|sol\b|flash|neon/.test(m) ? tr("响应快，适合轻量修改") : "");
/** 下一句话是谁来接。 */
const who = () => {
  const to = target();
  if (to.kind === "same") return to.of!.boss;
  return S.who === "solo" ? S.solo : S.draft?.boss ?? to.of?.boss ?? chief();
};
const setPick = (o: Partial<{ model: string; effort: Effort; fast: boolean }>) => { const id = who(), old = pickOf(id), pick = { ...old, ...o };
  if (pick.model !== old.model && codexOnly(old.effort) && !o.effort) pick.effort = "medium";
  if (pick.model !== old.model) pick.fast = false;
  if (target().kind === "same") S.own = { talk: S.talk!, who: id, pick };
  else {
    S.next = { who:id, pick };
    S.picks[id] = { model:pick.model, effort:pick.effort, fast:pick.fast }; keep();
  }
};
type ChildSlot = { who: string; model?: string; effort?: Effort; fast?: boolean };
const childSlot = (s: unknown) => s as ChildSlot;
const childBase = (who: string) => { const m = member(who); return m?.kind === "agent" ? member(m.agent!.of) ?? m : m; };
const childEfforts = (who: string, model: string): Effort[] => {
  const base = childBase(who), entry = base?.models.find(x => x.id === model);
  return base?.kind === "sub" && base.harness === "codex" ? entry?.efforts ?? [] : effortsOf(who, model) ?? [];
};
const childSpeed = (who: string, model: string) => !!quickTier(childBase(who), model);
const childCodex = (who: string) => childBase(who)?.harness === "codex";
const effortHint = (e: Effort) => codexOnly(e) ? tr("当前模型不支持 {e}，请重新选择推理强度", { e: EFFORT(e) }) : tr("此模型不支持调节");
let expandedDraft = false;
function resizeEditor(on:boolean) {
  const field = $<HTMLTextAreaElement>("#text");
  expandedDraft = on;
  field.focus({preventScroll:true});
  grow(field); drawBox();
  if (stick) $("#chat").scrollTop = $("#chat").scrollHeight;
}
/** 总控接不了活的时候，先在输入框上说清楚。 */
const stuck = (id: string) => (down(id) ? whyDown(id) : "");
// 未发出的内容按对话保存在本机，异步撤回、文件选择和发送失败也要回到原对话。
const draftTarget = () => ({who:S.who, to:S.to, solo:S.solo, draft:S.draft, next:S.next, own:S.own, mode:S.mode});
type Draft = DraftValue & { route?:ReturnType<typeof draftTarget> };
let lastTarget = draftTarget();
const drafts = new Map<string, Draft>();
const draftStore = makeDraftStorage();
for (const [key, value] of draftStore.entries()) drafts.set(key, value as Draft);
let draftId = "";
function draftFor(id: string) {
  let value = drafts.get(id);
  if (!value) { value = {text: "", files: []}; drafts.set(id, value); }
  return value;
}
function scopeKey() {
  const dest=target();
  return dest.kind === "same" ? "talk/"+dest.of!.id : [project().id,S.who,who()].join("/");
}
function saveDraft(id: string, text: string, files: string[], route = draftTarget()) {
  if (!id) return;
  const value = { text, files: [...files], route };
  drafts.set(id, value);
  draftStore.set(id, value);
}
function forgetDraft(id: string) {
  drafts.delete(id);
  draftStore.delete(id);
}
function forgetConversationDrafts(projectId: string, talkId: string) {
  const prefix = projectId + "/" + talkId;
  for (const key of drafts.keys()) if (key === prefix || key.startsWith(prefix + "/")) drafts.delete(key);
  draftStore.removeConversation(projectId, talkId);
}
function forgetProjectDrafts(projectId: string) {
  for (const key of drafts.keys()) if (key === projectId || key.startsWith(projectId + "/")) drafts.delete(key);
  draftStore.removeProject(projectId);
}
function startingMode(): Mode {
  const m=target().of?.perm;
  if (m === "bypass") return S.sure ? m : "ask";
  return m === "edits" || m === "plan" ? m : "ask";
}
let permissionScope = "";
function syncDraft() {
  // 后台数据尚未载入时不要用空项目覆盖本机已经保存的草稿。
  if (!project().id || !link.on) return;
  // 从旧对话里另起话题时，已输入的文字、附件和收件人作为同一份草稿移动。
  const question = S.talk && !S.sub ? asking()?.id : "";
  const next = project().id + "/" + (S.talk ?? "") + (question ? "/" + question : "");
  const field = $<HTMLTextAreaElement>("#text");
  if (next === draftId) { saveDraft(draftId, field.value, S.files, lastTarget); lastTarget = draftTarget(); return; }
  expandedDraft = false;
  // 即使输入框为空，也要保存收件人、模型、模式和推理强度。切到设置、技能或项目首页后回来时仍沿用这份选择。
  if (draftId) saveDraft(draftId, field.value, S.files, lastTarget);
  const saved = drafts.get(next) ?? (draftStore.get(next) as Draft | undefined);
  drafts.delete(next); draftId = next;
  S.next = null;
  if (saved?.route) Object.assign(S,saved.route);
  else S.mode = startingMode();
  permissionScope = scopeKey();
  lastTarget = draftTarget();
  field.value = saved?.text ?? ""; S.files = saved?.files ?? [];
  grow(field);
  for (const [key, old] of drafts) {
    const [p,k,q] = key.split("/");
    if (q && !A.asks.some(a => a.id === q)) {
      forgetDraft(key);
      if (old.text) toast(tr("提问已结束，刚才输入的内容未发送"), () => restoreDraft(p + "/" + k,old.text));
      continue;
    }
    if (A.projects.some(x=>x.id===p) && (!k || A.talks.some(x=>x.id===k))) continue;
    forgetDraft(key);
    for (const file of old.files) if (!S.files.includes(file)) forgetLocalImage(file);
  }
}
function restoreDraft(id: string, text: string, files: string[] = [], route?:Draft["route"]) {
  if (id === draftId) {
    S.files = [...new Set([...files, ...S.files])];
    const field = $<HTMLTextAreaElement>("#text");
    putBack(field, text); saveDraft(id, field.value, S.files, route ?? lastTarget); return;
  }
  const d = draftFor(id);
  if (route) d.route ??= route;
  d.text = [text, d.text].filter(Boolean).join("\n");
  d.files = [...new Set([...files, ...d.files])];
  saveDraft(id, d.text, d.files, d.route ?? draftTarget());
}
function drawBox() {
  const solo = S.who === "solo", u = sub(), ext = !!u && (!!u.job.ext || !!talk()?.raw.ses.find((x) => x.id === u.sid)?.ext), busy = running() && target().kind === "same", text = $<HTMLTextAreaElement>("#text"), typed = !!text.value.trim(), to = target(), me = who(), a = S.talk ? asking() : undefined, p = project();
  $("#raft").hidden = ext;
  $("#box").hidden = !!u || !p.id; $("#only").hidden = !u || ext;
  if (u && !ext) put($("#only"), `${esc(tr("{a} 与 {b} 的对话，仅供查看", { a: ai(talk()!.boss).name, b: callName(u.who) }))}<button type="button" data-act="talk" data-id="${S.talk}">${esc(tr("转到 {name} 对话", { name: ai(talk()!.boss).name }))}</button>${u.state !== "done" ? `<button type="button" data-act="halt" data-id="${u.id}" data-t="${S.talk}">${esc(tr("停止这项任务"))}</button>` : ""}`);
  // 只把权限还给原对话。收件人或项目改变时，新任务从询问模式开始。
  const key=scopeKey();
  if (key !== permissionScope) { permissionScope = key; S.mode = startingMode(); }
  const no = p.id ? stuck(me) : "";
  if (a && expandedDraft) { expandedDraft = false; grow(text); }
  $("#recipient").hidden = !!a;
  $("#box").classList.toggle("replying",!!a);
  $("#ask").setAttribute("aria-busy",String(!!a && answering.has(a.id)));
  const dest = to.kind === "same" ? tr("继续当前对话") : tr("新对话");
  const destText = to.kind === "same" ? `<span class="dest-long">${dest}</span><span class="dest-brief">${tr("当前对话")}</span>` : dest;
  const toHtml = talk() ? `<button type="button" data-pop="to" aria-haspopup="menu" aria-label="${dest}" title="${dest}">${destText}${ic("down")}</button>` : `<span>${dest}</span>`;
  const carry = to.kind !== "same" && load(p).pct ? `<button type="button" class="bag" data-act="page" data-id="memo" aria-label="${tr("携带共同记忆")}" title="${tr("携带共同记忆")}">${ic("book")}<span>${tr("共同记忆")}</span></button>` : "";
  put($("#to"),toHtml+carry);
  $("#routeWarning").hidden = !no;
  put($("#routeWarning"),no ? esc(tr("{name} 当前不可用：{why}",{name:ai(me).name,why:no})) : "");
  lastTarget = draftTarget();
  const box = $("#box");
  box.dataset.route = solo ? "solo" : "split";
  box.classList.toggle("expanded",expandedDraft);
  const expand = $("#expandDraft"), expandLabel = expandedDraft ? tr("收起输入框") : tr("放大输入框");
  expand.title = expandLabel; expand.setAttribute("aria-label",expandLabel); expand.setAttribute("aria-expanded",String(expandedDraft));
  put(expand,`<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="${expandedDraft ? "M2 10h4v4M10 2v4h4M6 10l-4 4M10 6l4-4" : "M10 2h4v4M6 14H2v-4M14 2l-5 5M2 14l5-5"}"/></svg>`);
  const role = solo ? {
    html: `${logo(me,18)}<b>${esc(ai(me).name)}</b><span class="delivery">${ic("user")}${tr("单独")}</span>${ic("down")}`,
    title: tr("由 {name} 独立处理，不经总控",{name:ai(me).name}),
  } : planButton();
  put($("#who"),role.html);
  $("#who").title = role.title;
  const pick = pickOf(me), can = steps(me), at = can.indexOf(pick.effort);
  const model = nameOfModel(me,pick.model), effort = EFFORT(pick.effort);
  $("#model").title = model + " · " + effort;
  $("#model").setAttribute("aria-label", model + " · " + effort);
  put($("#model"), `<span>${esc(model)}</span>${pick.effort === "persistent" ? '<b class="keep-level">∞<span> Persistent</span></b>' : can.length > 1 ? `<i class="lv" aria-label="${tr("推理强度{e}",{e:effort})}">${can.map((_, i) => `<b class="${i <= at ? "y" : ""}"></b>`).join("")}</i>` : ""}${ic("down")}`);
  const speed = $("#speed"), available = !!quickTier(childBase(me), pick.model);
  speed.hidden = !available && !pick.fast;
  speed.classList.toggle("on",!!pick.fast);
  speed.title = pick.fast ? tr("快速模式已开启") : tr("回复速度") + " · " + tr("标准速度");
  speed.setAttribute("aria-label",speed.title);
  put(speed,'<svg class="ic" viewBox="0 0 18 18" aria-hidden="true"><path d="M10.7 1.8 3 10h5.3l-1 6.2L15 7.7H9.8z"/></svg><span>'+tr("快速")+'</span>');
  const [,permission, hint] = MODES().find(m=>m[0]===S.mode)!;
  $("#mode").title = permission+" · "+hint; $("#mode").setAttribute("aria-label",permission);
  put($("#mode"),`<svg class="ic guard" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5 14 4v3.5c0 3.5-3 5.8-6 7-3-1.2-6-3.5-6-7V4Z M5.5 8l1.6 1.5L10.5 6"/></svg><span>${permission}</span>`);
  $("#mode").classList.toggle("hot", S.mode === "bypass");
  const k = to.kind === "same" ? talk() : null;
  const contextTip = k ? tr("上下文用量 {n}%：当前对话上下文占用比例", { n: k.ctx }) : tr("上下文用量：当前对话上下文占用比例");
  $("#use").title = contextTip;
  $("#use").setAttribute("aria-label", contextTip);
  put($("#use"), `<i class="ring" style="--p:${k?.ctx ?? 0}%"></i><span>${k ? tr("上下文用量 {n}%", { n: k.ctx }) : tr("上下文用量")}</span>`);
  text.placeholder = a && a.kind !== "choice" ? tr("输入说明并发送，将拒绝这次操作") : a ? tr("以上都不适用时，在此输入") : busy ? tr("补充要求，或调整方向…") : to.kind === "same" ? tr("接着说…") : tr("向 {name} 描述你的任务", { name: ai(me).name });
  const halt = busy && !typed && !S.files.length && !a;
  const sendBtn = $<HTMLButtonElement>("#send"), pause = $("#pauseWork");
  pause.hidden = !busy || halt || !!a; pause.title = tr("停止"); pause.setAttribute("aria-label",tr("停止"));
  sendBtn.type = halt ? "button" : "submit";
  sendBtn.onclick = halt ? () => { if (target().kind === "same" && running()) stop(); } : null;
  sendBtn.classList.toggle("halt",halt);
  sendBtn.disabled = !halt && ((!typed && (!S.files.length || !!a)) || sending.has(draftId) || (a ? answering.has(a.id) : !member(me)));
  const sendLabel = halt ? tr("停止") : a && a.kind !== "choice" ? tr("拒绝并回复") : tr("发送");
  sendBtn.title = sendLabel + (halt ? "" : expandedDraft ? "  ⌘ ↵" : "  ↵");
  put(sendBtn, halt ? `<i class="sq"></i>` : ic("up"));
  sendBtn.setAttribute("aria-label",sendLabel);
  $("#draftHelp").hidden = !expandedDraft && !a;
  if (a) {
    const saved = drafts.has(a.project + "/" + a.talk);
    put($("#draftHelp"), [saved ? tr("任务草稿已保留") : "", a.kind === "choice" ? tr("回复问题") : tr("拒绝并回复")].filter(Boolean).join(" · "));
  } else if (expandedDraft) put($("#draftHelp"),tr("⌘ ↵ 发送"));
  put($("#files"), S.files.map(draftFileHtml).join(""));
  drawQueue();
}
let sideDrawerOpener: HTMLElement | null = null;
const sideFocusables = () => $$("#side button:not([disabled]), #side [href], #side input, #side textarea, #side select, #side [tabindex]:not([tabindex='-1'])")
  .filter((el) => !el.hidden && el.getClientRects().length) as HTMLElement[];
function closeSideDrawer(returnFocus = true) {
  if (!document.body.classList.contains("sided")) return;
  document.body.classList.remove("sided");
  syncChrome();
  if (returnFocus) { const opener = sideDrawerOpener; sideDrawerOpener = null; opener?.focus({ preventScroll: true }); }
}
function openSideDrawer(opener: HTMLElement) {
  sideDrawerOpener = opener;
  document.body.classList.add("sided");
  syncChrome();
  requestAnimationFrame(() => sideFocusables()[0]?.focus({ preventScroll: true }));
}
/** 排着队的话：头五秒能取消；过了五秒还没送进去，说明它这会儿接不了，等它说完。 */
/** 撤下来的话放回输入框：框里已经有字的，接在前面，不盖掉。 */
function putBack(t: HTMLTextAreaElement, s: string) {
  const now = t.value; t.value = [s,now].filter(Boolean).join("\n");
  grow(t); drawBox(); t.focus(); t.setSelectionRange(s.length, s.length);
}
/** 框是空的时候按 ↑：把最后一句排着的话拿回来改。 */
function editLast(): boolean {
  const q = queue().at(-1); if (!q) return false;
  ACT.requeue!(q.id, document.body); return true;
}
function drawQueue() {
  // 排着的话：送过去之前能改、能撤。能插进这一轮的，它下一步动手时送；插不进的，这一轮说完再发
  const l = queue(); put($("#queue"), l.map((q) => `<p>${q.files?.length ? sentFilesHtml(q.files) : ""}<small>${q.soon ? tr("下一步时插入") : tr("本轮结束后发送")}</small><span>${esc(q.text)}</span>`
    + `<button type="button" data-act="requeue" data-id="${q.id}" title="${tr("放回输入框修改")}">${tr("编辑")}</button><button type="button" data-act="unqueue" data-id="${q.id}">${tr("撤回")}</button></p>`).join(""));
}

// ---------- 弹出的单子 ----------
let opts: Opt[] = [];
/** 改一样东西：先说一声，给一个反着来的。 */
const change = (p: Promise<unknown>, text: string, undo?: () => Promise<unknown>, undoLabel?: string) => { void p.then(() => toast(text, undo && (() => void undo().catch(say)), undoLabel), say); };
const setGone = (t: Talk, how: "archived" | "deleted") => {
  if (how === "deleted") forgetConversationDrafts(t.project, t.id);
  if (S.talk === t.id) { if (how === "deleted") forgetDraft(draftId); S.draft = null; S.talk = null; S.sub = null; go(); }
  change(call("talk.set", { id: t.id, gone: how }), how === "archived" ? tr("已归档「{name}」", { name: t.title }) : tr("已删除「{name}」，7 天内可恢复", { name: t.title }), () => call("talk.set", { id: t.id, gone: t.gone ?? null }), how === "archived" ? tr("撤销归档") : tr("撤销删除"));
};
const retitle = (t: Talk, el: HTMLElement) => rename(el, t.title, (v) => change(call("talk.set", { id: t.id, title: v }), tr("已重命名为「{name}」", { name: v }), () => call("talk.set", { id: t.id, title: t.title })));
const back = (t: Talk) => change(call("talk.set", { id: t.id, gone: null }), tr("已恢复「{name}」", { name: t.title }));
const talkMenu = (t: Talk, b: HTMLElement): Opt[] => t.gone ? [{ label: tr("恢复"), hint: tr("放回左侧列表"), do: () => back(t) }, ...(t.gone === "archived" ? [{ label: tr("删除"), hint: tr("7 天后永久清除"), do: () => setGone(t, "deleted") }] : [])]
  : [{ label: tr("重命名"), do: () => retitle(t, b.matches(".talk") ? $(`#side ${still(b)}`) : b.closest(".node")?.querySelector<HTMLElement>(".t") ?? $("#name")) },
    { label: tr("归档"), hint: tr("只在群游里收起，不影响 Claude 等桌面端；同步不会把它带回来"), do: () => setGone(t, "archived") }, { label: tr("删除"), hint: tr("7 天后永久清除"), do: () => setGone(t, "deleted") }];
type ProjSet = Omit<Calls["project.set"][0], "id">;
const projSet = (p: Project, v: ProjSet, text: string, was: ProjSet, undoLabel?: string) => change(call("project.set", { ...v, id: p.id }), text, () => call("project.set", { ...was, id: p.id }), undoLabel);
const archiveProject = (p: Project) => projSet(p, { quiet: !p.quiet }, p.quiet ? tr("已取消归档") : tr("已归档「{name}」", { name: p.name }), { quiet: !!p.quiet }, p.quiet ? undefined : tr("撤销归档项目"));
const MENUS: Record<string, (el: HTMLElement) => Opt[]> = {
  ...tableMenus,
  speed: () => {
    const id=who(), pick=pickOf(id), allowed=!!quickTier(childBase(id), pick.model);
    const choose = (fast:boolean) => () => {
      if (id !== who() || pick.model !== pickOf(id).model || fast && !quickTier(childBase(id),pick.model)) return;
      setPick({fast}); drawBox(); $("#text").focus({preventScroll:true});
    };
    return [
      {head:tr("回复速度"),label:tr("标准速度"),hint:tr("按模型常规用量处理"),on:!pick.fast,do:choose(false)},
      {label:tr("快速模式"),hint:!allowed ? tr("该模型没有可用的快速档") : id==="claude" ? tr("按量另外扣费（usage credits），不走订阅额度") : tr("仅本对话，可能消耗更多额度"),on:!!pick.fast,disabled:!allowed,do:choose(true)}
    ];
  },
  mode: (el) => {
    const noted = (S.who === "solo" ? [S.solo] : [who(), ...listed()]).map((id) => member(id)).filter((m, i, l) => m?.note && l.findIndex((x) => x?.harness === m.harness) === i);
    return MODES().map(([k, l, h]) => ({ label: l, hint: k === "ask" && noted.length ? `${h}${tr("。")}${noted.map((m) => `${m!.name}${tr("：")}${m!.note}`).join(tr("；"))}` : h, on: S.mode === k, do: () => {
      const set = () => { S.mode = k; keep(); drawBox(); };
      if (k !== "bypass" || S.sure) return set();
      openPop(el, [{ head: tr("修改文件、运行命令和删除均不询问，子任务同样适用"), label: tr("启用全部自动"), do: () => { S.sure = true; set(); } }, { label: tr("暂不启用"), do: () => {} }]);
    } }));
  },
  to: () => (["same", "new"] as const).map((k) => ({ label: { same: tr("继续当前对话"), new: S.who === "solo" ? tr("新建单独对话") : tr("新建主对话") }[k], hint: { same: tr("在当前对话中继续"), new: tr("与当前对话无关") }[k], on: target().kind === (k === "new" && S.who === "solo" ? "solo" : k), do: () => { const t = talk()!; if (k === "same") { S.who = t.mode; if (t.mode === "solo") S.solo = t.boss; } if (k === "same" || S.to !== k) S.draft = null; S.to = k; go(); $("#text").focus(); } })),
  talk: (el) => talkMenu(talk()!, el),
  row: (el) => talkMenu(project().talks.find((t) => t.id === el.dataset.id)!, el),
  proj: (el) => {
    const side = el.matches(".pname"), p = side ? PROJECTS.find((x) => x.id === el.dataset.id)! : project();
    const target = () => side ? $(`#side ${still(el)}`) : $("#name");
    return [...(p.lost && shell ? [{ label: tr("重新指定文件夹"), hint: tr("文件夹已移动或重命名"), do: () => { void shell?.pickFolder({ title: tr("选择此项目当前所在文件夹") }).then((x) => { if (x) void call("project.set", { id: p.id, path: x.path }).catch(say); }).catch(say); } }] : []),
      { label: tr("更换总控"), hint: tr("当前为 {name}", { name: ai(p.boss).name }), do: () => openPop(el, LEADS.filter((id) => !member(id)?.tool && !A.settings.hidden?.includes(id)).map((id, i) => ({ head: i ? undefined : tr("总控"), label: ai(id).name, icon: id, on: p.boss === id, do: () => lead(id, p) }))) },
      { label: p.pinned ? tr("取消置顶") : tr("置顶"), do: () => projSet(p, { pinned: !p.pinned }, p.pinned ? tr("已取消置顶") : tr("已置顶"), { pinned: p.pinned }) },
      { label: tr("重命名"), do: () => renameProject(p, target()) },
      { label: tr("编辑说明"), hint: tr("总控会优先读取"), do: () => describe(p, side ? target() : undefined) },
      { label: p.quiet ? tr("取消归档") : tr("归档项目"), hint: p.quiet ? "" : tr("只在群游里收起，不动文件夹和各家的记录；同步不会把它带回来"), do: () => archiveProject(p) },
      ...(p.quiet ? [{ label: tr("移除项目"), hint: tr("不删除本地文件夹"), do: () => openPop(el, [{ head: p.talks.length ? tr("将永久删除 {n} 段对话和共同记忆，无法恢复", { n: p.talks.length }) : tr("将永久删除此项目的共同记忆，无法恢复"), label: tr("移除「{name}」", { name: p.name }), do: () => { forgetProjectDrafts(p.id); if (project().id === p.id) { S.project = ""; S.draft = null; S.talk = null; } change(call("project.drop", { id: p.id }), tr("已移除「{name}」，本地文件夹保留", { name: p.name })); } }, { label: tr("保留"), do: () => {} }]) }] : [])];
  },
};
const describe = (p = project(), row?: HTMLElement) => { const el = row ?? $("#talk .desc") ?? $("#name"); rename(el, p.desc, (v) => projSet(p, { desc: v }, tr("已保存说明"), { desc: p.desc }), true); };
const bars = (raw: Record<string, number>) => { const l = Object.entries(raw).filter((x) => x[1]).sort((a, b) => b[1] - a[1]), sum = l.reduce((n, x) => n + x[1], 0); return { sum, html: sum ? `<div class="share">${l.map(([w, c]) => `<i style="flex:${c / sum};background:${colorOf(w)}"></i>`).join("")}</div>${l.map(([w, c]) => `<p class="kv">${dot(w)}${esc(ai(w).name)}<b>${kilo(c)}</b></p>`).join("")}` : "" }; };
/** 重读的部分有多少走了缓存：缓存只算一成钱，越高越省。 */
const cached = (l: Talk[]) => { let read = 0, all = 0; for (const k of l) for (const x of Object.values(k.raw.tokens)) { read += x.read; all += x.in + x.read + x.write; } return all ? Math.round((read / all) * 100) : 0; };
let plan: Plan;
async function savePlan(reset: boolean) {
  const editing = plan;
  if (await applyPlan(editing, reset)) {
    if (editing === plan && popOpen($("#who"))) closePop();
    go();
  }
}
let where: Calls["talk.where"][1] | undefined, lookup = 0, copied = 0;
async function locate(from: HTMLElement, id: string) {
  const n = ++lookup;
  where = undefined;
  const result = await call("talk.where", { talk: id }).catch(() => ({}));
  if (n !== lookup || !popOpen(from) || talk()?.id !== id) return;
  where = result;
  repanel();
  if (document.activeElement === from) $("#pop button")?.focus({ preventScroll: true });
}
const PANELS: Record<string, () => string> = {
  handoff: () => {
    if (!where) return `<p class="none">${tr("正在处理")}</p>`;
    const { terminal, app } = where;
    if (!terminal && !app) return `<p class="none">${tr("此对话无法在别处打开")}</p>`;
    return `${terminal ? `<h4>${tr("在终端中继续")}</h4><div class="handoffBox"><code>${esc(terminal)}</code><button type="button" class="pk" data-act="copyCommand">${tr("复制命令")}</button></div>` : ""}
      ${app ? `<button type="button" class="line" data-act="showTalk" data-id="${talk()!.id}">${esc(tr("在 {app} 中打开", { app }))}</button>` : ""}
      ${app === "Claude" ? `<p class="lead">${tr("群游会在每轮回复后刷新 Claude 桌面端；未开启辅助功能权限时，需在 Claude 中按 ⌘R")}</p>` : ""}`;
  },
  model: () => {
    const id = who(), p = pickOf(id), can = steps(id), at = Math.max(0, can.indexOf(p.effort)), l = modelsOf(id);
    const supports = can.includes("persistent"), active = p.effort === "persistent";
    const notice = supports ? `<div class="persistent-info"><b aria-hidden="true">∞</b><div><strong>Persistent</strong><span>${tr("拖到最右端可启用，可能消耗更多额度。")}</span><span>${tr("持续处理当前任务，可能消耗更多额度。")}</span></div></div>` : "";
    return `<h4>${esc(S.who === "solo" ? tr("{name} 的模型", { name: ai(id).name }) : tr("总控 {name} 的模型", { name: ai(id).name }))}</h4><div class="roll"><ul>${l.map((m) => `<li><button type="button" role="radio" aria-checked="${p.model === m}" class="${p.model === m ? "on" : ""}" data-act="model" data-id="${esc(m)}"><span>${esc(nameOfModel(id, m))}${hintOf(m) ? `<small>${hintOf(m)}</small>` : ""}</span>${p.model === m ? ic("check") : ""}</button></li>`).join("") || `<li class="none">${tr("使用默认模型")}</li>`}</ul></div>
    ${can.length > 1 ? `<h4>${tr("推理强度")}<b id="efn">${EFFORT(p.effort)}</b></h4><div class="effort" data-persistent="${active}" role="slider" tabindex="0" aria-label="${tr("推理强度")}" aria-valuemin="1" aria-valuemax="${can.length}" aria-valuenow="${at + 1}" aria-valuetext="${EFFORT(p.effort)}" data-names="${can.map(EFFORT).join("|")}" style="--k:${at};--top:${can.length - 1};--who:${colorOf(id)}"><div class="cells">${Array.from({ length: 33 }, (_, i) => `<b style="--i:${i}" class="${i <= (at / (can.length - 1)) * 32 ? "y" : ""}"></b>`).join("")}</div><i class="knob"></i></div><p class="ends"><span>${EFFORT(can[0]!)}</span><span>${supports ? (can.includes("ultra") ? "Ultra · ∞" : "Persistent") : EFFORT(can.at(-1)!)}</span></p>${notice}` : ""}`;
  },
  who: () => {
    // 订阅和 API 分开列：一个用本机登录的额度，一个按量花钱
    const group = (name: string, ids: string[]) => ids.length ? `<h4>${name}</h4><ul>${ids.map((id) => one(id, stuck(id))).join("")}</ul>` : "";
    const solo = S.who === "solo", one = (id: string, more: string) => `<li><button type="button" data-act="solo" data-id="${id}" role="radio" aria-checked="${S.solo === id}" class="${S.solo === id ? "on" : ""}">${logo(id)}<span>${esc(ai(id).name)}${more ? `<small>${esc(more)}</small>` : ""}</span>${S.solo === id ? ic("check") : ""}</button></li>`;
    return `${seg([[tr("分工"), !solo, 'data-act="split"'], [tr("单独"), solo, `data-act="solo" data-id="${S.solo}"`]])}
    ${solo ? `<p class="lead">${tr("选择一个 AI 全程独立处理，不经总控")}</p><div class="roll">${group(tr("订阅"), here().filter(canRun))}${group("API", A.members.filter((m) => m.kind === "api" && !m.tool).map((m) => m.id))}${agents().length ? `<h4>${tr("自建 agent")}</h4><ul>${agents().map((g) => one(g.id, stuck(g.id))).join("")}</ul>` : ""}</div>`
      : planHtml(plan, leads(plan.boss, "lead"))}`;
  },
  use: () => {
    const t = talk(), p = project(), all = p.talks.reduce((m, x) => { for (const [k, v] of Object.entries(x.tokens)) m[k] = (m[k] ?? 0) + v; return m; }, {} as Record<string, number>), b = bars(t ? t.tokens : all), hit = cached(t ? [t] : p.talks);
    return `${t ? `<h4>${tr("上下文")}</h4><div class="meter"><i style="width:${t.ctx}%"></i></div><p class="kv">${tr("已用 {n}%，接近上限时自动压缩", { n: t.ctx })}</p><h4>${tr("当前对话已用 {n} token", { n: kilo(b.sum) })}</h4>` : `<h4>${tr("当前项目已用 {n} token", { n: kilo(b.sum) })}</h4>`}${b.html}${hit ? `<p class="kv dim1">${tr("上下文缓存命中率")}<b>${hit}%</b></p>` : ""}<footer><small>${tr("额度由本机所有项目共用")}</small><button type="button" data-act="page" data-id="quota">${tr("查看额度")}</button></footer>`;
  },
  newp: () => `<h4>${tr("新建项目")}</h4><form id="np">${np.path ? `<button class="folder got" type="button" data-act="folder">${ic("folder")}<span>${esc(np.path.replace(/^\/Users\/[^/]+/, "~"))}</span><small>${tr("更改")}</small></button><input id="npn" value="${esc(np.name)}" placeholder="${tr("项目名称")}" aria-label="${tr("项目名称")}" autocomplete="off">${np.reads.length ? `<p class="lead">${esc(tr("{list} 将加入共同记忆", { list: np.reads.map((x) => x.split("/").at(-1)!).join(tr("、")) }))}</p>` : ""}`
    : shell ? `<button class="folder" type="button" data-act="folder">${ic("folder")}<span>${tr("选择本地文件夹")}</span>${ic("right")}</button>` : `<input id="npp" placeholder="/Users/…" aria-label="${tr("文件夹路径")}" autocomplete="off">`}
    <h4>${tr("总控")}</h4>${leads(np.boss, "npboss")}<button class="btn ink" type="submit"${np.path || !shell ? "" : " disabled"}>${tr("创建项目")}</button></form>`,
};
/** 总控四选一。用不了的先不能选。 */
const leads = (on: string, act: string) => `<div class="leads" role="radiogroup" aria-label="${tr("总控")}">${LEADS.filter((id) => !member(id)?.tool && !A.settings.hidden?.includes(id)).map((id) => `<button type="button" role="radio" aria-checked="${on === id}" data-act="${act}" data-id="${id}"${stuck(id) ? ` disabled title="${esc(stuck(id))}"` : ""}>${logo(id, 20)}<span>${esc(ai(id).name)}</span></button>`).join("")}</div>`;
const firstLead = () => LEADS.find((id) => !down(id)) ?? "claude";
const blank = () => ({ path: "", name: "", reads: [] as string[], boss: "" });
let np = blank();
const took = (x: { path: string; name: string; reads: string[] }) => { const old = PROJECTS.find((p) => p.raw?.path === x.path); if (old) { closePop(); ACT.project!(old.id, document.body); return toast(tr("该文件夹已关联项目「{name}」", { name: old.name })); } np = { ...np, ...x }; repanel(); $<HTMLInputElement>("#npn")?.select(); };
const menuHtml = (list: Opt[]) => list.map((o, i) => `${o.head ? `<h4>${esc(o.head)}</h4>` : ""}<button type="button" role="menuitem" data-opt="${i}"${o.disabled ? " disabled" : ""}${o.on || o.back ? ` class="${o.on ? "on" : "backto"}"` : ""}>${o.back ? ic("right") : o.icon ? logo(o.icon) : ""}<span>${esc(o.label)}${o.hint ? `<small>${esc(o.hint)}</small>` : ""}</span>${o.on ? ic("check") : o.more ? ic("right") : ""}</button>`).join("");
const openPop = (from: HTMLElement, list: Opt[]) => { opts = list; openWith(from, "", menuHtml(list)); };
const openPanel = (from: HTMLElement, key: string) => { if (key === "handoff") void locate(from, talk()!.id); if (key === "who" && S.who === "split") plan = startPlan(); if (key === "newp" && !np.boss) np.boss = firstLead(); openWith(from, key, PANELS[key]!()); $(key === "newp" ? "#np button, #np input" : "#pop .in :is([role=tab], .seg button, button, [tabindex])")?.focus({ preventScroll: true }); };
const repanel = () => reopen((key) => PANELS[key]!());

/** 分工确认中的一格可以独立于总控选择档位和速度，省略字段就继续继承。 */
function workerSlotMenu(s: ChildSlot, back: () => void, up: () => void, inherit?: { effort: Effort; fast?: boolean }): Opt[] {
  const who = s.who, model = s.model ?? modelsOf(who)[0] ?? "", levels = childEfforts(who, model), fast = childSpeed(who, model);
  const setEffort = (e?: Effort) => { if (e === undefined) delete s.effort; else s.effort = e; back(); };
  const setFast = (e?: boolean) => { if (e === undefined) delete s.fast; else s.fast = e; back(); };
  const effortRows: Opt[] = levels.map((e) => ({ label: EFFORT(e), on: s.effort === e, do: () => setEffort(e) }));
  if (childCodex(who)) for (const e of ["ultra", "persistent"] as const) if (!levels.includes(e)) effortRows.push({ label: EFFORT(e), hint: effortHint(e), disabled: true, do: () => {} });
  return [
    { label: tr("返回"), back: true, do: up },
    { head: tr("子 Agent 设置"), label: tr("由总控决定"), hint: inherit ? EFFORT(inherit.effort) : tr("按任务难度调整"), on: s.effort === undefined, do: () => setEffort() },
    ...effortRows,
    { head: tr("回复速度"), label: tr("沿用总控设置"), hint: inherit?.fast ? tr("快速模式") : tr("标准速度"), on: s.fast === undefined, do: () => setFast() },
    { label: tr("标准速度"), hint: tr("按模型常规用量处理"), on: s.fast === false, do: () => setFast(false) },
    { label: tr("快速模式"), hint: fast ? undefined : tr("该模型没有可用的快速档"), on: s.fast === true, disabled: !fast, do: () => setFast(true) },
  ];
}

function taskSettingsMenu(anchor: HTMLElement, t: Talk, u: Sub): Opt[] {
  const worker = u.job.worker ?? {}, who = u.who, model = worker.model ?? u.model, levels = childEfforts(who, model), fast = childSpeed(who, model);
  const update = (change: { model?: string | null; effort?: Effort | null; fast?: boolean | null }) => {
    void call("talk.plan", { talk: t.id, jobs: [{ job: u.id, ...change }] }).then(() => { closePop(); go(); }).catch(say);
  };
  const models = modelsOf(who);
  const modelMenu = (): Opt[] => [
    { label: tr("返回"), back: true, do: () => openPop(anchor, taskSettingsMenu(anchor, t, u)) },
    { label: tr("沿用分工中的模型"), hint: nameOfModel(who, u.model), on: worker.model === undefined, do: () => update({ model: null, effort: null, fast: null }) },
    ...models.map((id) => {
      const can = childEfforts(who, id), keepEffort = worker.effort && can.includes(worker.effort), keepFast = worker.fast === true && childSpeed(who, id);
      return { label: nameOfModel(who, id), on: model === id, do: () => update({ model: id, ...(keepEffort ? {} : { effort: null }), ...(keepFast ? {} : { fast: null }) }) };
    }),
  ];
  const effortRows: Opt[] = levels.map((e) => ({ label: EFFORT(e), on: worker.effort === e, do: () => update({ effort: e }) }));
  if (childCodex(who)) for (const e of ["ultra", "persistent"] as const) if (!levels.includes(e)) effortRows.push({ label: EFFORT(e), hint: effortHint(e), disabled: true, do: () => {} });
  return [
    { head: tr("任务设置"), label: tr("模型"), hint: nameOfModel(who, model), more: true, do: () => openPop(anchor, modelMenu()) },
    { head: tr("推理强度"), label: tr("由分工和总控决定"), hint: EFFORT(u.effort), on: worker.effort === undefined, do: () => update({ effort: null }) },
    ...effortRows,
    { head: tr("回复速度"), label: tr("沿用总控设置"), hint: u.fast ? tr("快速模式") : tr("标准速度"), on: worker.fast === undefined, do: () => update({ fast: null }) },
    { label: tr("标准速度"), on: worker.fast === false, do: () => update({ fast: false }) },
    { label: tr("快速模式"), hint: fast ? undefined : tr("该模型没有可用的快速档"), on: worker.fast === true, disabled: !fast, do: () => update({ fast: true }) },
  ];
}

function decorateWorkerRoom(u: Sub) {
  if (u.job.ext || u.state === "done") return;
  const room = $("#talk .room");
  if (!room || room.querySelector("[data-act=workerSettings]")) return;
  const button = document.createElement("button");
  button.type = "button"; button.className = "ib worker-settings"; button.dataset.act = "workerSettings"; button.dataset.id = u.id; button.setAttribute("aria-haspopup", "menu");
  button.title = tr("任务设置"); button.setAttribute("aria-label", tr("任务设置")); button.innerHTML = ic("gear"); room.append(button);
}

/** 换总控：以后新开的主对话归它，已经开的不变。 */
function lead(id: string, p = project()) {
  const t = talk(), was = p.boss;
  if (project().id !== p.id) {
    if (was !== id) projSet(p, { boss: id }, tr("此后新建的主对话由 {name} 担任总控，现有对话不变", { name: ai(id).name }), { boss: was });
    return;
  }
  S.draft = null; S.who = "split"; S.to = t?.boss === id && t.mode === "split" ? "same" : "new"; after();
  if (was !== id) change(call("project.set", { id: p.id, boss: id }), tr("此后新建的主对话由 {name} 担任总控，现有对话不变", { name: ai(id).name }), () => { S.draft = null; S.to = "same"; return call("project.set", { id: p.id, boss: was }); });
}
const renameProject = (p: Project, el: HTMLElement) => rename(el, p.name, (v) => projSet(p, { name: v }, tr("已重命名为「{name}」", { name: v }), { name: p.name }));
function rename(el: HTMLElement, was: string, ok: (v: string) => void, long = false) {
  const i = document.createElement("input"), head = !!el.closest("#head");
  if (el.matches("#side button")) i.style.height = `${el.offsetHeight}px`;
  i.className = `rename${long ? " long" : ""}`; i.value = was; i.setAttribute("aria-label", tr("新名称")); if (!long) i.size = Math.max(8, was.length * 2);
  naming = head; el.replaceWith(i); i.focus(); i.select();
  let over = false;
  const end = (save: boolean) => {
    if (over) return;
    over = true; naming = false;
    const v = i.value.trim();
    i.replaceWith(el);
    if (save && v && v !== was) ok(v);
    drawAll();
  };
  i.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
    e.preventDefault(); end(e.key === "Enter");
    el.closest("button")?.focus({ preventScroll: true });
  });
  i.addEventListener("blur", () => end(true));
}

// ---------- 池子上的字 ----------
const rowEls = new Map<string, HTMLElement>();
function drawRows() {
  if (S.table) { for (const e of rowEls.values()) e.remove(); rowEls.clear(); drawTable($("#tags")); return; }
  $("#tags").innerHTML = ""; $("#tags").classList.remove("list");
  const host = $("#rows"), want = new Set<string>();
  const place = (k: string, cls: string, x: { x0: number; x1: number; y0: number; y1: number }, act = "") => {
    want.add(k);
    let el = rowEls.get(k);
    if (!el) { el = document.createElement(act ? "button" : "div"); if (act) { el.setAttribute("type", "button"); el.dataset.act = "shark"; el.dataset.id = act; } el.className = `${cls} in`; host.append(el); rowEls.set(k, el); requestAnimationFrame(() => requestAnimationFrame(() => el!.classList.remove("in"))); }
    el.className = cls + (el.classList.contains("in") ? " in" : ""); el.style.left = `${x.x0}px`; el.style.width = `${x.x1 - x.x0}px`; el.style.top = `${x.y0}px`;
    return el;
  };
  // 总控是哪一家，标在那一家的名字后面：派活的和接活的一眼分得开
  for (const z of zones) put(place(`z:${z.key}`, `zone-h ${z.who ? "prov" : z.key}`, z.rect), z.who ? `${logo(z.who, 16)}<b>${esc(z.name)}</b>${z.boss ? `<em class="zboss">${tr(S.talk && talk()?.mode === "solo" ? "单独" : "总控")}</em>` : ""}` : `<b>${z.name}</b>${z.n ? `<small>${z.n}</small>` : ""}`);
  // 每一行都能点：在做的去看手上这件，做完的去看它最近做的那一件
  for (const row of rows) place(`w:${row.id}`, `row${row.use ? " use" : ""}${row.slim ? " slim" : ""}${row.run && row.run.status !== "wait" && geo.W - geo.PL < 260 ? " parked" : ""}`, row.rect, row.use && !row.run ? `u:${row.use.key}` : row.id);
  for (const [k, el] of rowEls) if (!want.has(k)) { rowEls.delete(k); el.remove(); }
  drawLanes(); fitOutline();
}
const doing = (r?: Run) => !r ? tr("空闲") : r.status === "wait" ? (geo.ask?.who === r.id ? tr("等待输入回复") : tr("待确认")) : r.called ? tr("任务派发中") : r.status === "visit" ? tr("交回结果") : r.now || tr("思考中");
const compactModel = (who: string, name: string) => {
  return shortenModel(ai(who).name, name);
};
/** 宽屏池子里的一行：哪个模型、推理强度几档。底下一行是它这会儿在做什么；没活的写它当过几段总控、接过几件活。 */
function useRow(row: (typeof rows)[number]): string {
  const u = row.use!, r = row.run, can = effortsOf(u.who, u.model) ?? [], at = u.effort ? can.indexOf(u.effort) : -1, m = member(u.who);
  const fullModel = nameOfModel(u.who, u.model), model = compactModel(u.who, fullModel);
  const ef = u.effort === "persistent" ? '<em class="ef" title="Persistent" aria-label="Persistent">∞</em>' : u.effort ? `<em class="ef" title="${tr("推理强度{e}", { e: EFFORT(u.effort) })}" aria-label="${tr("推理强度{e}", { e: EFFORT(u.effort) })}">${at < 0 ? "" : `<i class="lv" aria-hidden="true">${can.map((_, i) => `<b class="${i <= at ? "y" : ""}"></b>`).join("")}</i>`}<span class="ef-label">${EFFORT(u.effort)}</span></em>` : "";
  const past = [m?.kind === "agent" ? m.name : "", u.lead ? (S.talk ? (u.tokens ? kilo(u.tokens) + " tokens" : "") : tr("总控 {n} 段", { n: u.lead })) : "", u.jobs ? tr("{n} 个子任务", { n: u.jobs }) : ""].filter(Boolean).join(" · ");
  // 在一段对话里，写它交回了没有；在总览里看的是整个项目，只写这会儿的（在做、等你），做完的看后面的数
  const state = r && S.talk ? (r.status === "done" && r.by ? tr("已交回") : r.status === "fail" ? (r.by ? tr("中断") : r.now) : "") : u.wait ? tr("待确认") : u.hold && !u.busy ? holdText(u.until) : u.busy && !r ? tr("正在做") : u.jobs && u.cut === u.jobs ? tr("中断") : "";
  // 同一种配置同时开着两个对话：前面写上是哪一个，和上面那排标签叫的是同一个名字
  const line = hot(r) ? `${row.many ? `${callName(r!.id)} · ` : ""}${doing(r)}` : [state, past].filter(Boolean).join(" · ");
  return `<span><span class="l1"><strong title="${esc(fullModel)}">${esc(model)}</strong>${ef}</span>${row.slim ? "" : `<i class="${(r ? r.status === "wait" || r.hold : u.wait || (u.hold && !u.busy)) ? "amber" : ""}">${esc(line)}</i>`}</span>`;
}
function drawLanes() {
  if (S.table) return;
  for (const row of rows) {
    const el = rowEls.get(`w:${row.id}`); if (!el) continue;
    if (row.use) {
      const targetText = tr("点击查看此模型最近的子任务");
      el.title = `${targetText} · ${nameOfModel(row.use.who, row.use.model)}`;
      el.setAttribute("aria-label", el.title);
      put(el, useRow(row));
      continue;
    }
    const r = runs().find((x) => x.id === row.id), k = board(), sesh = r?.sub ? k?.subs.find((u) => u.id === r.sub) : undefined;
    const modelWho = sesh?.job.who ?? (k && k.boss === row.id ? row.id : whoOf(row.id));
    const fullModel = sesh ? nameOfModel(sesh.job.who, sesh.model) : k && k.boss === row.id ? nameOfModel(row.id, k.model) : nameOfModel(modelWho, pickOf(row.id).model);
    const m = compactModel(modelWho, fullModel), name = callName(row.id);
    put(el, `${logo(row.id, 16)}<span><strong>${esc(name)}</strong>${m === name ? "" : `<small title="${esc(fullModel)}">${esc(m)}</small>`}${row.slim ? "" : `<i class="${r?.status === "wait" ? "amber" : ""}">${esc(doing(r))}</i>`}</span>`);
  }
}

// ---------- 动作 ----------
function go() { S.hover = ""; asked = "?"; sign = ""; drawAll(); }
/** 换着看对话时，下一句话默认就接着这段说：谁在做、怎么做跟着它走。 */
function enter(t: Talk) { S.draft = null; S.who = t.mode; if (t.mode === "solo") S.solo = t.boss; S.own = { talk: t.id, who: t.boss, pick: { model: t.model, effort: t.effort, fast: t.fast } }; S.to = "same"; S.project = t.project; S.mode = startingMode(); keep(); }
let page: Page = "", going: (() => void) | null = null;
const SHUT: Partial<Record<Page, () => void>> = { quota: closeQuota, pair: closePair, settings: closeSettings, memo: closeMemo, skills: closeSkills };
/** 旧的一页先淡出再收掉；还没淡完又点了别的，立刻收干净，不排队。 */
function fadeOut(k: Page) {
  const e = $(`#${k}`), end = () => { if (going !== end) return; going = null; clearTimeout(t); e.removeEventListener("animationend", gone); SHUT[k]!(); e.innerHTML = ""; e.hidden = true; e.classList.remove("out"); }, gone = (x: Event) => { if (x.target === e) end(); }, t = window.setTimeout(end, 400);
  going = end; e.addEventListener("animationend", gone); e.classList.add("out");
}
function setPage(p: Page) {
  const was = page;
  going?.();
  if (SHUT[was]) { fadeOut(was); if (was === p) (going as (() => void) | null)?.(); }
  if (SHUT[p]) $(`#${p}`).hidden = false;
  page = S.page = p; document.body.classList.toggle("tabling", p === "table"); document.body.classList.toggle("paged", !!p);
  if (p) for (const b of pool.bait) if (!b.gone) { b.gone = true; b.onEat?.(); }
  closePop(); resize(); go();
  if (p === "quota") openQuota($("#quota")); if (p === "pair") openPair($("#pair")); if (p === "settings") { const at = settingsOpenAt; settingsOpenAt = ""; openSettings($("#settings"), toast, at); } if (p === "memo") openMemo($("#memo"), toast); if (p === "skills") openSkills($("#skills"), toast);
  if (!p && welcomeSettingsReturn) { welcomeSettingsReturn = false; showWelcome(); }
  // 键盘焦点跟着页走：打开落在「完成」上，关掉回到左边那个入口
  const to = p ? $(p === "table" ? "#tbar .btn" : `#${p} [data-act=page][data-id=""]`) : $(`#side [data-act=page][data-id="${was}"]`);
  if (!p || to) to?.focus({ preventScroll: true });
}
function paintTheme(night: boolean) { S.night = night; document.documentElement.dataset.theme = night ? "black" : "white"; shell?.theme(night, themeMode() === "auto"); paint.setTheme(night ? "dark" : "light"); syncChrome(); go(); redrawPage(); }
const redrawPage = () => { if (S.page === "quota") redrawQuota(); if (S.page === "settings") redrawSettings(); if (S.page === "memo") redrawMemo(); if (S.page === "pair") redrawPair(); if (S.page === "skills") redrawSkills(); if (S.page === "table") layout(); };
/** 换主题：从按下的地方一圈漫开。 */
function sea(night: boolean, from?: HTMLElement) {
  setThemeMode(night ? "dark" : "light", from);
}
function setThemeMode(mode: "dark" | "light" | "auto", from?: HTMLElement) {
  const night = mode === "auto" ? systemNight() : mode === "dark", theme = night ? "dark" : "light";
  saveThemeMode(mode); shell?.theme(night, mode === "auto");
  // 跟随系统时也记下眼下是深是浅：下次打开，窗口先按它上底色，不会先闪一下另一种
  if (A.settings.theme !== theme) { A.settings.theme = theme; void call("settings.set", { theme }).catch(say); }
  if (night === S.night) { redrawPage(); drawSide(); return; }
  const d = document as Document & { startViewTransition?: (f: () => void) => { ready: Promise<void> } };
  if (!d.startViewTransition || calm.matches) return paintTheme(night);
  const b = (from ?? $("[data-act=theme]")).getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
  d.startViewTransition(() => { paintTheme(night); render(0.016); }).ready.then(() => document.documentElement.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${Math.hypot(innerWidth, innerHeight)}px at ${x}px ${y}px)`] }, { duration: 720, easing: "cubic-bezier(.22,1,.36,1)", pseudoElement: "::view-transition-new(root)" })).catch(() => {});
}
let toastT = 0, undoing: (() => void) | undefined;
function toast(t: string, undo?: () => void, undoLabel?: string) { const e = $("#toast"); undoing = undo; e.innerHTML = esc(t) + (undo ? `<button type="button" data-act="undo">${esc(undoLabel ?? tr("撤销"))}</button>` : ""); e.hidden = false; clearTimeout(toastT); toastT = window.setTimeout(() => (e.hidden = true), undo ? 6000 : Math.max(2600, t.length * 110)); }
const leave = () => { if (S.page) setPage(""); };
const see = (t: string, sub: string | null = null, focus = "") => { leave(); const k = A.talks.find((x) => x.id === t); if (!k) return; S.project = k.project; S.talk = t; S.sub = sub; flash = focus; enter(talk()!); stick = true; go(); };
const attach = (l: string[], owner = draftId) => {
  if (owner !== draftId) {
    const d = draftFor(owner); d.files = [...new Set([...d.files, ...l.filter(Boolean)])]; saveDraft(owner, d.text, d.files, d.route ?? lastTarget); return;
  }
  for (const f of l) if (f && !S.files.includes(f)) S.files.push(f); saveDraft(draftId, $<HTMLTextAreaElement>("#text").value, S.files, lastTarget); drawBox(); $("#text").focus(); };
const toggleSide = (key: string) => { S.open.has(key) ? S.open.delete(key) : S.open.add(key); drawSide(); };
let lastAsk = "";
async function copyText(value:string) {
  if (!value) return;
  try { await navigator.clipboard.writeText(value); toast(tr("已复制")); }
  catch { toast(tr("无法复制")); }
}
function responseText(id:string) {
  const k = talk();
  if (!k || S.sub) return "";
  const item=threads.get(k.id)?.findLast(i=>i.id===id);
  return item?.t==="say" ? item.text : "";
}
const ACT: Record<string, (id: string, el: HTMLElement) => void> = {
  copyFolder: () => void copyText(project().raw?.path ?? project().path),
  todo: (id) => {
    if (id === "close") { try { localStorage.setItem("shark-welcome-todo-closed", "1"); } catch { /* 私有窗口仅关闭当前显示 */ } drawAll(); return; }
    if (id === "connect") { saveWelcomeStep(1); reopenWelcome(); if (S.page) setPage(""); showWelcome(true); return; }
    if (id === "project") { openPanel(document.body, "newp"); return; }
    if (id === "task") { $("#text")?.focus(); return; }
    if (id === "phone") { setPage("pair"); return; }
  },
  copyReply: id => void copyText(responseText(id)),
  quoteReply: id => { if (!asking()) insertQuote(responseText(id)); },
  nop: () => {}, theme: (_, el) => sea(!S.night, el), dark: (_, el) => setThemeMode("dark", el), light: (_, el) => setThemeMode("light", el),
  model: (id) => { setPick({ model: id }); drawBox(); repanel(); },
  latest: () => { stick = true; $("#chat").scrollTop = $("#chat").scrollHeight; updateJump(); },
  pond: () => { document.body.classList.toggle("show-pond"); drawHead(); drawTalk(); },
  pauseWork: () => { if (target().kind === "same" && running()) stop(); },
  expandDraft: () => { resizeEditor(!expandedDraft); },
  project: (id) => {
    const same = id === S.project;
    leave();
    // 点回当前项目只是离开项目页，不应把未发送草稿的收件人和分工选择改回默认。
    // 切到另一个项目才清掉当前视图，syncDraft 会先按旧项目保存 route。
    if (!same) { S.project = id; S.draft = null; S.talk = null; S.sub = null; S.who = "split"; S.to = "same"; }
    keep(); $("#chat").scrollTop = 0; go();
  },
  talk: (id) => see(id),
  copyCommand: async (_, el) => {
    if (!where?.terminal) return;
    try { await navigator.clipboard.writeText(where.terminal); } catch { return; }
    if (!el.isConnected) return;
    el.textContent = tr("已复制");
    clearTimeout(copied);
    copied = window.setTimeout(() => { el.textContent = tr("复制命令"); }, 2000);
  },
  showTalk: (talk) => { closePop(); void call("talk.show", { talk }).catch(() => {}); },
  move: (id, el) => move(el.dataset.t!, id),
  halt: (id, el) => halt(el.dataset.t!, id),
  sub: (id, el) => see(el.dataset.t!, id, el.matches("#side .kid") ? `[data-job="${id}"]` : ""),
  workerSettings: (id, el) => { const t = talk(), u = t?.subs.find((x) => x.id === id); if (t && u) openPop(el, taskSettingsMenu(el, t, u)); },
  shark: (id) => openShark(id),
  asker: (id) => { const a = A.asks.find((x) => x.id === id); if (a) see(a.talk); },
  new: () => { leave(); S.draft = null; S.talk = null; S.sub = null; S.who = "split"; S.to = "same"; go(); $("#text").focus(); },
  lead: (id) => { plan.boss = id; repanel(); },
  planFast: (id) => {
    const [lane, index] = String(id).split(":").map(Number), slot = plan.lanes[lane!]?.team[index!] as WorkerSlot | undefined;
    if (!slot) return;
    const model = slot.model ?? modelsOf(slot.who)[0] ?? "";
    if (!quickTier(childBase(slot.who), model)) return;
    const inherited = !!pickOf(plan.boss).fast, current = slot.fast ?? inherited;
    slot.fast = !current;
    repanel();
  },
  planSlot: (id, el) => {
    const l = plan.lanes[Number(id)]!, scroll = $("#pop .in").scrollTop, focus = still(el);
    const next = (o: Opt[]) => { openPop($("#who"), o); $("#pop .in").scrollTop = 0; $("#pop [data-opt]:enabled:not(.backto)")?.focus({ preventScroll: true }); };
    const index = Number(el.dataset.index ?? l.team.length), back = () => {
      openWith($("#who"), "who", PANELS.who!());
      $("#pop .in").scrollTop = scroll;
      $(`#pop ${focus}${el.dataset.index ? `[data-index="${el.dataset.index}"]` : ":not([data-index])"}`)?.focus({ preventScroll: true });
    }, slot = l.team[index] && childSlot(l.team[index]);
    const menu = planMenu(l, index, back, next);
    if (slot) menu.splice(1, 0, { label: tr("子 Agent 设置"), hint: tr("独立选择推理强度和回复速度"), more: true, do: () => openPop($("#who"), workerSlotMenu(slot, back, () => next(planMenu(l, index, back, next)), pickOf(plan.boss))) });
    next(menu);
  },
  resetPlan: () => void savePlan(true), applyPlan: () => void savePlan(false),
  npboss: (id) => { np.name = $<HTMLInputElement>("#npn")?.value ?? np.name; np.path ||= $<HTMLInputElement>("#npp")?.value.trim() ?? ""; np.boss = id; repanel(); }, desc: () => describe(),
  resume: () => { S.draft = null; S.to = "same"; stick = true; resume(); }, unkeep: (id) => { void call("memo.drop", { project: project().id, id }).catch(say); },
  pending: () => { const asks = [...A.asks].sort((a, b) => a.at - b.at), ask = asks[asks.findIndex((x) => x.id === lastAsk) + 1] ?? asks[0]; if (ask) { lastAsk = ask.id; see(ask.talk, ask.job ?? null); } },
  old: (id) => toggleSide("old:" + id), jobs: (id) => toggleSide("jobs:" + id),
  archiveProject: (id) => { const p = PROJECTS.find((x) => x.id === id); if (p && !p.quiet) archiveProject(p); },
  archiveTalk: (id) => { const t = project().talks.find((x) => x.id === id); if (t) setGone(t, "archived"); },
  quiet: () => { S.open.has("quiet") ? S.open.delete("quiet") : S.open.add("quiet"); drawSide(); },
  retryThread: (id) => retryThread(id),
  olderItems: () => {
    const sc = $("#chat"), oldHeight = sc.scrollHeight, oldTop = sc.scrollTop;
    visibleItems += 120; stick = false; drawTalk();
    sc.scrollTop = oldTop + sc.scrollHeight - oldHeight;
  },
  earlierFiles: (id) => { revealEarlier(id); stick=false; drawTalk(); },
  open: (id) => { S.open.has(id) ? S.open.delete(id) : S.open.add(id); stick = false; drawTalk(); },
  pool: () => { S.pool = !S.pool; keep(); syncChrome(); go(); },
  sidecol: () => {
    if (innerWidth <= 800) return;
    S.side = !S.side; keep(); syncChrome();
    if (!S.side && document.activeElement?.closest("#side")) document.querySelector<HTMLElement>(".side-btn")?.focus({ preventScroll: true });
    place();
  },
  avatar: (id) => { const next = id === "b" ? "b" : "a"; if (S.avatar === next) return; S.avatar = next; keep(); syncChrome(); go(); redrawPage(); },
  split: () => { if (S.who !== "split") { S.who = "split"; plan = startPlan(); } after(); }, solo: (id) => { S.draft = null; S.who = "solo"; if (S.solo !== id) S.next = null; S.solo = id; after(); },
  yes: () => reply({ do: "yes" }), no: () => reply({ do: "no" }), choose: (id) => reply({ do: "choose", picks: [id] }),
  always: (_,el) => {
    const a = asking();
    if (!a || a.kind === "choice" || tooSoon() || answering.has(a.id)) return;
    openPop(el, [
      { head: tr("允许 {name} 在「{project}」的当前和后续操作，无需逐步确认。可在设置中收回。",{name:ai(a.who).name, project:project().name}), label: tr("取消"), do: () => {} },
      { label: tr("本项目始终允许"), do: () => { if (asking()?.id === a.id) reply({do:"always"}); else toast(tr("此请求已处理或已过期")); } }
    ]);
  },
  tick: (id) => { ticked.set.has(id) ? ticked.set.delete(id) : ticked.set.add(id); drawAsk(); }, picks: () => reply({ do: "choose", picks: [...ticked.set] }),
  attach: () => { const owner = draftId; if (shell) void shell.pickFiles({ title: tr("选择要附加的文件"), at: project().raw?.path }).then(files => attach(files, owner)); },
  unfile: (id) => { forgetLocalImage(id); S.files = S.files.filter((f) => f !== id); saveDraft(draftId, $<HTMLTextAreaElement>("#text").value, S.files, lastTarget); drawBox(); }, unqueue: (id) => { const owner = draftId; void unsay(id).then((s) => { if (s) toast(tr("已撤回"), () => restoreDraft(owner, s.text, s.files)); }); },
  requeue: (id) => { const owner = draftId; void unsay(id).then((s) => { if (s) restoreDraft(owner, s.text, s.files); }); },
  folder: () => { void shell?.pickFolder({ title: tr("选择项目文件夹"), at: np.path ? np.path.split("/").slice(0, -1).join("/") : undefined }).then((x) => x && took(x)); },
  undo: () => { const f = undoing; $("#toast").hidden = true; f?.(); }, find: () => find(), side: (_, el) => document.body.classList.contains("sided") ? closeSideDrawer() : openSideDrawer(el),
  page: (id) => setPage(S.page === id ? "" : (id as Page)), how: (id) => flip(id), unslot: (_, el) => { const name = ai(el.dataset.who!).name; toast(tr("已从该分类移除 {name}", { name }), unslot(el)); },
  motion: () => { S.motion = !S.motion; $("#motion").hidden = !S.motion; if (S.motion) openMotion($("#motion")); else closeMotion(); },
};
// 只答屏幕上这一条。两台设备同时处理，或后台推来下一张卡时，不沿用上一次的点击。
const answering = new Set<string>();
function reply(r: { do: "yes" | "always" | "no" | "choose"; text?: string; picks?: string[] }, typed = false): boolean {
  const a = asking();
  if (!a || a.id !== $("#ask").dataset.question || (!typed && tooSoon()) || answering.has(a.id)) return false;
  if (typed && draftId !== [a.project,a.talk,a.id].join("/")) return false;
  const owner = draftId;
  answering.add(a.id); drawBox();
  void answer({ id: a.id, ...r }).then(() => {
    if (typed) forgetDraft(owner);
    if (r.do === "always") toast(tr("{name} 在本项目中不再逐步询问，可在设置中收回", { name: ai(a.who).name }));
  }, error => {
    if (r.text) {
      if (A.asks.some(x => x.id === a.id)) restoreDraft(owner,r.text);
      else { toast(tr("提问已结束，刚才输入的内容未发送"), () => restoreDraft(a.project + "/" + a.talk,r.text!)); return; }
    }
    say(error);
  }).finally(() => { answering.delete(a.id); drawBox(); });
  return true;
}
Object.assign(nav, {
  talk: (t: Talk) => see(t.id),
  sub: (t: Talk, u: Sub) => { closePop(); see(t.id, u.id, `[data-job="${u.id}"]`); },
  mark: (t: Talk, m: Mark) => { closePop(); see(t.id, null, `[data-m="${t.marks.indexOf(m)}"]`); },
});
const after = () => { go(); repanel(); };
// 第一下可能折起另一组，让原来的行挪位。第二下按第一次点中的身份找新按钮。
let sideName = "";
$("#side").addEventListener("contextmenu", (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>(".pname, .talk, .quickarc"); if (!row) return;
  const b = row.matches(".quickarc") ? row.previousElementSibling as HTMLElement : row;
  e.preventDefault(); closePop(); openPop(b, MENUS[b.matches(".pname") ? "proj" : "row"]!(b));
});
document.addEventListener("click", (e) => {
  const t = e.target as HTMLElement; if (!t.isConnected) return;
  if (t.closest(".rename")) return;
  const first = sideName, row = t.closest<HTMLElement>("#side .pname, #side .talk");
  sideName = e.detail === 1 && row && (t === row || t.matches("span, small")) ? still(row) : "";
  if (e.detail === 2) {
    if (first) {
      const button = $(`#side ${first}`);
      if (!button) return;
      const id = button.dataset.id;
      if (button.dataset.act === "project") {
        const p = PROJECTS.find((x) => x.id === id);
        if (p) renameProject(p, button);
      } else {
        const k = project().talks.find((x) => x.id === id);
        if (k) retitle(k, button);
      }
      return;
    }
    if (t.matches("#head #name") && talk()) return retitle(talk()!, t);
    if (t.matches("#talk #name") && project().id) return renameProject(project(), t);
  }
  const o = t.closest<HTMLElement>("[data-opt]");
  if (o) { const f = opts[Number(o.dataset.opt)]!; if (!f.more && !f.back) closePop(e.detail === 0); f.do(); return; }
  const m = t.closest<HTMLElement>("[data-pop],[data-panel]");
  if (m) { const same = popOpen(m); closePop(); if (!same) m.dataset.panel ? openPanel(m, m.dataset.panel) : openPop(m, MENUS[m.dataset.pop!]!(m)); return; }
  const inPop = !!t.closest("#pop");
  if (!inPop) closePop();
  const a = t.closest<HTMLElement>("[data-act]");
  if (a) { if (a.dataset.act !== "side" && a.dataset.act !== "old" && a.dataset.act !== "jobs") closeSideDrawer(); ACT[a.dataset.act!]?.(a.dataset.id ?? "", a); } else if (!t.closest("#side")) closeSideDrawer();
});
/** 输入框跟着字长高，最多占窗口两成；不在写的时候收成两行，别挡着对话。底下的对话同时让出高度。 */
const grow = (t: HTMLElement) => {
  const line = 24;
  t.style.height = "auto";
  // 不能在指针按下和松开之间缩短草稿，收件人和展开按钮会从指针下移走。
  const full = t.scrollHeight, h = expandedDraft ? Math.max(92,Math.round(innerHeight * .4)) : Math.min(full, Math.max(line * 3, Math.min(168, Math.round(innerHeight * 0.22))));
  t.style.height = `${h}px`; t.classList.toggle("more", full > h + 2);
  document.documentElement.style.setProperty("--grow", `${Math.max(0, h - 34)}px`);
};
$("#text").addEventListener("focus", () => { if ($<HTMLTextAreaElement>("#text").value) grow($("#text")); });
$("#expandDraft").addEventListener("mousedown",e=>e.preventDefault());
document.addEventListener("input", (e) => { const t = e.target as HTMLInputElement; if (t.id === "text") { stir(); grow(t); saveDraft(draftId, t.value, S.files, lastTarget); drawBox(); } if (t.id === "fq") drawFind(t.value); });
const atEnd = () => { const c = $("#chat"); return c.scrollHeight - c.scrollTop - c.clientHeight < 60; };
$("#chat").addEventListener("wheel", (e) => { stick = e.deltaY < 0 ? false : atEnd(); }, { passive: true });
$("#chat").addEventListener("touchmove", () => { stick = atEnd(); }, { passive: true });
function updateJump() {
  const b = $("#jumpLatest");
  b.hidden = !S.talk || stick || atEnd() || expandedDraft || !!asking();
  if (!b.hidden) {
    const label = tr("回到最新");
    put(b,ic("down")+label);
    b.title = label;
    b.setAttribute("aria-label", label);
  }
}
$("#chat").addEventListener("scroll", () => { stick = atEnd(); updateJump(); }, { passive: true });

// 引用就是一段可改的文字，不需要再维护一份暗中附送的上下文。
const quoteButton = $("#quoteDraft");
function selectedReply() {
  const sel = document.getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed || S.sub || S.page || !S.talk || asking()) return;
  const range = sel.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const el = node instanceof Element ? node : node.parentElement;
  if (!el?.closest("#talk .say") || el.closest(".me, .cmd")) return;
  const text = sel.toString().trim();
  if (!text) return;
  return {text,rect:range.getBoundingClientRect()};
}
function hideQuote() { quoteButton.hidden = true; }
document.addEventListener("selectionchange",()=>{
  const value = selectedReply();
  if (!value || value.rect.bottom < 72 || value.rect.top > $("#raft").getBoundingClientRect().top) return hideQuote();
  quoteButton.textContent = "“  "+tr("引用到输入框");
  quoteButton.hidden = false;
  const r = value.rect;
  quoteButton.style.left = Math.max(8,Math.min(innerWidth - quoteButton.offsetWidth - 8,r.left + r.width/2 - quoteButton.offsetWidth/2))+"px";
  quoteButton.style.top = Math.max(6,r.top-quoteButton.offsetHeight-8)+"px";
});
$("#chat").addEventListener("scroll",hideQuote,{passive:true});
addEventListener("resize",hideQuote);
// 空项目的首页按剩下的高度放画像，窗口高矮变了要重排，不然清单会掉到输入框下面。
let refit = 0; addEventListener("resize", () => { clearTimeout(refit); refit = window.setTimeout(() => { if (!S.page && document.querySelector("#talk .empty")) drawTalk(); }, 120); });
quoteButton.addEventListener("pointerdown",e=>e.preventDefault());
quoteButton.addEventListener("click",()=>{
  const value = selectedReply();
  hideQuote();
  if (value) insertQuote(value.text);
});
function insertQuote(text: string) {
  if (!text) return;
  const field = $<HTMLTextAreaElement>("#text");
  const block = text.split("\n").map(line=>"> "+line).join("\n");
  const pos = field.selectionEnd;
  field.setRangeText((pos && field.value[pos-1] !== "\n" ? "\n\n" : "")+block+"\n\n",pos,pos,"end");
  field.focus({preventScroll:true});
  field.dispatchEvent(new Event("input",{bubbles:true}));
  field.scrollTop = field.scrollHeight;
}
addEventListener("resize", () => { if (!$("#box").hidden) grow($("#text")); });
// 文件拖进来、图贴进来，都当附件（技能页自己接管拖放文件夹）
addEventListener("dragover", (e) => { if (S.page === "skills") return; if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); $("#dock").classList.add("take"); } });
addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("#dock").classList.remove("take"); });
addEventListener("drop", (e) => {
  $("#dock").classList.remove("take"); if (S.page === "skills") return; const l = [...(e.dataTransfer?.files ?? [])]; if (!l.length) return; e.preventDefault();
  if (!shell || !project().id) return;
  if (S.talk && asking()) return toast(tr("先回答当前问题，再发送附件"));
  const paths: string[] = [];
  for (const f of l) { const at = shell.pathOf(f); if (at) { rememberLocalImage(at, f); paths.push(at); } }
  attach(paths);
});
$("#text").addEventListener("paste", (e) => {
  const l = [...((e as ClipboardEvent).clipboardData?.files ?? [])]; if (!l.length || !shell) return; e.preventDefault();
  if (S.talk && asking()) return toast(tr("先回答当前问题，再发送附件"));
  const owner = draftId;
  for (const f of l) {
    const at = shell.pathOf(f);
    if (at) { rememberLocalImage(at, f); attach([at]); }
    else void f.arrayBuffer().then((b) => shell!.keepImage(b, f.type)).then((x) => { rememberLocalImage(x, f); attach([x], owner); }, say);
  }
});
const sending = new Set<string>();
function submit() {
  const t = $<HTMLTextAreaElement>("#text"), v = t.value.trim(), a = S.talk ? asking() : undefined;
  if (sending.has(draftId)) return;
  if (!v && !S.files.length) return;
  if (a && S.files.length) return toast(tr("先回答当前问题，再发送附件"));
  stick = true;
  // 有人在等你拿主意时，写的这句就是回答它
  if (a) {
    if (reply(a.kind === "choice" ? { do: "choose", text: v } : { do: "no", text: v }, true)) { t.value = ""; grow(t); drawBox(); }
    return;
  }
  if (draftId.split("/")[2]) return;
  if (!member(who())) return toast(tr("请重新选择收件人"));
  if (target().kind === "same") S.draft = null;
  const owner = draftId, route = draftTarget(), f = S.files, boss = who(); expandedDraft = false; S.files = []; t.value = ""; grow(t); sending.add(owner); drawBox();
  const d = $("#dock").getBoundingClientRect(); splash(d.left + d.width * 0.5, d.top, colorOf(boss), 1100);
  void send(v, f).then((ok) => { sending.delete(owner); if (ok) { for (const x of f) forgetLocalImage(x); forgetDraft(owner); } else restoreDraft(owner, v, f, route); go(); });
}
document.addEventListener("submit", (e) => {
  e.preventDefault();
  if ((e.target as HTMLElement).id === "box") return submit();
  if ((e.target as HTMLElement).id !== "np") return;
  const path = np.path || $<HTMLInputElement>("#npp")?.value.trim() || ""; if (!path) return;
  const name = ($<HTMLInputElement>("#npn")?.value ?? path.split("/").filter(Boolean).at(-1) ?? "").trim();
  if (!name) return $("#npn").focus();
  void call("project.add", { path, name, boss: np.boss || firstLead(), ...(np.reads.length ? { memo: np.reads } : {}) }).then(async (r) => {
    np = blank(); closePop(); for (let i = 0; i < 40 && !A.projects.some((p) => p.id === r.id); i++) await new Promise((x) => setTimeout(x, 25));
    refresh(); ACT.project!(r.id, document.body); $("#text").focus();
  }).catch(say);
});
addEventListener("keydown", (e) => {
  if (document.querySelector(".reader[open]")) return;
  const t = e.target as HTMLElement, text = $<HTMLTextAreaElement>("#text");
  const findPanel = $("#find");
  if (e.key === "Escape" && !e.isComposing && popOpen()) { e.preventDefault(); closePop(true); return; }
  if (!findPanel.hidden) {
    if (e.key === "Escape") { e.preventDefault(); closeFind(); return; }
    if (e.key === "Tab") {
      const focusable = $$("#find button:not([disabled]), #find input, #find [href], #find [tabindex]:not([tabindex='-1'])").filter((x) => !x.hasAttribute("hidden")) as HTMLElement[];
      if (!focusable.length) { e.preventDefault(); return; }
      const i = focusable.indexOf(document.activeElement as HTMLElement), next = e.shiftKey ? (i <= 0 ? focusable.length - 1 : i - 1) : (i < 0 || i === focusable.length - 1 ? 0 : i + 1);
      e.preventDefault(); focusable[next]!.focus(); return;
    }
  }
  if (innerWidth <= 800 && document.body.classList.contains("sided") && e.key === "Tab") {
    const focusable = sideFocusables();
    if (!focusable.length) return;
    const i = focusable.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey ? (i <= 0 ? focusable.length - 1 : i - 1) : (i < 0 || i === focusable.length - 1 ? 0 : i + 1);
    e.preventDefault(); focusable[next]!.focus({ preventScroll: true }); return;
  }
  const open = $("#askw").classList.contains("on") && !!$("#ask .ask") && !text.value && !popOpen() && !S.page;
  if (open && /^(Arrow(Up|Down)|Enter)$/.test(e.key) && !e.isComposing && !e.shiftKey && (t === text || t === document.body) && askKey(e.key)) return e.preventDefault();
  if (expandedDraft && e.key === "Escape" && !e.isComposing && !popOpen()) { e.preventDefault(); resizeEditor(false); return; }
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && t === text && (!expandedDraft || e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
  if (e.key === "ArrowUp" && !e.isComposing && !e.shiftKey && !e.metaKey && !e.altKey && t === text && !text.value && !open && editLast()) e.preventDefault();
  if (/^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.isComposing && open && t === document.body) { const b = $$("#ask .rows button")[Number(e.key) - 1]; if (b) { e.preventDefault(); b.click(); } } // 没在打字时，按数字就是选
  if (e.key === "Enter" && t.id === "fq" && !e.isComposing) { e.preventDefault(); $("#fl button")?.click(); }
  if ((e.metaKey || e.ctrlKey) && e.key === "k") { e.preventDefault(); find(); }
  if (e.metaKey && e.key === ",") { e.preventDefault(); ACT.page!("settings", t); }
  if ((e.metaKey || e.ctrlKey) && e.key === "n") { e.preventDefault(); ACT.new!("", t); }
  if (e.ctrlKey && e.metaKey && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === "s" || e.code === "KeyS")) { e.preventDefault(); ACT.sidecol!("", t); }
  if (e.key === "Escape" && !e.isComposing) { if (S.motion) ACT.motion!("", t); else if (innerWidth <= 800 && document.body.classList.contains("sided")) closeSideDrawer(); else if (S.page) setPage(""); else if (S.sub) see(S.talk!); }
});
$("#side .in").addEventListener("scroll", () => slide(), { passive: true, capture: true });

// ---------- ⌘K：三层一起找 ----------
let findOpener: HTMLElement | null = null;
function closeFind() {
  const panel = $("#find");
  if (panel.hidden) return;
  panel.hidden = true;
  const opener = findOpener; findOpener = null;
  opener?.focus({ preventScroll: true });
}
function find() {
  findOpener = document.activeElement instanceof HTMLElement && !$("#find").contains(document.activeElement) ? document.activeElement : null;
  $("#find").hidden = false; drawFind(""); const q = $<HTMLInputElement>("#fq"); q.value = ""; q.focus();
}
function drawFind(q: string) {
  const s = q.trim().toLowerCase(), hit = (...l: string[]) => !s || l.some((x) => x.toLowerCase().includes(s));
  const l = PROJECTS.flatMap((p) => [...(hit(p.name, p.path) ? [{ a: "project", id: p.id, t: "", name: p.name, where: tr("项目"), at: 0 }] : []), ...p.talks.filter((t) => t.gone !== "deleted").flatMap((t) => [...(hit(t.title, s ? t.end : "") ? [{ a: "talk", id: t.id, t: t.id, name: t.title, where: p.name, at: t.touched }] : []), ...(s ? t.subs.filter((u) => hit(u.title, callName(u.who))).map((u) => ({ a: "sub", id: u.id, t: t.id, name: `${callName(u.who)} ${u.title}`, where: `${p.name} / ${t.title}`, at: t.touched })) : [])])]).sort((a, b) => Number(b.a === "project") - Number(a.a === "project") || b.at - a.at).slice(0, 12);
  $("#fl").innerHTML = l.map((x) => `<button type="button" data-find="${x.a}" data-id="${x.id}" data-t="${x.t}"><span>${esc(x.name)}</span><small>${esc(x.where)}</small></button>`).join("") || `<p class="none">${tr("无匹配结果")}</p>`;
}
$("#find").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-find]");
  // 先关掉搜索并归还焦点，再执行跳转。否则结果动作结束后焦点仍停在已隐藏的搜索框里。
  if (b) { closeFind(); ACT[b.dataset.find!]!(b.dataset.id!, b); return; }
  if (e.target === e.currentTarget) closeFind();
});

function syncChrome() {
  const wide = innerWidth > 800;
  const sideOpen = wide ? S.side : document.body.classList.contains("sided");
  document.documentElement.classList.toggle("side-off", !S.side);
  document.documentElement.classList.toggle("pool-off", !S.pool);
  ($("#side") as HTMLElement & { inert: boolean }).inert = !sideOpen;
  const tip = sideOpen ? tr("收起侧栏") : tr("展开侧栏");
  put($("#tbar-side"), sideBtn(S.side));
  for (const b of $$(".side-btn")) { b.setAttribute("aria-pressed", String(S.side)); b.setAttribute("aria-label", tip); b.title = `${tip} ⌃⌘S`; }
  const ico = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (ico && ico.getAttribute("href") !== headSrc()) ico.href = headSrc();
}
function drawRail() {
  const el = $("#rail"), show = !S.pool && !S.page && innerWidth > 800;
  el.hidden = !show;
  if (!show) return;
  const p = project(), k = S.talk ? talk() : undefined, live = runs().filter((r) => r.status !== "idle"), lead = k ? k.boss : p.boss;
  const us = uses(k ? [k] : p.talks.filter((x) => !x.gone));
  const first = provOf(lead), order = [...here(), ...members()], rank = (id: string) => (order.indexOf(id) + 1 || 99);
  let provs = [...new Set(us.map((u) => u.prov))].sort((x, y) => Number(y === first) - Number(x === first) || rank(x) - rank(y));
  if (!provs.length && p.id) provs = [first];
  const hotProvs = new Set(live.filter((r) => hot(r)).map((r) => provOf(r.id)));
  const waitProvs = new Set(live.filter((r) => r.status === "wait").map((r) => provOf(r.id)));
  if (!k) for (const u of us) { if (u.busy) hotProvs.add(u.prov); if (u.wait) waitProvs.add(u.prov); }
  const tip = tr("展开池子");
  const items = provs.map((id) => {
    const wait = waitProvs.has(id), active = hotProvs.has(id);
    const badge = wait ? `<i class="dot live" style="--who:var(--amber)"></i>` : active ? `<i class="dot live" style="--who:${colorOf(id)}"></i>` : "";
    return `<span class="rail-item" title="${esc(ai(id).name)}">${logo(id, 20)}${badge}</span>`;
  }).join("");
  put(el, `<button type="button" class="rail-hit" data-act="pool" aria-label="${esc(tip)}" title="${esc(tip)}">${items}</button>`);
}
/** 池子上面写一句现在跑的是哪段，免得以为是中间正看着的这段；右上角放收起/展开池子按钮。 */
function drawSky() {
  const t = liveHere() && S.talk && board()!.id !== S.talk ? board() : undefined;
  const tip = S.pool ? tr("收起池子") : tr("展开池子");
  const txt = t ? `<span class="sky-txt">${esc(tr("正在运行：{title}", { title: t.title }))}</span>` : "";
  put($("#sky"), `${txt}<button class="ib sky-btn" type="button" data-act="pool" aria-pressed="${!S.pool}" aria-label="${esc(tip)}" title="${esc(tip)}">${ic("side")}</button>`);
  drawRail();
}
/** 池子里的位置只跟「谁在、什么状态」有关，变了才重新排。 */
let sign = "";
function place() { const k = `${runs().map((r) => `${r.id}:${r.status}:${!!r.called}`).join()}|${project().id}|${project().boss}|${S.talk}|${S.page}|${S.pool}|${S.side}|${rev.members}`; if (k !== sign) { sign = k; layout(); } }
/** 看着的那段被删了、别处归档了，退回项目总览。 */
function settle() { refresh(); if (S.talk && !A.talks.some((t) => t.id === S.talk)) { forgetConversationDrafts(S.project, S.talk); forgetDraft(draftId); S.draft = null; S.talk = null; S.sub = null; } if (S.sub && !sub()) S.sub = null; if (!S.talk) S.sub = null; }
const seeing = new Set<string>();
function markSeen() {
  for (const id of seeing) if (!A.talks.some((k) => k.id === id && unread(k))) seeing.delete(id);
  const id = S.talk;
  if (!id || S.page || !document.hasFocus() || seeing.has(id) || !A.talks.some((k) => k.id === id && unread(k))) return;
  seeing.add(id);
  void call("talk.set", { id, seen: true }).catch(() => { seeing.delete(id); });
}
window.addEventListener("focus", markSeen);
/** 回到窗口时让各家对齐一次；节流，失败不提示（后台没连上时用户本来就看得到）。 */
let synced = 0;
/** 额度实时：窗口看得见时每分钟问一次，回到前面时再问一次；不提示，失败不管。 */
const soft = () => { if (document.visibilityState === "visible" && link.on) void call("member.check", { soft: true }).catch(() => {}); };
setInterval(soft, 60000);
const resync = () => { soft(); if (document.visibilityState === "hidden" || !link.on || Date.now() - synced < 30000) return; synced = Date.now(); void call("sync.run", {}).catch(() => {}); };
window.addEventListener("focus", resync); document.addEventListener("visibilitychange", resync);
let welcomeVisible = false;
let welcomeStep = savedWelcomeStep();
let welcomePath = "";
let welcomeName = "";
let welcomeCreating = false;
let welcomeKey = "";
let settingsOpenAt = "";
let welcomeSettingsReturn = false, welcomeApiCount = 0;

function welcomeAccounts(): WelcomeAccount[] {
  return A.members.filter((m) => m.kind === "sub" && !m.tool).map((m) => {
    const run = A.setups.find((x) => x.who === m.id && x.form === "cli");
    const busy = run?.state === "run";
    const original = m.state === "ready" ? "ready" : m.state === "login" ? "login" : m.state === "checking" ? "checking" : "missing";
    const state = busy ? "checking" : run?.state === "fail" ? "off" : m.state;
    const need = ({ claude: tr("使用 Claude 订阅登录"), codex: tr("使用 ChatGPT 订阅登录"), gemini: tr("使用 Google AI Pro 订阅登录") } as Record<string, string>)[m.id] ?? tr("使用 {name} 账号登录", { name: m.name }).replace(/ ([一-鿿]+) /, "$1");
    return { id: m.id, name: m.name, state, group: original, why: run?.state === "fail" ? run.note : m.why, install: !!m.cli && !m.cli.has, installed: !!m.cli?.has, busy, need, lead: LEADS.includes(m.harness) };
  });
}
const welcomeApis = (): WelcomeAccount[] => A.members.filter((m) => m.kind === "api" && !m.tool).map((m) => ({ id: m.id, name: m.name, state: m.state, why: m.why, lead: LEADS.includes(m.harness) }));
const welcomeBoss = () => { const on = A.members.filter((m) => !m.tool && m.kind !== "agent" && m.state === "ready" && LEADS.includes(m.harness)); return (LEADS.map((id) => on.find((m) => m.id === id)).find(Boolean) ?? on[0])?.id; };
/** 引导里给人看的默认分工：和真派活一个顺序，每类活取第一个连上的。只连了一家就不列。 */
function welcomeLanes(accounts: WelcomeAccount[], apis: WelcomeAccount[]): { lanes: { role: string; who: string }[]; soloName?: string } {
  const on = new Map([...accounts.filter((x) => x.state === "ready"), ...apis.filter((x) => x.state === "ready")].map((x) => [x.id, x.name]));
  const boss = project().id ? project().boss : welcomeBoss(), lead = on.get(boss ?? "") ?? [...on.values()][0];
  if (on.size < 2) return { lanes: [], soloName: lead };
  const lanes = A.lanes.flatMap((lane) => { const who = [...lane.team, ...lane.spare].find((x) => on.has(x.who)); return who ? [{ role: tr(lane.name), who: on.get(who.who)! }] : []; });
  return { lanes: [{ role: tr("总控"), who: lead! }, ...lanes] };
}
function welcomeSnapshot(): WelcomeData {
  const accounts = welcomeAccounts(), apis = welcomeApis();
  const crew = welcomeLanes(accounts, apis);
  return { step: welcomeStep, accounts, apis, projectPath: welcomePath, projectName: welcomeName, hasFolderPicker: !!shell, language: A.settings.lang, ...crew };
}
function hideWelcome() {
  welcomeVisible = false; welcomeKey = ""; $("#welcome").hidden = true; document.body.classList.remove("welcoming"); closeWelcomeView($("#welcome"));
}
function showWelcome(reopen = false) {
  if (reopen) { welcomeStep = savedWelcomeStep(); welcomePath = ""; }
  welcomeVisible = true; document.body.classList.add("welcoming"); $("#welcome").hidden = false; welcomeKey = ""; drawWelcome();
}
function finishWelcome(reason: "later" | "done") { dismissWelcome(); hideWelcome(); if (reason === "done") saveWelcomeStep(welcomeStep); drawAll(); }
function drawWelcome() {
  if (!welcomeVisible) return;
  const root = $("#welcome"), data = welcomeSnapshot();
  const key = JSON.stringify([data.step, data.language, data.projectPath, data.projectName, data.apis, data.accounts?.map((a) => [a.id, a.state, a.why, a.busy]), data.lanes, data.soloName]);
  if (key === welcomeKey) return;
  welcomeKey = key;
  renderWelcome(root, data, {
    onLanguage: (lang: WelcomeLang) => { setLang(lang); A.settings.lang = lang; document.documentElement.lang = lang === "en" ? "en" : "zh-CN"; welcomeKey = ""; void call("settings.set", { lang }).catch(say); drawWelcome(); },
    onInstall: (id) => setupTool(id, "install"),
    // 装着却用不了，多半是登录状态没查到：重新查一遍，不重装。
    onRetry: (id) => { if (member(id)?.cli?.has) void call("member.check", {}).catch(say); else setupTool(id, "install"); },
    onLogin: (id) => loginTool(id),
    onApi: () => { settingsOpenAt = "api"; welcomeSettingsReturn = true; welcomeApiCount = welcomeApis().length; hideWelcome(); setPage("settings"); },
    onProjectPath: (path) => { welcomePath = path.trim(); welcomeName = welcomePath.split("/").filter(Boolean).at(-1) ?? welcomePath; },
    onChooseProject: () => {
      if (shell) void shell.pickFolder({ title: tr("选择项目文件夹") }).then((x) => { if (!x) return; welcomePath = x.path; welcomeName = x.name; welcomeKey = ""; drawWelcome(); }).catch(say);
      else { const path = window.prompt(tr("文件夹路径"), welcomePath); if (path) { welcomePath = path.trim(); welcomeName = welcomePath.split("/").filter(Boolean).at(-1) ?? welcomePath; welcomeKey = ""; drawWelcome(); } }
    },
    onNext: (step) => {
      if (step !== 2) return true;
      if (!welcomePath || welcomeCreating) return false;
      welcomeCreating = true;
      const boss = welcomeBoss() ?? firstLead();
      void call("project.add", { path: welcomePath, name: welcomeName || welcomePath.split("/").filter(Boolean).at(-1) || tr("新项目"), boss }).then(async (r) => {
        for (let i = 0; i < 40 && !A.projects.some((p) => p.id === r.id); i++) await new Promise((x) => setTimeout(x, 25));
        welcomeCreating = false; S.project = r.id; welcomeStep = 3; saveWelcomeStep(3); welcomeKey = ""; drawWelcome();
      }).catch((e) => { welcomeCreating = false; say(e); });
      return false;
    },
    onStep: (step) => { welcomeStep = step; welcomeKey = ""; drawWelcome(); },
    onExample: (text) => {
      const p = A.projects.find((x) => x.path === welcomePath) ?? A.projects[0];
      if (p) { S.project = p.id; S.talk = null; S.sub = null; keep(); }
      dismissWelcome(); hideWelcome(); drawAll(); const field = $("#text") as HTMLTextAreaElement | null; if (field) { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); field.focus(); }
    },
    onClose: finishWelcome,
  });
}

setWelcomeOpener(() => { reopenWelcome(); if (S.page) setPage(""); showWelcome(true); });
function drawAll() {
  settle(); syncDraft(); syncChrome(); document.title = project().name ? `${project().name} · ${tr("群游")}` : tr("群游");
  if (welcomeSettingsReturn && welcomeApis().length > welcomeApiCount) { welcomeSettingsReturn = false; setPage(""); showWelcome(); return; }
  if (!demoMode && !welcomeVisible && link.on && !A.projects.length && shouldShowWelcome(A.projects.length)) showWelcome();
  if (welcomeVisible && !S.page) { drawWelcome(); return; }
  drawSide(); drawSky(); place(); markSeen(); if (S.page) return; drawHead(); drawTalk(); drawAsk(); drawBox(); drawLanes();
}
function drawLive() { settle(); place(); if (S.page) return; drawRail(); drawLanes(); drawTalk(); drawAsk(); if (S.talk) { drawCrew(talk()); drawQueue(); } }
listen(drawRows, (id) => ACT.shark!(id, document.body));

// 不改 app/index.html，这里挂上技能页容器，与其他整页保持同样结构。
if (!document.querySelector("#skills")) {
  const sec = document.createElement("section");
  sec.id = "skills"; sec.className = "page"; sec.dataset.ta = "技能"; sec.setAttribute("aria-label", tr("技能")); sec.hidden = true;
  $("#memo").after(sec);
}
// ---------- 开始 ----------
/** 写死在页面里的几处字，换语言时一起换。 */
const fixed = () => { for (const e of $$("[data-t]")) e.textContent = tr(e.dataset.t!); for (const e of $$("[data-ta]")) e.setAttribute("aria-label", tr(e.dataset.ta!)); for (const e of $$("[data-tp]")) e.setAttribute("placeholder", tr(e.dataset.tp!)); };
onFail((m) => toast(m)); ui.speak = (m) => toast(m);
resize(); fixed();
S.night = themeMode() === "auto" ? systemNight() : themeMode() === "dark"; document.documentElement.dataset.theme = S.night ? "black" : "white"; paint.setTheme(S.night ? "dark" : "light");
const scheme = matchMedia("(prefers-color-scheme: dark)");
const followSystem = () => { if (themeMode() === "auto") setThemeMode("auto"); };
scheme.addEventListener?.("change", followSystem);
if (themeMode() === "auto") shell?.theme(S.night, true);
addEventListener("shoal-theme", (e) => { const mode = (e as CustomEvent<"dark" | "light" | "auto">).detail; if (mode === "dark" || mode === "light" || mode === "auto") setThemeMode(mode); });
for (const [id, o] of Object.entries({ side: { radius: 24, blur: innerWidth > 800 ? 2 : 14 }, dock: { radius: 28, depth: 44, bezel: 34, blur: 1.2 }, pop: { radius: 22, blur: 18, saturate: 1.9 }, toast: { radius: 20 } })) glass($(`#${id}`), o);
glass($("#find .glass"), { radius: 26, blur: 18, saturate: 1.9 });
initPop();
document.addEventListener("effort", (e) => {
  const detail = (e as CustomEvent<number | { value: number; lane: number; index: number }>).detail;
  if (typeof detail === "number") { setPick({ effort: steps(who())[detail]! }); drawBox(); return; }
  const slot = plan.lanes[detail.lane]?.team[detail.index] as WorkerSlot | undefined, model = slot?.model ?? (slot && modelsOf(slot.who)[0]) ?? "";
  const levels = slot ? childEfforts(slot.who, model) : [];
  if (!slot || !levels[detail.value]) return;
  slot.effort = levels[detail.value];
  repanel();
});
menu.open = (el, o) => openPop(el.isConnected ? el : document.querySelector<HTMLElement>(still(el)) ?? el, o);
initTable((s) => { const b = document.querySelector<HTMLElement>(s.zone === "tray" ? `.mate[data-who="${s.id}"]` : `.slot .md[data-lane="${s.lane}"][data-zone="${s.zone}"][data-who="${s.id}"][data-m="${CSS.escape(s.model)}"]`); b?.click(); }, (t) => toast(t));
new ResizeObserver(() => { resize(); syncChrome(); drawRail(); asked = "?"; drawAsk(); }).observe($("#water"));
onCmd((x) => toast(x));
onFiles(() => { if (!S.page) drawBox(); if (S.talk) drawTalk(); }, (x) => toast(x));
// 输入框（附件、提问、排队让它变高）此刻多高，聊天区就在它上面多少之前淡完、留白；样式见 style.css 的 #chat
new ResizeObserver(() => document.documentElement.style.setProperty("--raft-h", `${$("#raft").offsetHeight}px`)).observe($("#raft"));
new ResizeObserver(() => {
  if (S.talk && stick) { const c = $("#chat"); c.scrollTop = c.scrollHeight; }
}).observe($("#files"));
// 图和视频读出尺寸后会长高，正看着末尾就跟到末尾
for (const k of ["load", "loadedmetadata"]) $("#talk").addEventListener(k, () => { if (S.talk && stick) { const c = $("#chat"); c.scrollTop = c.scrollHeight; } }, true);
new ResizeObserver(() => { if (S.talk && stick) { const c = $("#chat"); c.scrollTop = c.scrollHeight; } }).observe($("#chat"));
shell?.onGo((id) => see(id));
drawAll(); connect();

let last = 0, sec = 0, lang = "", drawn = 0, sceneAt = -Infinity;
let wrong = "";
/** 一处画错不能让整个窗口停住：记下来，下一帧接着画。 */
function loop(t: number) {
  // 闲着少画几帧（pace.ts）。界面要重画、有活在跑、手机正连着的时候不省
  const busy = !!ui.dirty || liveHere() || S.motion || queue().length > 0 || (S.page === "pair" && A.remote.stage !== "off" && A.remote.stage !== "standby");
  if (due(t, busy)) try { frame(t); } catch (e) { const m = String((e as Error).stack ?? e); if (m !== wrong) { wrong = m; console.error(m); } }
  requestAnimationFrame(loop);
}
function frame(t: number) {
  const dt = Math.min(0.06, (t - last) / 1000 || 0);
  last = t;
  if (link.on) {
    if (lang !== A.settings.lang) { lang = A.settings.lang; document.documentElement.lang = lang === "en" ? "en" : "zh-CN"; rev.n++; rev.members++; /* 名字、日子都按旧语言算好存着，一起作废 */ resize(); fixed(); for (const e of $$("[data-h]")) delete e.dataset.h; delete $("#talk").dataset.at; leaveHome(); ui.dirty = "all"; redrawPage(); }
    if (themeMode() === "auto") { if (systemNight() !== S.night) paintTheme(systemNight()); }
    else if ((A.settings.theme === "dark") !== S.night) paintTheme(A.settings.theme === "dark");
    // 字体：没设过就是「衬线正文」（界面无衬线、对话正文衬线）
    const font = A.settings.font ?? "serif"; if (document.documentElement.dataset.font !== font) { document.documentElement.dataset.font = font; resize(); }
  }
  if (ui.dirty === "all") { ui.dirty = ""; drawAll(); redrawPage(); drawn = t; }
  else if (ui.dirty && t - drawn > 60) { ui.dirty = ""; drawLive(); drawn = t; }
  else if (Math.floor(t / 1000) !== sec) { sec = Math.floor(t / 1000); if (liveHere() || queue().length) drawLive(); else if (sec % 60 === 0) drawAll(); } // 正在做的每秒走一格，闲着时一分钟看一次「几分钟前」
  if (document.hidden && A.remote.stage === "off") return;
  // 整页管理界面看不到水面。保留数据更新、额度和配对页自己的画面。
  if (S.page && !S.table && !S.motion) {
    if (S.page === "quota") stepQuota(dt);
    else if (S.page === "pair") stepPair(dt);
    return;
  }
  // 减少动态效果只降装饰层的帧率，键盘和对话数据仍然及时更新。
  if (calm.matches && t - sceneAt < 700 && t !== drawn && !S.motion) return;
  sceneAt = t;
  stepWater(calm.matches ? 0 : dt);
  if (S.motion) stepMotion(dt, calm.matches); else { render(calm.matches ? 0 : dt); if (S.page === "quota") stepQuota(dt); else if (S.page === "pair") stepPair(dt); else if (!S.page) stepHome(dt, calm.matches); }
}
requestAnimationFrame(loop);
