// 语言和明暗：首次按系统，之后记住用户的选择。
import { setLang, t, type Lang } from "./i18n";

export type Theme = "black" | "white";
const KEY_LANG = "shoal.lang", KEY_THEME = "shoal.theme";
const listeners: Array<() => void> = [];

const write = (k: string, v: string) => {
  try { localStorage.setItem(k, v); } catch { /* 隐私模式写不进去，只是不记住 */ }
};

export const theme = (): Theme => (document.documentElement.dataset.theme === "white" ? "white" : "black");
export const isNight = () => theme() === "black";
export const lang = (): Lang => (document.documentElement.lang.startsWith("zh") ? "zh" : "en");
export const onChange = (fn: () => void) => void listeners.push(fn);
export const calm = () => document.documentElement.classList.contains("static") || matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 把页面上带 data-t* 的字按当前语言换一遍。 */
export function paintText(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>("[data-t]").forEach((el) => { el.textContent = t(el.dataset.t!); });
  root.querySelectorAll<HTMLElement>("[data-t-aria]").forEach((el) => el.setAttribute("aria-label", t(el.dataset.tAria!)));
  root.querySelectorAll<HTMLElement>("[data-t-alt]").forEach((el) => el.setAttribute("alt", t(el.dataset.tAlt!)));
  root.querySelectorAll<HTMLElement>("[data-t-ph]").forEach((el) => el.setAttribute("placeholder", t(el.dataset.tPh!)));
}

function paintSwitches() {
  document.querySelectorAll<HTMLButtonElement>("[data-lang]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lang === lang())));
  document.querySelectorAll<HTMLButtonElement>("[data-theme-pick]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.themePick === theme())));
}

function apply(l: Lang, th: Theme) {
  const root = document.documentElement;
  root.lang = l === "zh" ? "zh-CN" : "en";
  root.dataset.theme = th;
  setLang(l);
  const title = t("群游 Shoal，多 AI 协作的 macOS 工作台");
  document.title = title;
  document.querySelector('meta[name="description"]')?.setAttribute("content", t("群游是一款 macOS 应用。你描述需求，它拆分任务，交给你已在使用的 Claude、Codex 等 AI 同时执行，并汇总结果。"));
  document.querySelector('meta[property="og:title"]')?.setAttribute("content", title);
  document.querySelector('meta[property="og:description"]')?.setAttribute("content", t("多个 AI，协同完成一项任务。"));
  paintText();
  paintSwitches();
  for (const fn of listeners) fn();
}

export function initPrefs() {
  // 页面头上的小脚本已经按「网址参数、记住的选择、系统设定」定好了，这里只认现状
  const l = lang(), th = theme();
  apply(l, th);
  document.querySelectorAll<HTMLButtonElement>("[data-lang]").forEach((b) => b.addEventListener("click", () => {
    const v = b.dataset.lang as Lang;
    if (v === lang()) return;
    write(KEY_LANG, v);
    apply(v, theme());
  }));
  document.querySelectorAll<HTMLButtonElement>("[data-theme-pick]").forEach((b) => b.addEventListener("click", () => {
    const v = b.dataset.themePick as Theme;
    if (v === theme()) return;
    write(KEY_THEME, v);
    apply(lang(), v);
  }));
}
