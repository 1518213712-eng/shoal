import { AsyncLocalStorage } from "node:async_hooks";
import type { Ask, Lang } from "../../product/contract";
import { lang, setPick } from "../../product/i18n";

export const language = new AsyncLocalStorage<Lang | undefined>();
setPick(() => language.getStore());

// 只有群游生成的选择题才有译文。命令、正文、模型的问题和选项都保留原文。
// 生成时固定两份，避免后来改名或换人改变用户正在确认的内容。
type Labels = Pick<Ask, "title" | "why" | "options">;
const versions = new WeakMap<Ask, Record<Lang, Labels>>();
export function choice(base: Omit<Ask, keyof Labels>, render: () => Labels): Ask {
  const labels = { zh: language.run("zh", render), en: language.run("en", render) };
  const ask = { ...base, ...labels[lang()] };
  versions.set(ask, labels);
  return ask;
}

export function reissue(ask: Ask, id: string) {
  const next = { ...ask, id };
  delete next.area;
  const labels = versions.get(ask);
  if (labels) versions.set(next, labels);
  return next;
}

export function translated(ask: Ask) {
  const labels = versions.get(ask)?.[language.getStore() ?? lang()];
  return labels ? { ...ask, ...labels } : ask;
}

export function originalPicks(ask: Ask, picks: string[]) {
  const options = translated(ask).options;
  return picks.map(p => ask.options?.[options?.findIndex(o => o.title === p) ?? -1]?.title);
}
