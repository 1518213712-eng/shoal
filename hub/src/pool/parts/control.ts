import { type Calls, type Job, type Mark, type Slot, type Why } from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { clip, firstLine, str } from "../../engine/text";
import { newId, type Saved } from "../store";
import { type Plan, isDone, bad, getSaved, lively, PoolState } from "./state";
import { lanesOf } from "./lanes";
import { refresh, settle } from "./settle";
import { pump, finishJob } from "./jobs";
import { slotKey, keep, refreshBatch } from "./quota";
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
  const pending = s.talk.jobs.filter(j => !j.ext && !isDone(j) && !j.cut);
  s.back.interrupted = pending.filter(j => ctx.plans.has(j.id)).map(j => j.id);
  // 单件结束会立刻补位，整段停止时要先封住所有排队项。
  for (const j of pending) j.cut = why;
  // 停止会关闭询问，先排除仍在等待用户或派单结果的回合。
  if (s.back.open || ctx.asks.some(a => a.talk === s.talk.id) || (l.dispatching && !l.dispatching.signal.aborted))
    delete l.guidance;
  l.halt = why;
  l.waits.get("")?.cancel();
  l.retries.delete("");
  l.run?.stop();
  l.voice?.abort();
  for (const a of ctx.asks.filter((x) => x.talk === s.talk.id)) close(ctx, a.id);
  delete s.back.open;
  delete s.back.asked;
  for (const j of pending) if (!isDone(j)) stopOne(ctx, s, j, why, true);
  if (note) cutItem(ctx, s, why, "");
  else over(s);
  settle(ctx, s);
}

export function stopOne(ctx: PoolState, s: Saved, j: Job, why: Why, whole = false) {
  const l = lively(ctx, s);
  if (l.stop.has(j.id)) return;
  if (!whole) s.back.interrupted = (s.back.interrupted ?? []).filter(id => id !== j.id);
  l.stop.set(j.id, why);
  // 进程真正退出前仍占着文件和调度名额，重启却不能再启动这件活。
  j.cut = why;
  for (const a of ctx.asks.filter(a=>a.talk===s.talk.id && !a.batch && a.job===j.id)) close(ctx,a.id);
  for (const a of ctx.asks.filter(a=>a.talk===s.talk.id && a.batch && a.jobs?.includes(j.id))) refreshBatch(ctx,a);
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
export function stopJob(ctx: PoolState, talk: string, id: string, why: "you" | "lead" = "you") {
  const s = getSaved(ctx, talk),
    j = s.talk.jobs.find((x) => x.id === id && !x.ext) ?? bad(t("未找到该任务"));
  if (!isDone(j)) stopOne(ctx, s, j, why);
  saveStop(ctx, s);
}

export function cutItem(ctx: PoolState, s: Saved, why: Why, text: string) {
  ctx.store.item(s.talk.id, { id: newId("i"), at: Date.now(), t: "cut", why, text }, why === "quota");
  recordMark(s, { at: Date.now(), kind: "cut", who: s.talk.boss, text, why });
  over(s);
}

export function begin(ctx: PoolState, s: Saved, at = Date.now(), continuing: Job[] = []) {
  if (s.back.round) return;
  // 新发话会交出上次停止记录，只有「接着做」才保留对应的计划。
  const active = new Set([...continuing, ...s.talk.jobs.filter(j => !j.ext && !isDone(j) && !j.cut)].map(j => j.id));
  s.back.interrupted = [...active];
  if (s.back.held) s.back.held = Object.fromEntries(Object.entries(s.back.held).filter(([id]) => active.has(id)));
  // 中断、退出也不能让下次同步把本轮的本地消息读回来。
  ctx.checkpoints.delete(s);
  if (s.back.cursor?.usage) s.back.beforeTurn = s.back.cursor.usage;
  delete s.back.cursor;
  s.back.here = true;
  s.back.round = at;
  s.talk.rounds.push({ from: at });
  if (s.talk.rounds.length > 200) s.talk.rounds.shift();
}

export function progress(ctx: PoolState, s: Saved) {
  clearTimeout(lively(ctx, s).stable);
  delete s.back.falls;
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

// 停止后再继续也会开新回合。只有发话标记和回合起点相同，才是新一批任务。
export function legacyStart(k: Saved["talk"]) {
  const starts = new Set(k.marks.filter(m => m.kind === "say" && m.who === "me").map(m => m.at));
  return k.rounds.findLast(r => starts.has(r.from))?.from ?? k.rounds.at(-2)?.from;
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
  const round = b.interrupted === undefined ? legacyStart(s.talk) : undefined;
  const ids = new Set(b.interrupted ?? [...b.inbox, ...(b.quiet ?? [])]);
  const stopped = s.talk.jobs.filter(j => !j.ext && isDone(j) && !!j.ses && ids.has(j.id) &&
    (b.interrupted ? j.cut && j.cut !== "lead" : round !== undefined && j.from >= round && (j.cut === "you" || j.cut === "quit")));
  const blocked = s.talk.jobs.filter(j => j.blocked && !j.cut && !isDone(j));
  if (blocked.length || stopped.length) {
    resumed(ctx, s);
    begin(ctx, s, Date.now(), stopped);
    // 总控先收到停止记录，子任务再原地续做。名单跨回合保留，供再次闪退时辨认。
    if (stopped.length) settle(ctx, s, true);
    for (const job of stopped) {
      const plan = originalPlan(ctx, s, job);
      if (!plan) continue;
      delete job.cut;
      delete job.to;
      delete job.result;
      delete job.hold;
      job.state = "work";
      plan.resume = "continue";
      ctx.plans.set(job.id, plan);
      l.priorJobs?.add(job.id);
      if (!keep(ctx, plan)) return holdForDisk(ctx, s);
    }
    const ask = ctx.asks.find(a => a.talk === id && a.batch === "failure");
    if (ask) close(ctx, ask.id, { id: ask.id, do: "choose", picks: [ask.options![0]!.title] });
    pump(ctx);
    refresh(ctx, s);
    return;
  }
  // 没断过、也没有攒着的东西：没什么可接的，不白叫它一次
  if (!l.halt && !b.queue.length && !b.inbox.length && !b.reply && !ctx.store.thread(id).some((x) => x.t === "cut" && !x.done))
    return;
  resumed(ctx, s);
  begin(ctx, s);
  settle(ctx, s, "manual");
}

export function setTalk(ctx: PoolState, c: Calls["talk.set"][0]) {
  const s = getSaved(ctx, c.id);
  let revoked: Promise<void> | undefined;
  if (str(c.title?.trim())) {
    s.talk.title = clip(c.title!.trim(), 60);
    delete s.talk.auto;
  }
  if (c.seen === true) s.talk.seen = Date.now();
  if (c.gone === null) delete s.talk.gone;
  else if (c.gone === "archived" || c.gone === "deleted") {
    s.talk.gone = c.gone;
    if (c.gone === "deleted") {
      revoked = ctx.store.revokeTalk(c.id);
      halt(ctx, s, "you", false);
      s.talk.touched = Date.now();
    }
  }
  ctx.store.saveTalk(s, false, c.gone === "deleted");
  return revoked;
}

export function recordMark(s: Saved, m: Mark) {
  s.talk.marks.push({ ...m, text: clip(firstLine(m.text), 80) });
  if (s.talk.marks.length > 300) s.talk.marks.shift();
}
