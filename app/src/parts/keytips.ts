import { recoveryText } from "../data";
import { S } from "../state";

const shortcuts: Record<string,string> = {
  new: "⌘N", find: "⌘K", sidecol: "⌃⌘S", pool: "⌃⌘P", pauseWork: "⌘.", settings: "⌘,",
};
const talks = () => [...document.querySelectorAll<HTMLElement>("#side .talk[data-act=talk]")];
function hint(el: HTMLElement) {
  if (el.dataset.act === "talk") {
    const n = talks().indexOf(el);
    return n >= 0 && n < 9 ? "⌘" + (n + 1) : "";
  }
  return shortcuts[el.dataset.act === "page" ? el.dataset.id! : el.dataset.act!] ?? "";
}
function place(el: HTMLElement, label: string, cap = false) {
  const tip = document.createElement("div");
  tip.className = cap ? "keycap" : "hud-tip";
  tip.textContent = label;
  document.body.append(tip);
  const b = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = Math.round(Math.max(8, Math.min(innerWidth - w - 8, cap ? b.right - w : b.left))) + "px";
  const top = cap ? b.y + (b.height - h) / 2 : b.top > h + 8 ? b.top - h - 4 : b.bottom + 4;
  tip.style.top = Math.round(Math.max(8, Math.min(innerHeight - h - 8, top))) + "px";
  return tip;
}
let delay = 0, hold = 0, tip: HTMLElement | undefined, over: HTMLElement | null = null;
const clear = () => { clearTimeout(delay); tip?.remove(); over = null; };
function preview(e: Event) {
  const el = (e.target as Element).closest<HTMLElement>("#side .talk[data-tip],#side .fuel,#side .ib,#head .ib,.pg-head .ib,#side .branch,.page button[aria-label]");
  if (!el || el === over || document.querySelector("#pop.open,#find:not([hidden])")) return;
  clear(); over = el;
  const levels = [...el.querySelectorAll<HTMLElement>("[data-quota]")].map(i =>
    [i.dataset.label, i.dataset.reset && recoveryText(i.dataset.reset)].filter(Boolean).join(" · "));
  const text = el.dataset.tip || levels.join("\n") || [el.getAttribute("aria-label") || el.title, hint(el)].filter(Boolean).join("  ");

  delay = window.setTimeout(() => { if (el.isConnected && text && !document.querySelector("#pop.open,#find:not([hidden])")) tip = place(el, text); }, e.type === "focusin" ? 0 : el.dataset.tip ? 600 : 400);
}
function hide() {
  if (!hold) return;
  clearTimeout(hold);
  hold = 0;
  document.querySelectorAll(".keycap").forEach(x => x.remove());
}
function show() {
  clear();
  for (const b of document.querySelectorAll<HTMLElement>("button[data-act]")) {
    const s = hint(b);
    if (!s || b.closest("[inert]") || !b.checkVisibility() || b.matches(":disabled")) continue;
    const r = b.getBoundingClientRect();
    if (document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest("button") === b) place(b,s,true);
  }
}
export function keyAction(e: KeyboardEvent) {
  if (e.isComposing || !e.metaKey || e.altKey || document.querySelector("#find:not([hidden]),#pop.open")) return "";
  if (e.ctrlKey && e.code === "KeyP" && !e.shiftKey && !S.page) return "pool";
  if (e.key === "." && !e.ctrlKey && !e.shiftKey && !S.page) return "pauseWork";
  if (e.ctrlKey || !(/^[1-9]$/.test(e.key) || e.shiftKey && /^Bracket(Left|Right)$/.test(e.code))) return "";
  const list = talks(), current = list.findIndex(b => b.dataset.id === S.talk);
  const previous = e.code === "BracketLeft";
  const start = current < 0 && previous ? 0 : current;
  const n = e.shiftKey ? (start + (previous ? -1 : 1) + list.length) % list.length : Number(e.key)-1;
  if (!list[n]) return "";
  e.preventDefault();
  list[n].click();
  list[n].scrollIntoView({block:"nearest"});
  return "handled";
}
addEventListener("keydown", e => {
  if (e.isComposing) return;
  if (!document.body.classList.contains("by-key")) document.body.classList.add("by-key");
  clear();
  if (e.key === "Meta" && !e.repeat) hold = window.setTimeout(show, 500);
  else if (e.key !== "Meta") hide();
}, true);
addEventListener("keyup", e => { if (e.key === "Meta") hide(); });
addEventListener("pointerdown", () => { document.body.classList.remove("by-key"); clear(); hide(); }, true);
addEventListener("blur", () => { clear(); hide(); document.body.classList.add("away"); });
addEventListener("focus", () => document.body.classList.remove("away"));
document.addEventListener("pointerover", preview);
document.addEventListener("focusin", e => { if(document.body.classList.contains("by-key")) preview(e); });
document.addEventListener("pointerout", e => { if (over && !over.contains(e.relatedTarget as Node | null)) clear(); });
document.addEventListener("focusout", clear);
document.addEventListener("scroll", clear, true);


// 只在现有区域之间循环，窄窗收起的面板和被遮住的背景不进序列。
function cycleRegion(reverse: boolean) {
  const stops = [["#side", ".talk.on,.pname[aria-current=true],button"],
    ["#work", "#chat"], ["#ask", ".permit-scroll,.rows button,.ask-resume,.answer-box textarea"], ["#box", "#text"], ["#water", "#sky button,#rail button"]] as const;
  const areas = stops.flatMap(([root, query]) => {
    const region = document.querySelector<HTMLElement>(root);
    if (!region || region.inert) return [];
    const targets = [...region.querySelectorAll<HTMLElement>(query)].filter(b =>
      !b.matches(":disabled") && b.checkVisibility({visibilityProperty:true}));
    const target = targets.find(b => b.matches(".talk.on")) ?? targets.find(b => b.matches(".pname[aria-current=true]")) ?? targets[0];
    return target ? [{region, target}] : [];
  });
  const i = areas.findLastIndex(a => a.region.contains(document.activeElement));
  const n = i < 0 ? reverse ? areas.length - 1 : 0 : (i + areas.length + (reverse ? -1 : 1)) % areas.length;
  areas[n]?.target.focus();
}
addEventListener("keydown", e => {
  if (e.isComposing || e.defaultPrevented) return;
  if (e.key !== "F6" && !(e.target as Element).closest?.("#side")) return;
  if (document.querySelector("dialog[open],#find:not([hidden]),#pop.open")) return;
  const b = e.target as HTMLElement;
  if (e.key === "F6" && !S.page && !document.body.classList.contains("sided")) {
    e.preventDefault();
    cycleRegion(e.shiftKey);
  }
  const row = b.closest<HTMLElement>("#side [data-act=talk],#side .pname");
  if (!row) return;
  if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
    e.preventDefault();
    row.dispatchEvent(new MouseEvent("contextmenu", {bubbles:true, cancelable:true}));
  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const all = [...document.querySelectorAll<HTMLElement>("#side .pname,#side .talk")].filter(b => b.getClientRects().length);
    e.preventDefault();
    all[all.indexOf(row) + (e.key === "ArrowUp" ? -1 : 1)]?.focus();
  }
}, true);
