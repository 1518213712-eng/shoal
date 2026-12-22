// 弹窗：从按下的按钮里长出来，收的时候缩回去。外框变大变小，里面的内容尺寸不变，字不会被挤。
const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!;
let from: HTMLElement | null = null, key = "", timer = 0;

export const popOpen = (el?: HTMLElement) => !!from && (!el || el === from || (!!key && key === el.dataset.panel));

function goal() {
  const inner = $("#pop .in"), f = from!, dock = f.closest("#box"), all = f.closest("#dock"), b = f.getBoundingClientRect();
  let o = (dock ?? f).getBoundingClientRect();
  const w = inner.offsetWidth, h = Math.min(inner.scrollHeight, innerHeight - 24), up = !!dock || b.bottom + h + 16 > innerHeight;
  if (dock && all && all.getBoundingClientRect().top > h + 60) o = all.getBoundingClientRect(); // 有确认在等时，弹窗让到它上面
  const left = Math.max(10, Math.min(innerWidth - 10 - w, b.right - w > o.left + o.width / 2 ? b.right - w : b.left));
  return { left, top: up ? Math.max(12, (dock ? o.top : b.top) - h - 10) : b.bottom + 8, w, h, up };
}
const put = (l: number, t: number, w: number, h: number, r: number) => { const s = $("#pop").style; s.left = `${l}px`; s.top = `${t}px`; s.width = `${w}px`; s.height = `${h}px`; s.borderRadius = `${r}px`; };

export function openWith(el: HTMLElement, k: string, html: string) {
  clearTimeout(timer);
  const p = $("#pop"), fresh = p.hidden || from !== el;
  const keyboard = fresh && el.matches(":focus-visible");
  from = el; key = k;
  el.setAttribute("aria-expanded", "true");
  p.inert = false;
  p.dataset.owner = el.id || el.dataset.pop || k;
  p.setAttribute("aria-label", el.getAttribute("aria-label") || el.title || el.textContent?.trim() || k);
  const was = fresh ? "" : $("#pop .glide")?.style.cssText ?? "";
  p.hidden = false; p.setAttribute("role", k ? "dialog" : "menu"); p.dataset.key = k;
  $("#pop .in").innerHTML = `<i class="glide" aria-hidden="true"></i>${html}`;
  const g = goal();
  p.classList.toggle("up", g.up);
  if (fresh) { p.classList.remove("open"); p.style.transition = "none"; void p.offsetWidth; p.style.transition = ""; }
  p.classList.add("open");
  put(g.left, g.top, g.w, g.h, 22);
  const g0 = $("#pop .glide"); if (was) { g0.style.cssText = was; void g0.offsetWidth; } // 换了选中项：玻璃块从旧的滑到新的
  glideTo(p.querySelector(".on"));
  if (keyboard) (p.querySelector<HTMLElement>("button.on:enabled") ?? p.querySelector<HTMLElement>("button:enabled, input:enabled"))?.focus({preventScroll:true});
}
/** 里面的内容变了：框接着变到新大小，分段开关的玻璃块从旧位置滑过去。 */
export function reopen(html: (key: string) => string) {
  if (!from || !key) return;
  const was = $("#pop .th")?.style.getPropertyValue("--k"), had = document.activeElement?.closest("#pop") ? [...document.querySelectorAll("#pop button")].indexOf(document.activeElement as HTMLButtonElement) : -1;
  if (!from.isConnected) from = document.querySelector<HTMLElement>(`[data-panel="${key}"]`);
  if (!from) return;
  openWith(from, key, html(key));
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
  timer = window.setTimeout(sweep, 600);
}
/** 兜底：过渡被打断时也收得掉；还在动就再等等，不中途掐断。 */
const sweep = () => { if (from) return; if ($("#pop").getAnimations().length) { timer = window.setTimeout(sweep, 300); return; } end(); };
const end = () => { if (from) return; clearTimeout(timer); $("#pop").hidden = true; };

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
  p.addEventListener("keydown", (e) => {
    const list = [...p.querySelectorAll<HTMLElement>("button:enabled, input:enabled, [role=slider]")], i = list.indexOf(document.activeElement as HTMLElement);
    if (e.isComposing) return;
    if (e.key === "Tab" && list.length) {
      e.preventDefault();
      list[(i + (e.shiftKey ? -1 : 1) + list.length) % list.length]?.focus();
      return;
    }
    if ((e.target as Element).matches("input,textarea,[contenteditable=true]")) return;
    const slider = (e.target as HTMLElement).closest<HTMLElement>(".effort");
    if (slider && (e.key === "Home" || e.key === "End")) {
      e.preventDefault(); return setEffort(slider, e.key === "Home" ? 0 : top(slider));
    }
    if (slider && /^Arrow(Left|Right|Up|Down)$/.test(e.key)) { e.preventDefault(); return setEffort(slider, Number(slider.getAttribute("aria-valuenow")) - 1 + (/Right|Up/.test(e.key) ? 1 : -1)); }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus(); }
  });
  // 推理强度：按住拖，松手吸到最近的一档
  p.addEventListener("pointerdown", (e) => {
    const s = (e.target as HTMLElement).closest<HTMLElement>(".effort");
    if (!s || !e.isPrimary || e.button !== 0) return;
    e.preventDefault(); s.focus({ preventScroll: true }); s.setPointerCapture(e.pointerId); s.classList.add("held");
    const move = (ev: PointerEvent) => { if (ev.pointerId !== e.pointerId) return; const b = s.getBoundingClientRect(), pad = parseFloat(getComputedStyle(s).getPropertyValue("--pad")) || 16, k = Math.max(0, Math.min(top(s), ((ev.clientX - b.left - pad) / (b.width - 2 * pad)) * top(s))); s.style.setProperty("--k", String(k)); light(s, k); name(s, Math.round(k)); };
    const initial = Number(s.style.getPropertyValue("--k"));
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      s.removeEventListener("pointermove", move); s.removeEventListener("pointerup", up); s.removeEventListener("pointercancel", up);
      s.removeEventListener("lostpointercapture", up); s.classList.remove("held");
      if (ev.type === "pointerup") move(ev);
      setEffort(s, ev.type === "pointerup" ? Math.round(Number(s.style.getPropertyValue("--k"))) : initial);
    };
    s.addEventListener("lostpointercapture", up);
    move(e); s.addEventListener("pointermove", move); s.addEventListener("pointerup", up); s.addEventListener("pointercancel", up);
  });
}
/** 有几档、每档叫什么，写在滑块自己身上：每个模型不一样。 */
const names = (s: HTMLElement) => s.dataset.names!.split("|"), top = (s: HTMLElement) => names(s).length - 1;
const light = (s: HTMLElement, k: number) => s.querySelectorAll("b").forEach((b, i) => b.classList.toggle("y", i <= (k / top(s)) * 32 + 0.01));
const name = (s: HTMLElement, k: number) => { s.dataset.persistent = String(names(s)[k] === "Persistent"); document.querySelector<HTMLElement>("#efn")?.replaceChildren(names(s)[k]!); s.setAttribute("aria-valuenow", String(k + 1)); s.setAttribute("aria-valuetext", names(s)[k]!); };
function setEffort(s: HTMLElement, k: number) {
  k = Math.max(0, Math.min(top(s), k));
  s.style.setProperty("--k", String(k)); light(s, k); name(s, k);
  document.dispatchEvent(new CustomEvent("effort", { detail: s.dataset.planLane === undefined ? k : { value: k, lane: Number(s.dataset.planLane), index: Number(s.dataset.planIndex) } }));
}
