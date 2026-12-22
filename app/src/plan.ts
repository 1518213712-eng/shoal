import { t as tr } from "../../shared/i18n";
import { target } from "./act";
import { esc, ic, logo } from "./bits";
import { ai, down, members, modelsOf, nameOfModel, rawLanes, say, TABLE, whyDown, type Lane } from "./data";
import { effortsOf, member } from "./data";
import type { Effort, WorkerSlot } from "../../product/contract";
import { quickTier } from "../../product/speed";
import { TALK_MOST } from "../../shared/contract";
import { call } from "./live";
import { chief, EFFORT, pickOf, project, S } from "./state";
import { slotOpts, usedIn, vendorOpts, type Opt, type Pick } from "./pick";
import { now } from "./table";

// 续聊只改分工，新对话才从草稿取总控。
const current = () => {
  const to = target();
  if (to.kind === "same" && to.of) return { boss: to.of.boss, lanes: to.of.lanes ?? TABLE };
  return { boss: S.draft?.boss ?? to.of?.boss ?? chief(), lanes: S.draft?.lanes ?? TABLE };
};
const signature = (lanes: Lane[]) => JSON.stringify(lanes.map(({ id, how, team, spare }) => [id, how, team, spare]));
const equal = (a: Lane[], b: Lane[]) => a === b || signature(a) === signature(b);
const adjusted = ({ boss, lanes }: ReturnType<typeof current>) => (target().kind !== "same" && boss !== chief()) || !equal(lanes, TABLE);
export function planButton() {
  const p = current(), custom = adjusted(p), caption = tr("分工") + (custom ? `<span class="roster-note"> · ${tr("已调整")}</span>` : "");
  return {
    html: `${logo(p.boss,18)}<b>${esc(ai(p.boss).name)}</b><span class="delivery">${ic("split")}${caption}</span>${ic("down")}`,
    title: tr("总控 {name}",{name:ai(p.boss).name}) + (custom ? " · " + tr("分工已调整") : ""),
  };
}

// 面板里随时可以反悔，只有应用后才交给下一句话或后台。
const destination = () => [project().id, S.talk, target().kind].join("/");
export function startPlan() { return { ...structuredClone(current()), dest: destination(), saving: false }; }
export type Plan = ReturnType<typeof startPlan>;
export function planHtml(p: Plan, leads: string) {
  const saved = current(), same = saved.boss === p.boss && equal(saved.lanes, p.lanes);
  const rows = p.lanes.map((l, i) => {
    const team = l.team.map((s, j) => {
      const slot = s as WorkerSlot, out = down(slot.who);
      const model = slot.model ?? modelsOf(slot.who)[0] ?? "", levels = workerEfforts(slot.who, model), lead = pickOf(p.boss), effective = slot.effort ?? lead.effort, shown = levels.includes(effective) ? effective : levels.at(-1) ?? "medium", at = Math.max(0, levels.indexOf(shown)), fast = slot.fast ?? !!lead.fast, speed = workerSpeed(slot.who, model);
      const effort = levels.length > 1 ? `<span class="plan-effort-name">${esc(EFFORT(shown))}</span><div class="effort plan-effort" data-plan-lane="${i}" data-plan-index="${j}" data-persistent="${shown === "persistent"}" role="slider" tabindex="0" aria-label="${esc(tr("推理强度"))}" aria-valuemin="1" aria-valuemax="${levels.length}" aria-valuenow="${at + 1}" aria-valuetext="${esc(EFFORT(shown))}" data-names="${levels.map(EFFORT).join("|")}" style="--k:${at};--top:${levels.length - 1};--who:${ai(s.who).color}"><div class="cells">${Array.from({ length: 33 }, (_, n) => `<b style="--i:${n}" class="${n <= (at / (levels.length - 1)) * 32 ? "y" : ""}"></b>`).join("")}</div><i class="knob"></i></div>` : `<span class="plan-effort-note">${esc(levels[0] ? EFFORT(levels[0]) : tr("此模型不支持调节"))}</span>`;
      const speedButton = speed ? `<button type="button" class="plan-speed${fast ? " on" : ""}" data-act="planFast" data-id="${i}:${j}" aria-pressed="${fast}" title="${esc(fast ? tr("快速模式已开启") : tr("标准速度"))}">${esc(tr("快速"))}</button>` : "";
      return `<div class="plan-member"><button type="button"${out ? ' class="unavailable"' : ""} data-act="planSlot" data-id="${i}" data-index="${j}" aria-haspopup="menu" title="${esc(out ? whyDown(slot.who) : ai(slot.who).name)}">${logo(slot.who, 14)}<span>${esc(nameOfModel(slot.who, model))}</span></button><div class="plan-controls" aria-label="${esc(tr("子 Agent 设置"))}">${effort}${speedButton}</div></div>`;
    }).join("");
    const hint = !l.team.length ? `<small>${esc(now(l))}</small>` : l.team.some((s) => down(s.who)) ? `<small class="amber">${esc(now(l))}</small>` : "";
    return `<div><b>${esc(l.name)}</b><div>${team}${l.team.length < TALK_MOST ? `<button type="button" data-act="planSlot" data-id="${i}" aria-label="${esc(tr("添加成员"))}"${room(l) ? "" : " disabled"} aria-haspopup="menu">${ic("plus")}</button>` : `<small>${tr("最多 {n} 个", { n: TALK_MOST })}</small>`}${hint}</div></div>`;
  }).join("");
  const head = target().kind === "same"
    ? `<div class="fixedLead">${logo(saved.boss, 16)}<b>${esc(ai(saved.boss).name)}</b><small>${tr("总控")}</small><small>${tr("主对话的总控固定，更换请新建主对话")}</small></div>`
    : `<h4>${tr("总控")}</h4>${leads}`;
  return `${head}<h4>${tr("分工")}<small>${tr("仅影响当前对话")}</small></h4>
    <div class="plan" role="group" aria-label="${tr("当前分工")}">${rows}</div>
    <footer><button type="button" data-act="page" data-id="table">${tr("编辑分工表")}</button><button type="button" data-act="resetPlan"${p.saving || (!adjusted(saved) && !adjusted(p)) ? " disabled" : ""}>${tr("恢复默认")}</button><button type="button" class="btn ink" data-act="applyPlan"${p.saving || same ? " disabled" : ""}>${tr("应用")}</button></footer>`;
}

const workerBase = (who: string) => { const m = member(who); return m?.kind === "agent" ? member(m.agent!.of) ?? m : m; };
const workerEfforts = (who: string, model: string): Effort[] => {
  const base = workerBase(who), entry = base?.models.find(x => x.id === model);
  return base?.kind === "sub" && base.harness === "codex" ? entry?.efforts ?? [] : (effortsOf(who, model) ?? []);
};
const workerSpeed = (who: string, model: string) => !!quickTier(workerBase(who), model);

const room = (l: Lane) => members().some((id) => { const all = modelsOf(id), used = usedIn(l, id); return all.length ? all.some((m) => !used.includes(m)) : !used.length; });
/** 点一格改它，点加号添一个。back 回到分工面板，menu 原地换成下一步。 */
export function planMenu(l: Lane, index: number, back: () => void, open: (o: Opt[]) => void): Opt[] {
  const s = l.team[index], home = (): Opt => ({ label: tr("返回"), back: true, do: back });
  const pick: Pick = { open, used: (who) => usedIn(l, who, s), done: (next) => { l.team.splice(index, s ? 1 : 0, next); back(); } };
  if (!s) return [home(), ...vendorOpts(l.name, members(), pick)];
  const top = (): Opt[] => [home(), ...slotOpts(s, pick, [
    { label: tr("更换厂商"), more: true, do: () => open([{ label: tr("返回"), back: true, do: () => open(top()) }, ...vendorOpts(l.name, members(), pick)]) },
    { label: tr("移出此分类"), do: () => { l.team.splice(index, 1); back(); } },
  ])];
  return top();
}

export async function applyPlan(p: Plan, reset: boolean) {
  if (p.saving || p.dest !== destination()) return false;
  const to = target(), boss = reset ? chief() : p.boss, lanes = reset || equal(p.lanes, TABLE) ? null : p.lanes;
  if (to.kind === "same" && to.of) {
    p.saving = true;
    try {
      await call("talk.plan", { talk: to.of.id, lanes: lanes ? rawLanes(lanes) : null });
    } catch (e) { say(e); return false; }
    finally { p.saving = false; }
    if (p.dest !== destination()) return false;
    S.draft = null;
  } else {
    // 新对话默认是项目的总控，选了别的才记下。
    const change = boss !== (to.of?.boss ?? chief());
    S.draft = reset || (!change && !lanes) ? null : { key: "new", ...(change ? { boss } : {}), ...(lanes ? { lanes } : {}) };
  }
  return true;
}
