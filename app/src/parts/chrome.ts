import { S, project, talk, runs, liveHere, board } from "../state";
import { $, sideBtn, $$, esc, logo, ic } from "../bits";
import { t as tr } from "../../../product/i18n";
import { headSrc } from "../person";
import { uses, provOf, here, members, ai } from "../data";
import { hot, colorOf } from "../water";

export const calm = matchMedia("(prefers-reduced-motion: reduce)");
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
  const sideOpen = wide ? S.side : document.body.classList.contains("sided");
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
