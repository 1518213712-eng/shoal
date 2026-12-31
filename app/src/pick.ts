// 往分工里放一个成员：先选厂商，再选模型，最后选推理强度。分工表和「这段对话的分工」用同一套。
import { t } from "../../product/i18n";
import { quickTier } from "../../product/speed";
import type { Effort } from "../../product/contract";
import {
  ai,
  down,
  workerBase,
  workerLevels,
  left,
  leftText,
  member,
  modelsOf,
  nameOfModel,
  percent,
  slot,
  whyDown,
  type Lane,
  type Slot,
} from "./data";
import { EFFORT } from "./state";

export interface Opt {
  dot?: import("../../product/far").FarStage;
  action?: string;
  label: string;
  hint?: string;
  on?: boolean;
  icon?: string;
  do: () => void;
  head?: string;
  /** 点不了的：照样列出来，灰着。 */ disabled?: boolean;
  /** 还有下一步：菜单不收，原地换成下一步。 */ more?: boolean;
  back?: boolean;
}
export interface Pick {
  /** 换成下一步的单子。 */ open: (l: Opt[]) => void;
  /** 这家已经用掉的模型。 */ used: (who: string) => string[];
  done: (s: Slot) => void;
}

/** 一类里这家用掉的模型，正在改的那一格不算。 */
export const usedIn = (l: Lane, who: string, but?: Slot) =>
  [...l.team, ...l.spare].filter((s) => s !== but && s.who === who).map((s) => s.model || modelsOf(who)[0] || "");
const all = (who: string) => {
  const l = modelsOf(who);
  return l.length ? l : [""];
};
const back = (label: string, list: () => Opt[], p: Pick): Opt => ({ label, back: true, do: () => p.open(list()) });
export function unavailableEfforts(who: string, levels: Effort[]): Opt[] {
  const base = workerBase(who);
  if (base?.kind !== "sub" || base.harness !== "codex") return [];
  return (["ultra", "persistent"] as const).filter(e => !levels.includes(e)).map(e => ({
    label: EFFORT(e),
    hint: t("当前模型不支持 {e}，请重新选择推理强度", { e: EFFORT(e) }),
    disabled: true,
    do: () => {},
  }));
}
export { workerBase };
export const levels = workerLevels;
export const fastAvailable = (who: string, model: string) => !!quickTier(workerBase(who), model);
export const tunable = (who: string, model: string) => levels(who, model).length > 0;
const KIND = { sub: "订阅", api: "API", agent: "自建 agent" } as const;

export function vendorOpts(title: string, ids: string[], p: Pick): Opt[] {
  let was = "";
  return ids.map((id) => {
    const m = member(id),
      kind = KIND[m?.kind ?? "sub"],
      n = modelsOf(id).length,
      full = all(id).every((x) => p.used(id).includes(x)),
      off = down(id);
    const head = kind === was ? undefined : was ? t(kind) : `${title}${t("，")}${t(kind)}`;
    was = kind;
    const one = m?.tool
      ? t("出图")
      : n > 1
        ? t("{n} 个模型", { n })
        : n
          ? nameOfModel(id, modelsOf(id)[0]!)
          : t("默认模型");
    const rest = full
      ? t("该分类中已存在")
      : off
        ? whyDown(id)
        : left(id) !== null
          ? t("剩 {n}%", { n: percent(left(id)!) })
          : leftText(id);
    return {
      head,
      icon: id,
      label: ai(id).name,
      hint: [one, rest].filter(Boolean).join(t("，")),
      disabled: full,
      more: n > 1 || tunable(id, all(id)[0]!),
      do: () => {
        if (n > 1) return p.open(modelOpts(id, p, () => vendorOpts(title, ids, p)));
        const model = all(id)[0]!;
        if (tunable(id, model)) return p.open(effortOpts(slot(id, model), p, () => vendorOpts(title, ids, p)));
        p.done(slot(id, model));
      },
    };
  });
}
export function modelOpts(who: string, p: Pick, up?: () => Opt[], now?: Slot): Opt[] {
  const here = () => modelOpts(who, p, up, now),
    used = p.used(who);
  return [
    ...(up ? [back(t("返回"), up, p)] : []),
    ...modelsOf(who).map((m, i): Opt => ({
      head: i ? undefined : t("{name} 的模型", { name: ai(who).name }),
      label: nameOfModel(who, m),
      on: now?.model === m,
      disabled: used.includes(m),
      hint: used.includes(m) ? t("该分类中已存在") : undefined,
      more: !now && tunable(who, m),
      do: () => {
        const s: Slot = {
          ...slot(who, m),
          ...(now?.effort && levels(who, m).includes(now.effort) ? { effort: now.effort } : {}),
          ...(now?.fast !== undefined && fastAvailable(who, m) ? { fast: now.fast } : {}),
        };
        if (!now && (tunable(who, m) || fastAvailable(who, m))) p.open(effortOpts(s, p, here));
        else p.done(s);
      },
    })),
  ];
}
export function effortOpts(s: Slot, p: Pick, up?: () => Opt[]): Opt[] {
  s = { ...s };
  const set = (effort?: Effort) => () => {
      if (effort === undefined) delete s.effort;
      else s.effort = effort;
      p.done(s);
    },
    setFast = (value?: boolean) => () => {
      if (value === undefined) delete s.fast;
      else s.fast = value;
      p.done(s);
    },
    choices = levels(s.who, s.model),
    fast = fastAvailable(s.who, s.model);
  return [
    ...(up ? [back(t("返回"), up, p)] : []),
    {
      head: t("{name} 的推理强度", { name: nameOfModel(s.who, s.model) }),
      label: t("由总控决定"),
      hint: t("按任务难度调整"),
      on: !s.effort || !choices.includes(s.effort),
      do: set(),
    },
    ...choices.map((e) => ({ label: EFFORT(e), on: s.effort === e, do: set(e) })),
    ...unavailableEfforts(s.who, choices),
    ...(fast
      ? [
          {
            head: t("回复速度"),
            label: t("沿用总控设置"),
            hint: t("按总控当前选择"),
            on: s.fast === undefined,
            do: setFast(),
          },
          { label: t("标准速度"), hint: t("按模型常规用量处理"), on: s.fast === false, do: setFast(false) },
          { label: t("快速模式"), on: s.fast === true, do: setFast(true) },
        ]
      : []),
  ];
}
/** 已经排进去的一格：模型和推理强度各一行，一眼看得到能改什么。 */
export function slotOpts(s: Slot, p: Pick, more: Opt[] = []): Opt[] {
  const up = () => slotOpts(s, p, more),
    name = ai(s.who).name,
    many = modelsOf(s.who).length > 1,
    can = tunable(s.who, s.model);
  return [
    {
      head: name,
      label: t("模型"),
      hint: nameOfModel(s.who, s.model) || t("默认模型"),
      disabled: !many,
      more: many,
      do: () => p.open(modelOpts(s.who, p, up, s)),
    },
    {
      label: t("推理强度"),
      hint: can
        ? s.effort && levels(s.who, s.model).includes(s.effort)
          ? EFFORT(s.effort)
          : t("由总控决定")
        : t("此模型不支持调节"),
      disabled: !can,
      more: can,
      do: () => p.open(effortOpts(s, p, up)),
    },
    {
      label: t("回复速度"),
      hint: fastAvailable(s.who, s.model)
        ? s.fast === undefined
          ? t("沿用总控设置")
          : s.fast
            ? t("快速模式")
            : t("标准速度")
        : t("此模型不支持调节"),
      disabled: !fastAvailable(s.who, s.model),
      more: fastAvailable(s.who, s.model),
      do: () => p.open(effortOpts(s, p, up)),
    },
    ...more,
  ];
}
