import { choice } from "../../language";
import { backAt, quotaDeadline, watchQuota } from "./quotaWait";
import { type Ask, type Job, type Slot, type Why } from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { clip, str } from "../../engine/text";
import { type RunEnd } from "../../engine/types";
import { quickTier } from "../../../../product/speed";
import { newId, type Saved } from "../store";
import {
  RESULT,
  type RoutingNote,
  type Plan,
  type QuotaChoice,
  bad,
  looseSlot,
  slotEffort,
  when,
  getSaved,
  lively,
  PoolState,
} from "./state";
import { getMember, usable, supportsWorkerEffort, workerEffort, workerFast, modelOf } from "./models";
import { lanesOf } from "./lanes";
import { getProject } from "./projects";
import { begin, resumed, holdForDisk } from "./control";
import { refresh, settle, addNote } from "./settle";
import { openSession, pump, finishJob } from "./jobs";
import { prepareHandoff } from "./pause";
import { pushAsks, close } from "./approval";

export function slotKey(ctx: PoolState, v: Slot) {
  const member = getMember(ctx, v.who);
  return JSON.stringify([v.who, member ? modelOf(member, v.model) : v.model]);
}

function candidateSlots(ctx: PoolState, plan: Plan) {
  const lane = lanesOf(ctx, plan.s.talk).find((x) => x.id === plan.job.lane);
  return lane ? [...lane.team, ...lane.spare] : [];
}

export function allowed(ctx: PoolState, plan: Plan) {
  return (
    (plan.direct && !!getMember(ctx, plan.slot.who)?.agent?.call) ||
    candidateSlots(ctx, plan).some((v) => slotKey(ctx, v) === slotKey(ctx, plan.slot))
  );
}

/** 判断这件活是否仍由 Codex 负责。不能只看当前 lane，失败后 lane 可能已被用户编辑。 */
export function isCodexJob(ctx: PoolState, plan: Plan) {
  const m = getMember(ctx, plan.job.who),
    ses = plan.s.talk.ses.find((x) => x.id === plan.job.ses);
  return m?.harness === "codex" || (ses && getMember(ctx, ses.who)?.harness === "codex");
}

/** Codex 失败时保存原始执行配置并等待用户确认，期间不占用执行名额。 */
export function codexFailure(ctx: PoolState, plan: Plan, end: RunEnd, last?: string) {
  const { s, job } = plan,
    ses = s.talk.ses.find((x) => x.id === job.ses),
    m = getMember(ctx, job.who);
  if (!ses || !m) return finishJob(ctx, s, job, end, last);
  const error =
    clip([end.error, last ? `${t("断开前的最后输出：{text}", { text: last })}` : ""].filter(Boolean).join("\n"), RESULT) ||
    undefined;
  job.blocked = {
    who: job.who,
    model: ses.model,
    session: s.back.ses[ses.id]?.id ?? ses.id,
    effort: ses.codexEffort ?? ses.effort,
    ...(ses.fast ? { fast: true } : {}),
    why: end.why ?? "error",
    ...(error ? { error } : {}),
    at: Date.now(),
  };
  job.hold = {};
  keep(ctx, plan);
  restoreCodexFailureAsk(ctx, s);
  refresh(ctx, s);
}

function summary(plans: Plan[]) {
  const groups = new Map<string, string[]>();
  for (const { job } of plans) {
    const b = job.blocked!;
    const reason = (b.error || b.why).split("\n")[0]!;
    const names = groups.get(reason) ?? [];
    names.push(job.title.replace(/\s+/g, " "));
    groups.set(reason, names);
  }
  const lines: string[] = [];
  let left = plans.length;
  for (const [reason, names] of groups) {
    if (lines.length === 5 && groups.size > 6) break;
    const first = names.slice(0, 3).join(t("、"));
    const tasks = names.length > 3 ? t("{tasks}等 {n} 份", { tasks: first, n: names.length }) : first;
    const chars = Array.from(reason);
    lines.push(t("{tasks}：{reason}", { tasks, reason: chars.length > 80 ? chars.slice(0, 80).join("") + "…" : reason }));
    left -= names.length;
  }
  if (left) lines.push(t("还有 {n} 份任务", { n: left }));
  return lines.join("\n");
}

// 只看按钮文字分不出同名候补。回话前再核对一次实际接手的成员和模型。
const batchKeys = new WeakMap<Ask,string>();
const moved = new WeakSet<Job>();
export function refreshBatch(ctx:PoolState, a:Ask, rebind = false) {
  const s = ctx.store.talks.get(a.talk);
  if (!s || !a.batch) return;
  const plans = [...ctx.plans.values()].filter(p=>p.s===s && !p.job.cut && p.job.state!=="done" &&
    (a.batch==="failure" ? p.job.blocked : p.job.who===a.who && p.quotaAsk));
  if (rebind) for (const p of plans) moved.add(p.job);
  card(ctx,s,plans,a.batch==="quota" ? a.who : undefined);
}

// 一个等待者对应一张卡。增减任务时连同选项和回调一起替换，避免同一张卡留下旧的候补。
function card(ctx: PoolState, s: Saved, plans: Plan[], quotaWho?: string) {
  const batch = quotaWho === undefined ? "failure" : "quota";
  const old = ctx.asks.find(a => a.talk === s.talk.id && a.batch === batch && (!quotaWho || a.who === quotaWho));
  const first = plans[0];
  if (!first) {
    if (old) close(ctx, old.id);
    return;
  }
  const { job } = first, block = job.blocked, n = plans.length;
  const name = getMember(ctx, job.who)?.name ?? job.who;
  const choices = plans.map(p => nextOf(ctx, p, p.job.blocked?.why));
  const targets = choices.map(x=>x?.m);
  const next = targets.every(m => m?.id === targets[0]?.id) ? targets[0] : undefined;
  const running = plans.some(p => p.quotaAsk?.running);
  const until = quotaWho && (running ? backAt(ctx, job.who, first.slot.model) : job.hold?.until);
  // 仅改绑后的等待需要重新展示目录，重算候补时也要保留。
  const folders = plans.some(p => moved.has(p.job)) ? [...new Set(plans.map(p => rootOf(ctx,p)))] : [];
  const ask = choice({
    id: newId("a"), at: old?.at ?? Date.now(), kind: "choice",
    project: s.talk.project, talk: s.talk.id, by: s.talk.boss, who: job.who,
    job: job.id, jobs: plans.map(p => p.job.id), batch,
  }, () => {
    const location = folders.length ? t("继续执行的文件夹：{folders}", {folders:folders.join(t("、"))}) + "\n" : "";
    const stay = block
      ? { title: n > 1 ? t("全部由原成员继续") : t("继续由 {name} 执行", { name }), why: t("保留原会话、模型和推理设置") }
      : { title: t("等额度恢复后继续"), why: until ? t("预计 {at} 恢复，届时由它接着做", { at: when(until) }) : t("恢复时间未知，每半小时重试一次") };
    const options = [stay];
    if (next) options.push({
      title: n > 1 ? t("全部改派给 {name}", { name: next.name }) : t("改派给 {name}", { name: next.name }),
      why: block ? t("只有明确选择后才改派") : next.kind === "api" ? t("按分工表的顺序接手，按用量计费") : t("按分工表的顺序接手，从已完成的部分继续"),
    });
    if (!next || n > 1) options.push({
      title: n > 1 ? t("全部交回总控处理") : t("交回总控处理"),
      why: n > 1 ? t("由总控决定下一步") : block ? t("没有可用候补，交回总控处理") : t("分工表中没有其他可用成员"),
    });
    if (block) return {
      title: n > 1 ? t("{n} 份任务已中断", { n }) : t("{name} 的任务已中断：「{title}」", { name, title: job.title }),
      why: location + (n > 1 ? summary(plans) : [t("原成员：{name}", { name }), t("失败原因：{reason}", { reason: block.error ?? block.why })].join("\n")),
      options,
    };
    return {
      title: n > 1 ? t("{name} 额度已用尽，涉及 {n} 份任务", { name, n })
        : t(running ? "{name} 额度已用尽，「{title}」仍在进行" : "{name} 额度已用尽，「{title}」做到一半停下了", { name, title: job.title }),
      why: location + (running ? t("未选择时继续执行，中断后再等待额度恢复") : t("未选择时默认等待，额度恢复后自动继续")),
      options,
    };
  });
  // 恢复时间的估计会在等待中更新，不改变「等额度」这项选择的含义。
  const key = JSON.stringify([ask.jobs, ask.who, ask.title, ask.why,
    ask.options?.map((o,i)=>!block && !i ? o.title : o), choices.map(c=>c?.slot)]);
  if (old && batchKeys.get(old)===key) return;
  batchKeys.set(ask,key);
  if (old) ctx.waits.delete(old.id);
  ctx.waits.set(ask.id, r => {
    if (!r || ctx.closing) return;
    const stay = r.picks?.includes(ask.options![0]!.title);
    const move = !stay && next && r.picks?.includes(ask.options![1]!.title) ? next.id : undefined;
    if (block) return resolveFailures(ctx, plans, !!stay, move);
    for (const p of plans) {
      const q = p.quotaAsk;
      if (!q) continue;
      delete p.quotaAsk;
      if (stay) {
        p.asked = true;
        keep(ctx, p);
        q.answer({ do: "wait" });
      } else if (move) q.answer({ do: "move", target: move });
      else q.answer({ do: "stop", ...(str(r.text?.trim()) ? { said: clip(r.text!.trim(), 1000) } : {}) });
    }
  });
  if (old) ctx.asks[ctx.asks.indexOf(old)] = ask;
  else ctx.asks.push(ask);
  pushAsks(ctx);
}

export function restoreCodexFailureAsk(ctx: PoolState, s: Saved) {
  const plans = [...ctx.plans.values()].filter(p => p.s === s && p.job.blocked && !p.job.cut);
  const live = lively(ctx, s);
  for (const p of plans) {
    const { job } = p;
    live.jobs.set(job.id, {
      done: Promise.resolve({ ok: false }), say: () => false,
      stop: () => {
        if (ctx.closing) return;
        if (ctx.asks.some(a => a.talk === s.talk.id && a.batch === "failure")) restoreCodexFailureAsk(ctx, s);
        finishJob(ctx, s, job, { ok: false, stopped: true, why: live.stop.get(job.id) ?? "you" });
      },
    });
  }
  card(ctx, s, plans);
}

function resolveFailures(ctx: PoolState, plans: Plan[], resume: boolean, target?: string) {
  const s = plans[0]!.s;
  if ((resume || target) && !s.talk.quotaWait) {
    resumed(ctx, s);
    begin(ctx, s);
  }
  // 一批交回时等最后一件结束再叫醒总控。
  for (const p of plans) {
    p.started = false;
    delete p.job.hold;
  }
  for (const plan of plans) {
    const { job } = plan, block = job.blocked!;
    lively(ctx, s).jobs.delete(job.id);
    plan.fixed = true;
    job.state = "work";
    if (resume) {
      delete job.blocked;
      if (plan.handoff === undefined) plan.resume = "continue";
      if (!keep(ctx, plan)) return holdForDisk(ctx, s);
    } else if (!target || !swap(ctx, plan, block.why, true, target)) {
      finishJob(ctx, s, job, { ok: false, why: block.why, error: block.error });
    }
  }
  pump(ctx);
  refresh(ctx, s);
}

/** 登录、额度按账户排除，单一模型失败仍能换同一家的另一档。 */
function nextOf(ctx: PoolState, plan: Plan, why: Why = "quota") {
  const { job, s } = plan;
  const slot = candidateSlots(ctx, plan).find((v) => {
      if (
        (why !== "error" && v.who === job.who) ||
        plan.tried.has(v.who) ||
        plan.tried.has(slotKey(ctx, v)) ||
        !usable(ctx, v.who, v.model)
      )
        return false;
      return (
        !job.pair ||
        !s.talk.jobs.some(
          (j) =>
            j !== job &&
            j.pair === job.pair &&
            j.who === v.who &&
            s.talk.ses.find((x) => x.id === j.ses)?.model === modelOf(getMember(ctx, v.who)!, v.model),
        )
      );
    }),
    m = slot && getMember(ctx, slot.who);
  return slot && m ? { slot, m } : undefined;
}

export function swap(ctx: PoolState, plan: Plan, why: Why, confirmed = false, target?: string): boolean {
  // Codex 的候补只在用户明确选择「改派」后才能使用。自动重试、额度恢复和状态刷新都不能绕过这里。
  if ((plan.fixed || isCodexJob(ctx, plan)) && !confirmed) return false;
  const { s, job } = plan,
    next = nextOf(ctx, plan, why);
  if (!next || (target && next.m.id !== target)) return false;
  const { slot, m } = next,
    from = job.who,
    old = s.talk.ses.find((x) => x.id === job.ses)!;
  const route = (job as Job & { route?: RoutingNote }).route;
  if (route) route.swaps++;
  if (why !== "error") plan.tried.add(from);
  plan.tried.add(slotKey(ctx, slot));
  plan.slot = slot;
  delete plan.direct;
  delete plan.asked;
  const rawSlot = looseSlot(slot),
    model = modelOf(m, slot.model),
    oldEffort = old.codexEffort ?? old.effort;
  const requestedEffort = job.worker?.effort ?? slotEffort(rawSlot),
    supportedEffort = requestedEffort === undefined || supportsWorkerEffort(ctx, m, model, requestedEffort);
  const effort = workerEffort(ctx, m, model, supportedEffort ? requestedEffort : undefined, oldEffort);
  if (job.worker?.effort && !supportedEffort) delete job.worker.effort;
  const requestedFast = job.worker?.fast ?? rawSlot.fast,
    supportedFast = requestedFast !== true || !!quickTier(m, model);
  const fast = workerFast(ctx, m, model, supportedFast ? requestedFast : undefined, old.fast);
  if (job.worker?.fast === true && !supportedFast) delete job.worker.fast;
  if (job.worker?.model !== undefined) job.worker.model = model;
  if (job.worker && !Object.keys(job.worker).length) delete job.worker;
  prepareHandoff(ctx, plan);
  openSession(ctx, s, job, m, model, effort, fast);
  delete job.blocked;
  for (const th of [old.id, job.ses, s.talk.id]) addNote(ctx, th, { k: "swap", from, to: m.id, why });
  keep(ctx, plan);
  refresh(ctx, s);
  return true;
}

/** 这个文件夹是群游里的哪个项目。 */
export function projectAt(ctx: PoolState, dir: string) {
  return ctx.store.base.projects.find(p => p.path === dir);

}

/** 「始终允许」管的是哪个项目：活在哪个文件夹干就算哪个；那个文件夹不是群游里的项目，就不记。 */
export function projectArea(ctx: PoolState, s: Saved, job?: Job) {
  return job?.dir ? projectAt(ctx, job.dir)?.id : s.talk.project;
}

export function rootOf(ctx: PoolState, q: Plan) {
  return q.job.dir ?? getProject(ctx, q.s.talk.project).path;
}

/** 没做完的活怎么接着做，随时记着：应用说没就没的时候来不及再记。 */
export function rememberPlan(p: Plan) {
  (p.s.back.held ??= {})[p.job.id] = {
    handoff: p.handoff,
    previousHandoff: p.previousHandoff,
    perm: p.perm,
    direct: p.direct,
    skillFiles: p.skillFiles,
    slot: p.slot,
    spare: p.spare,
    look: p.look,
    writes: p.writes,
    tried: [...p.tried],
    ...(p.asked ? { asked: true } : {}),
  };
}

export function keep(ctx: PoolState, p: Plan) {
  rememberPlan(p);
  // 派活的配置是恢复所需的最小记录，向界面报告前必须落盘。
  return ctx.store.commit(p.s, p.job.ses);
}

/** 官方给的额度条见底了。只看它，不看 spent() 记的期限：那是别的活撞出来的。 */
export function quotaDry(ctx: PoolState, id: string) {
  const now = Date.now();
  return !!getMember(ctx, id)?.wins?.some((w) => w.left <= 0 && (w.reset === undefined || w.reset > now));
}

export function askQuota(ctx: PoolState, plan: Plan, running: boolean, answer: (choice: QuotaChoice) => void) {
  const { s, job: { who } } = plan;
  const update = () => card(ctx, s, [...ctx.plans.values()].filter(p => p.s === s && p.job.who === who && !p.job.cut && p.quotaAsk), who);
  const entry = plan.quotaAsk = { running, answer };
  update();
  refresh(ctx, s);
  return () => {
    if (plan.quotaAsk !== entry) return;
    delete plan.quotaAsk;
    if (!ctx.closing && ctx.asks.some(a => a.talk === s.talk.id && a.batch === "quota" && a.who === who)) update();
  };
}

/** 额度用完：停在这儿问你。没回答之前额度恢复了就自己接着做，所以不在电脑前也不会一直停着。 */
export async function holdJob(
  ctx: PoolState,
  plan: Plan,
  model: string,
): Promise<{ do: "go" | "move" | "stop"; target?: string; said?: string }> {
  const { s, job } = plan,
    l = lively(ctx, s);
  let wake!: (v: { do: "go" | "move" | "stop"; target?: string; said?: string }) => void;
  const woke = new Promise<{ do: "go" | "move" | "stop"; target?: string; said?: string }>((r) => {
    wake = r;
  });
  l.jobs.set(job.id, { done: woke.then(() => ({ ok: false })), say: () => false, stop: () => wake({ do: "stop" }) });
  plan.move = () => wake({ do: "move" });
  const hold = job.hold = quotaDeadline(ctx, job.who, model, job.hold);
  ctx.o.accounts.spent(job.who, hold.retry);
  if (!keep(ctx, plan)) {
    delete plan.move;
    l.jobs.delete(job.id);
    delete job.hold;
    holdForDisk(ctx, s);
    return { do: "stop" };
  }
  refresh(ctx, s);
  pump(ctx);
  settle(ctx, s);
  const cancel = watchQuota(ctx, s, job.who, model, hold, "job",
    () => wake({ do: "go" }), () => wake({ do: "stop" }));
  let dismiss: (() => void) | undefined;
  try {
    if (!plan.asked)
      dismiss = askQuota(ctx, plan, false, (choice) => {
        if (choice.do !== "wait") wake({ do: choice.do, target: choice.target, said: choice.said });
      });
    const result = await woke;
    cancel(result.do === "move" ? "moved" : "stopped");
    return result;
  } finally {
    dismiss?.();
    plan.move = undefined;
    l.jobs.delete(job.id);
  }
}

/** 等着等着改主意了：现在就换人。 */
export function moveJob(ctx: PoolState, talk: string, id: string) {
  const s = getSaved(ctx, talk),
    plan = ctx.plans.get(id);
  if (plan?.s !== s || !plan.move) return;
  if (!nextOf(ctx, plan)) return bad(t("分工表中没有其他可用成员"));
  plan.move();
}
