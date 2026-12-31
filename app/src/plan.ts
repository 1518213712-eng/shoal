import { t as tr } from "../../product/i18n";
import { target } from "./act";
import { esc, ic, logo } from "./bits";
import { ai, down, members, modelsOf, nameOfModel, rawLanes, selection, sameLanes, adjustedLanes, slotLevel, TABLE, whyDown, type Lane, type Slot } from "./data";
import { TALK_MOST } from "../../shared/contract";
import { call } from "./live";
import { pendingPlan, writeError, writePlan, writingPlan } from "./parts/plan-writes";
import { chief, EFFORT, project, S } from "./state";
import { fastAvailable, levels, slotOpts, usedIn, vendorOpts, type Opt, type Pick } from "./pick";
import { now } from "./table";

// 松手到收到新快照之间，关面板或切换对话也要看得到刚才的选择。
const edits = new Map<string, { lanes: Lane[]; before: unknown; reset: boolean }>();
// 续聊只改分工，新对话才从草稿取总控。
const current = () => {
  const to = target();
  if (to.kind === "same" && to.of) {
    const k = to.of, edit = edits.get(k.id);
    if (edit && !writingPlan(k.id) && (k.raw?.lanes !== edit.before || (k.lanes && sameLanes(k.lanes, edit.lanes))))
      edits.delete(k.id);
    const pending = edits.get(k.id);
    return { boss: k.boss, lanes: pending?.lanes ?? k.lanes ?? TABLE, stock: pending?.reset ?? !!k.raw?.stock };
  }
  return { boss: S.draft?.boss ?? to.of?.boss ?? chief(), lanes: S.draft?.lanes ?? TABLE, stock: false };
};
export function cycleSpeed(slot: Slot) {
  if (slot.fast === false) delete slot.fast;
  else slot.fast = slot.fast === undefined;
}
export function planButton() {
  const p = current(),
    custom = adjustedLanes(p.lanes, p.stock),
    caption = tr("分工") + (custom ? `<span class="roster-note"> · ${tr("已调整")}</span>` : "");
  return {
    html: `${logo(p.boss, 18)}<b>${esc(ai(p.boss).name)}</b><span class="delivery">${ic("split")}${caption}</span>${ic("down")}`,
    title: tr("总控 {name}", { name: ai(p.boss).name }) + (custom ? " · " + tr("分工已调整") : ""),
  };
}

// 面板单独持有可修改的副本，不能改到默认表或正在写入的请求。
const destination = () => [project().id, S.talk, target().kind].join("/");
export function startPlan() {
  const id = target().of?.id;
  return { ...structuredClone(current()), dest: destination(), retryReset: !!id && !!edits.get(id)?.reset };
}
export type Plan = ReturnType<typeof startPlan>;
export function planHtml(p: Plan, leads: string) {
  const saved = current(), id = target().of?.id;
  const retry = id ? `<button type="button" class="btn ink" data-act="retryPlan" data-talk="${esc(id)}"${writeError(id) ? "" : " hidden"}>${tr("重试")}</button>` : "";
  const custom = adjustedLanes(p.lanes, p.stock);
  // 默认变化后，旧快照没有调整标记，仍可主动换到最新默认。
  const canReset = !sameLanes(p.lanes, TABLE) || (id ? !p.stock && (!!target().of?.lanes || edits.has(id)) : p.boss !== chief());
  const rows = p.lanes
    .map((l, i) => {
      const team = l.team
        .map((s, j) => {
          const out = down(s.who);
          const model = s.model || modelsOf(s.who)[0] || "",
            choices = levels(s.who, model);
          const effortLevel = slotLevel(s);
          const at = effortLevel ? choices.indexOf(effortLevel) + 1 : 0;
          const labels = [tr("由总控决定"), ...choices.map(EFFORT)],
            label = esc(effortLevel ? EFFORT(effortLevel) : labels[0]!);
          const original = TABLE.find((x) => x.id === l.id)?.team[j];
          const fromTable = !custom || (original && JSON.stringify(selection(original)) === JSON.stringify(selection(s)));
          const origin = `<small>${fromTable ? tr("来自分工表") : tr("本段调整")}</small>`;
          const cells = choices.map((_, n) => `<b class="${n < at ? "y" : ""}"></b>`).join("");
          const effort = choices.length
            ? `<span class="plan-effort-name">${label}${origin}</span>
        <div class="effort plan-effort" data-plan-lane="${i}" data-plan-index="${j}"
          data-persistent="${choices[at - 1] === "persistent"}" role="slider" tabindex="0"
          aria-label="${esc(tr("推理强度"))}" aria-valuemin="0" aria-valuemax="${choices.length}"
          aria-valuenow="${at}" aria-valuetext="${label}" data-names="${esc(labels.join("|"))}"
          style="--k:${at};--top:${choices.length};--who:${ai(s.who).color}">
          <div class="cells">${cells}</div><i class="knob"></i></div>`
            : `<span class="plan-effort-note" title="${tr("此模型不支持调节")}">${label}${origin}</span>`;
          const speed = s.fast === undefined ? tr("沿用总控设置") : s.fast ? tr("快速模式") : tr("标准速度");
          const speedButton = fastAvailable(s.who, model)
            ? `<button type="button" class="plan-speed${s.fast ? " on" : ""}"
        data-act="planFast" data-id="${i}:${j}" aria-label="${speed}" aria-pressed="${s.fast ?? "mixed"}" title="${speed}">
        ${s.fast === undefined ? tr("沿用总控") : s.fast ? tr("快速") : tr("标准")}</button>`
            : "";
          return `<div class="plan-member"><button type="button"${out ? ' class="unavailable"' : ""} data-act="planSlot" data-id="${i}" data-index="${j}" aria-haspopup="menu" title="${esc(out ? whyDown(s.who) : ai(s.who).name)}">${logo(s.who, 14)}<span>${esc(nameOfModel(s.who, model))}</span></button><div class="plan-controls" aria-label="${esc(tr("子 Agent 设置"))}">${effort}${speedButton}</div></div>`;
        })
        .join("");
      const hint = !l.team.length
        ? `<small>${esc(now(l))}</small>`
        : l.team.some((s) => down(s.who))
          ? `<small class="amber">${esc(now(l))}</small>`
          : "";
      return `<div><b>${esc(l.name)}</b><div>${team}${l.team.length < TALK_MOST ? `<button type="button" data-act="planSlot" data-id="${i}" aria-label="${esc(tr("添加成员"))}"${room(l) ? "" : " disabled"} aria-haspopup="menu">${ic("plus")}</button>` : `<small>${tr("最多 {n} 个", { n: TALK_MOST })}</small>`}${hint}</div></div>`;
    })
    .join("");
  const head =
    target().kind === "same"
      ? `<div class="fixedLead">${logo(saved.boss, 16)}<b>${esc(ai(saved.boss).name)}</b><small>${tr("总控")}</small><small>${tr("主对话的总控固定，更换请新建主对话")}</small></div>`
      : `<h4>${tr("总控")}</h4>${leads}`;
  return `${head}<h4>${tr("分工")}<small>${custom ? tr("仅影响当前对话") : tr("来自分工表")}</small></h4>
    <div class="plan" role="group" aria-label="${tr("当前分工")}">${rows}</div>
    <footer><button type="button" data-act="page" data-id="table">${tr("编辑分工表")}</button><button type="button" data-act="resetPlan"${canReset ? "" : " disabled"}>${tr("恢复默认")}</button>${retry}</footer>`;
}

const room = (l: Lane) =>
  members().some((id) => {
    const all = modelsOf(id),
      used = usedIn(l, id);
    return all.length ? all.some((m) => !used.includes(m)) : !used.length;
  });
/** 点一格改它，点加号添一个。back 回到分工面板，menu 原地换成下一步。 */
export function planMenu(l: Lane, index: number, back: () => void, open: (o: Opt[]) => void): Opt[] {
  const s = l.team[index],
    home = (): Opt => ({ label: tr("返回"), back: true, do: back });
  const pick: Pick = {
    open,
    used: (who) => usedIn(l, who, s),
    done: (next) => {
      l.team.splice(index, s ? 1 : 0, next);
      back();
    },
  };
  if (!s) return [home(), ...vendorOpts(l.name, members(), pick)];
  const efforts = levels(s.who, s.model);
  const shift = (by: number) => {
    l.team.splice(index, 1);
    l.team.splice(index + by, 0, s);
    back();
  };
  const top = (): Opt[] => [
    home(),
    ...(efforts.length
      ? [
          {
            label: tr("由总控决定"),
            on: !s.effort || !efforts.includes(s.effort),
            do: () => {
              delete s.effort;
              back();
            },
          },
        ]
      : []),
    ...slotOpts(s, pick, [
      {
        label: tr("上移"), disabled: index === 0, do: () => shift(-1),
      },
      {
        label: tr("下移"), disabled: index === l.team.length - 1, do: () => shift(1),
      },
      {
        label: tr("更换厂商"),
        more: true,
        do: () => open([{ label: tr("返回"), back: true, do: () => open(top()) }, ...vendorOpts(l.name, members(), pick)]),
      },
      {
        label: tr("移出此分类"),
        do: () => {
          l.team.splice(index, 1);
          back();
        },
      },
    ]),
  ];
  return top();
}

export async function applyPlan(p: Plan, reset: boolean) {
  if (p.dest !== destination()) return false;
  const to = target();
  if (reset) {
    p.lanes = structuredClone(TABLE);
    p.boss = to.of?.boss ?? chief();
  }
  p.stock = reset;
  p.retryReset = reset;
  const lanes = structuredClone(p.lanes);
  if (to.kind === "same" && to.of) {
    const k = to.of;
    edits.set(k.id, { lanes, before: k.raw?.lanes, reset });
    const payload = reset ? null : rawLanes(lanes);
    return writePlan(k.id, async () => {
      if (reset) await pendingPlan();
      await call("talk.plan", { talk: k.id, lanes: payload });
    });
  }
  const change = p.boss !== (to.of?.boss ?? chief());
  const own = !reset && !sameLanes(lanes, TABLE);
  S.draft = change || own
    ? { key: [project().id, S.talk].join("/"), ...(change ? { boss: p.boss } : {}), ...(own ? { lanes } : {}) }
    : null;
  return true;
}
