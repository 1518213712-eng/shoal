import { t } from "../../shared/i18n";
import { ic } from "./bits";

const host = document.querySelector<HTMLElement>("#rows")!;
let project = "", view = "", folded = new Set<string>();
let top = 0, bottom = 0, offset = 0, limit = 0;
const storageKey = () => `water.fold:${project}`;
export const closed = (id: string) => folded.has(id);

export function selectPool(id: string, talk: string) {
  if (project !== id) {
    project = id;
    try { folded = new Set(JSON.parse(localStorage.getItem(storageKey()) ?? "[]")); }
    catch { folded.clear(); }
    offset = 0;
  }
  if (view !== talk) { view = talk; offset = 0; }
}

export function viewport(start: number, end: number, height: number) {
  top = start; bottom = Math.max(start, end);
  limit = Math.max(0, height - (bottom - top));
  if (end) offset = Math.min(offset, limit);
  return offset;
}

export function clip(g: CanvasRenderingContext2D) {
  if (!bottom) return;
  g.beginPath(); g.rect(0, top, g.canvas.width, bottom - top); g.clip();
}

export function fade(g: CanvasRenderingContext2D, left: number, bg: string) {
  for (const [y, dy] of [[top, offset ? 24 : 0], [bottom, offset < limit ? -24 : 0]]) {
    if (!dy) continue;
    const grad = g.createLinearGradient(0, y, 0, y + dy);
    grad.addColorStop(0, bg); grad.addColorStop(1, bg + "00");
    g.fillStyle = grad; g.fillRect(left, y, g.canvas.width, dy);
  }
}

export const inside = (y: number, margin = 0) => !bottom || (y >= top + margin && y <= bottom - margin);

function move(dy: number, layout: () => void) {
  const next = Math.max(0, Math.min(limit, offset + Math.round(dy)));
  if (next !== offset) { offset = next; layout(); }
}

export function listenScroll(box: HTMLElement, left: () => number, layout: () => void) {
  box.addEventListener("wheel", (e) => {
    if (!limit || e.ctrlKey || !e.deltaY || e.clientX < left()) return;
    e.preventDefault();
    move(e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? bottom - top : 1), layout);
  }, { passive: false });
  host.addEventListener("focusin", (e) => {
    if (!limit || !(e.target instanceof HTMLElement) || !e.target.matches(":focus-visible") || e.target.closest(".idle")) return;
    const r = e.target.getBoundingClientRect();
    if (r.top < top + 24) move(r.top - top - 24, layout);
    else if (r.bottom > bottom - 24) move(r.bottom - bottom + 24, layout);
  });
}

export interface Group { y: number; id: string; name: string; count: number; busy: number }

// drawRows 按键复用节点，顺序不一定和水域相同。保留原来的图标、名称和按钮焦点。
export function decorate(groups: Group[], _width: number, layout: () => void) {
  const byY = new Map(groups.map((g) => [Math.round(g.y), g]));
  for (const el of host.querySelectorAll<HTMLElement>(".zone-h.prov, .row.use, .pool-more")) {
    const y = parseFloat(el.style.top), head = el.classList.contains("prov"), h = head ? 32 : parseFloat(el.style.height);
    el.style.transition = "opacity .12s";
    el.style.clipPath = `inset(${Math.max(0, top - y)}px 0 ${Math.max(0, y + h - bottom)}px 0)`;
    const a = offset ? top - y : -24, b = offset < limit ? bottom - y : h + 24;
    el.style.maskImage = y < top + 24 || y + h > bottom - 24
      ? `linear-gradient(transparent ${a}px, black ${a + 24}px, black ${b - 24}px, transparent ${b}px)` : "";
    if (!head) continue;
    const label = el.querySelector("b"), group = byY.get(Math.round(y));
    if (!label || !group) continue;
    const { id, name, count, busy } = group, shut = closed(id);
    const summary = !shut ? "" : busy ? t("{n} 种 · {busy} 在做", { n: count, busy }) : t("{n} 种", { n: count });
    // 整条标题都能点（透明按钮盖在上面，读屏和键盘也认它）；看得见的只是名字后面一个小箭头，标题不挪位，下面的行和名字对齐
    let btn = el.querySelector<HTMLButtonElement>("button.zfold");
    if (!btn) { btn = document.createElement("button"); btn.type = "button"; btn.className = "zfold"; el.append(btn); }
    btn.onclick = () => {
      if (closed(id)) folded.delete(id); else folded.add(id);
      try { localStorage.setItem(storageKey(), JSON.stringify([...folded])); } catch { /* 仍可在本次使用 */ }
      layout();
    };
    btn.setAttribute("aria-expanded", String(!shut));
    btn.setAttribute("aria-label", [name, summary].filter(Boolean).join(" "));
    btn.title = shut ? t("展开") : t("收起");
    let mark = el.querySelector<HTMLElement>(".zmark");
    if (!mark) { mark = document.createElement("span"); mark.className = "zmark"; mark.setAttribute("aria-hidden", "true"); mark.innerHTML = ic("down"); (el.querySelector(".zboss") ?? label).after(mark); }
    mark.classList.toggle("shut", shut);
    let info = el.querySelector<HTMLElement>(".zinfo");
    if (!info) { info = document.createElement("small"); info.className = "zinfo"; info.setAttribute("aria-hidden", "true"); mark.after(info); }
    info.textContent = summary; info.hidden = !shut;
  }
}

/** 消息由上到下排列，二分找第一条，避免为定位视口逐条触发布局。 */
export function visibleRows(box: Element, view: DOMRect) {
  const rows = box.children, seen: HTMLElement[] = [];
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid]!.getBoundingClientRect().bottom < view.top) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < rows.length; i++) {
    const row = rows[i] as HTMLElement;
    if (row.getBoundingClientRect().top > view.bottom) break;
    seen.push(row);
  }
  return seen;
}
