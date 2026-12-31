// 弹窗：从按下的按钮里长出来，收的时候缩回去。外框变大变小，里面的内容尺寸不变，字不会被挤。
const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!;
let from: HTMLElement | null = null, key = "", timer = 0;

export const popOpen = (el?: HTMLElement) => !!from && (!el || el === from || (!!key && key === el.dataset.panel));

function goal() {
  const inner = $("#pop .in"), f = from!, dock = f.closest("#box"), all = f.closest("#dock"), b = f.getBoundingClientRect();
  let o = (dock ?? f).getBoundingClientRect();
  inner.style.maxHeight = "";
  const w = inner.offsetWidth, natural = inner.scrollHeight;
  const above = o.top - 20, below = innerHeight - b.bottom - 20;
  const up = above >= natural && !!dock || below < natural && above > below;
  const h = Math.min(natural, Math.max(160, up ? above : below), innerHeight - 24);
  inner.style.maxHeight = h + "px";
  if (dock && all && all.getBoundingClientRect().top > h + 60) o = all.getBoundingClientRect(); // 有确认在等时，弹窗让到它上面
  const left = Math.max(10, Math.min(innerWidth - 10 - w, b.right - w > o.left + o.width / 2 ? b.right - w : b.left));
  return { left, top: up ? Math.max(12, (dock ? o.top : b.top) - h - 8) : Math.min(innerHeight - h - 12, b.bottom + 8), w, h, up };
}
const put = (l: number, t: number, w: number, h: number, r: number) => { const s = $("#pop").style; s.left = `${l}px`; s.top = `${t}px`; s.width = `${w}px`; s.height = `${h}px`; s.borderRadius = `${r}px`; };

export function fitRecipients() {
  if (!from || key !== "who") return;
  const g = goal();
  $("#pop").classList.toggle("up", g.up);
  put(g.left, g.top, g.w, g.h, 20);
}

export function openWith(el: HTMLElement, k: string, html: string, keepFocus = false) {
  clearTimeout(timer);
  const p = $("#pop"), fresh = p.hidden || from !== el;
  const keyboard = fresh && el.matches(":focus-visible");
  from = el; key = k;
  el.setAttribute("aria-expanded", "true");
  p.inert = false;
  p.dataset.owner = el.id || el.dataset.pop || el.dataset.act || k;
  p.setAttribute("aria-label", el.getAttribute("aria-label") || el.title || el.textContent?.trim() || k);
  const was = fresh ? "" : $("#pop .glide")?.style.cssText ?? "";
  p.hidden = false; p.setAttribute("role", k ? "dialog" : "menu"); p.dataset.key = k;
  $("#pop .in").innerHTML = `<i class="glide" aria-hidden="true"></i>${html}`;
  const g = goal();
  p.classList.toggle("up", g.up);
  if (fresh && !p.getAnimations().length) { p.classList.remove("open"); p.style.transition = "none"; void p.offsetWidth; p.style.transition = ""; }
  p.classList.add("open");
  put(g.left, g.top, g.w, g.h, 20);
  const b = el.getBoundingClientRect();
  p.style.transformOrigin = Math.max(0,Math.min(g.w,b.left+b.width/2-g.left))+"px "+(g.up?"bottom":"top");
  const g0 = $("#pop .glide"); if (was) { g0.style.cssText = was; void g0.offsetWidth; } // 换了选中项：玻璃块从旧的滑到新的
  glideTo(p.querySelector(".on"));
  if (!keepFocus && (keyboard || fresh || !p.contains(document.activeElement))) (p.querySelector<HTMLElement>("button.on:enabled") ?? p.querySelector<HTMLElement>("button:enabled, input:enabled"))?.focus({preventScroll:true});
}
/** 里面的内容变了：框接着变到新大小，分段开关的玻璃块从旧位置滑过去。 */
export function reopen(html: (key: string) => string) {
  if (!from || !key || $("#pop .effort.held")) return;
  const scroll = $("#pop .plan")?.scrollTop;
  const was = $("#pop .th")?.style.getPropertyValue("--k"), had = document.activeElement?.closest("#pop") ? [...document.querySelectorAll("#pop button")].indexOf(document.activeElement as HTMLButtonElement) : -1;
  if (!from.isConnected) from = document.querySelector<HTMLElement>(`[data-panel="${key}"]`);
  if (!from) return;
  openWith(from, key, html(key), key === "who" && document.activeElement?.id === "text");
  if (scroll && $("#pop .plan")) $("#pop .plan").scrollTop = scroll;
  if (had >= 0) document.querySelectorAll<HTMLElement>("#pop button")[had]?.focus({ preventScroll: true });
  const th = $("#pop .th"), now = th?.style.getPropertyValue("--k");
  if (th && was && was !== now && !matchMedia("(prefers-reduced-motion:reduce)").matches) th.animate([{ translate: `${Number(was) * 100}% 0` }, { translate: `${Number(now) * 100}% 0` }], { duration: 380, easing: "cubic-bezier(.22,1,.36,1)" });
}
/** 左边那棵树会随进度重画，按钮会换成新的一个。记下它身上的标记，回头按标记找。 */
export const still = (e: HTMLElement) => (["act", "panel", "pop", "set", "m", "pair", "id", "t", "lane", "zone", "who"] as const).map((k) => (e.dataset[k] === undefined ? "" : `[data-${k}="${CSS.escape(e.dataset[k]!)}"]`)).join("") || "#none";
export function closePop(back = false) {
  const p = $("#pop");
  if (!from) return;
  if (!from.isConnected) from = (from.id ? document.getElementById(from.id) : document.querySelector<HTMLElement>(still(from))) ?? from;
  from.setAttribute("aria-expanded", "false");
  p.inert = true;
  p.classList.remove("open");
  if (back && from.isConnected) from.focus({preventScroll:true});
  from = null; key = "";
  clearTimeout(timer);
  if (!p.getAnimations().length) end();
  else timer = window.setTimeout(end, 220);
}
const end = () => {
  if (from) return;
  clearTimeout(timer);
  $("#pop").hidden = true;
  $("#pop .in").replaceChildren();
};

function glideTo(el: Element | null | undefined, show = true) {
  const g = el?.parentElement?.closest("#pop .in, #fl")?.querySelector<HTMLElement>(".glide") ?? $("#pop .glide");
  if (!g) return;
  if (!el) { g.style.opacity = "0"; return; }
  const b = el.getBoundingClientRect(), o = g.parentElement!.getBoundingClientRect(), first = g.style.opacity !== "1";
  if (first) g.style.transition = "opacity .16s";
  g.style.top = `${b.top - o.top + g.parentElement!.scrollTop}px`; g.style.left = `${b.left - o.left}px`; g.style.width = `${b.width}px`; g.style.height = `${b.height}px`;
  if (first) { void g.offsetWidth; g.style.transition = ""; }
  g.style.opacity = show ? "1" : "0";
}

export function initPop() {
  const p = $("#pop");
  p.addEventListener("transitionend", (e) => { if (e.target === p && e.propertyName === "opacity") end(); });
  const over = (e: Event) => { const b = (e.target as HTMLElement).closest?.("li button, [data-opt], .line"); if (b) glideTo(b); };
  p.addEventListener("pointerover", over); p.addEventListener("focusin", over);
  p.addEventListener("pointerleave", () => glideTo(p.querySelector(".on")));
  let prefix = "", typedAt = 0;
  p.addEventListener("keydown", (e) => {
    const list = [...p.querySelectorAll<HTMLElement>("button:enabled:not([hidden]), input:enabled, [role=slider]")], i = list.indexOf(document.activeElement as HTMLElement);
    if (e.isComposing) return;
    const back = list.find(el => el.matches(".backto"));
    if (back && (e.key === "Escape" || e.key === "ArrowLeft")) {
      e.preventDefault();
      e.stopPropagation();
      back.click();
      return;
    }
    if (e.key === "F6") { e.preventDefault(); return; }
    if (e.key === "Tab" && list.length) {
      e.preventDefault();
      list[(i + (e.shiftKey ? -1 : 1) + list.length) % list.length]?.focus();
      return;
    }
    if ((e.target as Element).matches("input,textarea,[contenteditable=true]")) return;
    if (e.key.length === 1 && e.key.trim() && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const now = performance.now();
      prefix = (now - typedAt < 600 ? prefix : "") + e.key.toLocaleLowerCase();
      typedAt = now;
      const matches = (s: string) => list.find(el => el.textContent?.trim().toLocaleLowerCase().startsWith(s));
      const first = matches(prefix) ?? matches(prefix = e.key.toLocaleLowerCase());
      if (first) { e.preventDefault(); first.focus(); }
      return;
    }
    const slider = (e.target as HTMLElement).closest<HTMLElement>(".effort");
    if (slider && (e.key === "Home" || e.key === "End")) {
      e.preventDefault(); return setEffort(slider, e.key === "Home" ? 0 : top(slider));
    }
    if (slider && /^Arrow(Left|Right|Up|Down)$/.test(e.key)) { e.preventDefault(); return setEffort(slider, position(slider) + (/Right|Up/.test(e.key) ? 1 : -1)); }
    if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      list[e.key === "Home" ? 0 : list.length - 1]?.focus();
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); list[((i < 0 && e.key === "ArrowUp" ? 0 : i) + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus(); }
  });
  // 推理强度：按住拖，松手吸到最近的一档
  p.addEventListener("pointerdown", (e) => {
    const s = (e.target as HTMLElement).closest<HTMLElement>(".effort");
    if (!s || !e.isPrimary || e.button !== 0) return;
    e.preventDefault(); s.focus({ preventScroll: true }); s.setPointerCapture(e.pointerId); s.classList.add("held");
    const initial = position(s), start = e.clientX;
    const knob = (e.target as Element).closest(".knob");
    const bounds = s.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(s).getPropertyValue("--pad")) || 16;
    const width = bounds.width - 2 * pad;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const x = ev.clientX - bounds.left - pad;
      const k = knob && Math.abs(ev.clientX - start) < 3 ? initial : nearest(x, width, top(s), isPlan(s));
      preview(s, k);
    };
    const controller = new AbortController(), options = { signal: controller.signal };
    const finish = (up?: PointerEvent) => {
      controller.abort();
      // 末次移动和松手可能合在一帧。先按最终坐标定位，再恢复吸附动画。
      if (up) move(up);
      else preview(s, initial);
      void s.offsetWidth;
      s.classList.remove("held");
      if (s.hasPointerCapture?.(e.pointerId)) s.releasePointerCapture(e.pointerId);
      if (up) setEffort(s, position(s), initial);
    };
    s.addEventListener("pointermove", move, options);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const)
      s.addEventListener(type, ev => {
        if (ev.pointerId === e.pointerId) finish(type === "pointerup" ? ev : undefined);
      }, options);
    const view = s.ownerDocument?.defaultView;
    view?.addEventListener("blur", () => finish(), options);
    view?.addEventListener("keydown", ev => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      finish();
    }, { ...options, capture: true });
  });
}
const isPlan = (s: HTMLElement) => s.dataset.planLane !== undefined;
const names = (s: HTMLElement) => s.dataset.names!.split("|"), top = (s: HTMLElement) => names(s).length - 1;
const position = (s: HTMLElement) => Number(s.style.getPropertyValue("--k"));

function nearest(x: number, width: number, max: number, plan: boolean) {
  const ratio = Math.min(1, Math.max(0, x / width));
  if (!plan || max === 1) return Math.round(ratio * max);
  // 和 effort.css 对齐，保留最左侧独立的一档。
  const gap = Math.max(24, width * 1.35 / max);
  if (x < gap / 2) return 0;
  const concrete = Math.max(0, Math.min(1, (x - gap) / (width - gap)));
  return 1 + Math.round(concrete * (max - 1));
}
function preview(s: HTMLElement, k: number) {
  if (position(s) === k) return;
  const label = names(s)[k]!, plan = isPlan(s);
  s.style.setProperty("--k", String(k));
  s.querySelectorAll("b").forEach((b, i) => b.classList.toggle("y", plan ? i < k : i <= (k / top(s)) * 32 + 0.01));
  s.dataset.persistent = String(label === "Persistent");
  (plan ? s.previousElementSibling?.firstChild : $("#efn")?.firstChild)?.replaceWith(label);
  s.setAttribute("aria-valuenow", String(plan ? k : k + 1));
  s.setAttribute("aria-valuetext", label);
}
function setEffort(s: HTMLElement, k: number, initial = position(s)) {
  k = Math.max(0, Math.min(top(s), k));
  if (k === initial) return;
  preview(s, k);
  document.dispatchEvent(new CustomEvent("effort", {
    detail: !isPlan(s) ? k : { value: k, lane: Number(s.dataset.planLane), index: Number(s.dataset.planIndex) },
  }));
}
