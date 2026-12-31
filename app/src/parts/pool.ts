import { hasEnd, missingResult } from "../flow/metrics";
import { POOL_COUNT } from "./pool-count";
import { S, talk, type Run, EFFORT, runs, board, pickOf } from "../state";
import { drawTable } from "../table";
import { $, logo, esc } from "../bits";
import { zones, rows, idleIds, hot, moreOpen, toggleMore, fishRect, linkJob, calmly } from "../water";
import { put } from "./chrome";
import { t as tr } from "../../../product/i18n";
import { fitOutline } from "./chat";
import { compactModel as shortenModel } from "../compact-model";
import { ai, dry, dryWhy, TABLE, effortsOf, workerLevels, member, nameOfModel, holdText, whoOf } from "../data";
import { matrix } from "../home";
import { kilo } from "../charts";
import { popOpen, closePop } from "../pop";
import { openPop } from "./panels";
import { setPage } from "./pages";
import { total } from "../../../product/contract";
import { invalidateScene } from "../pace";
import { A } from "../live";
import { callName } from "../trace";

// ---------- 池子上的字 ----------
const rowEls = new Map<string, HTMLElement>();
export function drawRows() {
  if (S.table) {
    hideInfo();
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
        if (!act.startsWith("more:") && act !== "idle") el.dataset.act = "shark";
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
  for (const z of zones) {
    if (z.key === "idle" && idleIds.length) {
      const el = place("idle", "zone-h idle", z.rect, "idle");
      el.setAttribute("aria-haspopup", "menu");
      const fish = idleIds.map(id => {
        const b = fishRect(id);
        if (!b) return "";
        return `<span data-fish="${esc(id)}" style="left:${b.x-z.rect.x0-6}px;top:${b.y-z.rect.y0}px"></span>`;
      }).join("");
      put(el, `<b>${tr("没参与")}</b><small>${idleIds.length}</small>${fish}`);
      el.onpointerover = e => {
        const target = e.target as HTMLElement;
        if (target.dataset.fish && !popOpen(el)) showInfo(target, false);
        else hideInfo();
      };
      el.onpointerleave = () => hideInfo();
      el.onclick = e => {
        // 外层点击委托会关闭没有 data-pop 的浮层。
        e.stopPropagation();
        hideInfo();
        if (popOpen(el)) return closePop(e.detail === 0);
        closePop();
        const lanes = talk()?.lanes ?? TABLE;
        openPop(el, idleIds.map(id => {
          const quota = dry(id), login = member(id)?.state === "login";
          const listed = lanes.some(l => [...l.team, ...l.spare].some(s => s.who === id));
          const hint = login ? tr("未登录") : quota ? dryWhy(id) : listed ? tr("本次未派活") : tr("分工表没排");
          return { icon:id, label:ai(id).name, hint, action:login ? tr("设置") : quota ? tr("额度") : tr("分工表"),
            do: () => setPage(login ? "settings" : quota ? "quota" : "table") };
        }));
      };
      continue;
    }
    put(
      place(`z:${z.key}`, `zone-h ${z.who ? "prov" : z.key}`, z.rect),
      z.who
        ? `${logo(z.who, 16)}<b>${esc(z.name)}</b>${z.boss ? `<em class="zboss">${tr(S.talk && talk()?.mode === "solo" ? "单独" : "总控")}</em>` : ""}`
        : `<b>${z.name}</b>${z.n ? `<small>${z.n}</small>` : ""}`,
    );
  }
  // 每一行都能点：在做的去看手上这件，做完的去看它最近做的那一件
  for (const row of rows) {
    const el = place(
      `w:${row.id}`,
      `row${row.use ? " use" : ""}${row.slim ? " slim" : ""}${row.more ? " pool-more" : ""}`,
      row.rect,
      row.use && !row.run ? `u:${row.use.key}` : row.id,
    );
    el.style.height = (row.rect.y1 - row.rect.y0) + "px";
    el.style.paddingRight = (row.reserve ?? 12) + "px";
    if (row.use) {
      el.dataset.fish = row.id;
      el.onpointerenter = () => showInfo(el, false);
      el.onpointerleave = () => hideInfo(el);
      el.onfocus = () => { if (el.matches(":focus-visible")) showInfo(el, true); };
      el.onblur = () => hideInfo(el);
      el.onclick = () => {
        if (activeRow && el.contains(activeRow)) hideInfo();
        const run = row.run, rect = fishRect(row.id);
        if (run?.sub && rect) window.dispatchEvent(new CustomEvent("shoal:fish-open", {
          detail: { job: run.sub, rect, duration: calmly.matches ? 0 : 280 },
        }));
        if (run?.wait) requestAnimationFrame(() => {
          if ($("#ask").dataset.question !== run.wait) return;
          const card = document.querySelector<HTMLElement>("#ask .ask");
          if (!card) return;
          card.tabIndex = -1;
          card.focus({ preventScroll: true });
          card.scrollIntoView({ block: "nearest" });
        });
      };
    }
    if (row.more) {
      const id = row.id.slice(5), open = moreOpen(id);
      el.setAttribute("aria-expanded", String(open));
      el.onclick = () => toggleMore(id);
      put(el, open ? tr("收起") : tr("还有 {n} 个已交回", { n: row.more }));
    }
  }
  for (const [k, el] of rowEls)
    if (!want.has(k)) {
      if (activeRow && el.contains(activeRow)) hideInfo();
      rowEls.delete(k);
      el.remove();
    }
  // DOM 顺序也跟着分组走，键盘不会先走完全部标题。
  const ordered = [...rowEls.values()].sort((a,b) => parseFloat(a.style.top) - parseFloat(b.style.top));
  ordered.forEach((el,i) => {
    const at = host.children[i];
    if (at === el) return;
    const focused = document.activeElement;
    host.insertBefore(el, at ?? null);
    if (focused instanceof HTMLElement && el.contains(focused)) focused.focus({preventScroll:true});
  });
  drawLanes();
  fitOutline();
}
function failure(r: Run) {
  const why = board()?.subs.find(u => u.id === r.sub)?.cut;
  if (why === "quota") return tr("额度用完 · 查看额度");
  if (why === "login") return tr("未登录 · 连接账号");
  if (why === "net") return tr("网络中断 · 检查连接");
  return why === "you" || why === "lead" ? tr("已停止") : tr("已中断 · 查看详情");
}

function doing(r?: Run) {
  if (!r) return tr("空闲");
  if (r.status === "wait") return A.asks.find(a => a.id === r.wait)?.kind === "choice" ? tr("等你回答") : tr("等你确认");
  if (!r.by && board()?.state === "done") return tr("已完成");
  if (r.status === "missing") return tr("未收到结果");
  if (r.status === "done") return tr("已交回");
  if (r.called) return tr("任务派发中");
  if (r.status === "visit") return tr("交回结果");
  if (r.hold) return r.now;
  if (r.status === "think") {
    const n = !r.by && board()?.subs.filter(u => u.state !== "done").length;
    return n ? tr("等 {n} 份结果", { n }) : tr("在想");
  }
  return r.now === tr("正在输出") ? r.now : tr("在做");
}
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
    u.jobs && !S.talk ? tr("{n} 个子任务", { n: u.jobs }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  // 在一段对话里，写它交回了没有；在总览里看的是整个项目，只写这会儿的（在做、等你），做完的看后面的数
  const state =
    r?.status === "missing" || (!r && S.talk && u.missing)
      ? !r && u.jobs > 1 ? tr("{n} 未收到结果", { n: u.missing! }) : tr("未收到结果")
    : S.talk
      ? (!r && !u.lead && u.jobs > u.cut) || r?.status === "done" && r.by
        ? tr("已交回")
        : r?.status === "fail" ? failure(r)
        : !r && u.jobs && u.jobs === u.cut ? tr("已中断") : ""
      : u.wait
        ? u.choices === u.wait ? tr("等你回答") : u.choices ? tr("等你处理") : tr("等你确认")
        : u.hold && !u.busy
          ? holdText(u.until)
          : u.busy && !r
            ? tr("在做")
            : u.jobs && u.cut === u.jobs
              ? tr("已中断")
              : "";
  // 同一种配置同时开着两个对话：前面写上是哪一个，和上面那排标签叫的是同一个名字
  const amber = r ? r.status === "wait" : u.wait;
  const line = hot(r) ? `${doing(r)}${row.many ? ` · ${callName(r!.id)}` : ""}` : [state, past].filter(Boolean).join(" · ");
  return (
    `<span><span class="l1"><strong title="${esc(fullModel)}">${esc(model)}` +
    `</strong>${ef}</span>${row.slim ? "" : `<i class="${amber ? "amber" : ""}">${esc(line)}</i>`}` +
    `</span>`
  );
}
let lastSummary = "";
export function drawLanes() {
  if (S.table) return;
  if (activeRow) updateInfo();
  const current = new Map(runs().map(run => [run.id, run]));
  const live = board()?.state === "done" ? [] : [...current.values()].filter(hot);
  const waiting = live.filter(r => r.status === "wait").length;
  const working = live.length - waiting;
  const summary = [S.talk, working, waiting, S.pool].join("/");
  if (summary !== lastSummary) {
    lastSummary = summary;
    window.dispatchEvent(new CustomEvent(POOL_COUNT, { detail:{working, waiting} }));
  }
  for (const row of rows) {
    if (row.run) row.run = current.get(row.id) ?? row.run;
    const el = rowEls.get(`w:${row.id}`);
    if (!el || row.more) continue;
    if (row.use) {
      if (put(el, useRow(row))) el.setAttribute("aria-label", [nameOfModel(row.use.who, row.use.model), el.querySelector(".ef")?.getAttribute("aria-label"), el.querySelector("span > i")?.textContent].filter(Boolean).join(" · "));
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

let activeRow: HTMLElement | undefined, info: HTMLElement | undefined, delay = 0;
let emitted = "";
function announce(job: string) {
  if (job === emitted) return;
  emitted = job;
  window.dispatchEvent(new CustomEvent("shoal:job-hover", { detail: { job } }));
}
document.defaultView?.addEventListener("shoal:job-hover", e => {
  linkJob((e as CustomEvent<{ job: string }>).detail.job);
});
document.defaultView?.addEventListener("blur", () => hideInfo());
document.defaultView?.addEventListener("keydown", e => { if (e.key === "Escape") hideInfo(); });

function hideInfo(el?: HTMLElement) {
  if (!activeRow || (el && activeRow !== el)) return;
  clearTimeout(delay);
  activeRow = undefined;
  S.hover = "";
  announce("");
  info?.remove();
  info = undefined;
  invalidateScene();
}
function showInfo(el: HTMLElement, keyboard: boolean) {
  if (activeRow === el) return;
  hideInfo();
  activeRow = el;
  const id = el.dataset.fish!;
  S.hover = id;
  announce(rows.find(row => row.id === id)?.run?.sub ?? "");
  invalidateScene();
  delay = window.setTimeout(() => {
    delay = 0;
    updateInfo();
  }, keyboard ? 0 : 400);
}
function updateInfo() {
  if (!activeRow || delay) return;
  if (!activeRow.isConnected) return hideInfo();
  const id = activeRow.dataset.fish!, row = rows.find(x => x.id === id);
  const k = board(), run = row?.run && (runs().find(r => r.id === id) ?? row.run);
  const unit = run?.sub ? k?.subs.find(u => u.id === run.sub) : undefined;
  const start = unit?.job.from ?? (run && k?.raw.rounds.at(-1)?.from);
  const end = unit ? unit.job.to : k?.raw.rounds.at(-1)?.to;
  const secs = start && !(unit?.state === "done" && (!hasEnd(unit.job) || missingResult(unit.job))) ? Math.max(0, Math.floor(((end || Date.now()) - start) / 1000)) : undefined;
  const tokens = unit ? unit.job.tokens && total(unit.job.tokens) : row?.use?.tokens;
  const clock = secs === undefined ? "" : [Math.floor(secs / 60),secs % 60].map(n => String(n).padStart(2,"0")).join(":");
  const title = unit?.title || (run && k?.title) || (row?.use ? nameOfModel(row.use.who, row.use.model) : ai(id).name);
  const meta = [
    run?.status === "missing" || (!run && row?.use?.missing) ? tr("未收到结果") : "",
    run?.n ? tr("做了 {n} 步", { n: run.n }) : "",
    clock, tokens ? tr("{n} token", { n: kilo(tokens) }) : "",
    row?.use?.jobs ? tr("{n} 个子任务", { n: row.use.jobs }) : "",
  ].filter(Boolean);
  const full = row?.use && nameOfModel(row.use.who, row.use.model);
  const detail = run?.status === "work" ? run.now : full && full !== title ? full : "";
  info ??= document.createElement("div");
  info.className = "fish-info";
  info.setAttribute("role", "tooltip");
  const labels = [title,detail].filter(Boolean).map(s => `<div>${esc(s)}</div>`).join("");
  put(info, labels + '<div class="fish-values"></div>');
  values(info.lastElementChild as HTMLElement, meta.join(" · "));
  if (!info.isConnected) document.body.append(info);
  const b = activeRow.getBoundingClientRect(), w = info.offsetWidth, h = info.offsetHeight;
  info.style.left = Math.max(8, Math.min(innerWidth-w-8,b.left-w-8)) + "px";
  info.style.top = Math.max(8, Math.min(innerHeight-h-8,b.top+(b.height-h)/2)) + "px";
}

/** 用总览同一套 5×7 像素和翻格动画。只有新旧不同的格子需要动。 */
function values(el: HTMLElement, text: string) {
  if (el.dataset.value === text) return;
  const before = [...el.querySelectorAll("svg")];
  el.dataset.value = text;
  el.setAttribute("aria-label", text);
  el.innerHTML = esc(text).replace(/\d+/g, digits => matrix(digits, 2));
  if (calmly.matches) return;
  const lit = (svg: Element) => new Map([...svg.querySelectorAll("rect.y")].map(cell => [
    cell.getAttribute("x") + "/" + cell.getAttribute("y"), cell,
  ]));
  el.querySelectorAll("svg").forEach((svg,i) => {
    const old = before[i];
    if (!old || old.getAttribute("aria-label") === svg.getAttribute("aria-label")) return;
    const past = lit(old), next = lit(svg);
    for (const [key, cell] of next) if (!past.has(key)) cell.classList.add("on");
    for (const [key, cell] of past) if (!next.has(key)) {
      cell.setAttribute("class","off");
      svg.append(cell);
    }
  });
}
