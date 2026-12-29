import { createFaceIcon } from "../icons";
import { tokens, ui, icons } from "../gen";
import { calm } from "../theme";
import { buzz, dropLayer, pushLayer } from "../feel";
import type { Lang } from "../text";
export type Word = keyof typeof ui;
export let lang: Lang = "zh";
export function language(value: Lang) { lang = value; }
/** 填数和单复数的写法跟桌面词典一样：{n}、{n:file|files}。 */
export const t = (key: Word, put: Record<string, string | number> = {}) => (lang === "zh" ? key as string : ui[key])
  .replace(/\{(\w+)(?::([^|}]*)\|([^}]*))?\}/g, (all, k: string, one?: string, many?: string) => !(k in put) ? all : put[k] + (one === undefined ? "" : " " + (String(put[k]) === "1" ? one : many)));
export const by = (id: string) => document.getElementById(id)!;
/** busy：正在干活的轻轻起伏。照同一个钟走，整行重画时接着刚才那一下，不从头来。 */
export function face(name: string, busy = false, late = 0) {
  const n = createFaceIcon(name, "ai-icon" + (busy ? " busy" : ""));
  if (busy) n.style.animationDelay = -((Date.now() + late) % 1600) + "ms";
  return n;
}
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", ...children: (Node | string)[]) {
  const node = document.createElement(tag);
  node.className = cls;
  node.append(...children);
  return node;
}
export const row = (...children: (Node | string)[]) => el("div", "line", ...children);
export const small = (text: string) => el("small", "sub", text);
export const group = (word: Word) => el("h3", "section-name", t(word));
export function button(label: string, fn: () => void, cls = "action", ...kids: (Node | string)[]) {
  const b = el("button", cls, ...(kids.length ? kids : [label]));
  b.type = "button";
  b.setAttribute("aria-label", label);
  b.onclick = fn;
  return b;
}
const alias = { mac:"display", back:"left", send:"up", restart:"refresh", steps:"bars" } as const;
export type Glyph = keyof typeof icons | keyof typeof alias;
export function icon(key: Glyph) {
  const i = el("i", "glyph");
  const name = key in alias ? alias[key as keyof typeof alias] : key as keyof typeof icons;
  i.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + icons[name] + '"/></svg>';
  return i;
}
export const fin = () => el("i", "fin-mark");
export const tool = (label: Word, key: Glyph, fn: () => void) => button(t(label), fn, "tool", icon(key));
/** 整块带底的按钮：图标在左，字在右。 */
export const tile = (label: Word, key: Glyph, fn: () => void) => button(t(label), fn, "tile", icon(key), el("span", "", t(label)));
export const option = (label: Word, key: Glyph, fn: () => void) => button(t(label), fn, "choice", icon(key), t(label));
/** 几选一，点了马上算数。 */
export function segments<K extends Word>(names: K[], now: K, pick: (name: K) => void) {
  const rail = el("div", "segments");
  rail.setAttribute("role", "group");
  for (const name of names) {
    const b = button(t(name), () => { if (b.getAttribute("aria-pressed") !== "true") pick(name); }, "pick", el("span", "", t(name)));
    b.setAttribute("aria-pressed", String(name === now));
    rail.append(b);
  }
  return rail;
}
let timer = 0;
export function toast(message: string) {
  const n = by("notice");
  (layer().hidden ? by("app") : layer()).append(n);
  n.textContent = message;
  n.hidden = false;
  clearTimeout(timer);
  timer = window.setTimeout(() => n.hidden = true, 2000);
}
/** 顶上那行小字，还有拖文件时的提示：弹层在最上面一层，要跟着进去才看得见。 */
const floats: HTMLElement[] = [];
export function float(node: HTMLElement) { floats.push(node); lift(); return node; }
function lift() { (layer().hidden ? by("app") : layer()).append(...floats); }
export const layer = () => by("pocket-layer") as HTMLDialogElement;
let opener: HTMLElement | null = null;
/** 小面板贴着谁开。over 是占住它原来的位置，不然开在旁边。 */
interface Spot { box(): DOMRect | undefined; over?: boolean }
let spot: Spot | undefined, held: Spot | undefined;
/** 不给位置的用样式里的左下角：手机上拇指够得着，输入框的按钮也在那儿。宽窗口里左下角离别的按钮太远，要跟着按钮走。 */
function place() {
  const d = layer(), r = d.classList.contains("flyout") && (spot?.over || innerWidth >= 900) ? spot?.box() : undefined, s = d.style;
  s.inset = s.maxHeight = "";
  s.transformOrigin = "bottom left";
  if (!r) return;
  const low = r.top + r.bottom > innerHeight, end = r.left + r.right > innerWidth, wide = d.offsetWidth;
  const x = Math.max(12, Math.min(end ? innerWidth - r.right : r.left, innerWidth - wide - 12)), y = Math.max(8, low ? innerHeight - (spot!.over ? r.bottom : r.top - 6) : spot!.over ? r.top : r.bottom + 6);
  s.inset = `${low ? "auto" : y + "px"} ${end ? x + "px" : "auto"} ${low ? y + "px" : "auto"} ${end ? "auto" : x + "px"}`;
  s.maxHeight = `calc(100% - ${y + 12}px - var(--top))`;
  s.transformOrigin = `${low ? "bottom" : "top"} ${end ? "right" : "left"}`;
}
addEventListener("resize", () => { if (spot && !layer().hidden) place(); });
export function close() {
  const d = layer();
  if (d.hidden)
    return;
  delete document.body.dataset.cover;
  clearSlide();
  d.hidden = true;
  d.close?.();
  spot = undefined;
  place();
  up = undefined;
  dropLayer(leave);
  by("app").append(by("notice"));
  d.replaceChildren();
  lift();
  opener?.focus({ preventScroll: true });
  opener = null;
  document.dispatchEvent(new Event("cover"));
}
/** 里面几层的页一次退一层，「完成」只在第一层。 */
let up: (() => void) | undefined;
function leave() {
  const back = up;
  if (!back) return close();
  // 返回键用掉了一格历史，这一层还开着，补回去
  pushLayer(leave);
  back();
}
export function panel(title: string, back?: () => void, menu = false, at = held) {
  const d = layer(), start = d.hidden;
  document.body.dataset.cover = menu ? "menu" : "page";
  d.className = menu ? "pane flyout" : "page";
  if (start) {
    spot = at;
    opener = document.activeElement as HTMLElement;
    d.hidden = false;
    d.showModal?.();
    pushLayer(leave);
    document.dispatchEvent(new Event("cover"));
  }
  const body = el("div", "panel-content");
  body.dataset.scroll = "";
  const head = el("header", "panel-head", el("h2", "", title), menu ? button(t("关闭"), close, "tool shut") : back ? "" : button(t("完成"), close, "tool done"));
  if (back)
    head.prepend(tool("返回", "back", back));
  up = menu ? undefined : back;
  d.setAttribute("aria-label", title);
  by("app").append(by("notice"));
  d.replaceChildren(head, body);
  lift();
  d.oncancel = e => { e.preventDefault(); if (up) up(); else close(); };
  d.onclick = e => { if (e.target === d && menu && !document.elementFromPoint(e.clientX,e.clientY)?.closest(".panel-content,.panel-head"))
    close(); };
  d.onpointermove = menu ? slide : null;
  d.onpointerdown = menu ? slide : null;
  d.onpointercancel = d.onpointerup = clearSlide;
  // 长按打开的菜单，按下那一下不在它身上
  grip = { y: Infinity, free: false };
  if(menu) requestAnimationFrame(()=>{
    if(body.isConnected) body.classList.toggle("slide-rows",body.scrollHeight<=body.clientHeight);
  });
  d.tabIndex = -1;
  d.focus({ preventScroll: true });
  // 从小面板翻到整页、再翻回来，位置要跟着换
  place();
  if (start)
    d.animate([{ opacity: 0, transform: calm() ? "none" : menu ? "scale(.88)" : "translateY(20px)" }, { opacity: 1, transform: "none" }], { duration: tokens.fade });
  return body;
}

let sliding: HTMLElement | null = null, grip = { y: 0, free: false };
function clearSlide() {
  sliding?.classList.remove("sliding");
  sliding = null;
}
function slide(e: PointerEvent) {
  if (!e.buttons) return;
  // 菜单没有关闭按钮：在标题或外面往下划，或者从一行一直拖出底边，都算收起
  const panel = layer().classList.contains("flyout") && !layer().hidden ? layer() : undefined;
  if (e.type === "pointerdown") grip = { y: e.clientY, free: !(e.target as Element).closest(".panel-content") };
  else if (panel && e.clientY - grip.y > 44 && (grip.free || e.clientY > panel.getBoundingClientRect().bottom + 12)) return close();
  // 从标题往下划会路过第一行，不能顺手选中它
  if (panel && grip.free) return;
  const next = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".flyout .choice,.menu-row") ?? null;
  if (next === sliding) return;
  const old=sliding?.getBoundingClientRect();
  clearSlide();
  if (next) {
    sliding = next;
    next.classList.add("sliding");
    if(old && !calm()){
      const offset=old.top-next.getBoundingClientRect().top;
      next.animate([{backgroundPositionY:offset+"px"},{backgroundPositionY:"0px"}],{duration:130,easing:"ease-out"});
    }
    buzz(6);
  }
}
export function menu(title: string, back?: () => void, at?: Spot) { return panel(title, back, true, at); }
/** 长按弹出菜单以后松手，浏览器还会补一次点击，落在菜单外面就把它关了。从手指底下一路滑到某一行的那次是自己点的，不拦。 */
function released(done: () => void) {
  const block = (e: Event) => { if (e.isTrusted) { e.preventDefault(); e.stopImmediatePropagation(); } };
  const end = () => { for (const type of ["pointerup", "pointercancel"]) document.removeEventListener(type, end, true); setTimeout(() => { document.removeEventListener("click", block, true); done(); }, 60); };
  document.addEventListener("click", block, true);
  for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, end, true);
}
export function holdMenu(node: HTMLElement, show: () => void, swipe = false) {
  let timer = 0, x = 0, y = 0, fired = false;
  const cancel = () => { clearTimeout(timer); timer = 0; };
  node.oncontextmenu = e => { e.preventDefault(); x = e.clientX; y = e.clientY; if (!fired) open(); };
  const open = () => {
    cancel(); fired = true; buzz(8);
    const at = new DOMRect(x, y);
    held = { box: () => at };
    try { show(); } finally { held = undefined; }
  };
  node.onpointerdown = e => {
    if (!e.isPrimary) return;
    x = e.clientX; y = e.clientY; fired = false;
    timer = window.setTimeout(() => { open(); released(() => fired = false); }, 460);
  };
  node.onpointermove = e => {
    if (!e.buttons || fired) return;
    if (Math.abs(e.clientY - y) > 9) { cancel(); return; }
    if (swipe && e.clientX < x - 46) open();
    else if (Math.abs(e.clientX - x) > 9) cancel();
  };
  node.onpointerup = node.onpointercancel = node.onpointerleave = cancel;
  node.addEventListener("click", e => { if (fired) { e.preventDefault(); e.stopImmediatePropagation(); fired = false; } }, true);
}
export function bindMenus() {
  const mac = by("mac-menu");
  mac.onpointerdown = mac.onpointermove = slide;
  mac.onpointercancel = mac.onpointerup = clearSlide;
  document.addEventListener("pointerup", e => {
    const target = sliding;
    if (!target || target.contains(e.target as Node)) return;
    clearSlide();
    const block = (ev: Event) => { ev.stopImmediatePropagation(); ev.preventDefault(); };
    target.click();
    document.addEventListener("click", block, { capture:true, once:true });
    setTimeout(() => document.removeEventListener("click", block, true), 300);
  }, true);
}
