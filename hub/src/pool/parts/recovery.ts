import { type Job } from "../../../../product/contract";
import { MIN, WINDOW, type Plan, isDone, lively, PoolState } from "./state";
import { restoreLanes } from "./lanes";
import { modelCap } from "./models";
import { subscription } from "./sync";
import { cutItem, begin, legacyStart, over } from "./control";
import { settle, addNote } from "./settle";
import { pump } from "./jobs";
import { restoreCodexFailureAsk } from "./quota";
import { waitLead } from "./quotaWait";
import { pauses, park } from "./pause";
import { close } from "./approval";

// ---------- 起来和退出 ----------

/**
 * 上次没做完的。人选了「停止并退出」：标成断了，等人点接着做。
 * 应用自己没了（闪退、断电、更新）：各家的会话都还在，自动接上；连续三次自动恢复没有进展就不再试，免得一开就崩、没完没了。
 */
export function recover(ctx: PoolState) {
  const quit = !!ctx.store.base.quit;
  if (quit) {
    delete ctx.store.base.quit;
    ctx.store.saveBase();
  }
  if (!ctx.store.talks.size && !ctx.store.base.lanes) return;
  // members() 会重算每个账号的额度和模型，恢复整批对话只取一次。
  const members = new Map(ctx.o.accounts.members().map((m) => [m.id, m]));
  restoreLanes(ctx, members);
  for (const s of ctx.store.talks.values()) {
    const k = s.talk,
      asked = k.gone !== "deleted" && s.back.asked?.kind === "choice" && s.back.open && s.back.asked?.id === s.back.open ? s.back.asked : undefined;
    for (const j of k.jobs) if (!j.ext && !isDone(j) && (j.cut === "you" || j.cut === "lead")) {
      j.state = "done";
      j.to = k.touched;
      delete j.hold;
      delete j.blocked;
      if (!s.back.interrupted?.includes(j.id)) delete s.back.held?.[j.id];
      if (j.cut === "you") (s.back.quiet ??= []).push(j.id);
    }
    // 新版的空名单也有意义，不能再按旧版的时间推断清理。
    const from = s.back.interrupted === undefined ? legacyStart(k) : undefined;
    const stale = from === undefined ? [] : k.jobs.filter(j => !j.ext && !isDone(j) && j.from < from);
    if (stale.length) {
      const ids = new Set(stale.map(j => j.id));
      for (const j of stale) {
        j.state = "done";
        j.cut = "quit";
        j.to = k.touched;
        delete j.hold;
        delete j.blocked;
        delete s.back.held?.[j.id];
      }
      s.back.inbox = s.back.inbox.filter(id => !ids.has(id));
      if (s.back.quiet) s.back.quiet = s.back.quiet.filter(id => !ids.has(id));
      const files = [...new Set(stale.flatMap(j => j.files))];
      s.back.reply = [s.back.reply, `${stale.length} older jobs had already been stopped or reported. Do not redo them. Changed files: ${JSON.stringify(files)}`].filter(Boolean).join("\n");
      ctx.store.saveTalk(s, true);
    }
    const pending = quit || s.back.manual ? [] : pauses(s).filter(x => !x.api && !stale.some(j => j.id === x.job));
    delete k.pause;
    delete s.back.open;
    delete s.back.asked;
    const reopen = () => {
      if (asked) {
        s.back.open = asked.id;
        s.back.asked = asked;
        ctx.asks.push(asked);
      }
    };
    // 手动换模型会先改 k.model。复用会话时 boss.model 可能仍是开头的模型，优先看最后一轮。
    const lead = k.leads?.at(-1);
    const previous = lead ?? s.back.boss;
    const switched = (previous?.who && previous.who !== k.boss) ||
      (previous?.model && k.model && previous.model !== k.model);
    // 只有缺少轮次记录的旧对话才把默认窗口视为占位值，实测也可能正好是 20 万。
    if (switched || !Number.isSafeInteger(k.cap) || k.cap <= 0 || (!lead && k.cap === WINDOW)) {
      const listed = modelCap(members.get(k.boss), k.model);
      const cap = Number.isSafeInteger(listed) && listed > 0 ? listed : WINDOW;
      if (cap !== k.cap) {
        k.cap = cap;
        ctx.store.saveTalk(s, true);
      }
    }
    if (k.away && !s.back.round) {
      k.state = "done";
      delete k.away;
      over(s);
    }
    const native = s.back.boss?.who === k.boss && subscription(ctx, members.get(k.boss)) ? s.back.boss.id : undefined;
    if (native !== k.native) {
      s.back.beforeTurn = { pos: 0 };
      delete s.back.cursor;
      delete k.away;
      if (native) k.native = native;
      else delete k.native;
      ctx.store.saveTalk(s, true);
    }
    // 只重排没有收到引擎回执的编号。后续输出可能来自更早的输入。
    if (s.back.sent?.length) {
      const ids = new Set(ctx.store.thread(k.id).filter(x => x.t === "me").map(x => x.id));
      s.back.queue.unshift(...s.back.sent.filter(id => ids.has(id) && !s.back.queue.includes(id)));
    }
    delete s.back.sent;
    if ((quit || s.back.manual) && k.quotaWait) {
      delete k.quotaWait;
      s.back.manual = true;
      k.state = "done";
      ctx.store.commit(s);
    }
    if (k.quotaWait) {
      lively(ctx, s).halt = "quota";
      // 构造 Pool 时服务器还不能接收状态推送。
      queueMicrotask(() => {
        if (!ctx.closing && k.quotaWait && ctx.store.talks.get(k.id) === s) waitLead(ctx, s);
      });
    } else if (s.back.manual) lively(ctx, s).halt = "quit";
    if (!asked && k.state === "done" && (!s.back.queue.length || s.back.manual)) {
      if (s.back.inbox.length) lively(ctx, s).halt = "quit";
      continue;
    }
    // 未回执的原始输入留到答题时一起送，避免在用户回答前重新启动总控。
    if (asked && !k.away && !s.back.reply && k.jobs.every((j) => j.ext || isDone(j))) {
      delete s.back.turning;
      reopen();
      k.state = "wait";
      continue;
    }
    const held = s.back.held;
    // 失败待确认、等额度和仍在运行的任务可能同时存在，分别恢复。
    const unfinished = k.jobs.filter((j) => !j.ext && !isDone(j));
    const blocked = unfinished.filter(j => j.blocked && held?.[j.id]);
    const rest = unfinished.filter(j => !blocked.includes(j));
    for (const job of blocked) {
      const { tried, ...h } = held![job.id]!;
      const plan: Plan = { ...h, s, job, tried: new Set(tried), fixed: true, started: true };
      ctx.plans.set(job.id, plan);
      job.state = "wait";
    }
    if (blocked.length) restoreCodexFailureAsk(ctx, s);
    if (!pending.length && blocked.length && !rest.length && !s.back.queue.length && !s.back.reply && !s.back.inbox.length && !s.back.turning) {
      reopen();
      k.state = "wait";
      ctx.store.saveTalk(s, true);
      continue;
    }
    // 总控断在原地时，压着的消息和交回也不能触发崩溃重试。
    const paused = k.quotaWait || s.back.manual;
    if (!quit && !s.back.manual && !pending.length && (paused || (rest.length && !s.back.queue.length && !s.back.reply && !s.back.inbox.length && !s.back.turning)) &&
      rest.every(j => j.hold && held?.[j.id])) {
      reopen();
      for (const j of rest) {
        const { tried, ...h } = held![j.id]!,
          plan: Plan = { ...h, s, job: j, tried: new Set(tried), fixed: true };
        ctx.plans.set(j.id, plan);
      }
      queueMicrotask(() => pump(ctx));
      continue;
    }
    for (const id of [k.id, ...k.ses.map((x) => x.id)])
      for (const it of ctx.store.thread(id)) {
        if (it.t === "say" && it.live) {
          const { live: _, ...rest } = it;
          ctx.store.item(id, rest);
        }
        if (it.t === "steps") for (const x of it.list) if (x.ok === undefined) ctx.store.step(id, it.id, { ...x, ok: false });
      }
    delete s.back.cursor;
    const turning = s.back.turning,
      cut = (l: Job[]) => {
        for (const j of l) {
          delete j.hold;
          Object.assign(j, { state: "done", cut: "quit", to: k.touched });
          s.back.inbox.push(j.id);
        }
      };
    delete s.back.turning;
    if (!quit && !s.back.manual && !k.away && (pending.length || (s.back.falls ?? 0) < 3)) {
      if (!pending.length) s.back.falls = (s.back.falls ?? 0) + 1;
      // 出图不重来：那边可能还在生成，再要一次就是再花一次钱
      cut(rest.filter((j) => !held?.[j.id]));
      reopen();
      for (const j of rest)
        if (!isDone(j)) {
          const { tried, ...h } = held![j.id]!,
            plan: Plan = { ...h, s, job: j, tried: new Set(tried), fixed: true, ...(!j.hold ? { again: true } : {}) };
          ctx.plans.set(j.id, plan);
        }
      for (const entry of pending) {
        const plan = entry.job ? ctx.plans.get(entry.job) : undefined;
        if (entry.job && !plan) continue;
        if (plan) plan.started = false;
        (ctx.parked ??= []).push(() => {
          if (plan ? !ctx.plans.has(plan.job.id) : lively(ctx, s).halt) return;
          if (plan) plan.started = true;
          park(ctx, s, entry, plan);
        });
      }
      if (s.back.speaking) {
        delete s.back.speaking;
        s.back.reply = [
          s.back.reply,
          "The app was closed while voice clips were being made. Some files may exist. Do not make them again without asking.",
        ]
          .filter(Boolean)
          .join("\n\n");
      }
      (ctx.parked ??= []).push(() => {
        if (lively(ctx, s).halt || !ctx.store.talks.has(k.id)) return;
        if (s.back.falls) {
          lively(ctx, s).stable = setTimeout(() => {
            if (ctx.closing || !s.back.falls || ctx.store.talks.get(k.id) !== s) return;
            delete s.back.falls;
            ctx.store.saveTalk(s, true, true);
          }, 10 * MIN).unref();
        }
        addNote(ctx, k.id, { k: "back" });
        begin(ctx, s);
        settle(ctx, s, !!turning && !asked);
      });
      k.state = "work";
      ctx.store.saveTalk(s, true, true);
      continue;
    }
    const interrupted = new Set(s.back.interrupted);
    for (const j of rest) if (held?.[j.id]) interrupted.add(j.id);
    s.back.interrupted = [...interrupted];
    cut(rest);
    delete s.back.speaking;
    lively(ctx, s).halt = "quit";
    s.back.manual = true;
    reopen();
    k.state = blocked.length || asked ? "wait" : "done";
    cutItem(ctx, s, "quit", "");
    ctx.store.saveTalk(s, true, true);
  }
}

/** 上次剩下的进程清干净了：把没做完的接上。 */
export function carryOn(ctx: PoolState) {
  const l = ctx.parked;
  if (!l || ctx.closing) return;
  try {
    for (const fn of l) {
      try { fn(); }
      catch { ctx.o.log("对话恢复异常"); }
    }
  } finally {
    ctx.parked = undefined;
    pump(ctx);
  }
}

/** 还有没做完的几段，等人点头的也算：外壳没了，后台靠它决定要不要留下。停着等额度、等你答的不算，存着就行。 */
export function goingCount(ctx: PoolState) {
  return [...ctx.store.talks.values()].filter((s) => {
    const l = ctx.live.get(s);
    return (
      !!(l?.run || l?.starting || l?.voice || l?.waits.size) ||
      (!!ctx.parked && s.talk.state === "work") ||
      (!s.talk.away && !l?.halt && s.talk.jobs.some((j) => !j.ext && !isDone(j) && !j.hold))
    );
  }).length;
}

/** 正在干活的有几段。 */
export function busyCount(ctx: PoolState) {
  return [...ctx.store.talks.values()].filter((s) => {
    const l = ctx.live.get(s);
    return (
      s.talk.state === "work" &&
      !s.talk.away &&
      (!!(l?.run || l?.starting || l?.voice) || s.talk.jobs.some((j) => !j.ext && !isDone(j) && !j.hold))
    );
  }).length;
}

/** 这条线是不是真有：主对话，或者某段对话里的子 agent。 */
export function knownThread(ctx: PoolState, id: string) {
  return ctx.store.talks.has(id) || [...ctx.store.talks.values()].some((s) => s.talk.ses.some((x) => x.id === id));
}

/** 退出：先把现在的样子存下来，再停。停的时候陆续回来的「被叫停了」不记，下次打开才知道哪些没做完。quit：是人要停的，下次打开等他点，不自己接着做。 */
export function shut(ctx: PoolState, quit = true) {
  if (ctx.closing) return;
  if (quit) {
    for (const s of ctx.store.talks.values()) {
      const active = s.talk.jobs.filter(j => !j.ext && !isDone(j) && !j.cut && ctx.plans.has(j.id));
      if (active.length) {
        s.back.interrupted = [...new Set([...(s.back.interrupted ?? []), ...active.map(j => j.id)])];
        ctx.store.saveTalk(s, true);
      }
      if (!s.talk.quotaWait) continue;
      delete s.talk.quotaWait;
      s.back.manual = true;
      if (s.talk.jobs.every(j => j.ext || isDone(j))) s.talk.state = "done";
      ctx.store.commit(s);
    }
    ctx.store.base.quit = true;
    ctx.store.saveBase();
  }
  ctx.closing = true;
  clearInterval(ctx.timer);
  clearTimeout(ctx.spendTimer);
  ctx.reload?.stop();
  ctx.scanner.acp?.close();
  ctx.desktop?.stop();
  ctx.store.freeze();
  for (const id of [...ctx.waits.keys()]) close(ctx, id);
  for (const s of ctx.store.talks.values()) {
    const l = ctx.live.get(s);
    if (!l) continue;
    clearTimeout(l.stable);
    for (const wait of l.waits.values()) wait.cancel();
    l.cancelQuota?.("shutdown");
    l.run?.stop();
    l.voice?.abort();
    for (const r of l.jobs.values()) r.stop();
  }
}
