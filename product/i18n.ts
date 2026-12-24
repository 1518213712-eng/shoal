import { EN } from "../shared/en";
import type { Lang } from "../shared/contract";
import { lang, t as translate } from "../shared/i18n";
import { desktop } from "./en";
export { lang, setLang } from "../shared/i18n";

let pick: (() => Lang | undefined) | undefined;
/** 后台一边管着中文界面，一边回英文的手机：由它说这一次调用该用哪种语言。只有后台设，界面不用。 */
export const setPick = (fn: typeof pick) => { pick = fn; };

// 和基础词典使用同一个语言开关、插值和复数规则。
export const t: typeof translate = (zh, params) => {
  const want = pick?.() ?? lang(), said = want === "en" ? (Object.hasOwn(desktop, zh) ? desktop[zh]! : EN[zh] ?? zh) : zh;
  if (want === lang()) return translate(Object.hasOwn(desktop, zh) ? said : zh, params);
  // 基础那份只认全局开关，这里照同一条规则自己填
  return params ? said.replace(/\{(\w+)(?::([^|}]*)\|([^}]*))?\}/g, (all, k: string, one?: string, many?: string) => (k in params ? `${params[k]}${one === undefined ? "" : ` ${String(params[k]) === "1" ? one : many}`}` : all)) : said;
};
