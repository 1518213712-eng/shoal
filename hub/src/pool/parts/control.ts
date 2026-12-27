import { type Calls, type Job, type Mark, type Slot, type Why } from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { clip, firstLine, str } from "../../engine/text";
import { newId, type Saved } from "../store";
import { type Plan, isDone, bad, getSaved, lively, PoolState } from "./state";
import { lanesOf } from "./lanes";
import { refresh, settle } from "./settle";
import { launchPlan, finishJob } from "./jobs";
import { slotKey, keep } from "./quota";
import { close } from "./approval";

function cancelWait(ctx: PoolState, s: Saved, reason: string) {
  const l = lively(ctx, s);
  l.cancelQuota?.(reason);
  delete l.cancelQuota;
  delete s.talk.quotaWait;
}

export function holdForDisk(ctx: PoolState, s: Saved) {
  const l = lively(ctx, s);
  if (ctx.closing || l.halt === "error" && s.back.manual) return;
  ctx.o.log("进度写入失败，取消自动恢复");
  const text = t("进度未保存，已暂停自动恢复，请检查磁盘空间");
  halt(ctx, s, "error", false);
  l.halt = "error";
  s.back.manual = true;
  cutItem(ctx, s, "error", text);
  refresh(ctx, s);
  // 正文不可写时也要尽力单独留下禁止自动重试的标记。
  ctx.store.saveTalk(s, true, true);
}

export function stopTalk(ctx: PoolState, id: string, waitOnly = false) {
  const s = getSaved(ctx, id);
  if (!waitOnly) {
    halt(ctx, s, "you");
    saveStop(ctx, s);
    return;
  }
  if (!s.talk.quotaWait) return;
  cancelWait(ctx, s, "declined");
  s.back.manual = true;
  refresh(ctx, s);
  saveStop(ctx, s);
}

function saveStop(ctx: PoolState, s: Saved) {
  if (ctx.store.commit(s, ...s.talk.jobs.map(j => j.ses))) return;
  // 正文暂时写不下，仍尽力阻止旧等待在重启时生效。
  ctx.store.saveTalk(s, true, true);
  bad(t("已停止，但未能保存停止状态，请检查磁盘空间后重试"));
}

export function halt(ctx: PoolState, s: Saved, why: Why, note = true) {
  const l = lively(ctx, s),
    was =
      (ctx.parked && s.talk.state === "work") ||
      l.waits.size ||
      s.talk.quotaWait ||
      l.run ||
      l.starting ||
      l.voice ||
      s.talk.jobs.some((j) => !j.ext && !isDone(j)) ||
      s.back.open ||
      ctx.asks.some((x) => x.talk === s.talk.id);
  if (!was) return;
  cancelWait(ctx, s, s.talk.gone === "deleted" ? "deleted" : "stopped");
  s.back.manual = true;
  l.halt = why;
  l.waits.get("")?.cancel();
  l.retries.delete("");
  l.run?.stop();
  l.voice?.abort();
  for (const a of ctx.asks.filter((x) => x.talk === s.talk.id)) close(ctx, a.id);
  delete s.back.open;
  for (const j of s.talk.jobs) if (!j.ext && !isDone(j)) stopOne(ctx, s, j, why);
  if (note) cutItem(ctx, s, why, "");
  else over(s);
  settle(ctx, s);
}

export function stopOne(ctx: PoolState, s: Saved, j: Job, why: Why) {
  const l = lively(ctx, s);
  l.stop.set(j.id, why);
  // 进程真正退出前仍占着文件和调度名额，重启却不能再启动这件活。
  j.cut = why;
  const wait = l.waits.get(j.id);
  if (wait) {
    wait.cancel();
    return finishJob(ctx, s, j, { ok: false, stopped: true, why });
  }
  const r = l.jobs.get(j.id);
  if (r) r.stop();
  else if (!ctx.plans.get(j.id)?.started) finishJob(ctx, s, j, { ok: false, stopped: true, why });
}

/** 只停这一件，别的照做。 */
export function stopJob(ctx: PoolState, talk: string, id: string) {
  const s = getSaved(ctx, talk),
    j = s.talk.jobs.find((x) => x.id === id && !x.ext) ?? bad(t("未找到该任务"));
  if (!isDone(j)) stopOne(ctx, s, j, "you");
  saveStop(ctx, s);
}

export function cutItem(ctx: PoolState, s: Saved, why: Why, text: string) {
  ctx.store.item(s.talk.id, { id: newId("i"), at: Date.now(), t: "cut", why, text }, why === "quota");
  recordMark(s, { at: Date.now(), kind: "cut", who: s.talk.boss, text, why });
  over(s);
}

export function begin(ctx: PoolState, s: Saved, at = Date.now()) {
  if (s.back.round) return;
  // 中断、退出也不能让下次同步把本轮的本地消息读回来。
  ctx.checkpoints.delete(s);
  if (s.back.cursor?.usage) s.back.beforeTurn = s.back.cursor.usage;
  delete s.back.cursor;
  s.back.here = true;
  s.back.round = at;
  s.talk.rounds.push({ from: at });
  if (s.talk.rounds.length > 200) s.talk.rounds.shift();
}

export function over(s: Saved) {
  s.back.round = 0;
  delete s.back.falls;
  for (const r of s.talk.rounds) r.to ??= Date.now();
}

/** 断了之后又接着做了：那条断点标成「已经接上」。 */
export function resumed(ctx: PoolState, s: Saved) {
  const l = lively(ctx, s);
  cancelWait(ctx, s, "manual");
  delete s.back.manual;
  delete l.halt;
  for (const it of ctx.store.thread(s.talk.id)) if (it.t === "cut" && !it.done) ctx.store.item(s.talk.id, { ...it, done: true });
}

/** 手动停止后没有 held 记录时，按 job/ses 重建计划。原会话的 native id 和 Ses 参数仍从持久化状态读取。 */
function originalPlan(ctx: PoolState, s: Saved, job: Job): Plan | undefined {
  const saved = s.back.held?.[job.id];
  if (saved) {
    const { tried, ...rest } = saved;
    return { ...rest, s, job, tried: new Set(tried), fixed: true };
  }
  const ses = s.talk.ses.find((x) => x.id === job.ses);
  if (!ses || ses.ext) return;
  const lane = lanesOf(ctx, s.talk).find((x) => x.id === job.lane),
    slot: Slot = { who: job.who, model: ses.model };
  return {
    s,
    job,
    slot,
    spare: lane ? [...lane.team, ...lane.spare].filter((v) => v.who !== slot.who || v.model !== slot.model) : [],
    look: !job.files.length && (job.lane === "review" || job.lane === "search"),
    writes: [],
    perm: s.talk.perm,
    tried: new Set([slotKey(ctx, slot)]),
    fixed: true,
  };
}

export function resumeTalk(ctx: PoolState, id: string) {
  const s = getSaved(ctx, id),
    l = lively(ctx, s),
    b = s.back;
  if (l.waits.size) {
    for (const wait of [...l.waits.values()]) wait.retry();
    return;
  }
  if (s.talk.away || l.run || l.starting) return;
  if (s.talk.quotaWait) {
    resumed(ctx, s);
    begin(ctx, s);
    settle(ctx, s, true);
    return;
  }
  // Codex 子任务的失败或用户停止都必须由这个显式入口恢复。沿用原 job/ses，
  // 不重新按分工表挑人，也不把它改成 Claude。
  const blocked = s.talk.jobs.filter((j) => !!j.blocked && !isDone(j));
  const stopped = s.talk.jobs.filter((j) => !j.ext && isDone(j) && !!j.cut && !!j.ses);
  if (blocked.length) {
    resumed(ctx, s);
    begin(ctx, s);
    for (const job of blocked) {
      // 同一件活可能还在等选择，沿用原来的等待者，避免残留卡片和重复启动。
      const ask = ctx.asks.find(a => a.job === job.id && a.kind === "choice");
      const resume = ask?.options?.[0]?.title;
      if (ask && resume && ctx.waits.has(ask.id)) {
        close(ctx, ask.id, { id: ask.id, do: "choose", picks: [resume] });
        continue;
      }
      const plan = ctx.plans.get(job.id) ?? originalPlan(ctx, s, job);
      if (!plan) continue;
      delete job.blocked;
      delete job.hold;
      job.state = "work";
      plan.fixed = true;
      plan.resume = "continue";
      plan.started = true;
      ctx.plans.set(job.id, plan);
      keep(ctx, plan);
      launchPlan(ctx, plan);
    }
    refresh(ctx, s);
    return;
  }
  if (stopped.length) {
    // 先让总控在原会话里看到停止记录，再重开原 job。这样旧会话得到明确的
    // 「从已完成处继续」提示，停止的任务也不会被误当成新一轮派单。
    resumed(ctx, s);
    begin(ctx, s);
    settle(ctx, s, true);
    queueMicrotask(() => {
      if (ctx.closing || l.halt || !ctx.store.talks.has(id)) return;
      for (const job of stopped) {
        const plan = ctx.plans.get(job.id) ?? originalPlan(ctx, s, job);
        if (!plan) continue;
        delete job.cut;
        delete job.to;
        delete job.result;
        delete job.hold;
        b.inbox = b.inbox.filter((x) => x !== job.id);
        if (b.quiet) b.quiet = b.quiet.filter((x) => x !== job.id);
        job.state = "work";
        plan.fixed = true;
        plan.resume = "continue";
        plan.started = true;
        ctx.plans.set(job.id, plan);
        keep(ctx, plan);
        launchPlan(ctx, plan);
      }
      refresh(ctx, s);
    });
    return;
  }
  // 没断过、也没有攒着的东西：没什么可接的，不白叫它一次
  if (!l.halt && !b.queue.length && !b.inbox.length && !b.reply && !ctx.store.thread(id).some((x) => x.t === "cut" && !x.done))
    return;
  resumed(ctx, s);
  begin(ctx, s);
  settle(ctx, s, true);
}

export function setTalk(ctx: PoolState, c: Calls["talk.set"][0]) {
  const s = getSaved(ctx, c.id);
  if (str(c.title?.trim())) {
    s.talk.title = clip(c.title!.trim(), 60);
    delete s.talk.auto;
  }
  if (c.seen === true) s.talk.seen = Date.now();
  if (c.gone === null) delete s.talk.gone;
  else if (c.gone === "archived" || c.gone === "deleted") {
    s.talk.gone = c.gone;
    if (c.gone === "deleted") {
      halt(ctx, s, "you", false);
      s.talk.touched = Date.now();
    }
  }
  ctx.store.saveTalk(s);
}

export function recordMark(s: Saved, m: Mark) {
  s.talk.marks.push({ ...m, text: clip(firstLine(m.text), 80) });
  if (s.talk.marks.length > 300) s.talk.marks.shift();
}
