import { S, project, talk, runs, liveHere, board } from "../state";
import { $, sideBtn, $$, esc, logo, ic } from "../bits";
import { t as tr } from "../../../product/i18n";
import { headSrc } from "../person";
import { uses, provOf, here, members, ai } from "../data";
import { hot, colorOf } from "../water";

export { calm } from "../pace";
export const demoMode = new URLSearchParams(location.search).has("demo");
/** 内容没变就不动它：正在点的按钮、正在选的字都不会被换掉。 */
export const put = (el: HTMLElement, html: string) => {
  if (el.dataset.h === html) return false;
  el.innerHTML = html;
  el.dataset.h = html;
  return true;
};

export function syncChrome() {
  const wide = innerWidth > 800;
  if (S.side || !wide) {
    root.classList.remove("side-peek");
    removeEventListener("pointermove", pastSidebar);
  }
  handle.setAttribute("aria-label", tr("侧栏宽度"));
  const sideOpen = wide ? S.side || root.classList.contains("side-peek") : document.body.classList.contains("sided");
  document.documentElement.classList.toggle("side-off", !S.side);
  document.documentElement.classList.toggle("pool-off", !S.pool);
  ($("#side") as HTMLElement & { inert: boolean }).inert = !sideOpen;
  const tip = sideOpen ? tr("收起侧栏") : tr("展开侧栏");
  put($("#tbar-side"), sideBtn(S.side));
  for (const b of $$(".side-btn")) {
    b.setAttribute("aria-pressed", String(S.side));
    b.setAttribute("aria-label", tip);
    b.title = `${tip} ⌃⌘S`;
  }
  const ico = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (ico && ico.getAttribute("href") !== headSrc()) ico.href = headSrc();
}
export function drawRail() {
  const el = $("#rail"),
    show = !S.pool && !S.page && innerWidth > 800;
  el.hidden = !show;
  if (!show) return;
  const p = project(),
    k = S.talk ? talk() : undefined,
    live = runs().filter((r) => r.status !== "idle"),
    lead = k ? k.boss : p.boss;
  const us = uses(k ? [k] : p.talks.filter((x) => !x.gone));
  const first = provOf(lead),
    order = [...here(), ...members()],
    rank = (id: string) => order.indexOf(id) + 1 || 99;
  let provs = [...new Set(us.map((u) => u.prov))].sort(
    (x, y) => Number(y === first) - Number(x === first) || rank(x) - rank(y),
  );
  if (!provs.length && p.id) provs = [first];
  const hotProvs = new Set(live.filter((r) => hot(r)).map((r) => provOf(r.id)));
  const waitProvs = new Set(live.filter((r) => r.status === "wait").map((r) => provOf(r.id)));
  if (!k)
    for (const u of us) {
      if (u.busy) hotProvs.add(u.prov);
      if (u.wait) waitProvs.add(u.prov);
    }
  const tip = tr("展开池子");
  const items = provs
    .map((id) => {
      const wait = waitProvs.has(id),
        active = hotProvs.has(id);
      const badge = wait
        ? `<i class="dot live" style="--who:var(--amber)"></i>`
        : active
          ? `<i class="dot live" style="--who:${colorOf(id)}"></i>`
          : "";
      return `<span class="rail-item" title="${esc(ai(id).name)}">${logo(id, 20)}${badge}</span>`;
    })
    .join("");
  put(
    el,
    `<button type="button" class="rail-hit" data-act="pool" aria-label="${esc(tip)}" title="${esc(tip)}">${items}</button>`,
  );
}
/** 池子上面写一句现在跑的是哪段，免得以为是中间正看着的这段；右上角放收起/展开池子按钮。 */
export function drawSky() {
  const t = liveHere() && S.talk && board()!.id !== S.talk ? board() : undefined;
  const tip = S.pool ? tr("收起池子") : tr("展开池子");
  const txt = t ? `<span class="sky-txt">${esc(tr("正在运行：{title}", { title: t.title }))}</span>` : "";
  put(
    $("#sky"),
    `${txt}<button class="ib sky-btn" type="button" data-act="pool" aria-pressed="` +
      `${!S.pool}" aria-label="${esc(tip)}" title="${esc(tip)}">${ic("side")}` +
      `</button>`,
  );
  drawRail();
}

// 分隔线独立于滚动区。仅在松手时保存，以免每帧写入本地存储。
const root = document.documentElement;
const handle = document.createElement("div");
handle.id = "side-handle";
handle.tabIndex = 0;
handle.setAttribute("role", "separator");
handle.setAttribute("aria-orientation", "vertical");
handle.setAttribute("aria-controls", "side");
handle.setAttribute("aria-valuemin", "200");
handle.setAttribute("aria-valuemax", "360");
$("#side").after(handle);
const widthKey = "shoal-side-width";
function sizeSide(width: number) {
  root.classList.toggle("side-sized", !!width);
  if (width) root.style.setProperty("--side-size", Math.round(Math.max(200, Math.min(width, 360))) + "px");
  else root.style.removeProperty("--side-size");
}
function saveSide() {
  try { localStorage.setItem(widthKey, root.style.getPropertyValue("--side-size")); } catch { /* 本次窗口内有效 */ }
}
try { sizeSide(parseInt(localStorage.getItem(widthKey) || "0")); } catch { /* 用默认宽度 */ }
handle.onpointerdown = e => {
  if (e.button !== 0 || !e.isPrimary) return;
  const start = $("#side").offsetWidth;
  handle.setPointerCapture(e.pointerId);
  root.classList.add("side-sizing");
  handle.onpointermove = move => {
    if (move.pointerId === e.pointerId) sizeSide(start + move.clientX - e.clientX);
  };
  handle.onlostpointercapture = () => {
    handle.onpointermove = null;
    root.classList.remove("side-sizing");
    saveSide();
  };
};
handle.ondblclick = () => { sizeSide(0); saveSide(); };
handle.onkeydown = e => {
  if (e.key === "Enter") sizeSide(0);
  else if (e.key === "ArrowLeft" || e.key === "ArrowRight") sizeSide($("#side").offsetWidth + (e.key === "ArrowLeft" ? -8 : 8));
  else return;
  e.preventDefault();
  saveSide();
};

const edge = document.createElement("div");
edge.id = "side-edge";
edge.setAttribute("aria-hidden", "true");
handle.after(edge);
let delay = 0;
function pastSidebar(e: PointerEvent) {
  if (e.clientX > $("#side").offsetWidth + 12 && !document.querySelector("#pop.open,#side .rename")) dismissPeek();
}
function dismissPeek() {
  removeEventListener("pointermove", pastSidebar);
  clearTimeout(delay);
  if (!root.classList.contains("side-peek")) return;
  root.classList.remove("side-peek");
  syncChrome();
}
edge.onpointerenter = () => {
  clearTimeout(delay);
  delay = window.setTimeout(() => {
    if (!S.side && innerWidth > 800 && !document.querySelector("dialog[open],#pop.open,#find:not([hidden])")) {
      root.classList.add("side-peek");
      addEventListener("pointermove", pastSidebar);
      syncChrome();
    }
  }, 150);
};
edge.onpointerleave = () => { clearTimeout(delay); };
$("#side").addEventListener("pointerleave", e => {
  if (e.clientX <= 12) return;
  if (root.classList.contains("side-peek") && !document.querySelector("#pop.open,#side .rename")) dismissPeek();
});
addEventListener("blur", dismissPeek);
addEventListener("pointerdown", e => {
  if (root.classList.contains("side-peek") && !(e.target as Element).closest("#side,#pop")) dismissPeek();
}, true);
