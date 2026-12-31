import { POOL_COUNT } from "./pool-count";
import { project, talk, S } from "../state";
import { t as tr } from "../../../product/i18n";
import { ic, sideBtn, esc, $, logo } from "../bits";
import { closePop, popOpen } from "../pop";
import { openPop } from "./panels";
import { see } from "./pages";
import { link } from "../live";
import { put } from "./chrome";
import { type Talk, ai, sessions, whoName, nameOfModel, whyText, type Project } from "../data";
import { returned } from "../flow/metrics";
import { subWait, subWaitText } from "../thread";
import { colorOf } from "../water";
import { projSet } from "./menus";
import { drawAll } from "./loop";

// ---------- 顶上一行：我在哪 ----------
import { composingNew } from "./new-view";
let naming = false;
function compactFolder(path: string) {
  const names = path.split("/").filter(Boolean);
  return names.length > 2 ? "… / " + names.slice(-2).join(" / ") : path;
}
export function drawHead() {
  if (naming) return;
  const p = project(),
    t = talk();
  const adopted = t?.raw.adopted
    ? `<small class="tag" title="${tr("在终端或桌面应用中开启，后接入群游")}">${tr("外部接入")}</small>`
    : "";
  const away = t?.raw.away
    ? `<small class="tag amber" title="${tr("这段对话正在终端或桌面应用里回复，等那边说完再发")}">${tr("正在别处回复")}</small>`
    : "";
  const handoff = t?.raw.native
    ? `<button class="ib" type="button" data-panel="handoff" aria-haspopup="dialog"` +
      ` aria-label="${tr("在别处打开")}" title="${tr("在别处打开")}">${ic("swap")}` +
      `</button>`
    : "";
  const title = t && t.title.length > 12 ? Array.from(t.title) : [t?.title ?? ""];
  const tail = title.length > 12 ? title.splice(-6).join("") : "";
  const html =
    `<button class="ib only-s" type="button" data-act="side" aria-label="${tr("项目与对话")}">${ic("side")}</button>${sideBtn(S.side)}` +
    (p.raw?.diskProblem ? `<small role="status" class="tag amber">${esc(p.raw.diskProblem)}</small>` : "") +
    (t
      ? `<button class="back" type="button" data-act="project" data-id="${p.id}" title="` +
        `${esc(p.name)}">${ic("left")}<span>${esc(p.name)}</span></button>` +
        `<span class="sl">/</span><button type="button" class="cur" id="name" title="${esc(t.title)}" aria-label="${tr("重命名")} · ${esc(t.title)}">` +
        `<span>${esc(title.join(""))}</span>${tail ? `<span>${esc(tail)}</span>` : ""}</button>${adopted}${away}${handoff}<button class="ib" type="button"` +
        ` data-pop="talk" aria-haspopup="menu" aria-label="${tr("对话操作")}">${ic("more")}` +
        `</button>`
      : composingNew()
        ? `<button type="button" class="back" data-act="project" data-id="${p.id}">${ic("left")}<span>${esc(p.name)}</span></button><span class="sl">/</span><b class="cur">${tr("新对话")}</b>`
        : `${
          p.path
            ? `<button type="button" class="path" data-act="copyFolder" title="${tr("复制路径")}` +
              ` · ${esc(p.raw?.path ?? p.path)}"><svg viewBox="0 0 18 18" class="ic" aria-hidden="true">` +
              `<path d="M2 4q0-1 1-1h4l2 2h6q1 0 1 1v8H2z M2 7h14"/></svg><span>${esc(compactFolder(p.path))}` +
              `</span></button>`
            : ""
        }`) +
    `<span class="grow"></span><span id="pool-count" hidden></span>${link.on ? "" : `<small class="off1">${link.ever ? tr("后台服务已断开，正在重连") : tr("正在连接后台服务")}</small>`}`;
  const pond = document.body.classList.contains("show-pond"),
    tip = pond ? tr("收起池子") : tr("展开池子");
  put(
    $("#head"),
    html +
      (t
        ? `<button class="only-s ib" data-act="pond" aria-label="${tip}" title="${tip}"` +
          ` aria-expanded="${pond}"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true">` +
          `<path d="M1 7q2 2 4 0t4 0t4 0l2 .5M1 11q2 2 4 0t4 0t4 0l2 .5M3 4q3 .5 6-3l1 3"/>` +
          `</svg></button>`
        : ""),
  );
  drawPoolCount();
  drawCrew(t);
}
/** 这段对话里都有谁：总控在前，后面是它派出去的每个子 agent 对话，点一下就切过去。 */
export function drawCrew(t?: Talk) {
  const el = $("#crew");
  el.hidden = !t;
  if (!t) return;
  // 独立会话没有可切换的成员，模型和档位在输入栏已经可见。
  if (!t.subs.length) {
    el.hidden = true;
    return;
  }
  const role = t.mode === "solo" ? tr("单独") : tr("总控");
  const head =
    `<button type="button" class="${S.sub ? "" : "on"}" data-act="talk" data-id="` +
    `${t.id}" aria-pressed="${!S.sub}" title="${esc(ai(t.boss).name)} · ${role}">${logo(t.boss, 16)}<b>${esc(ai(t.boss).name)}</b><small>${role}` +
    `</small></button>`;
  const members = sessions(t).map(s=>{
    const last = s.jobs.at(-1)!, active = s.jobs.find(x=>x.id===S.sub);
    const name = whoName(s.who)+(s.many ? " "+s.ses : "");
    const pending = s.jobs.find(subWait);
    const status = pending ? subWaitText(pending) : s.jobs.some(x=>x.state==="work") ?
      tr("在做") : last.cut ? whyText(last.cut) : returned(last.job) ? tr("已交回") : tr("未收到结果");
    const title = [name,nameOfModel(last.job.who,last.model), last.title, status].filter(Boolean).join(" · ");
    return {title, selected: !!active, id:(active??last).id,
      html:`<button type="button" class="${active?"on":""}" data-act="sub" data-id="${(active??last).id}" data-t="${t.id}" style="--who:${colorOf(s.who)}" title="${esc(title)}" aria-pressed="${!!active}">${logo(s.who,16)}<b>${esc(name)}</b><small>${esc(status)}</small></button>`};
  });
  const chosen = members.findIndex(m=>m.selected);
  if(chosen>=5) members.splice(4,0,...members.splice(chosen,1));
  const extra = members.slice(5);
  const more = extra.length ? `<button class="crew-more" type="button" aria-haspopup="menu" title="${tr("其他成员")}">+${extra.length}</button>` : "";
  // 已知数量直接标记，避免每次更新正文都重新匹配全页按钮。
  el.classList.toggle("crowded", members.length >= 5);
  el.classList.toggle("compact", members.length >= 4);
  const changed = put(el, head+members.slice(0,5).map(m=>m.html).join("")+more);
  const button = el.querySelector<HTMLElement>(".crew-more");
  if (button) button.onclick = event => {
    event.stopPropagation();
    if (popOpen(button)) return closePop();
    openPop(button,extra.map(m=>({label:m.title,do:()=>see(t.id,m.id)})));
  };
  if(changed) el.scrollLeft=0;
  crewEdges();
}
/** 子 agent 多了排不下：左右能滑（滚轮的上下也算），哪边还有就在哪边淡出一截，提示还能往那边滑。 */
function crewEdges() {
  const el = $("#crew"),
    more = el.scrollWidth - el.clientWidth;
  el.dataset.l = String(more > 1 && el.scrollLeft > 1);
  el.dataset.r = String(more > 1 && el.scrollLeft < more - 1);
}
$("#crew").addEventListener("scroll", crewEdges, { passive: true });
$("#crew").addEventListener(
  "wheel",
  (e) => {
    const el = e.currentTarget as HTMLElement;
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
    e.preventDefault();
    el.scrollLeft += e.deltaY;
  },
  { passive: false },
);
addEventListener("resize", crewEdges);
export const renameProject = (p: Project, el: HTMLElement) =>
  rename(el, p.name, (v) => projSet(p, { name: v }, tr("已重命名为「{name}」", { name: v }), { name: p.name }));
export function rename(el: HTMLElement, was: string, ok: (v: string) => void, long = false) {
  const i = document.createElement("input"),
    head = !!el.closest("#head");
  if (el.matches("#side button")) i.style.height = `${el.offsetHeight}px`;
  i.className = `rename${long ? " long" : ""}`;
  i.value = was;
  i.setAttribute("aria-label", tr("新名称"));
  if (!long) i.size = Math.max(8, was.length * 2);
  naming = head;
  el.replaceWith(i);
  i.focus();
  i.select();
  let over = false;
  const end = (save: boolean) => {
    if (over) return;
    over = true;
    naming = false;
    const v = i.value.trim();
    i.replaceWith(el);
    if (save && v && v !== was) ok(v);
    drawAll();
  };
  i.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
    e.preventDefault();
    end(e.key === "Enter");
    (head ? document.querySelector<HTMLElement>("#head #name") : el.closest("button"))?.focus({ preventScroll: true });
  });
  i.addEventListener("blur", () => end(true));
}

// 由池子提供当前范围的计数，尚无数据时保持空白。
let counts: { working: number; waiting: number } | undefined;
function drawPoolCount() {
  const node = document.getElementById("pool-count");
  if (!node) return;
  const n = counts;
  node.hidden = S.pool || !n || !(n.working || n.waiting);
  if (!n || node.hidden) return;
  node.classList.toggle("pending", !!n.waiting);
  const label = [n.working && tr("{n} 在做", { n:n.working }), n.waiting && tr("{n} 等你", { n:n.waiting })].filter(Boolean).join(" · ");
  if (node.textContent !== label) node.textContent = label;
}
addEventListener(POOL_COUNT, e => {
  counts = (e as CustomEvent<typeof counts>).detail;
  drawPoolCount();
});
