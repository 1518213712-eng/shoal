import { project, talk, S } from "../state";
import { t as tr } from "../../../product/i18n";
import { ic, sideBtn, esc, $, logo, finMark, mark } from "../bits";
import { link } from "../live";
import { put } from "./chrome";
import { type Talk, ai, sessions, whoName, nameOfModel, whyText, type Project } from "../data";
import { subWait } from "../thread";
import { colorOf } from "../water";
import { projSet } from "./menus";
import { drawAll } from "./loop";

// ---------- 顶上一行：我在哪 ----------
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
  const html =
    `<button class="ib only-s" type="button" data-act="side" aria-label="${tr("项目与对话")}">${ic("side")}</button>${sideBtn(S.side)}` +
    (t
      ? `<button class="back" type="button" data-act="project" data-id="${p.id}" title="` +
        `${esc(p.name)}">${ic("left")}<span>${esc(p.name)}</span></button>` +
        `<span class="sl">/</span><b class="cur" id="name" title="${esc(t.title)}">` +
        `${esc(t.title)}</b>${adopted}${away}${handoff}<button class="ib" type="button"` +
        ` data-pop="talk" aria-haspopup="menu" aria-label="${tr("对话操作")}">${ic("more")}` +
        `</button>`
      : `${
          p.path
            ? `<button type="button" class="path" data-act="copyFolder" title="${tr("复制路径")}` +
              ` · ${esc(p.raw?.path ?? p.path)}"><svg viewBox="0 0 18 18" class="ic" aria-hidden="true">` +
              `<path d="M2 4q0-1 1-1h4l2 2h6q1 0 1 1v8H2z M2 7h14"/></svg><span>${esc(compactFolder(p.path))}` +
              `</span></button>`
            : ""
        }`) +
    `<span class="grow"></span>${link.on ? "" : `<small class="off1">${link.ever ? tr("后台服务已断开，正在重连") : tr("正在连接后台服务")}</small>`}`;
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
    `${t.id}">${logo(t.boss, 16)}<b>${esc(ai(t.boss).name)}</b><small>${role}` +
    `</small></button>`;
  const subs = sessions(t)
    .map((s) => {
      const last = s.jobs.at(-1)!,
        selected = s.jobs.find((x) => x.id === S.sub);
      const name = whoName(s.who) + (s.many ? ` · ${tr("子会话 {n}", { n: s.ses })}` : ""),
        model = nameOfModel(last.job.who, last.model),
        task = last.title || tr("未命名任务"),
        contextLabel = tr("上下文占用 {n}%", { n: s.ctx });
      const status = s.jobs.some(subWait)
        ? `<em class="wait" title="${tr("待确认")}">${finMark}</em>`
        : s.jobs.some((x) => x.state === "work")
          ? mark("work")
          : last.cut
            ? `<em class="cut-status" title="${esc(whyText(last.cut))}">${esc(whyText(last.cut))}</em>`
            : "";
      const label = `${name} · ${model} · ${tr("任务")}: ${task}`;
      return (
        `<button type="button" class="${selected ? "on" : ""}" data-act="sub" data-id="` +
        `${(selected ?? last).id}" data-t="${t.id}" style="--who:${colorOf(s.who)}" title="` +
        `${esc(label)}" aria-label="${esc(label)}">${logo(s.who, 16)}<span class="crew-label">` +
        `<b>${esc(name)}</b><small>${esc(model)}</small><em class="crew-task">${esc(task)}` +
        `</em></span>${status}<i class="lvl" role="img" style="--p:${s.ctx}%" title="` +
        `${esc(contextLabel)}" aria-label="${esc(contextLabel)}"></i></button>`
      );
    })
    .join("");
  if (put(el, head + (subs ? ic("split") + subs : "")))
    el.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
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
    el.closest("button")?.focus({ preventScroll: true });
  });
  i.addEventListener("blur", () => end(true));
}
