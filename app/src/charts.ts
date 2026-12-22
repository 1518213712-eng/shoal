// 数量和日子的短写法，总览和额度页共用。
import { t } from "../../shared/i18n";
import { date } from "./data";
/** 数量写短：英文用 K、M，中文也这么写，和各家后台里看到的一致。 */
export const kilo = (n: number) => { const k = (v: number, u: string) => `${v >= 100 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, "")}${u}`; return n < 1000 ? String(Math.round(n)) : n < 999500 ? k(n / 1000, "k") : k(n / 1e6, "M"); };

export const dayName = (back: number) => { if (!back) return t("今天"); if (back === 1) return t("昨天"); return date(Date.now() - back * 864e5); };
