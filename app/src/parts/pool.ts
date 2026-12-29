import { S, talk, type Run, EFFORT, runs, board, pickOf } from "../state";
import { drawTable } from "../table";
import { $, logo, esc } from "../bits";
import { zones, rows, geo, hot } from "../water";
import { put } from "./chrome";
import { t as tr } from "../../../product/i18n";
import { fitOutline } from "./chat";
import { compactModel as shortenModel } from "../compact-model";
import { ai, effortsOf, workerLevels, member, nameOfModel, holdText, whoOf } from "../data";
import { kilo } from "../charts";
import { callName } from "../trace";

// ---------- 池子上的字 ----------
const rowEls = new Map<string, HTMLElement>();
export function drawRows() {
  if (S.table) {
    for (const e of rowEls.values()) e.remove();
    rowEls.clear();
    drawTable($("#tags"));
    return;
  }
  if ($("#tags").firstChild) $("#tags").replaceChildren();
  $("#tags").classList.remove("list");
  const host = $("#rows"),
    want = new Set<string>();
  const place = (k: string, cls: string, x: { x0: number; x1: number; y0: number; y1: number }, act = "") => {
    want.add(k);
    let el = rowEls.get(k);
    if (!el) {
      el = document.createElement(act ? "button" : "div");
      if (act) {
        el.setAttribute("type", "button");
        el.dataset.act = "shark";
        el.dataset.id = act;
      }
      el.className = `${cls} in`;
      host.append(el);
      rowEls.set(k, el);
      requestAnimationFrame(() => requestAnimationFrame(() => el!.classList.remove("in")));
    }
    el.className = cls + (el.classList.contains("in") ? " in" : "");
    el.style.left = `${x.x0}px`;
    el.style.width = `${x.x1 - x.x0}px`;
    el.style.top = `${x.y0}px`;
    return el;
  };
  // 总控是哪一家，标在那一家的名字后面：派活的和接活的一眼分得开
  for (const z of zones)
    put(
      place(`z:${z.key}`, `zone-h ${z.who ? "prov" : z.key}`, z.rect),
      z.who
        ? `${logo(z.who, 16)}<b>${esc(z.name)}</b>${z.boss ? `<em class="zboss">${tr(S.talk && talk()?.mode === "solo" ? "单独" : "总控")}</em>` : ""}`
        : `<b>${z.name}</b>${z.n ? `<small>${z.n}</small>` : ""}`,
    );
  // 每一行都能点：在做的去看手上这件，做完的去看它最近做的那一件
  for (const row of rows)
    place(
      `w:${row.id}`,
      `row${row.use ? " use" : ""}${row.slim ? " slim" : ""}${row.run && row.run.status !== "wait" && geo.W - geo.PL < 260 ? " parked" : ""}`,
      row.rect,
      row.use && !row.run ? `u:${row.use.key}` : row.id,
    );
  for (const [k, el] of rowEls)
    if (!want.has(k)) {
      rowEls.delete(k);
      el.remove();
    }
  drawLanes();
  fitOutline();
}
const doing = (r?: Run) =>
  !r
    ? tr("空闲")
    : r.status === "wait"
      ? geo.ask?.who === r.id
        ? tr("等待输入回复")
        : tr("待确认")
      : r.called
        ? tr("任务派发中")
        : r.status === "visit"
          ? tr("交回结果")
          : r.now || tr("思考中");
const compactModel = (who: string, name: string) => {
  return shortenModel(ai(who).name, name);
};
/** 宽屏池子里的一行：哪个模型、推理强度几档。底下一行是它这会儿在做什么；没活的写它当过几段总控、接过几件活。 */
function useRow(row: (typeof rows)[number]): string {
  const u = row.use!,
    r = row.run,
    can = u.lead && !r?.sub ? effortsOf(u.who, u.model) ?? [] : workerLevels(u.who, u.model),
    at = u.effort ? can.indexOf(u.effort) : -1,
    m = member(u.who);
  const fullModel = nameOfModel(u.who, u.model),
    model = compactModel(u.who, fullModel);
  const ticks = at < 0 ? "" : `<i class="lv" aria-hidden="true">${can.map((_, i) => `<b class="${i <= at ? "y" : ""}"></b>`).join("")}</i>`;
  const ef =
    u.effort === "persistent"
      ? '<em class="ef" title="Persistent" aria-label="Persistent">∞</em>'
      : u.effort
        ? `<em class="ef" title="${tr("推理强度{e}", { e: EFFORT(u.effort) })}" aria-label="` +
          `${tr("推理强度{e}", { e: EFFORT(u.effort) })}">${ticks}` +
          `<span class="ef-label">${EFFORT(u.effort)}</span></em>`
        : "";
  const past = [
    m?.kind === "agent" ? m.name : "",
    u.lead ? (S.talk ? (u.tokens ? tr("{n} token", { n: kilo(u.tokens) }) : "") : tr("总控 {n} 段", { n: u.lead })) : "",
    u.jobs ? tr("{n} 个子任务", { n: u.jobs }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  // 在一段对话里，写它交回了没有；在总览里看的是整个项目，只写这会儿的（在做、等你），做完的看后面的数
  const state =
    r && S.talk
      ? r.status === "done" && r.by
        ? tr("已交回")
        : r.status === "fail"
          ? r.by
            ? tr("中断")
            : r.now
          : ""
      : u.wait
        ? tr("待确认")
        : u.hold && !u.busy
          ? holdText(u.until)
          : u.busy && !r
            ? tr("正在做")
            : u.jobs && u.cut === u.jobs
              ? tr("中断")
              : "";
  // 同一种配置同时开着两个对话：前面写上是哪一个，和上面那排标签叫的是同一个名字
  const amber = r ? r.status === "wait" : u.wait;
  const line = hot(r) ? `${row.many ? `${callName(r!.id)} · ` : ""}${doing(r)}` : [state, past].filter(Boolean).join(" · ");
  return (
    `<span><span class="l1"><strong title="${esc(fullModel)}">${esc(model)}` +
    `</strong>${ef}</span>${row.slim ? "" : `<i class="${amber ? "amber" : ""}">${esc(line)}</i>`}` +
    `</span>`
  );
}
export function drawLanes() {
  if (S.table) return;
  for (const row of rows) {
    const el = rowEls.get(`w:${row.id}`);
    if (!el) continue;
    if (row.use) {
      const targetText = tr("点击查看此模型最近的子任务");
      el.title = `${targetText} · ${nameOfModel(row.use.who, row.use.model)}`;
      el.setAttribute("aria-label", el.title);
      put(el, useRow(row));
      continue;
    }
    const r = runs().find((x) => x.id === row.id),
      k = board(),
      sesh = r?.sub ? k?.subs.find((u) => u.id === r.sub) : undefined;
    const modelWho = sesh?.job.who ?? (k && k.boss === row.id ? row.id : whoOf(row.id));
    const fullModel = sesh
      ? nameOfModel(sesh.job.who, sesh.model)
      : k && k.boss === row.id
        ? nameOfModel(row.id, k.model)
        : nameOfModel(modelWho, pickOf(row.id).model);
    const m = compactModel(modelWho, fullModel),
      name = callName(row.id);
    put(
      el,
      `${logo(row.id, 16)}<span><strong>${esc(name)}</strong>${m === name ? "" : `<small title="${esc(fullModel)}">${esc(m)}</small>`}` +
        `${row.slim ? "" : `<i class="${r?.status === "wait" ? "amber" : ""}">${esc(doing(r))}</i>`}` +
        `</span>`,
    );
  }
}
