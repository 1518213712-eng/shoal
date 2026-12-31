import { askJobs } from "../../../../product/asks";
import { codexOnly, type ItemOf, type Job, type Why } from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { clip, firstLine, sessionGone } from "../../engine/text";
import { INTERNAL, type RunEnd, type RunEvents } from "../../engine/types";
import {
  ASK,
  skillList,
  dispatchNudge,
  dispatchNow,
  DISPATCH,
  LEAD,
  TEAM,
  lanesText,
  laneUpdate,
  memoUpdate,
  projectText,
  REMEMBER,
  REPORT,
  resultsText,
  SOLO,
  SPEAK,
  STOP,
  TITLE,
  ultraNote,
} from "../prompts";
import { Scribe } from "../scribe";
import { newId, type Saved } from "../store";
import { delivery, sameDelivery, isDone, skillUpdate, lively, PoolState } from "./state";
import { getMember, nameOf, usable, leadEffort, leadFast, leadUltra, modelCap } from "./models";
import { lanesOf } from "./lanes";
import { mirror, handoff, checkpoint } from "./sync";
import { me, unanswered, words } from "./messages";
import { cutItem, over, holdForDisk, progress } from "./control";
import { run } from "./run";
import { waitLead } from "./quotaWait";
import { park, reconnect, checkpointText } from "./pause";
import { pump } from "./jobs";
import { digest } from "./tools";

// ---------- 推进 ----------
export function refresh(ctx: PoolState, s: Saved) {
  const l = lively(ctx, s),
    k = s.talk,
    busy = !!l.voice || k.jobs.some((j) => !j.ext && !isDone(j));
  for (const j of k.jobs) if (!j.ext && !isDone(j)) j.state = ctx.asks.some((a) => askJobs(a).includes(j.id)) ? "wait" : "work";
  k.state = ctx.asks.some((a) => a.talk === k.id) ? "wait" : l.run || l.starting || l.waits.has("") || k.quotaWait || busy ? "work" : "done";
  k.touched = Date.now();
  ctx.store.saveTalk(s);
}

type Resume = boolean | "manual";

// 唯一能开启总控回合的入口。手动继续和断电恢复可能没有新消息。
export function settle(ctx: PoolState, s: Saved, resume: Resume = false) {
  if (ctx.closing) return;
  const l = lively(ctx, s),
    b = s.back,
    busy = !!l.voice || s.talk.jobs.some((j) => !j.ext && !isDone(j));
  if (!l.run && !l.starting && !l.waits.has("") && !l.halt && ctx.store.talks.has(s.talk.id)) {
    if (resume && !b.open) return void turn(ctx, s, resume);
    // 停着等额度的不算：可能要等几个小时，别的活做完了先交回去
    const going = !!l.voice || s.talk.jobs.some((j) => !j.ext && !isDone(j) && !j.hold);
    if (b.queue.length || b.reply || (b.inbox.length && !going && !b.open)) return void turn(ctx, s);
    if (!busy && !b.open && b.round) {
      const jobs = s.talk.jobs.filter((j) => j.from >= b.round),
        files = new Set([...l.files, ...jobs.flatMap((j) => j.files)]);
      ctx.store.item(s.talk.id, {
        id: newId("i"),
        at: Date.now(),
        t: "end",
        ms: Date.now() - b.round,
        jobs: jobs.length,
        files: files.size,
      });
      over(s);
      l.files.clear();
      checkpoint(ctx, s);
      void ctx.o.accounts.fresh?.([...new Set([s.talk.boss, ...jobs.map((j) => j.who)])]).catch(() => undefined);
      if (ctx.settings.sync?.claude !== "manual") {
        handoff(ctx, s);
        mirror(ctx, s);
      }
    }
  }
  refresh(ctx, s);
}

/** 总控说一轮。出了意料之外的错也要收住，不然这段对话一直显示在做，停也停不掉。 */
async function turn(ctx: PoolState, s: Saved, again: Resume = false): Promise<void> {
  const back: { undo?: () => void } = {};
  try {
    await speak(ctx, s, again, back);
  } catch (e) {
    const l = lively(ctx, s);
    l.run?.stop();
    l.run = undefined;
    back.undo?.();
    // 异常信息里可能含有启动参数或对话内容。
    ctx.o.log("总控回合异常中断");
    cutTurn(ctx, s, "error", (e as Error).message);
  } finally {
    if (ctx.autoLeads.delete(s)) pump(ctx);
  }
}

function clearTurn(ctx: PoolState, s: Saved) {
  const l = lively(ctx, s);
  l.starting = false;
  delete l.active;
  delete l.dispatchOff;
  delete l.priorJobs;
  delete s.back.turning;
}

async function speak(ctx: PoolState, s: Saved, again: Resume, back: { undo?: () => void }): Promise<void> {
  const l = lively(ctx, s),
    b = s.back,
    k = s.talk,
    p = ctx.store.project(k.project);
  if (l.run || l.starting || !p || ctx.closing) return;
  const paused = again === "manual" ? l.guidance : undefined;
  delete l.guidance;
  // 只合并连续且设置完全相同的消息。启动和重试期间也固定这份选择。
  const base = b.next ?? k, next = (id: string) => b.deliveries?.[id] ?? base;
  const active = (l.active = delivery(b.queue.length ? next(b.queue[0]!) : base));
  delete b.next;
  // 分工面板可能已改了 k.model，以上一轮实际使用的模型为准。
  const m = getMember(ctx, k.boss);
  const previousModel = k.leads?.at(-1)?.model ?? b.boss?.model ?? k.model;
  if (previousModel !== active.model || !Number.isSafeInteger(k.cap) || k.cap <= 0)
    k.cap = modelCap(m, active.model);
  Object.assign(k, active);
  if (!again) delete l.odd;
  if (again) l.priorJobs = new Set(k.jobs.filter(j => j.from >= b.round && !j.cut).map(j => j.id));
  l.starting = true;
  s.back.turning = true;
  refresh(ctx, s);
  const solo = k.mode === "solo";
  if (solo) l.dispatchOff = true;
  if (!m) {
    cutTurn(ctx, s, "error", t("{name} 已被移除，请更换总控后继续", { name: k.boss }));
    return;
  }
  if (m.state === "checking") {
    clearTurn(ctx, s);
    park(ctx, s, { why: "checking", who: m.id, since: Date.now(), tries: 0 });
    void ctx.o.accounts.check().catch(() => undefined);
    return;
  }
  if (codexOnly(active.effort) || active.fast || active.ultracode) {
    try {
      leadEffort(ctx, m, active.model, active.model, active.effort);
      leadFast(ctx, m, active.model, active.model, active.fast);
      leadUltra(ctx, m, active.model, active.model, active.ultracode);
    } catch (e) {
      cutTurn(ctx, s, "error", (e as Error).message);
      return;
    }
  }
  const split = b.queue.findIndex((id) => !sameDelivery(active, next(id)));
  const sent = b.queue.splice(0, split < 0 ? b.queue.length : split),
    got = b.inbox.splice(0),
    hush = (b.quiet ?? []).splice(0),
    reply = b.reply;
  const undo = (back.undo = () => {
    b.queue.unshift(...sent.filter(id => b.sent?.includes(id)));
    b.inbox.unshift(...got);
    (b.quiet ??= []).unshift(...hush);
    if (reply) b.reply = reply;
    delete b.sent;
  });
  delete b.reply;
  b.sent = [...sent];
  for (const id of sent) {
    const it = me(ctx, s, id);
    if (it?.wait) {
      const { wait: _, soon: __, later: ___, ...rest } = it;
      ctx.store.item(k.id, { ...rest, at: Date.now() });
    }
  }
  if (!ctx.store.commit(s)) {
    undo();
    clearTurn(ctx, s);
    return holdForDisk(ctx, s);
  }
  const said = sent.map((id) => me(ctx, s, id)).filter((x) => !!x),
    members = ctx.o.accounts.members();
  // 这一轮总控用的模型和强度：和上一条不一样才记一条，总览里靠它写「当时用的是哪个」
  const was = k.leads?.at(-1);
  if (
    !was ||
    was.who !== k.boss ||
    was.model !== active.model ||
    was.effort !== active.effort ||
    !!was.fast !== !!active.fast ||
    !!was.ultracode !== !!active.ultracode
  ) {
    (k.leads ??= []).push({
      at: was ? Date.now() : k.at,
      who: k.boss,
      model: active.model,
      effort: active.effort,
      fast: active.fast,
      ultracode: active.ultracode,
    });
    if (k.leads.length > 60) k.leads.splice(1, 1);
    // 对话里也留一行：翻记录的时候看得到是从哪儿换的
    if (was)
      addNote(ctx, k.id, {
        k: "lead",
        from: was.who,
        to: k.boss,
        model: active.model,
        effort: active.effort,
        fast: active.fast,
        ultracode: active.ultracode,
      });
  }
  if (b.lastMode && b.lastMode !== k.mode) {
    const note = { k: "lead" as const, from: k.boss, to: k.boss, model: active.model, effort: active.effort, mode: k.mode };
    addNote(ctx, k.id, note);
  }
  delete b.lastMode;
  const lanesForTurn = solo ? [] : lanesOf(ctx, k),
    jobsBefore = k.jobs.length;
  // 手动继续会重开回合，只有原请求留下计数且没夹带新消息时才接着算。
  const watch = !solo && (again ? !!paused && !sent.length : said.length > 0) &&
    !reply && !got.length && !hush.length &&
    !k.jobs.some(j => !j.ext && (!isDone(j) || j.from >= b.round));
  const available = () => {
    const lanes = lanesOf(ctx, k);
    return lanes.length > 0 && (lanes.some(lane => [...lane.team, ...lane.spare].some(slot => usable(ctx, slot.who, slot.model))) ||
      ctx.o.accounts.members().some(m => m.agent?.call && usable(ctx, m.id)));
  };
  const nudge = watch && l.ownSteps && available() ? dispatchNudge(l.ownSteps) : "";
  delete l.ownSteps;
  const calls = new Set<string>();
  const guidance = paused ?? { steps: 0, nextCheck: 5, attempts: 0, confirmed: 0 };
  if (watch) l.guidance = guidance;
  const work: RunEvents["step"] = (id, verb, what) => {
    if (l.halt || ctx.closing || l.dispatchOff || k.mode !== "split" || k.jobs.length !== jobsBefore) return;
    if (verb === "think" || calls.has(id) ||
        /^(?:.*__)?read_skill\b/i.test(what) ||
        (verb === "tool" && /^(?:.*__)?(?:ToolSearch|TodoWrite|TaskCreate|TaskUpdate|update_plan|dispatch)\b/i.test(what)) ||
        (verb === "read" && /(?:^|[/\\])SKILL\.md(?:$|\s)/i.test(what))) return;
    calls.add(id);
    guidance.steps++;
    if (guidance.steps < guidance.nextCheck || guidance.attempts >= 2 || b.open || b.reply || b.queue.length || l.unheard.length ||
        (l.dispatching && !l.dispatching.signal.aborted) ||
        ctx.asks.some(a => a.talk === k.id) || !available()) return;
    // 先占次数，兼容同步回执。拒收、没回显与已读未派都只再试一次。
    guidance.nextCheck = guidance.steps + 5;
    guidance.attempts++;
    l.run?.say(dispatchNow(guidance.attempts > 1), INTERNAL);
  };
  let end: RunEnd = { ok: false, why: "error" },
    odd = false,
    scribe!: Scribe;
  for (let retry = 0; ; retry++) {
    const fresh = !b.boss?.id || b.boss.who !== k.boss,
      first = !ctx.store.thread(k.id).some((x) => x.t === "say");
    if (fresh) {
      b.boss = { who: k.boss, model: k.model };
      k.used = 0;
      if (k.native) {
        ctx.desktop?.remove(k.native);
        (b.previous ??= []).push(k.native);
        delete k.native;
        ctx.store.saveTalk(s);
      }
    }
    const nat = b.boss!,
      lanes = solo
        ? ""
        : lanesText(
            lanesForTurn,
            members,
            (id, model) => usable(ctx, id, model),
            (id, model) => (model ? ctx.o.accounts.modelLeft?.(id, model) : undefined) ?? ctx.o.accounts.left(id),
          ),
      memo = p.memo.filter((x) => !x.off);
    const lean = ctx.settings.lean,
      skills = skillList(ctx.skills.selected());
    const prior = nat.told,
      beforeSolo = nat.solo,
      info = projectText(p);
    const memory = memoUpdate(memo, fresh ? undefined : prior?.memo);
    const parts: string[] = [];
    if (fresh) {
      parts.push(info, lanes, memory.text, skills.text, digest(ctx, s, [...sent, ...b.queue], [...got, ...hush]));
      if (first && (memo.length || k.from))
        addNote(
          ctx,
          k.id,
          {
            k: "bring",
            notes: memo.filter((x) => !x.file).length,
            files: memo.filter((x) => x.file).length,
            ...(k.from ? { talk: ctx.store.talks.get(k.from.id)?.talk.title ?? "" } : {}),
          },
          said[0]?.at,
        );
    } else {
      if (!prior || nat.solo !== solo)
        parts.push(solo ? "From now on do all the work yourself. Do not dispatch. Already assigned jobs will report back. Do not redo them." : `From now on you lead a team. Only you talk to the user.\n\n${TEAM}`);
      if (prior?.project && prior.project !== info) parts.push(info);
      if (!solo) parts.push(laneUpdate(nat.solo === solo ? prior?.lanes : undefined, lanes));
      parts.push(skillUpdate(prior, skills), memory.text);
    }
    nat.solo = solo;
    const told = nat.told = { lanes, skills: skills.text, revision: skills.revision, memo: memory.keys, project: info,
      computerUse: prior?.computerUse };
    // 要等拿到本轮启动环境才能决定入口，给它留在用户消息之前。重试复用同一位置。
    const desktop = parts.push("") - 1;
    let pending: string | undefined, compacted = false;
    const delivered = () => {
      if (pending) told.computerUse = pending;
    };
    const done = [...got, ...hush].map((id) => k.jobs.find((j) => j.id === id)).filter((j): j is Job => !!j);
    if (done.length)
      parts.push(
        resultsText(
          done.map((job) => ({
            n: num(s, job),
            job,
            name: nameOf(ctx, job.who),
            ...(job.cut ? { error: job.result ?? job.cut } : {}),
          })),
        ),
      );
    if (again) parts.push(checkpointText(ctx, s));
    if (reply) parts.push(reply);
    // 等额度的会自己接着做；出错断掉的要用户点了才动，两种不能说成一种，不然总控会一直干等
    const idle = k.jobs.filter((j) => j.hold && !isDone(j)),
      broke = idle.filter((j) => j.blocked && j.blocked.why !== "quota"),
      names = (jobs: Job[]) => jobs.map((j) => `${num(s, j)} "${j.title}" (${nameOf(ctx, j.who)})`).join(", ");
    if (idle.length > broke.length)
      parts.push(
        `Paused, out of quota. They resume by themselves or the user hands them over. Do not redo them: ${names(
          idle.filter((j) => !broke.includes(j)),
        )}`,
      );
    if (broke.length)
      parts.push(
        `Broke off with an error and wait for the user, who has been asked to continue them or hand them over. ` +
          `Say so in your reply. Do not redo them: ${names(broke)}`,
      );
    if (nudge) parts.push(nudge);
    if (active.ultracode) parts.push(ultraNote(solo));
    if (said.length) parts.push(unanswered(ctx, s), words(said));
    // 标题还是第一句话截出来的：第一轮让它顺手起一个短的
    const naming = first && !!k.auto && !again;
    if (naming) parts.push(TITLE);
    scribe = new Scribe(ctx.store, k.id);
    const tools = [
      ...(solo ? [] : [DISPATCH, STOP, REPORT]),
      ASK,
      ...(ctx.o.accounts.speaker?.() ? [SPEAK] : []),
      ...(p.keep ? [REMEMBER] : []),
    ];
    end = await run(ctx, s, {
      m,
      lean,
      skillFiles: skills.refs.map((x) => x.file),
      ...active,
      system: `${solo ? SOLO : LEAD}${m.agent ? `\n\n${m.agent.job}` : ""}`,
      prompt: (instructions) => {
        pending = instructions !== prior?.computerUse ? instructions : undefined;
        parts[desktop] = pending ?? "";
        return parts.filter(Boolean).join("\n\n");
      },
      accepted: delivered,
      work: watch ? work : undefined,
      reminded: (ok) => { if (ok && guidance.confirmed < guidance.attempts) guidance.confirmed++; },
      compact: () => {
        // 即使这一轮随后中断，回滚时也不能恢复压缩前的记录。
        compacted = true;
        delete nat.solo;
        pending = undefined;
        told.computerUse = undefined;
        if (prior) delete prior.computerUse;
      },
      nat,
      tools,
      scribe,
      cwd: p.path,
      used: (n) => {
        k.used = n;
      },
      hold: (r) => {
        l.run = r;
        l.starting = false;
        if (l.halt) r.stop();
      },
      ...(naming
        ? {
            title: (v: string) => {
              const name = clip(v.replace(/^[\s"'「『《#*]+|[\s"'」』》*。.]+$/g, ""), 40);
              if (name && k.auto) {
                k.title = name;
                ctx.store.saveTalk(s);
              }
            },
          }
        : {}),
    });
    // 没有送达就不能把增量记成已读，下次重试还要带上。
    if (!end.ok && !scribe.any) {
      nat.told = prior;
      if (!compacted) nat.solo = beforeSolo;
    } else delivered();
    l.run = undefined;
    l.starting = true;
    for (const f of scribe.files) l.files.add(f);
    // 插进去的话它没来得及读就结束了：放回去，下一轮开头再说
    b.queue.unshift(...l.unheard.splice(0));
    // 一个字没回就断了。那家说会话没了（清理过、坏了），就带着结论新开一次；没这么说的先在原会话重试，两次都不行才当它坏了
    odd = !end.ok && !end.stopped && !end.rejected && !end.signal && !end.silent && end.why === "error" && !scribe.any && (!sent.length || sent.every(id => b.sent?.includes(id))) && k.jobs.length === jobsBefore && !fresh && !retry && !l.halt;
    if (odd && (sessionGone(end) || (l.odd ?? 0) >= 2)) {
      ctx.o.log("原会话接不上，带着结论换新会话");
      delete l.odd;
      delete nat.id;
      continue;
    }
    break;
  }
  if (l.halt !== "you" || l.dispatchOff || k.mode !== "split" || k.jobs.length !== jobsBefore ||
      b.queue.length || b.reply || b.inbox.length || b.quiet?.length) delete l.guidance;
  // 不能中途收话的引擎只在下次自然发话时补提示，不为此唤醒或打断总控。
  if (watch && end.ok && !end.stopped && !l.halt && !l.dispatchOff && k.mode === "split" && k.jobs.length === jobsBefore &&
      (guidance.steps >= 12 || guidance.confirmed < guidance.attempts) && available()) l.ownSteps = guidance.steps;
  clearTurn(ctx, s);
  if (!end.ok && !scribe.any && k.jobs.length === jobsBefore) undo();
  delete b.sent;
  if (b.deliveries && (end.ok || scribe.any)) {
    const waiting = new Set(b.queue);
    for (const id of Object.keys(b.deliveries)) if (!waiting.has(id)) delete b.deliveries[id];
    if (!waiting.size) delete b.deliveries;
  }
  if (scribe.last) k.end = clip(firstLine(scribe.last), 300);
  if (end.ok) progress(ctx, s);
  if (end.ok || end.stopped) l.retries.delete("");
  if (end.ok || end.stopped || scribe.any) delete l.odd;
  if (!end.ok) {
    if (!end.stopped && !l.halt) {
      if (!ctx.closing && reconnect(ctx, s, end, undefined, odd)) return;
      l.retries.delete("");
      if (end.crowded) return cutTurn(ctx, s, "error", end.error ?? "");
      if (end.why === "net") return cutTurn(ctx, s, "net", t("连续重试三次仍无法连接，请稍后再试"));
      if (end.why === "login") return cutTurn(ctx, s, "error", t("多次重连仍无法确认登录状态，请稍后再试"));
      if (end.why === "plan") ctx.o.accounts.barred?.(k.boss, t("当前套餐不支持此项"));
      return cutTurn(ctx, s, end.why ?? "error", end.error ?? "");
    }
  }
  settle(ctx, s);
  if (!ctx.closing && !ctx.store.commit(s)) holdForDisk(ctx, s);
}

function cutTurn(ctx: PoolState, s: Saved, why: Why, text: string) {
  clearTurn(ctx, s);
  lively(ctx, s).halt = why;
  cutItem(ctx, s, why, text);
  if (why === "quota") return waitLead(ctx, s);
  s.back.manual = true;
  settle(ctx, s);
  if (!ctx.closing && !ctx.store.commit(s)) holdForDisk(ctx, s);
}

export function addNote(ctx: PoolState, thread: string, note: ItemOf<"note">["note"], at = Date.now()) {
  ctx.store.item(thread, { id: newId("i"), at, t: "note", note });
}

export function num(s: Saved, j: Job) {
  return `j${s.talk.jobs.indexOf(j) + 1}`;
}
