import { pickOf } from "../state";
import { $ } from "../bits";
import { t as tr } from "../../../product/i18n";
import { planMenu, cycleSpeed } from "../plan";
import { type Opt, fastAvailable } from "../pick";
import { still, openWith } from "../pop";
import { workerSlotMenu } from "./workers";
import { openPop, plan, PANELS, savePlan, saveModel, repanel } from "./panels";

export const planActions: Record<string, (id: string, el: HTMLElement) => void> = {
  lead: (id) => {
    plan.boss = id;
    void savePlan(false);
    repanel();
  },
  planFast: (id) => {
    const [lane, index] = String(id).split(":").map(Number),
      slot = plan.lanes[lane!]?.team[index!];
    if (!slot) return;
    if (!fastAvailable(slot.who, slot.model)) return;
    cycleSpeed(slot);
    void savePlan(false);
    repanel();
  },
  planSlot: (id, el) => {
    const l = plan.lanes[Number(id)]!,
      scroll = $("#pop .plan").scrollTop,
      before = JSON.stringify(l.team),
      focus = still(el);
    const next = (o: Opt[]) => {
      openPop($("#who"), o);
      $("#pop .in").scrollTop = 0;
      $("#pop [data-opt]:enabled:not(.backto)")?.focus({ preventScroll: true });
    };
    const index = Number(el.dataset.index ?? l.team.length),
      back = () => {
        const changed = JSON.stringify(l.team) !== before;
        if (changed) plan.stock = false;
        openWith($("#who"), "who", PANELS.who!());
        if (changed) void savePlan(false);
        $("#pop .plan").scrollTop = scroll;
        $(`#pop ${focus}${el.dataset.index ? `[data-index="${el.dataset.index}"]` : ":not([data-index])"}`)?.focus({
          preventScroll: true,
        });
      },
      slot = l.team[index];
    const menu = planMenu(l, index, back, next);
    if (slot)
      menu.splice(1, 0, {
        label: tr("子 Agent 设置"),
        hint: tr("独立选择推理强度和回复速度"),
        more: true,
        do: () =>
          openPop(
            $("#who"),
            workerSlotMenu(slot, back, () => next(planMenu(l, index, back, next)), pickOf(plan.boss)),
          ),
      });
    next(menu);
  },
  resetPlan: () => void savePlan(true),
  retryModel: () => void saveModel(),
  retryPlan: () => void savePlan(plan.retryReset),
};
