import { lang, t as translate } from "../shared/i18n";
import { desktop } from "./en";
export { lang, setLang } from "../shared/i18n";

// 和基础词典使用同一个语言开关、插值和复数规则。
export const t: typeof translate = (zh, params) =>
  translate(lang() === "en" && Object.hasOwn(desktop, zh) ? desktop[zh]! : zh, params);

