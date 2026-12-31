import { missingResult } from "../flow/metrics";
import { switchMac } from "../connect";
import { trayEntry } from "../tray";
import { lang, t as tr } from "../../../product/i18n";
import { esc, ic, $, finMark, mark, logo, brk, $$ } from "../bits";
import { project, EFFORT, S, stateOf, board, runs, talk } from "../state";
import {
  type Project,
  nameOfModel,
  workerLevels,
  type Talk,
  whoName,
  holdText,
  whyText,
  baseOf,
  ai,
  cutOf,
  moment,
  family,
  load,
  kb,
  PROJECTS,
  here,
  left,
  percent, resetOf,
  provOf,
  useKey,
} from "../data";
import { type Effort, unread } from "../../../product/contract";
import { subWait, subWaitText, tally } from "../thread";
import { colorOf } from "../water";
import { drafts } from "./draft";
import { patchSide } from "./patch-side";
import { composingNew } from "./new-view";
import { person } from "../person";
import { A } from "../live";
import { see } from "./pages";
import { syncChrome } from "./chrome";

// 左边上半列项目，下半按主对话分组，没点开时追问也算在同一行。
// 只展开正在看的那一段，按派活列出，复用同一个子对话的几件活也能分别定位。
const rowButton = (id: string, project: boolean) => {
  if (!project) return `<button class="ib quickarc row-menu" type="button" data-pop="row" data-id="${esc(id)}" aria-haspopup="menu" aria-label="${tr("对话操作")}">${ic("more")}</button>`;
  const label = tr("归档项目");
  return (
    `<button class="ib quickarc" type="button" data-act="archiveProject"` +
    ` data-id="${esc(id)}" title="${label}" aria-label="${label}">${ic("archive")}` +
    `</button>`
  );
};
export function drawSide() {
  if ($("#side .rename")) return;
  const p = project(),
    hidden = (x: Project) => x.talks.filter((t) => t.gone === "archived").length;
  const questions = new Set(A.asks.filter(a => a.kind === "choice").map(a => a.talk));
  const approvals = new Set(A.asks.filter(a => a.kind !== "choice").map(a => a.talk));
  const written = new Set<string>();
  for (const [key, d] of drafts) {
    if (d.text.trim() || d.files.length) written.add(key.split("/").slice(0, 2).join("/"));
  }
  const fresh = `<em class="unread" title="${tr("未读")}"></em>`;
  const config = (name: string, who: string, model: string, effort: Effort) => {
    const text = esc(
      [name, nameOfModel(who, model), workerLevels(who, model).length > 1 ? EFFORT(effort) : ""].filter(Boolean).join(" · "),
    );
    return `<small title="${text}">${text}</small>`;
  };
  const kids = (t: Talk) => {
    if (!t.subs.length) return "";
    const jobs = [...t.subs].sort((a, b) => a.job.from - b.job.from),
      all = S.open.has("jobs:" + t.id),
      many = jobs.length > 4;
    // 多了就并成一排格子，一格一件；还没做完的和正看着的照样整行列出来，别的对话才不会被顶到看不见
    const cells = !many
      ? ""
      : `<li class="fleet"><div class="cells">${jobs
          .slice(-80)
          .map((u) => {
            const st = missingResult(u.job) ? "missing" : subWait(u) ? "wait" : u.cut ? "cut" : u.job.hold ? "held" : u.state;
            return (
              `<button type="button" class="cell ${st}${S.sub === u.id ? " on" : ""}" data-act="sub"` +
              ` data-id="${u.id}" data-job="${esc(u.job.id)}" data-t="${t.id}" style="--who:${colorOf(u.who)}" aria-label="` +
              `${st === "missing" ? tr("未收到结果") + " · " : ""}${esc(`${u.title} · ${whoName(u.who)}`)}"></button>`
            );
          })
          .join("")}` +
        `</div><p><span>${esc(tally(jobs))}</span><button type="button" data-act="jobs"` +
        ` data-id="${t.id}" aria-expanded="${all}" aria-label="${all ? tr("收起") : tr("显示全部 {n} 项", { n: jobs.length })}` +
        `" title="${all ? tr("收起") : tr("显示全部 {n} 项", { n: jobs.length })}">${ic("down")}` +
        `</button></p></li>`;
    const rows = (!many || all ? jobs : jobs.filter((u) => u.state !== "done" || u.id === S.sub).slice(-6))
      .map((u) => {
        const status = subWait(u)
          ? `<em class="wait" title="${subWaitText(u)}">${finMark}</em>`
          : u.job.hold
            ? `<em class="held" title="${esc(holdText(u.job.hold.until))}">${tr("等额度")}</em>`
            : u.state === "work"
              ? mark("work")
              : u.cut
                ? `<em class="brk" title="${esc(whyText(u.cut))}"></em>`
                : "";
        return (
          `<li><button type="button" class="kid${S.sub === u.id ? " on" : ""}" data-act="sub"` +
          ` data-id="${u.id}" data-job="${esc(u.job.id)}" data-t="${t.id}" title="${esc(u.title)}${missingResult(u.job) ? " · " + tr("未收到结果") : ""}">${logo(u.who, 14)}` +
          `<span>${esc(u.title)}</span>${status}${config(whoName(u.who), u.job.who, u.model, u.effort)}` +
          `</button></li>`
        );
      })
      .join("");
    return `<ol>${cells}${rows}</ol>`;
  };
  const trow = (t: Talk, follow: boolean, group: Talk[] = [t]) => {
    const open = S.talk === t.id,
      st = group.some((x) => stateOf(x) === "wait") ? "wait" : group.some((x) => stateOf(x) === "work") ? "work" : "done";
    const icons = [...new Set(group.flatMap((x) => x.subs.map((u) => baseOf(u.who))))];
    const missing = group.reduce((n, x) => n + x.subs.filter(u => missingResult(u.job)).length, 0);
    const badgeNames = [icons.map((id) => ai(id).name).join("、"), missing && tr("{n} 未收到结果", { n: missing })].filter(Boolean).join(" · ");
    const badges = icons.length
      ? `<u class="talk-badges" title="${esc(badgeNames)}">${icons
          .slice(0, 6)
          .map((id) => `<i style="--who:${colorOf(id)}"></i>`)
          .join("")}</u>`
      : "";
    const pencil = written.has(p.id + "/" + t.id) ? `<span class="draft" role="img" aria-label="${tr("未发送的草稿")}">${ic("edit")}</span>` : "";
    const waiting = !questions.has(t.id) ? tr("等你确认") : approvals.has(t.id) ? tr("等你处理") : tr("等你回答");
    const status = st === "wait" ? `<span class="waiting" role="img" aria-label="${waiting}"></span>` : st === "work" && t.raw.quotaWait
      ? `<em class="held" title="${esc(holdText(t.raw.quotaWait.until))}">${tr("等额度")}</em>`
      : st === "done" && cutOf(t) ? brk() : mark(st),
      unseen = group.some((x) => unread(x.raw) && !cutOf(x));
    const expanded = S.open.has("branch:" + t.id);
    const detail = [ai(t.boss).name, nameOfModel(t.boss, t.model), EFFORT(t.effort), moment(t.raw.touched)].join(" · ");
    const info = open && !S.sub
      ? `<small>${esc(ai(t.boss).name)} · ${t.mode === "solo" ? tr("单独") : tr("总控")} · ${moment(t.raw.touched)}</small>`
      : "";
    const branch = t.subs.length
      ? `<button class="branch" type="button" data-act="branch" data-id="${t.id}" aria-expanded="${expanded}" title="${esc(badgeNames)}" aria-label="${tr("子任务")}">${badges}${ic(expanded ? "down" : "right")}</button>`
      : "";
    // 追问这一行要说清它是什么：不标的话，看着就是主对话底下凭空多出来的一行
    const up = follow ? p.talks.find((x) => x.id === t.from?.id) : undefined,
      tag = follow
        ? `<em class="tag" title="${esc(up ? tr("从「{title}」延伸的追问，承接其结论", { title: up.title }) : tr("追问"))}">${tr("追问")}</em>`
        : "";
    const rowTitle = [t.title, pencil && tr("未发送的草稿"), st === "wait" && waiting, detail, badgeNames].filter(Boolean).join(" · ");
    return (
      `<li data-row="${t.id}"${follow ? ' class="bend"' : ""}><button type="button" class="talk${open && !S.sub ? " on" : ""}"` +
      ` data-act="talk" data-id="${t.id}" data-tip="${esc(rowTitle)}" aria-current="${open && !S.sub}">${logo(t.boss, 14)}` +
      `${tag}<span class="talk-title">${esc(t.title)}` +
      `</span>${pencil || status || unseen ? `<span class="talk-status">${pencil}${st === "wait" ? status : ""}${unseen ? fresh : ""}${st !== "wait" ? status : ""}</span>` : ""}` +
      `${info}</button>${branch}${rowButton(t.id, false)}${expanded ? kids(t) : ""}` +
      `</li>`
    );
  };
  const tree = (x: Project) => {
    const f = family(x),
      all = S.open.has("old:" + x.id),
      a = load(x);
    let older = 0;
    const live = (l: typeof f, limit: number) => {
      // 追问跟着主对话；上一级归档后，留下的追问自己算一组。
      const groups: { rows: Talk[]; at: number; keep: boolean }[] = [],
        byId = new Map<string, (typeof groups)[number]>();
      for (const { t } of l) {
        if (t.gone) continue;
        let g = t.from && byId.get(t.from.id);
        if (!g) {
          g = { rows: [], at: t.touched, keep: false };
          groups.push(g);
        }
        g.rows.push(t);
        byId.set(t.id, g);
        g.at = Math.max(g.at, t.touched);
        if (t.state !== "done" || unread(t.raw) || t.id === S.talk) g.keep = true;
      }
      const html = groups
        .sort((a, b) => b.at - a.at)
        .map((g, i) => {
          if (i >= limit && !g.keep) {
            older += g.rows.length;
            if (!all) return "";
          }
          if (g.rows.length === 1) return trow(g.rows[0]!, false, g.rows);
          return g.rows.map((t, j) => trow(t, j > 0)).join("");
        })
        .join("");
      return { html, n: groups.length };
    };
    const main = live(f, 10),
      n = main.n;
    const held = x.memo.length ? kb(a.notes, a.files) || tr("均未启用") : tr("空");
    // 英文「Shared memory」长，后面只放得下件数，几条几个文件放上去看
    const short = lang() === "en" && a.notes + a.files ? a.notes + a.files : held;
    return (
      `<h2>${fold("talks", tr("对话"))}<small>${n ? tr("{n} 段", { n }) : ""}</small>` +
      `<button class="ib" type="button" data-act="new" aria-label="${tr("新建主对话")}" title="` +
      `${tr("新建主对话")}">${ic("plus")}</button></h2>
      <div class="scroll"><button type="button" class="chief mem-in${S.page === "memo" ? " on" : ""}` +
      `" data-act="page" data-id="memo">${ic("book")}<span>${tr("共同记忆")}` +
      `</span><small title="${esc(held)}" aria-label="${esc(held)}">${short}` +
      `</small></button>
      <ul class="ts">${composingNew() ? `<li data-row="new"><button type="button" class="talk on" data-act="new">${ic("plus")}${tr("新对话")}</button></li>` : ""}${main.html || `<li class="none">${tr("暂无对话")}</li>`}` +
      `</ul>
      ${
        older
          ? `<button type="button" class="more" data-act="old" data-id="${x.id}" aria-expanded="` +
            `${all}">${all ? tr("仅看最近") : tr("展开更早 {n} 段", { n: older })}</button>`
          : ""
      }
      ${hidden(x) ? `<button type="button" class="more" data-act="project" data-id="${x.id}">${tr("已归档 {n}", { n: hidden(x) })}</button>` : ""}` +
      `</div>`
    );
  };
  const prow = (x: Project) => {
    const st = x.talks.filter((t) => !t.gone).map(stateOf),
      n = st.filter((v) => v === "wait").length,
      on = x.id === p.id;
    // 项目名前面是它的总控：谁在管这个项目，一眼看得到
    const projectStatus = x.lost
      ? `<em class="brk" title="${tr("文件夹路径已失效")}"></em>`
      : n
        ? `<em class="wait">${finMark}${n}</em>`
        : st.includes("work")
          ? mark("work")
          : !on && x.talks.some((t) => unread(t.raw))
            ? fresh
            : "";
    return (
      `<li data-proj="${x.id}" class="${on ? "on" : ""}"><button class="pname" type="button"` +
      ` data-act="project" data-id="${x.id}" aria-current="${on}" title="${esc(`${x.path}\n${tr("总控 {name}", { name: ai(x.boss).name })}`)}` +
      `">${logo(x.boss, 16)}<span class="proj-title" title="${esc(x.name)}">${esc(x.name)}` +
      `</span>${projectStatus ? `<span class="talk-status">${projectStatus}</span>` : ""}` +
      `</button>${x.quiet ? "" : rowButton(x.id, true)}</li>`
    );
  };
  const activity = (x: Project) =>
    x.talks.reduce<number | undefined>((at, t) => (t.gone ? at : Math.max(at ?? t.touched, t.touched)), undefined) ??
    x.raw?.at ??
    0;
  const sorted = PROJECTS.map((x) => ({ x, at: activity(x) }))
    .sort((a, b) => Number(b.x.pinned) - Number(a.x.pinned) || b.at - a.at)
    .map(({ x }) => x);
  const quiet = sorted.filter((x) => x.quiet),
    showQuiet = S.open.has("quiet"),
    keepTop = [$("#side .pscroll")?.scrollTop ?? 0, $("#side .scroll")?.scrollTop ?? 0];
  // 左下角只摆前六家的余量条，两行排满；谁用尽了、几点恢复，点进额度页看
  const known = here()
    .filter((id) => left(id) !== null)
    .slice(0, 6);
  const html =
    `<header><h1 aria-label="${tr("群游")}">${person(26)}</h1><button class="ib" type="button"` +
    ` data-act="theme" aria-label="${S.night ? tr("切换为浅色") : tr("切换为深色")}" title="` +
    `${S.night ? tr("切换为浅色") : tr("切换为深色")}">${ic(S.night ? "sun" : "moon")}` +
    `</button><button class="ib" type="button" data-act="find" aria-label="${tr("搜索项目与对话")}"` +
    ` title="⌘K">${ic("search")}</button></header>${switchMac()}
    ${
      A.asks.length
        ? `<button type="button" class="pending" data-act="pending"><em class="wait">` +
          `${finMark}</em><span>${questions.size ? tr("{n} 项等你处理", { n: A.asks.length }) : tr("{n} 项等你确认", { n: A.asks.length })}</span>` +
          `</button>`
        : ""
    }
    <section class="zone projs"><h2>${fold("projs", tr("项目"))}${
      quiet.length
        ? `<button class="archive-toggle" type="button" data-act="quiet" aria-expanded="` +
          `${showQuiet}">${showQuiet ? tr("收起已归档项目") : tr("已归档项目（{n}）", { n: quiet.length })}` +
          `</button>`
        : ""
    }` +
    `<button class="ib" type="button" data-panel="newp" aria-haspopup="dialog" aria-label="` +
    `${tr("新建项目")}">${ic("plus")}</button></h2>
    <div class="pscroll"><ul class="ps">${
      sorted
        .filter((x) => !x.quiet)
        .map(prow)
        .join("") || (quiet.length ? "" : `<li class="none">${tr("暂无项目。点击右上角加号选择文件夹")}</li>`)
    }` +
    `${showQuiet ? quiet.map(prow).join("") : ""}</ul>
    </div></section>
    ${p.id ? `<section class="zone talks" aria-label="${esc(tr("对话"))}">${tree(p)}</section>` : `<span class="grow"></span>`}
    <footer>${trayEntry()}<button type="button" class="fuel${S.page === "quota" ? " on" : ""}"` +
    ` data-act="page" data-id="quota"><b>${tr("额度")}</b>${known
      .map(
        (id) =>
          `<i data-quota="${esc(id)}" data-label="${esc(tr("{name} 剩 {n}%", { name: ai(id).name, n: percent(left(id)!) }))}" data-reset="${esc(resetOf(id))}">` +
          `${logo(id, 13)}${left(id)! < 20 ? `<strong>${percent(left(id)!)}%</strong>` : `<s style="--who:${colorOf(id)};--p:${left(id)}%"></s>`}</i>`,
      )
      .join("")}` +
    `</button>
      <div class="utilities">${(
        [
          ["table", tr("分工表"), "split"],
          ["skills", tr("技能"), "skills"],
          ["pair", tr("连接"), "phone"],
          ["settings", tr("设置"), "gear"],
        ] as const
      )
        .map(
          ([page, name, image]) =>
            `<button type="button" class="pk${S.page === page ? " on" : ""}${page === "pair" && (A.remote.stage === "live" || A.remote.codes) ? " lit" : ""}` +
            `" data-act="page" data-id="${page}" aria-pressed="${S.page === page}" title="` +
            `${esc(name)}">${ic(image)}<span>${esc(name)}</span></button>`,
        )
        .join("")}` +
    `</div></footer>`;
  const box = $("#side .in");
  if (box.dataset.h !== html) {
    patchSide(box, html);
    box.dataset.h = html;
    for (const [i, q] of ["#side .pscroll", "#side .scroll"].entries()) {
      const e = document.querySelector(q);
      if (e) e.scrollTop = keepTop[i]!;
    }
    slide();
  }
}
/**
 * 点池子里的鲨鱼或一行：在跑的去看它手上这件；没在跑的（做完了、收起来停在标题里的）去看它在这段里最近做的那一件，
 * 总控那一家就回主对话。原来只认在跑的，对话一做完，点哪条都没反应。
 */
export function openShark(id: string) {
  const b = board(),
    r = id.startsWith("u:") ? undefined : runs().find((x) => x.id === id);
  if (b && r) return see(b.id, r.sub ?? null);
  const k = S.talk ? talk() : undefined,
    list = k ? [k] : [...project().talks].filter((x) => !x.gone).sort((x, y) => y.at - x.at);
  const prov = provOf(id.split(/[|#^]/)[0]!),
    fits = id.startsWith("u:")
      ? (who: string, model: string, effort: Effort) => useKey(who, model, effort) === id.slice(2)
      : (who: string) => provOf(who) === prov;
  for (const t of list) {
    const u = t.subs.findLast((x) => fits(x.job.who, x.model, x.effort));
    if (u) return see(t.id, u.id);
    if (fits(t.boss, t.model, t.effort)) return see(t.id, null);
  }
}
// 指到、或者用键盘走到哪一格，底下那行就换成那件活的名字；离开再换回「几件交回、几件在做」
let rest: { line: HTMLElement; text: string } | null = null;
for (const k of ["pointerover", "pointerleave", "focusin", "focusout"])
  $("#side").addEventListener(k, (e) => {
    const cell = k === "pointerleave" || k === "focusout" ? null : (e.target as HTMLElement).closest<HTMLElement>(".cell"),
      line = cell?.closest(".fleet")?.querySelector<HTMLElement>("p > span");
    if (rest && rest.line !== line) {
      rest.line.textContent = rest.text;
      rest.line.classList.remove("read");
      rest = null;
    }
    if (!cell || !line) return;
    rest ??= { line, text: line.textContent! };
    line.textContent = cell.getAttribute("aria-label");
    line.classList.add("read");
  });
/** 选中的那一条是一块会滑动的玻璃，不是每行各画一个底。 */
function slide() {
  const g = $("#side .glide"),
    on =
      S.page === "memo"
        ? document.querySelector<HTMLElement>("#side .mem-in")
        : S.page
          ? null
          : (document.querySelector<HTMLElement>("#side .kid.on") ??
            document.querySelector<HTMLElement>("#side .talk.on") ??
            document.querySelector<HTMLElement>("#side .ps .on > .pname")),
    o = $("#side").getBoundingClientRect(),
    v = (on?.closest(".scroll, .pscroll") ?? $("#side")).getBoundingClientRect();
  if (!on || !on.getClientRects().length) {
    if (g.style.opacity !== "0") g.style.opacity = "0";
    return;
  }
  const b = on.getBoundingClientRect();
  const geometry =
    `opacity:${b.top < v.top - 4 || b.bottom > v.bottom + 4 ? 0 : 1};top:${Math.round(b.top - o.top - $("#side").clientTop)}px;left:` +
    `${Math.round(b.left - o.left - $("#side").clientLeft)}px;width:${Math.round(b.width)}px;height:${Math.round(b.height)}px`;
  if (geometry !== g.dataset.bounds || (g.style.opacity === "0" && geometry.startsWith("opacity:1"))) {
    g.dataset.bounds = geometry;
    g.style.cssText = geometry;
  }
}
let sideDrawerOpener: HTMLElement | null = null;
export const sideFocusables = () =>
  $$(
    "#side button:not([disabled]), #side [href], #side input, #side textarea, #side select, #side [tabindex]:not([tabindex='-1'])",
  ).filter((el) => !el.hidden && el.getClientRects().length) as HTMLElement[];
export function closeSideDrawer(returnFocus = true) {
  if (!document.body.classList.contains("sided")) return;
  document.body.classList.remove("sided");
  syncChrome();
  if (returnFocus) {
    const opener = sideDrawerOpener;
    sideDrawerOpener = null;
    opener?.focus({ preventScroll: true });
  }
}
export function openSideDrawer(opener: HTMLElement) {
  sideDrawerOpener = opener;
  document.body.classList.add("sided");
  syncChrome();
  requestAnimationFrame(() => sideFocusables()[0]?.focus({ preventScroll: true }));
}
$("#side .in").addEventListener("scroll", () => slide(), { passive: true, capture: true });

// 展开偏好属于这台电脑。列表本身留在原处，折叠时不丢滚动位置。
const nav = $("#side");
const pref = "shoal-side-";
for (const name of ["talks", "projs"]) {
  try { nav.classList.toggle("fold-" + name, localStorage.getItem(pref + name) === "1"); } catch { /* 本次窗口内有效 */ }
}
function fold(name: string, title: string) {
  const open = !nav.classList.contains("fold-" + name);
  return `<button type="button" class="fold-zone" data-zone="${name}" aria-expanded="${open}">${title}${ic("down")}</button>`;
}
nav.addEventListener("click", e => {
  const button = (e.target as Element).closest<HTMLElement>(".fold-zone");
  const name = button?.dataset.zone;
  if (!name) return;
  const closed = nav.classList.toggle("fold-" + name);
  try { localStorage.setItem(pref + name, closed ? "1" : "0"); } catch { /* 本次窗口内有效 */ }
  drawSide();
});
new ResizeObserver(() => {
  $("#side-handle").setAttribute("aria-valuenow", String(nav.offsetWidth));
  slide();
}).observe(nav);
