// 这段对话的分工。「分工 / 单独」点了马上存；成员和强度改的先记在这一页，点「应用」才算数。
import type { DeskLane, DeskMember, DeskSlot, DeskTalk } from "../../../product/desk";
import { button, close, el, face, group, icon, layer, panel, row, segments, small, t, toast, type Word } from "./base";
import { call, desk } from "./api";
import { effortName, effortsOf, quotaOf } from "./facts";
import { fit } from "./model";
import { changedEvent, forgive, save, unsaved } from "./pending";
import { canReset, changed, follow, free, MOST, moved, planOf, put, reset, wire, type Plan } from "./plan";

const memberOf = (id: string) => desk.members.find(m => m.id === id);
/** 没写模型的按头一个算，电脑上也是这么查的。 */
const effortsFor = (m?: DeskMember, model?: string) => effortsOf((model ? m?.models.find(x => x.id === model) : m?.models[0])?.efforts);
const hint = (text: string, tone = "") => el("p", "hint " + tone, text);
function words({ who, model, effort }: DeskSlot) {
  const name = model && (memberOf(who)?.models.find(m => m.id === model)?.name ?? model), level = effortName(effort);
  return !name && !level ? t("模型和强度由总控决定") : (name || t("模型由总控决定")) + " · " + (level || t("强度由总控决定"));
}
/** 换分工和单独。已有的对话当场存到电脑，新对话先记着，跟第一句一起交。 */
export function divide(s: DeskTalk, mode: "split" | "solo", update: () => void) {
  if (mode === s.mode || mode === "split" && !memberOf(s.who)?.lead) return;
  s.mode = mode;
  if (s.id) save(s.id, { mode });
  update();
}
/** kept 是新对话调好、还没发出去的那份。 */
export function lanesPanel(s: DeskTalk, kept: Plan | undefined, keep: (plan?: Plan) => void, update: () => void) {
  const fresh = () => !s.id && kept ? follow(kept, desk.lanes ?? []) : planOf(desk.lanes ?? [], s.id ? s.lanes : undefined, s.stock);
  let plan = fresh(), saving = false, lost = false, top = 0, shown: HTMLElement | undefined;
  const look = () => JSON.stringify([s.mode, desk.lanes, s.lanes, s.stock, s.state, unsaved(s.id), desk.members]);
  let seen = look();
  /** 开着面板时电脑上也可能改。 */
  function sync() {
    if (!shown?.isConnected) return document.removeEventListener(changedEvent, sync);
    if (seen === (seen = look())) return;
    if (!desk.lanes) return close();
    plan = follow(plan, desk.lanes, s.id ? s.lanes : undefined, s.stock);
    if (shown.dataset.page === "lanes") main();
  }
  document.addEventListener(changedEvent, sync);
  forgive(s.id);
  const set = (lane: DeskLane, team: DeskSlot[]) => { plan = put(plan, lane.id, team); lost = false; };
  const dirty = () => JSON.stringify(wire(plan)) !== JSON.stringify(wire(fresh()));
  const people = (m: DeskMember, fn: () => void) => { const left = quotaOf(m); return button(m.name, fn, "choice", face(m.face), el("span", "grow", m.name), left === undefined ? "" : small(t("剩 {n}%", { n: Math.round(left) }))); };
  const spare = (team: DeskSlot[], except?: number) => desk.members.filter(m => m.ready && free(team, m, undefined, except));

  function main() {
    const old = shown?.dataset.page === "lanes" ? shown.scrollTop : top, at = document.activeElement?.closest<HTMLElement>("[data-key]")?.dataset.key;
    const d = shown = panel(t("分工")), split = s.mode === "split", boss = memberOf(s.who), dim = !boss?.lead && !split, busy = s.state === "work" || s.state === "ask";
    d.dataset.page = "lanes";
    d.classList.add("lanes");
    const rail = segments(["分工", "单独"], split ? "分工" : "单独", name => { divide(s, name === "分工" ? "split" : "solo", update); main(); });
    [...rail.children].forEach((b, i) => (b as HTMLElement).dataset.key = "mode" + i);
    if (dim) (rail.firstElementChild as HTMLButtonElement).disabled = true;
    const said = el("div", "hints");
    said.setAttribute("role", "status");
    if (unsaved(s.id)) said.append(hint(t("没存上，再点一次"), "warn"));
    if (dim) said.append(hint(t("{name} 当不了总控，只能单独做。", { name: s.boss })));
    else if (busy) said.append(hint(t("切到单独后不再派新活，已派的照常交回，切到分工从下一轮开始。")));
    if (!split) said.append(hint(t(dirty() ? "没应用的调整还留着，切回分工再应用。" : "总控自己做完，不派给别人。")));
    d.append(rail, said);
    if (dirty()) layer().querySelector(".done")!.replaceChildren(t("取消")), layer().querySelector(".done")!.setAttribute("aria-label", t("取消"));
    if (split) {
      d.append(small(t("只影响这一段对话，不改分工表。")));
      for (const lane of plan.lanes) d.append(section(lane));
      const foot = footer();
      d.after(foot);
      // 字大、屏矮时两个按钮要占掉一大块，跟着内容走
      if (foot.offsetHeight > innerHeight / 6) d.append(foot);
      else d.classList.add("footed");
    }
    d.scrollTop = old;
    if (at) d.querySelector<HTMLElement>(`[data-key="${CSS.escape(at)}"]`)?.focus({ preventScroll: true });
  }
  function section(lane: DeskLane) {
    const box = el("section", "lane", row(el("h3", "grow", lane.name), ...(moved(plan, lane) ? [el("span", "tag", t("已调整"))] : [])));
    if (lane.hint) box.append(small(lane.hint));
    lane.team.forEach((slot, i) => {
      const m = memberOf(slot.who), name = m?.name ?? slot.who, absent = m?.ready ? "" : t(m?.state === "login" ? "需要重新登录" : "现在用不了"), text = words(slot);
      const b = button([name, lane.name, text, absent].filter(Boolean).join(", "), () => { top = shown!.scrollTop; seat(lane.id, i); }, "choice seat",
        face(m?.face ?? ""), el("div", "grow", name, small(text), ...(absent ? [el("small", "sub warn", absent)] : [])), icon("down"));
      b.dataset.key = lane.id + "." + i;
      box.append(b);
    });
    if (lane.team.length < MOST && spare(lane.team).length) {
      const b = button(t("添加成员") + ", " + lane.name, () => { top = shown!.scrollTop; page(t("添加成员"), d => d.append(...spare(lane.team).map(m => people(m, () => { set(lane, [...lane.team, { who: m.id }]); main(); })))); }, "choice invite", icon("plus"), t("添加成员"));
      b.dataset.key = lane.id + ".add";
      box.append(b);
    }
    return box;
  }
  function footer() {
    const back = button(t("恢复默认"), () => { plan = reset(plan); lost = false; main(); }, "action"), apply = button(t("应用"), send, "primary");
    back.disabled = !canReset(plan);
    apply.disabled = saving || !dirty();
    back.dataset.key = "reset";
    apply.dataset.key = "apply";
    const foot = el("div", "lane-foot", ...(lost ? [hint(t("没存上，再点一次"), "warn")] : []), row(back, el("span", "grow"), apply));
    return foot;
  }
  function send() {
    if (!s.id) { keep(changed(plan) ? plan : undefined); update(); return close(); }
    const lanes = wire(plan), mine = shown;
    if (lanes === undefined) return close();
    saving = true;
    lost = false;
    main();
    call("talk.plan", { talk: s.id, lanes }).then(() => { saving = false; if (shown?.isConnected && mine) close(); }, e => {
      saving = false;
      lost = true;
      if (!shown?.isConnected) return toast(e instanceof Error && e.message || t("没存上，再点一次"));
      if (shown.dataset.page === "lanes") main();
    });
  }
  /** 里面一层：选一位、改一位。返回还停在刚才那一行。 */
  function page(title: string, fill: (d: HTMLElement) => void) {
    const d = shown = panel(title, main);
    d.classList.add("lanes");
    d.dataset.page = "seat";
    fill(d);
  }
  function seat(id: string, i: number) {
    const lane = plan.lanes.find(l => l.id === id), slot = lane?.team[i];
    if (!lane || !slot) return main();
    const m = memberOf(slot.who), turn = (next: DeskSlot) => { set(lane, lane.team.map((x, k) => k === i ? next : x)); };
    // 连着改模型和强度不用来回进出，改完停在这一页
    const stay = (next: DeskSlot) => { const at = shown!.scrollTop; turn(next); seat(id, i); shown!.scrollTop = at; };
    const choice = (name: string, on: boolean, fn: () => void) => { const b = button(name, fn, "choice", name); b.setAttribute("aria-pressed", String(on)); return b; };
    page((m?.name ?? slot.who) + " · " + lane.name, d => {
      const section = (word: Word, rows: HTMLElement[]) => { if (rows.length) d.append(group(word), ...rows); };
      if (m?.ready) {
        const fitted = (model?: string) => { const list = effortsFor(m, model); return slot.effort && list.length ? { effort: fit(slot.effort, list) } : {}; };
        if (m.models.length) section("模型", [
          ...(!slot.model || free(lane.team, m, undefined, i) ? [choice(t("由总控决定"), !slot.model, () => { if (slot.model) stay({ who: m.id, ...fitted() }); })] : []),
          ...m.models.filter(x => x.id === slot.model || free(lane.team, m, x.id, i)).map(x => choice(x.name, x.id === slot.model, () => { if (x.id !== slot.model) stay({ who: m.id, model: x.id, ...fitted(x.id) }); })),
        ]);
        const { effort: now, ...bare } = slot, efforts = effortsFor(m, slot.model);
        // 存着的那一档这个模型没声明（比如 Ultra），也照样摆出来
        if (now && !efforts.includes(now)) efforts.push(now);
        if (efforts.length) section("推理强度", [choice(t("由总控决定"), !slot.effort, () => stay(bare)), ...efforts.map(e => choice(effortName(e), e === slot.effort, () => stay({ ...bare, effort: e })))]);
      }
      const others = spare(lane.team, i).filter(x => x.id !== slot.who);
      section("换成员", others.map(x => people(x, () => { turn({ who: x.id }); main(); })));
      if (lane.team.length > 1) d.append(button(t("移出这一类"), () => { set(lane, lane.team.filter((_, k) => k !== i)); main(); }, "choice out", icon("close"), t("移出这一类")));
      if (d.childElementCount === 0) d.append(small(t("没有别的成员可换")));
    });
  }
  main();
}
