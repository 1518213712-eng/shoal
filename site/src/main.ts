import "./base.css";
import "./below.css";
import "./hero.css";
import { HUES, WATER_NAMES, tintOf, type Hue } from "../../shared/waters";
import { initFilm } from "./film";
import { initFleet } from "./fleet";
import { SIX, lang, t, type Lang } from "./i18n";
import { applyLang, asset, paintText, still } from "./prefs";
import { pick, remember, shade, paint } from "./page/theme";
import { createNight } from "./page/night";
import { initSea } from "./sea";

interface Pack { version?: string; url?: string; size?: string; minOS?: string; arch?: string }
declare global { interface Window { RELEASE?: { mac?: Pack; iphone?: Pack }; /** iPhone App 的截图来了哪几张 */ SHOTS?: Record<string, string> } }
const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!, $$ = <T extends HTMLElement>(q: string) => [...document.querySelectorAll<T>(q)];
const root = document.documentElement, calm = () => root.classList.contains("calm"), wechat = /MicroMessenger/i.test(navigator.userAgent);
const ready = (p?: Pack) => !!(p?.version?.trim() && p.url?.trim());

const list = $(".six"), show = root.classList.contains("show");
list.innerHTML = SIX.map(([id, a, b]) => show ? `<button role="tab" data-scene="${id}" aria-controls="phone-dev"><b data-t="${a}"></b><span><i data-t="${b}"></i></span></button>` : `<div><b data-t="${a}"></b><span data-t="${b}"></span></div>`).join("") + (show ? '<div class="glide" aria-hidden="true"></div>' : "");
if (!show) { list.removeAttribute("role"); list.removeAttribute("aria-orientation"); }

function release() {
  const packs = window.RELEASE ?? {};
  for (const k of ["mac", "iphone"] as const) {
    const p = packs[k], on = ready(p);
    $$<HTMLAnchorElement>(`[data-get=${k}]`).forEach((a) => { a.hidden = !on; if (on) a.href = p!.url!; });
    $(`[data-meta=${k}]`).textContent = on ? [p!.version, p!.size, t("{os} 以上", { os: p!.minOS ?? "" }), p!.arch && t(p!.arch)].filter(Boolean).join(" · ") : "";
  }
  // 微信里点下载没有反应，换成复制链接
  if (wechat) $$<HTMLAnchorElement>("[data-get]").forEach((a) => { const s = a.querySelector<HTMLElement>("[data-t]")!; s.dataset.t = a.dataset.get === "mac" ? "复制链接，到电脑上打开" : "复制链接，用浏览器打开"; s.textContent = t(s.dataset.t); a.onclick = (e) => { e.preventDefault(); void copy(location.origin + location.pathname).then((ok) => { s.textContent = t(ok ? a.dataset.get === "mac" ? "已复制，到电脑上打开" : "已复制，用浏览器打开" : "没能复制，点右上角用浏览器打开"); }); }; });
}
async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* 微信里常不给用，退回老办法 */ }
  const box = document.createElement("textarea"); box.value = text; box.readOnly = true; box.style.cssText = "position:fixed;top:0;opacity:0"; document.body.append(box); box.select();
  try { return document.execCommand("copy"); } catch { return false; } finally { box.remove(); }
}
$("#copy").onclick = async () => {
  const pre = $("pre"), b = $("#copy");
  if (await copy(pre.textContent!)) b.textContent = t("已复制");
  else { const r = document.createRange(); r.selectNodeContents(pre); getSelection()?.removeAllRanges(); getSelection()?.addRange(r); b.textContent = t("没能复制，命令已选中"); }
};

const waters = $(".waters"), sun = '<svg class="ic" viewBox="0 0 16 16"><path d="M8 5.200a2.800 2.800 0 1 0 0 5.600 2.800 2.800 0 0 0 0-5.600M8 1.500v1.300M8 13.200v1.300M1.500 8h1.300M13.200 8h1.300M3.400 3.400l.9.900M11.700 11.700l.9.900M12.600 3.400l-.9.900M4.300 11.700l-.9.900"/></svg>', moon = '<svg class="ic" viewBox="0 0 16 16"><path d="M13 9.800A5.500 5.500 0 0 1 6.200 3a5.500 5.500 0 1 0 6.800 6.800Z"/></svg>';
waters.innerHTML = HUES.map((h) => `<button role="radio" data-id="${h}"><i class="wsw"></i></button>`).join("");
let sea: ReturnType<typeof initSea> = null;
const film = initFilm(), fleet = initFleet((i, d) => sea?.fleet(i, d));
function switches() {
  const dress = (i: HTMLElement, h: Hue) => { const c = tintOf(h, pick.night); i.style.setProperty("--a", c.lit); i.style.setProperty("--b", c.mid); };
  $$("[data-id]").forEach((b) => { const h = b.dataset.id as Hue, on = h === pick.hue; b.setAttribute("aria-checked", String(on)); b.tabIndex = on ? 0 : -1; b.setAttribute("aria-label", t(WATER_NAMES[h])); b.title = t(WATER_NAMES[h]); dress(b.querySelector("i")!, h); });
  dress($(".look .wsw"), pick.hue); $("#night-sw").innerHTML = pick.night ? moon : sun; $("#night-sw").setAttribute("aria-pressed", String(pick.night));
}
// iPhone App 那几格：往下排时是裁开的大特写，图也在这里换语言
const snaps = () => $$<HTMLImageElement>("[data-app]").forEach((i) => { const src = asset(`img/app-${i.dataset.app}-${lang()}.webp`); if (!show && i.getAttribute("src") !== src) i.src = src; });
function stills() { snaps(); $$<HTMLImageElement>("[data-still]").forEach((i) => { if (getComputedStyle(i.parentElement!).display !== "none") { i.loading = "lazy"; i.src = still(i.dataset.still!, pick.night); } }); if (calm()) { $<HTMLImageElement>("#mac .still").src = still("mac-ask", pick.night); $<HTMLImageElement>("#phone-dev .still").src = still("phone-ask", pick.night); } }
function recolor(x: number, y: number) { remember("water", pick.hue); remember("night", pick.night ? "1" : "0"); switches(); stills(); if (sea) sea.recolor([x, y]); else paint(shade(pick.hue, pick.night), pick.hue); }
const spot = (e: MouseEvent) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); return e.clientX ? [e.clientX, e.clientY] as const : [b.x + b.width / 2, b.y + b.height / 2] as const; };
waters.onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-id]"); if (b && b.dataset.id !== pick.hue) { pick.hue = b.dataset.id as Hue; recolor(...spot(e)); } };
waters.onkeydown = (e) => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); pick.hue = HUES[(HUES.indexOf(pick.hue) + d + HUES.length) % HUES.length]!; const b = $(`[data-id=${pick.hue}]`), r = b.getBoundingClientRect(); recolor(r.x + 17, r.y + 22); b.focus(); };
$("#night-sw").onclick = (e) => { pick.night = !pick.night; recolor(...spot(e)); };
$("#lang-sw").onclick = () => { const l: Lang = lang() === "zh" ? "en" : "zh"; remember("lang", l); applyLang(l); all(); };
const menu = $<HTMLButtonElement>(".tools>.look"), tools = $(".tools"), openMenu = (on: boolean) => { tools.classList.toggle("open", on); menu.setAttribute("aria-expanded", String(on)); };
menu.onclick = () => openMenu(!tools.classList.contains("open"));
document.addEventListener("pointerdown", (e) => { if (!tools.contains(e.target as Node)) openMenu(false); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && tools.classList.contains("open")) { openMenu(false); menu.focus(); } });
$("#watch").onclick = () => film.watch();

function all() {
  $$<HTMLAnchorElement>('a[data-t="更新日志"]').forEach((a) => { a.href = asset(lang() === "en" ? "en/changelog/" : "changelog/"); });
  switches(); release(); stills(); fleet.paint(); film.load(); sea?.words(); }
paintText();
if (!calm()) sea = initSea();
if (!sea) {
  // 不动的那一套：时间轴和钟画一次就停
  const n = createNight($<HTMLCanvasElement>("#clock"), $<HTMLCanvasElement>(".course canvas"), $(".course ol"), $(".log")); n.size(); n.digits("03:00", tintOf(pick.hue, pick.night)[pick.night ? "lit" : "accent"]);
  $("#night .now").textContent = t("额度回来，Codex 自己接着做。屏幕还是黑的。");
  $("#handoff").hidden = $("#join").hidden = true; $("#nod .three").hidden = true; $<HTMLImageElement>("[data-art=giant]").src = asset(`img/giant.webp`);
}
paintText(); all();
// 跨过「宽到能一镜到底」这条线就重来一遍，两套排法不混着用
const wide = () => innerWidth >= 1024 && innerHeight >= 600; if (!calm()) { const first = wide(); let timer = 0; addEventListener("resize", () => { clearTimeout(timer); timer = window.setTimeout(() => { if (wide() !== first) location.reload(); }, 400); }); }
