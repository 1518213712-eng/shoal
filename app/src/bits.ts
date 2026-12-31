// 各处都用的小零件：图标、标志、状态记号。
import { t } from "../../shared/i18n";
import { ai, baseOf, vendorLook, type State } from "./data";
import { callName } from "./trace";
import { colorOf } from "./water";
import { esc } from "./md";
import { still } from "./pop";
export { esc };
export const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!;
export const $$ = <T extends HTMLElement>(q: string) => [...document.querySelectorAll<T>(q)];
export const logo = (id: string, n = 18) => `<img class="logo" data-ai="${baseOf(id)}" src="${esc(ai(id).icon)}" width="${n}" height="${n}" alt="">`;
const P: Record<string, string> = {
  edit: "M3 10l8-8 3 3-8 8-4 1zM9 4l3 3", terminal: "M2 3h12v10H2zM4 6l2 2-2 2M8 10h3", web: "M2 8a6 6 0 1 0 12 0 6 6 0 1 0-12 0M2 8h12M8 2q-5 6 0 12 5-6 0-12",
  archive: "M2 3h12v3H2zM3 6v7h10V6M6 9h4",
  book: "M4.500 2.500h7a1 1 0 0 1 1 1v10H5a1.500 1.500 0 0 1-1.500-1.500v-8a1 1 0 0 1 1-1ZM3.500 12A1.500 1.500 0 0 1 5 10.500h7.500M6.500 5.500h3",
  user: "M11 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M2.5 14a5.5 4.5 0 0 1 11 0",
  phone: "M5 1.500h6a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1ZM7.200 12.200h1.600", split: "M3 8h3M6 8c3 0 2-4.500 5-4.500h2M6 8c3 0 2 4.500 5 4.500h2M6 8h7", bend: "M4 3v5a2 2 0 0 0 2 2h6M9.500 7.500 12 10l-2.500 2.500",
  plus: "M8 3v10M3 8h10", down: "M4 6.5 8 10.5 12 6.5", right: "M6.5 4 10.5 8 6.5 12", left: "M9.5 4 5.5 8 9.5 12", up: "M8 13V3.500M4 7.500 8 3.500l4 4", search: "M7 11.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9ZM10.500 10.500 14 14",
  more: "M3.500 8h.01M8 8h.01M12.500 8h.01", close: "M4.500 4.500l7 7M11.500 4.500l-7 7", check: "M3.500 8.500 6.500 11.500 12.500 4.500", file: "M4 2.500h5L12.500 6v7.500H4zM9 2.500V6h3.500", folder: "M2.500 4.500h4l1.500 1.500h5.500v7h-11z", sun: "M8 5.200a2.800 2.800 0 1 0 0 5.600 2.800 2.800 0 0 0 0-5.600ZM8 1.500v1.300M8 13.200v1.300M1.500 8h1.300M13.200 8h1.300M3.400 3.400l.9.9M11.700 11.700l.9.9M12.600 3.400l-.9.9M4.300 11.700l-.9.9", moon: "M13 9.600A5.500 5.500 0 0 1 6.400 3 5.500 5.500 0 1 0 13 9.600Z", gear: "M3 5h6M12 5h1M3 11h1M7 11h6M10.500 3.500v3M5.500 9.500v3", bars: "M3.500 12.500V9M8 12.500V3.500M12.500 12.500V6.500", side: "M2.500 3.500h11v9h-11zM9.500 3.500v9", sideL: "M2.500 3.500h11v9h-11zM6.500 3.500v9",
  refresh: "M13 8a5 5 0 1 1-1.500-3.500M13 2.500v3h-3",
  swap: "M3 6h9M9.500 3.500 12 6 9.500 8.500M13 10.500H4M6.500 8 4 10.500 6.500 13",
  tray: "M2.500 9.500 4.300 3.500h7.400l1.800 6v3.500h-11zM2.500 9.500h3.200l1 1.700h2.600l1-1.700h3.200",
  display: "M2 3h12v8H2zM8 11v2.500M5.500 13.500h5",
  trash: "M3 4.500h10M6 4.500V2.800h4v1.700M4.200 4.500l.6 9h6.400l.6-9",
  copy: "M5.500 7q0-1.500 1.500-1.500h5q1.500 0 1.500 1.500v5q0 1.500-1.500 1.500H7q-1.500 0-1.500-1.500zM10 3.500V3q0-1-1-1H3Q2 2 2 3v6q0 1 1 1h.500",
  lock: "M3.500 7h9v6.500h-9zM5.500 7V5a2.500 2.500 0 0 1 5 0v2",
  plug: "M3 6h10v2.5a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4zM5.5 2.5V6M10.5 2.5V6M8 12.5V15",
  skills: "M2.5 2.5h4.5v4.5h-4.5zM9 2.5h4.5v4.5h-4.5zM2.5 9h4.5v4.5h-4.5zM9 9h4.5v4.5h-4.5z",
};
export const ic = (k: string) => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="${P[k]}"/></svg>`;
export const sideBtn = (open: boolean) => { const tip = open ? t("收起侧栏") : t("展开侧栏"); return `<button class="ib side-btn" type="button" data-act="sidecol" aria-pressed="${open}" aria-label="${esc(tip)}" title="${esc(tip)} ⌃⌘S">${ic("sideL")}</button>`; };
/** 整页页头里的那一行：侧栏按钮、标题、（页面自己的东西）、完成。位置全由 style.css 里的 .pg-head 定，各页别再自己摆。 */
export const pageHeadRow = (open: boolean, title: string, extra = "") => `${sideBtn(open)}<h1 class="pg-t">${esc(title)}</h1>${extra ? `<div class="pg-x">${extra}</div>` : ""}<button type="button" class="btn pg-done" data-act="page" data-id="">${esc(t("完成"))}</button>`;
/** 整页页头：标题行加下面一行小字。分工表的页头在 index.html 里，靠同一份 CSS 摆在同一处。 */
export const pageHead = (open: boolean, title: string, sub = "", extra = "") => `<header class="pg-head">${pageHeadRow(open, title, extra)}${sub ? `<p class="pg-sub">${esc(sub)}</p>` : ""}</header>`;
export const finMark = `<svg class="finmark" viewBox="0 0 12 10" aria-hidden="true"><path d="M1.500 9C3 7.500 3 4 1 1c5 0 8.500 3.500 10 8z"/></svg>`;
export const dot = (id: string, live = false) => `<i class="dot${live ? " live" : ""}" style="--who:${colorOf(id)}" title="${esc(callName(id))}"></i>`;
export const brk = () => `<em class="brk" title="${t("已中断")}"></em>`;
export const mark = (s: State) => ({ wait: `<em class="wait">${finMark}${t("待确认")}</em>`, work: `<em class="work" title="${t("正在做")}"></em>`, done: "" })[s];
export const spin = (id: string) => `<span class="spin" style="--who:${colorOf(id)}"></span>`;
export const sw = (on: boolean) => `<i class="sw${on ? " on" : ""}"></i>`;
export const seg = (l: [string, boolean, string][]) => `<div class="seg" role="radiogroup" style="--n:${l.length}"><i class="th" style="--k:${l.findIndex((x) => x[1])}"></i>${l.map(([s, on, more]) => `<button type="button" role="radio" aria-checked="${on}" ${more}>${s}</button>`).join("")}</div>`;
/** 名字、命令原样接在动词后面：中文接中文不空格，接英文要空一格。 */
export const pair = ([a, b]: [string, string]) => `${esc(a)}${/^[一-鿿]/.test(b) && /[一-鿿]$/.test(a) ? "" : " "}${esc(b)}`;

/** 一串带名字的块，只动变了的那几个：正选着的字不会丢，长对话里来一个字也不用全部重画。 */
export interface Piece { k: string; h: string }
// 图标可能是很长的内联图片。对话的每一行只缓存厂商名，挂到 DOM 时再填同一份地址。
export const pieceLogo = (id: string, n = 18) =>
  `<img class="logo" data-ai="${baseOf(id)}" width="${n}" height="${n}" alt="">`;
function parsePiece(html: string) {
  const x = document.createElement("template");
  x.innerHTML = html;
  if (html.includes('class="logo"')) {
    for (const img of x.content.querySelectorAll<HTMLImageElement>("img.logo[data-ai]:not([src])")) {
      img.src = vendorLook(img.dataset.ai!).icon;
    }
  }
  return x.content.firstElementChild as HTMLElement | null;
}
const had = new WeakMap<Element, string>();
/** 正往外写的回复只换变了的段落：前面几段里选着的字不会每来一个字就丢一次。 */
// Range 高亮不拆开正在选择的文字，也不会在复制代码时带上光标。
let pauseTimer = 0, tint = 0;
function shine(el: HTMLElement, before: string) {
  el.classList.remove("paused");
  clearTimeout(pauseTimer);
  pauseTimer = window.setTimeout(()=>{ if(el.isConnected) el.classList.add("paused"); },600);
  if (matchMedia("(prefers-reduced-motion:reduce)").matches) return;
  const text = el.textContent ?? "";
  if (!text.startsWith(before) || before.length === text.length) return;
  const tree = document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
  let n:Node|null, skip=before.length;
  while ((n=tree.nextNode())) {
    const size=n.textContent!.length;
    if (skip>=size) { skip-=size; continue; }
    const range=document.createRange();
    range.setStart(n,skip);
    range.setEnd(el,el.childNodes.length);
    CSS.highlights.set("just-in",new Highlight(range));
    clearTimeout(tint);
    tint=window.setTimeout(()=>CSS.highlights.delete("just-in"),176);
    break;
  }
}
function grown(e: HTMLElement, next: HTMLElement) {
  const before = e.textContent ?? "";
  const now = [...e.childNodes], want = [...next.childNodes];
  want.forEach((x, i) => { const old = now[i]; if (!old) e.append(x); else if (!old.isEqualNode(x)) {
    const scroller = (node: Node) => node instanceof HTMLElement &&
      (node.matches(".tbl") ? node : node.querySelector("pre"));
    const previous = scroller(old), left = previous && previous.scrollLeft, top = previous && previous.scrollTop;
    old.replaceWith(x);
    if (left || top) {
      const target = scroller(x);
      if (target) { target.scrollLeft = left || 0; target.scrollTop = top || 0; }
    }
  } });
  for (const x of now.slice(want.length)) x.remove();
  e.classList.toggle("streaming", next.matches(".streaming"));
  e.classList.toggle("lat", next.matches(".lat"));
  if (!next.matches(".streaming")) e.classList.remove("paused");
  if (next.matches(".streaming")) shine(e,before);
}
export function patch(box: HTMLElement, list: Piece[], fresh: boolean) {
  if (fresh) {
    // 首次挂载没有可复用的节点，整页只写一次，仍按消息独立解析。
    const rows = document.createDocumentFragment();
    for (const { k, h } of list) {
      const row = parsePiece(h);
      if (!row) continue;
      row.dataset.k = k;
      row.classList.add("kept");
      had.set(row, h);
      rows.append(row);
    }
    box.replaceChildren(rows);
    return;
  }
  const old = new Map<string, HTMLElement>(); for (const e of [...box.children] as HTMLElement[]) e.dataset.k ? old.set(e.dataset.k, e) : e.remove();
  // 先移除退窗的行，否则 insertBefore 会把整段仍在原位的选区搬空。
  if (old.size) {
    const wanted = new Set(list.map(x => x.k));
    for (const [key, row] of old) if (!wanted.has(key)) row.remove();
  }
  let at = box.firstElementChild;
  for (const { k, h } of list) {
    let e = old.get(k);
    // 秒表和逐字推送都很频繁，保留正在播放的动效。
    if (e && had.get(e) !== h && e.matches(".runline,.stepflow,.say.streaming")) {
      const next = parsePiece(h)!;
      if (e.matches(".runline") && next.matches(".runline") && e.firstElementChild?.isEqualNode(next.firstElementChild)) {
        for (const tag of ["span", "time"]) e.querySelector(tag)!.textContent = next.querySelector(tag)!.textContent;
        had.set(e, h);
      } else if (e.matches(".say") && next.matches(".say")) {
        grown(e, next); had.set(e, h);
      } else if (e.matches(".stepflow") && next.matches(".stepflow")) {
        const rows = new Set([...e.querySelectorAll("li")].map((li) => li.dataset.step));
        for (const li of next.querySelectorAll("li")) {
          if (!rows.has(li.dataset.step) && !li.nextElementSibling) li.classList.add("stepin");
        }
        const button = e.querySelector(":scope > button"), toggle = next.querySelector(":scope > button");
        if (button && toggle) {
          button.innerHTML = toggle.innerHTML; button.setAttribute("aria-expanded", toggle.getAttribute("aria-expanded")!);
          e.querySelector("ol")!.replaceWith(next.querySelector("ol")!);
        } else e.replaceChildren(...next.childNodes);
        had.set(e, h);
      }
    }
    if (!e || had.get(e) !== h) {
      const now = parsePiece(h); if (!now) { e?.remove(); if (e === at) at = box.firstElementChild; continue; }
      if (now.matches(".streaming")) shine(now,"");
      if (!e && now.matches(".stepflow")) now.querySelector("li:last-child")?.classList.add("stepin");
      now.dataset.k = k; had.set(now, h); if (e) now.classList.add("kept");
      if (e) {
        const held = e.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
        if (at === e) at = now;
        e.replaceWith(now);
        if (held) {
          const { act, id } = held.dataset;
          const replacement = held.id ? document.getElementById(held.id) :
            act && id ? now.querySelector<HTMLElement>(`[data-act="${CSS.escape(act)}"][data-id="${CSS.escape(id)}"]`) : null;
          replacement?.focus({preventScroll:true});
        }
      }
      e = now;
    }
    if (e === at) at = at.nextElementSibling; else box.insertBefore(e, at);
  }
}

/** 整页重写一遍，但手里的东西不丢：滚到哪儿、填了一半的字、键盘停在哪一格。没变就不动。 */
export function rewrite(host: HTMLElement, html: string): boolean {
  if (host.dataset.h === html) return false;
  const top = host.querySelector(".sheet")?.scrollTop ?? 0, a = document.activeElement as HTMLElement | null, on = a && host.contains(a) ? (a.id ? `#${CSS.escape(a.id)}` : still(a)) : "";
  const was = [...host.querySelectorAll<HTMLInputElement>("input[id]:not([type=range]), textarea[id]")].map((e) => [e.id, e.value] as const), pos = a instanceof HTMLInputElement && a.type === "text" ? [a.selectionStart, a.selectionEnd] : null;
  host.innerHTML = html; host.dataset.h = html;
  for (const [id, v] of was) { const e = host.querySelector<HTMLInputElement>(`#${id}`); if (e) e.value = v; }
  const s = host.querySelector(".sheet"); if (s) s.scrollTop = top;
  if (on) { const e = host.querySelector<HTMLInputElement>(on); e?.focus({ preventScroll: true }); if (pos && e?.type === "text") e.setSelectionRange(pos[0]!, pos[1]!); }
  return true;
}
const folds = new Map<string, boolean>();
/** 折叠。开没开记在这里，整页重画也不会合上；没点过的按 open。点它的动作在 parts/events。 */
export const fold = (id: string, title: string, body: string, open = false, cls = "") => {
  const on = folds.get(id) ?? open;
  return `<div class="fd${on ? " on" : ""}${cls ? ` ${cls}` : ""}"><button type="button" class="fd-h" id="fold-${id}" data-fold="${id}" aria-expanded="${on}" aria-controls="fold-${id}-in">${ic("down")}<span>${title}</span></button><div class="fd-b" id="fold-${id}-in"${on ? "" : " inert"}><div>${body}</div></div></div>`;
};
export function flip(id: string, on?: boolean) {
  const b = document.getElementById(`fold-${id}`), box = b?.parentElement;
  if (!b || !box) return;
  const next = on ?? !box.classList.contains("on");
  const body = box.querySelector<HTMLElement>(".fd-b")!;
  if (!next && body.contains(document.activeElement)) b.focus({ preventScroll: true });
  folds.set(id, next);
  box.classList.toggle("on", next);
  b.setAttribute("aria-expanded", String(next));
  body.inert = !next;
}
/** 开关。 */
export const toggle = (on: boolean, label: string, data: string, aria = "") => `<button type="button" class="call" role="switch" aria-checked="${on}"${aria ? ` aria-label="${esc(aria)}"` : ""} ${data}>${label}${sw(on)}</button>`;
