import { type Effort, codexOnly } from "../../../product/contract";
import { modelsOf, type Talk, type Slot, type Sub, say, nameOfModel } from "../data";
import { type Opt, workerBase as childBase, levels as childEfforts, fastAvailable as childSpeed } from "../pick";
import { t as tr } from "../../../product/i18n";
import { EFFORT } from "../state";
import { call } from "../live";
import { closePop } from "../pop";
import { go } from "./loop";
import { openPop } from "./panels";
import { $, ic } from "../bits";

const childCodex = (who: string) => childBase(who)?.harness === "codex";
const effortHint = (e: Effort) =>
  codexOnly(e) ? tr("当前模型不支持 {e}，请重新选择推理强度", { e: EFFORT(e) }) : tr("此模型不支持调节");

/** 分工确认中的一格可以独立于总控选择档位和速度，省略字段就继续继承。 */
export function workerSlotMenu(
  s: Slot,
  back: () => void,
  up: () => void,
  inherit?: { effort: Effort; fast?: boolean },
): Opt[] {
  const who = s.who,
    model = s.model ?? modelsOf(who)[0] ?? "",
    levels = childEfforts(who, model),
    fast = childSpeed(who, model);
  const setEffort = (e?: Effort) => {
    if (e === undefined) delete s.effort;
    else s.effort = e;
    back();
  };
  const setFast = (e?: boolean) => {
    if (e === undefined) delete s.fast;
    else s.fast = e;
    back();
  };
  const effortRows: Opt[] = levels.map((e) => ({ label: EFFORT(e), on: s.effort === e, do: () => setEffort(e) }));
  if (childCodex(who))
    for (const e of ["ultra", "persistent"] as const)
      if (!levels.includes(e)) effortRows.push({ label: EFFORT(e), hint: effortHint(e), disabled: true, do: () => {} });
  return [
    { label: tr("返回"), back: true, do: up },
    {
      head: tr("子 Agent 设置"),
      label: tr("由总控决定"),
      hint: tr("按任务难度调整"),
      on: !s.effort || !levels.includes(s.effort),
      do: () => setEffort(),
    },
    ...effortRows,
    {
      head: tr("回复速度"),
      label: tr("沿用总控设置"),
      hint: inherit?.fast ? tr("快速模式") : tr("标准速度"),
      on: s.fast === undefined,
      do: () => setFast(),
    },
    { label: tr("标准速度"), hint: tr("按模型常规用量处理"), on: s.fast === false, do: () => setFast(false) },
    {
      label: tr("快速模式"),
      hint: fast ? undefined : tr("该模型没有可用的快速档"),
      on: s.fast === true,
      disabled: !fast,
      do: () => setFast(true),
    },
  ];
}

export function taskSettingsMenu(anchor: HTMLElement, t: Talk, u: Sub): Opt[] {
  const worker = u.job.worker ?? {},
    who = u.who,
    model = worker.model ?? u.model,
    levels = childEfforts(who, model),
    fast = childSpeed(who, model);
  const update = (change: { model?: string | null; effort?: Effort | null; fast?: boolean | null }) => {
    void call("talk.plan", { talk: t.id, jobs: [{ job: u.id, ...change }] })
      .then(() => {
        closePop();
        go();
      })
      .catch(say);
  };
  const models = modelsOf(who);
  const modelMenu = (): Opt[] => [
    { label: tr("返回"), back: true, do: () => openPop(anchor, taskSettingsMenu(anchor, t, u)) },
    {
      label: tr("沿用分工中的模型"),
      hint: nameOfModel(who, u.model),
      on: worker.model === undefined,
      do: () => update({ model: null, effort: null, fast: null }),
    },
    ...models.map((id) => {
      const can = childEfforts(who, id),
        keepEffort = worker.effort && can.includes(worker.effort),
        keepFast = worker.fast !== undefined && childSpeed(who, id);
      return {
        label: nameOfModel(who, id),
        on: model === id,
        do: () => update({ model: id, ...(keepEffort ? {} : { effort: null }), ...(keepFast ? {} : { fast: null }) }),
      };
    }),
  ];
  const effortRows: Opt[] = levels.map((e) => ({
    label: EFFORT(e),
    on: worker.effort === e,
    do: () => update({ effort: e }),
  }));
  if (childCodex(who))
    for (const e of ["ultra", "persistent"] as const)
      if (!levels.includes(e)) effortRows.push({ label: EFFORT(e), hint: effortHint(e), disabled: true, do: () => {} });
  return [
    {
      head: tr("任务设置"),
      label: tr("模型"),
      hint: nameOfModel(who, model),
      more: true,
      do: () => openPop(anchor, modelMenu()),
    },
    {
      head: tr("推理强度"),
      label: tr("由分工和总控决定"),
      hint: EFFORT(u.effort),
      on: worker.effort === undefined,
      do: () => update({ effort: null }),
    },
    ...effortRows,
    {
      head: tr("回复速度"),
      label: tr("沿用总控设置"),
      hint: u.fast ? tr("快速模式") : tr("标准速度"),
      on: worker.fast === undefined,
      do: () => update({ fast: null }),
    },
    { label: tr("标准速度"), on: worker.fast === false, do: () => update({ fast: false }) },
    {
      label: tr("快速模式"),
      hint: fast ? undefined : tr("该模型没有可用的快速档"),
      on: worker.fast === true,
      disabled: !fast,
      do: () => update({ fast: true }),
    },
  ];
}

export function decorateWorkerRoom(u: Sub) {
  if (u.job.ext || u.state === "done") return;
  const room = $("#talk .room");
  if (!room || room.querySelector("[data-act=workerSettings]")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ib worker-settings";
  button.dataset.act = "workerSettings";
  button.dataset.id = u.id;
  button.setAttribute("aria-haspopup", "menu");
  button.title = tr("任务设置");
  button.setAttribute("aria-label", tr("任务设置"));
  button.innerHTML = ic("gear");
  room.append(button);
}
