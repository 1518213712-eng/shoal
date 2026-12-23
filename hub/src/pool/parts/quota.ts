import fs from "node:fs";
import { type Ask, type Job, type Member, type Slot, type Why } from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { clip, str } from "../../engine/text";
import { type RunEnd } from "../../engine/types";
import { quickTier } from "../../../../product/speed";
import { newId, type Saved } from "../store";
import {
  MIN,
  waitForAccount,
  RESULT,
  type RoutingNote,
  type Plan,
  type QuotaChoice,
  type FailureChoice,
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
import { begin, resumed } from "./control";
import { refresh, settle, addNote } from "./settle";
import { openSession, pump, finishJob } from "./jobs";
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
    plan.s.talk.mode !== "solo" &&
    ((plan.direct && !!getMember(ctx, plan.slot.who)?.agent?.call) ||
      candidateSlots(ctx, plan).some((v) => slotKey(ctx, v) === slotKey(ctx, plan.slot)))
  );
}

/** 判断这件活是否仍由 Codex 负责。不能只看当前 lane，失败后 lane 可能已被用户编辑。 */
export function isCodexJob(ctx: PoolState, plan: Plan) {
  const m = getMember(ctx, plan.job.who),
    ses = plan.s.talk.ses.find((x) => x.id === plan.job.ses);
  return m?.harness === "codex" || (ses && getMember(ctx, ses.who)?.harness === "codex");
}

/** Codex 失败时保存原始执行配置并等待用户确认，期间不占用执行名额。 */
export async function codexFailure(ctx: PoolState, plan: Plan, end: RunEnd, last?: string): Promise<FailureChoice> {
  const { s, job } = plan,
    l = lively(ctx, s),
    ses = s.talk.ses.find((x) => x.id === job.ses),
    m = getMember(ctx, job.who);
  if (!ses || !m) return "stop";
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
  refresh(ctx, s);
  const resume = t("继续由 {name} 执行", { name: m.name }),
    next = nextOf(ctx, plan, end.why ?? "error"),
    move = next ? t("改派给 {name}", { name: next.m.name }) : t("交回总控处理");
  const ask: Ask = {
    id: newId("a"),
    project: s.talk.project,
    talk: s.talk.id,
    job: job.id,
    by: s.talk.boss,
    who: job.who,
    at: Date.now(),
    kind: "choice",
    title: t("{name} 的任务已中断：「{title}」", { name: m.name, title: job.title }),
    why: [t("原成员：{name}", { name: m.name }), t("失败原因：{reason}", { reason: error ?? end.why ?? "error" })].join("\n"),
    options: [
      { title: resume, why: t("保留原会话、模型和推理设置") },
      ...(next ? [{ title: move, why: t("只有明确选择后才改派") }] : [{ title: move, why: t("没有可用候补，交回总控处理") }]),
    ],
  };
  let wake!: (choice: FailureChoice) => void;
  const done = new Promise<FailureChoice>((r) => {
    wake = r;
  });
  l.jobs.set(job.id, { done: done.then(() => ({ ok: false })), say: () => false, stop: () => wake("stop") });
  ctx.waits.set(ask.id, (r) => {
    if (!r) return wake("stop");
    if (r.picks?.includes(resume)) return wake("resume");
    if (r.picks?.includes(move)) return wake(next ? "move" : "stop");
    wake("stop");
  });
  ctx.asks.push(ask);
  pushAsks(ctx);
  refresh(ctx, s);
  try {
    const choice = await done;
    if (choice === "resume") {
      delete job.blocked;
      plan.fixed = true;
    }
    return choice;
  } finally {
    if (ctx.waits.has(ask.id)) close(ctx, ask.id);
    l.jobs.delete(job.id);
    if (!ctx.closing) {
      delete job.hold;
      refresh(ctx, s);
    }
  }
}

/** 重启后把 Codex 失败的选择题摆回来，继续和改派都必须由用户明确选择。 */
export function restoreCodexFailureAsk(ctx: PoolState, plan: Plan) {
  const { s, job } = plan,
    block = job.blocked;
  if (!block || ctx.asks.some((a) => a.job === job.id)) return;
  const m = getMember(ctx, block.who) ?? getMember(ctx, job.who);
  if (!m) return;
  const next = nextOf(ctx, plan, block.why),
    resume = t("继续由 {name} 执行", { name: m.name });
  const move = next ? t("改派给 {name}", { name: next.m.name }) : t("交回总控处理");
  const ask: Ask = {
    id: newId("a"),
    project: s.talk.project,
    talk: s.talk.id,
    job: job.id,
    by: s.talk.boss,
    who: block.who,
    at: Date.now(),
    kind: "choice",
    title: t("{name} 的任务已中断：「{title}」", { name: m.name, title: job.title }),
    why: [t("原成员：{name}", { name: m.name }), t("失败原因：{reason}", { reason: block.error ?? block.why })].join("\n"),
    options: [
      { title: resume, why: t("保留原会话、模型和推理设置") },
      { title: move, why: next ? t("只有明确选择后才改派") : t("没有可用候补，交回总控处理") },
    ],
  };
  const live = lively(ctx, s);
  live.jobs.set(job.id, {
    done: Promise.resolve({ ok: false }),
    say: () => false,
    stop: () => close(ctx, ask.id),
  });
  ctx.waits.set(ask.id, (r) => {
    live.jobs.delete(job.id);
    if (ctx.closing || ctx.plans.get(job.id) !== plan || job.blocked !== block) return;
    if (!r) return finishJob(ctx, s, job, { ok: false, stopped: true, why: live.stop.get(job.id) ?? "you" });
    // 每张选择卡只授权自己的任务，不能顺带重启其他失败的进程。
    if (r?.picks?.includes(resume)) {
      resumed(ctx, s);
      begin(ctx, s);
      delete job.blocked;
      delete job.hold;
      job.state = "work";
      plan.resume = "continue";
      plan.started = false;
      keep(ctx, plan);
      pump(ctx);
      return;
    }
    if (r?.picks?.includes(move) && next) {
      resumed(ctx, s);
      begin(ctx, s);
      delete job.hold;
      plan.started = false;
      if (swap(ctx, plan, block.why, true)) return pump(ctx);
    }
    finishJob(ctx, s, job, { ok: false, why: block.why, ...(block.error ? { error: block.error } : {}) });
  });
  ctx.asks.push(ask);
  pushAsks(ctx);
}

/** 登录、额度按账户排除，单一模型失败仍能换同一家的另一档。 */
function nextOf(ctx: PoolState, plan: Plan, why: Why = "quota") {
  if (plan.s.talk.mode === "solo") return;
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

export function swap(ctx: PoolState, plan: Plan, why: Why, confirmed = false): boolean {
  // Codex 的候补只在用户明确选择「改派」后才能使用。自动重试、额度恢复和状态刷新都不能绕过这里。
  if ((plan.fixed || isCodexJob(ctx, plan)) && !confirmed) return false;
  const { s, job } = plan,
    next = nextOf(ctx, plan, why);
  if (!next) return false;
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
  openSession(ctx, s, job, m, model, effort, fast);
  delete job.blocked;
  for (const th of [old.id, job.ses, s.talk.id]) addNote(ctx, th, { k: "swap", from, to: m.id, why });
  keep(ctx, plan);
  refresh(ctx, s);
  return true;
}

/** 这个文件夹是群游里的哪个项目。 */
export function projectAt(ctx: PoolState, dir: string) {
  return ctx.store.base.projects.find((p) => {
    try {
      return fs.realpathSync(p.path) === dir;
    } catch {
      return p.path === dir;
    }
  });
}

/** 「始终允许」管的是哪个项目：活在哪个文件夹干就算哪个；那个文件夹不是群游里的项目，就不记。 */
export function projectArea(ctx: PoolState, s: Saved, job?: Job) {
  return job?.dir ? projectAt(ctx, job.dir)?.id : s.talk.project;
}

export function rootOf(ctx: PoolState, q: Plan) {
  return q.job.dir ?? getProject(ctx, q.s.talk.project).path;
}

/** 没做完的活怎么接着做，随时记着：应用说没就没的时候来不及再记。 */
export function keep(ctx: PoolState, p: Plan) {
  (p.s.back.held ??= {})[p.job.id] = {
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
  // 派活的配置是恢复所需的最小记录，向界面报告前必须落盘。
  ctx.store.saveTalk(p.s, true, true);
}

/** 官方给的额度条见底了。只看它，不看 spent() 记的那半小时：那是别的活撞出来的。 */
export function quotaDry(ctx: PoolState, id: string) {
  const now = Date.now();
  return !!getMember(ctx, id)?.wins?.some((w) => w.left <= 0 && (w.reset === undefined || w.reset > now));
}

/** 见底的那几条里最晚恢复的；官方没给就说不准。 */
function backAt(ctx: PoolState, id: string): number | undefined {
  const l = (getMember(ctx, id)?.wins ?? []).filter((w) => w.left < 5).map((w) => w.reset ?? 0);
  return l.length && l.every((x) => x > Date.now()) ? Math.max(...l) : undefined;
}

export function askQuota(ctx: PoolState, plan: Plan, m: Member, running: boolean, answer: (choice: QuotaChoice) => void): string {
  const { s, job } = plan,
    next = nextOf(ctx, plan),
    until = running ? backAt(ctx, job.who) : job.hold?.until;
  const stay = t("等额度恢复后继续"),
    other = next ? t("改派给 {name}", { name: next.m.name }) : t("交回总控处理");
  const ask: Ask = {
    id: newId("a"),
    project: s.talk.project,
    talk: s.talk.id,
    job: job.id,
    by: s.talk.boss,
    who: job.who,
    at: Date.now(),
    kind: "choice",
    title: t(running ? "{name} 额度已用尽，「{title}」仍在进行" : "{name} 额度已用尽，「{title}」做到一半停下了", {
      name: m.name,
      title: job.title,
    }),
    why: running ? t("未选择时继续执行，中断后再等待额度恢复") : t("未选择时默认等待，额度恢复后自动继续"),
    options: [
      { title: stay, why: until ? t("预计 {at} 恢复，届时由它接着做", { at: when(until) }) : t("恢复时间未知，每半小时重试一次") },
      {
        title: other,
        why: !next
          ? t("分工表中没有其他可用成员")
          : next.m.kind === "api"
            ? t("按分工表的顺序接手，按用量计费")
            : t("按分工表的顺序接手，从已完成的部分继续"),
      },
    ],
  };
  ctx.waits.set(ask.id, (r) => {
    if (!r) return;
    if (r.picks?.includes(stay)) {
      plan.asked = true;
      keep(ctx, plan);
      answer({ do: "wait" });
    } else if (r.picks?.includes(other)) answer({ do: next ? "move" : "stop" });
    // 自己打字说了怎么办：连话一起交回总控，由它安排
    else answer({ do: "stop", ...(str(r.text?.trim()) ? { said: clip(r.text!.trim(), 1000) } : {}) });
  });
  ctx.asks.push(ask);
  pushAsks(ctx);
  refresh(ctx, s);
  return ask.id;
}

/** 额度用完：停在这儿问你。没回答之前额度恢复了就自己接着做，所以不在电脑前也不会一直停着。 */
export async function holdJob(
  ctx: PoolState,
  plan: Plan,
  m: Member,
  model: string,
): Promise<{ do: "go" | "move" | "stop"; said?: string }> {
  const { s, job } = plan,
    l = lively(ctx, s);
  let wake!: (v: { do: "go" | "move" | "stop"; said?: string }) => void;
  const woke = new Promise<{ do: "go" | "move" | "stop"; said?: string }>((r) => {
    wake = r;
  });
  l.jobs.set(job.id, { done: woke.then(() => ({ ok: false })), say: () => false, stop: () => wake({ do: "stop" }) });
  plan.move = () => wake({ do: "move" });
  const mark = () => {
    const until = backAt(ctx, job.who);
    if (job.hold && job.hold.until === until) return false;
    job.hold = until ? { until } : {};
    return true;
  };
  mark();
  keep(ctx, plan);
  refresh(ctx, s);
  pump(ctx);
  settle(ctx, s);
  let id: string | undefined, timer: NodeJS.Timeout | undefined;
  try {
    // 刚断的那一刻手里的额度是旧的，问一次新的才说得出几时恢复；问不到也不耽误
    await waitForAccount(Promise.race([ctx.o.accounts.fresh?.([job.who]).catch(() => undefined), woke]));
    if (ctx.closing || l.stop.has(job.id)) return { do: "stop" };
    mark();
    if (!plan.asked)
      id = askQuota(ctx, plan, m, false, (choice) => {
        if (choice.do !== "wait") wake({ do: choice.do, said: choice.said });
      });
    refresh(ctx, s);
    let asked = Date.now();
    timer = setInterval(() => {
      if (!getMember(ctx, job.who)) return wake({ do: "stop" });
      if (usable(ctx, job.who, model)) return wake({ do: "go" });
      if (Date.now() - asked > 10 * MIN) {
        asked = Date.now();
        void ctx.o.accounts.fresh?.([job.who]).catch(() => undefined);
      }
      if (mark()) refresh(ctx, s);
    }, ctx.o.tick);
    return await woke;
  } finally {
    clearInterval(timer);
    if (id && ctx.waits.has(id)) close(ctx, id);
    plan.move = undefined;
    l.jobs.delete(job.id);
    // 应用正在退出：留着记录，下次打开接着等
    if (!ctx.closing) {
      delete job.hold;
      refresh(ctx, s);
    }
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
