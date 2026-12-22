// 中英两种界面。中文原文就是键，英文在 en.ts；漏翻的显示中文，不会出现空白或键名。
// 后台和界面各有一份，语言都跟着设置走。
import { EN } from "./en";
import type { Lang } from "./contract";

let now: Lang = "zh";
export const lang = () => now;
export const setLang = (l: Lang) => { now = l; };
/** t("剩 {n}%", { n: 40 })。占位里的内容原样放进去，不翻译。 */
export function t(zh: string, params?: Record<string, string | number>): string {
  const s = now === "en" ? EN[zh] ?? zh : zh;
  return params ? s.replace(/\{(\w+)(?::([^|}]*)\|([^}]*))?\}/g, (all, k: string, one?: string, many?: string) => (k in params ? `${params[k]}${one === undefined ? "" : ` ${String(params[k]) === "1" ? one : many}`}` : all)) : s;
}
