// 语言和文案怎么贴到页面上。
import { lang, setLang, t, type Lang } from "./i18n";
const root = document.documentElement;
/** 英文版在 en/ 下面，资源从上一级取。 */
export const asset = (p: string) => (root.dataset.root ?? "") + p;
export function paintText(el: ParentNode = document) {
  el.querySelectorAll<HTMLElement>("[data-t]").forEach((e) => { const s = t(e.dataset.t!); if (e.textContent !== s) e.textContent = s; });
  el.querySelectorAll<HTMLElement>("[data-t-aria]").forEach((e) => e.setAttribute("aria-label", t(e.dataset.tAria!)));
  el.querySelectorAll<HTMLElement>("[data-t-alt]").forEach((e) => e.setAttribute("alt", t(e.dataset.tAlt!)));
  el.querySelectorAll<HTMLElement>("[data-t-content]").forEach((e) => e.setAttribute("content", t(e.dataset.tContent!)));
}
export function applyLang(l: Lang) { setLang(l); root.lang = l === "zh" ? "zh-CN" : "en"; paintText(); }
setLang(root.lang.startsWith("zh") ? "zh" : "en");
/** 静图：真软件同一时刻的画面，分语言和昼夜。 */
export const still = (name: string, night = root.dataset.theme !== "white") => asset(`img/${name}-${lang()}-${night ? "night" : "day"}.webp`);
