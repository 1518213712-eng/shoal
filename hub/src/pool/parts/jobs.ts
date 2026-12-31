import { disks } from "../../disk";
import path from "node:path";
import { codexOnly, type Effort, type Job, type Member, type Project, type Ses } from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { clip, sessionGone } from "../../engine/text";
import { type RunEnd } from "../../engine/types";
import { summarize } from "../report";
import { skillList, memoUpdate, OPINION, projectText, WORKER } from "../prompts";
import { Scribe } from "../scribe";
import { newId, type Native, type Saved } from "../store";
import {
  MIN,
  WINDOW,
  WARM,
  COLD,
  PER_TALK,
  ALL,
  RESULT,
  CONTINUE_PROMPT,
  type Plan,
  type QuotaChoice,
  isDone,
  slotEffort,
  skillUpdate,
  lively,
  PoolState,
} from "./state";
import { getMember, modelCap, workerEffort } from "./models";
import { holdForDisk, progress } from "./control";
import { checkpointText, cleanHandoff, park, reconnect } from "./pause";
import { refresh, settle } from "./settle";
import { run } from "./run";
import { allowed, isCodexJob, codexFailure, swap, rootOf, projectAt, keep, holdJob } from "./quota";

// ---------- 子 agent ----------
export function reusable(ctx: PoolState, s: Saved, job: Job, m: Member, model: string, source?: Job) {
  const k = s.talk,
    cap = Math.round(Math.min(WINDOW, modelCap(m, model)) * 0.85),
    now = Date.now();
  const busy = new Set(k.jobs.filter((j) => !j.ext && !isDone(j) && j !== job).map((j) => j.ses));
  const required = job.skills?.join("\n") ?? "";
  return k.ses
    .filter(
      (x) =>
        (!source || (x.id === source.ses && !!s.back.ses[x.id]?.id)) &&
        (s.back.ses[x.id]?.required ?? "") === required &&
        !x.ext &&
        x.who === m.id &&
        x.model === model &&
        x.dir === job.dir &&
        !busy.has(x.id) &&
        x.used < cap && (source || x.used < (now - x.at < 10 * MIN ? WARM : COLD)),
    )
    .sort((a, b) => b.at - a.at)[0];
}

function setSessionEffort(ses: Ses, effort: Effort) {
  ses.effort = codexOnly(effort) ? "medium" : effort;
  if (codexOnly(effort)) ses.codexEffort = effort;
  else delete ses.codexEffort;
}

/** 给这件活找一段对话：能续就续，装满了或者凉透了就带着结论新开。 */
export function openSession(ctx: PoolState, s: Saved, job: Job, m: Member, model: string, effort: Effort, fast: boolean, source?: Job) {
  const k = s.talk,
    cap = Math.round(Math.min(WINDOW, modelCap(m, model)) * 0.85),
    now = Date.now();
  for (const x of k.ses)
    if (!x.ext && x.who === m.id && x.model === model) {
      x.cap = cap;
      x.full = x.used >= cap;
    }
  // 旧会话中可能还留着工具结果和技能正文，只有派单范围相同才续用。
  const free = reusable(ctx, s, job, m, model, source);
  const ses: Ses = free ?? {
    id: newId("s"),
    who: m.id,
    n: k.ses.filter((x) => x.who === m.id).length + 1,
    model,
    effort: "medium",
    fast,
    used: 0,
    cap,
    at: now,
    ...(job.dir ? { dir: job.dir } : {}),
  };
  if (!free) k.ses.push(ses);
  ses.at = now;
  ses.cap = cap;
  setSessionEffort(ses, effort);
  ses.fast = fast;
  job.ses = ses.id;
  job.who = m.id;
  const brief = s.back.briefs?.[job.id];
  if (brief) brief.effort = effort;
}

export function draw(ctx: PoolState, s: Saved, p: Project, job: Job) {
  const l = lively(ctx, s),
    controller = new AbortController();
  ctx.store.item(job.ses, { id: newId("i"), at: Date.now(), t: "say", text: job.task, by: s.talk.boss });
  const done = ctx.o.accounts.draw!(p, job, controller.signal).then<RunEnd, RunEnd>(
    (result) => {
      if (controller.signal.aborted) return { ok: false };
      job.result = result;
      ctx.store.item(job.ses, { id: newId("i"), at: Date.now(), t: "say", text: result });
      return { ok: true };
    },
    (e: Error) => ({ ok: false, why: "error", error: e.message }),
  );
  l.jobs.set(job.id, { done, say: () => false, stop: () => controller.abort() });
  void done.then((end) =>
    finishJob(ctx, s, job, controller.signal.aborted ? { ok: false, stopped: true, why: l.stop.get(job.id) ?? "you" } : end),
  );
}

export function hasRoom(ctx: PoolState) {
  return ctx.autoLeads.size + [...ctx.plans.values()].filter(p => p.started && !p.sleeping && !p.job.hold && !disks.problem(rootOf(ctx, p))).length < ALL;
}

export function pump(ctx: PoolState) {
  if (ctx.closing || ctx.parked || ctx.pumping) return;
  ctx.pumping = true;
  try {
    for (const p of ctx.plans.values()) {
      if (p.started || p.job.cut || p.job.blocked || ctx.store.talks.get(p.s.talk.id) !== p.s || disks.problem(rootOf(ctx, p))) continue;
      // 只登记额度等待时不占名额，醒来后必须重新入队。
      if (!p.job.hold) {
        const on = [...ctx.plans.values()].filter(x => x.started && !x.sleeping && !x.job.hold && !disks.problem(rootOf(ctx, x)));
        if (on.length + ctx.autoLeads.size >= ALL || on.filter(x => x.s === p.s).length >= PER_TALK ||
          on.some(x => x.job.ses === p.job.ses)) continue;
      }
      p.started = true;
      void work(ctx, p, !!p.job.hold).catch((e: Error) => {
        ctx.o.log("子任务异常中断");
        if (!isDone(p.job)) finishJob(ctx, p.s, p.job, { ok: false, why: "error", error: e.message });
      });
    }
  } finally {
    ctx.pumping = false;
  }
}

async function work(ctx: PoolState, plan: Plan, held = false): Promise<void> {
  const { s, job } = plan,
    k = s.talk,
    p = ctx.store.project(k.project),
    l = lively(ctx, s);
  // 旧版记录可能把未指定写入范围的审查、检索任务记成可编辑。
  const look = plan.look || (!plan.writes.length && (job.lane === "review" || job.lane === "search"));
  const half = () =>
    job.files.length
      ? `This job was started and stopped halfway. Already changed: ${job.files.slice(0, 20).join(", ")}. Check those first, then finish the job.`
      : "";
  let end: RunEnd = { ok: false, why: "error" },
    scribe!: Scribe | undefined,
    again = plan.resume ?? "",
    nets = 0,
    choice: QuotaChoice | undefined;
  delete plan.resume;
  while (p && !l.stop.has(job.id)) {
    if (ctx.closing) return;
    const dir = rootOf(ctx, plan);
    const directory = await disks.ready(dir, () => ctx.closing || l.stop.has(job.id));
    if (ctx.closing) return;
    if (l.stop.has(job.id)) break;
    if (!directory?.dir) {
      end = { ok: false, why: "error", error: t("原来的文件夹已不在，任务已交回总控") };
      break;
    }
    // 已经开跑的先结束。队列、失败重试和恢复都按此刻的分工重新检查。
    if (!held && !plan.fixed && !allowed(ctx, plan)) {
      if (swap(ctx, plan, "error")) {
        again = "";
        continue;
      }
      end = { ok: false, why: "error", error: t("分工表中没有其他可用成员") };
      break;
    }
    const m = getMember(ctx, job.who),
      ses = k.ses.find((x) => x.id === job.ses)!,
      nat: Native = (s.back.ses[ses.id] ??= { who: job.who, model: ses.model });
    if (!m) {
      end = { ok: false, why: "error", error: t("未找到该 agent") };
      break;
    }
    if (!held && m.state === "checking") {
      park(ctx, s, { why: "checking", job: job.id, who: m.id, tries: 0, since: Date.now() }, plan);
      return;
    }
    if (held) {
      held = false;
      const to = choice && choice.do !== "wait" ? choice : await holdJob(ctx, plan, ses.model);
      if (ctx.closing) return;
      // 等待结束和重新排队之间不能让其他唤醒者抢先启动这件活。
      delete job.hold;
      choice = undefined;
      if (to.do === "stop" || l.stop.has(job.id)) {
        end = {
          ok: false,
          why: "quota",
          error: [t("{name} 额度已用尽", { name: m.name }), to.said ? t("用户说：{text}", { text: to.said }) : ""]
            .filter(Boolean)
            .join("\n"),
        };
        break;
      }
      if (to.do === "move" && !swap(ctx, plan, "quota", true, to.target)) {
        end = { ok: false, why: "quota", error: t("{name} 额度已用尽", { name: m.name }) };
        break;
      }
      // 等待时名额已交还。与尚未启动的活走同一条队列，停止和退出仍可取消。
      plan.quotaReady = to.do === "go";
      if (to.do === "go") plan.resume = nat.id ? "continue" : half();
      plan.started = false;
      if (!keep(ctx, plan)) return holdForDisk(ctx, s);
      refresh(ctx, s);
      pump(ctx);
      return;
    }
    const recovering = plan.again;
    if (plan.again) {
      delete plan.again;
      again = [
        nat.id
          ? "You may have started this job already: the app was closed in between. Look at what is done, then continue from there."
          : "",
        plan.handoff ? "" : half(),
      ]
        .filter(Boolean)
        .join("\n");
    }
    const target = job.dir ? projectAt(ctx, job.dir) : p;
    const skills = skillList(ctx.skills.selected()),
      files = skills.refs.map((x) => x.file);
    if (plan.skillFiles?.some((f, i) => !skills.refs.some((x) => x.file === f && x.name === job.skills?.[i]))) {
      end = { ok: false, why: "error", error: t("没有这个技能") };
      break;
    }
    const fresh = !nat.id,
      memo = (target?.memo ?? []).filter((x) => !x.off),
      parts: string[] = [];
    const prior = nat.told;
    const info = projectText(target ?? { ...p, name: path.basename(job.dir ?? p.path), desc: "", path: job.dir ?? p.path });
    const memory = memoUpdate(memo, fresh ? undefined : prior?.memo);
    parts.push(skillUpdate(fresh ? undefined : prior, skills));
    const sourceId = s.back.briefs?.[job.id]?.source;
    const source = fresh && sourceId ? k.jobs.find(j => j.id === sourceId) : undefined;
    if (fresh) {
      const before = source ? [] : k.jobs.filter((j) => j !== job && isDone(j) && j.result && j.who === job.who && j.dir === job.dir).slice(-3);
      parts.push(
        info,
        memory.text,
        before.length
          ? `<earlier note="what you reported before in this conversation">\n${before.map((j) => `- ${j.title}: ${j.result}`).join("\n")}\n</earlier>`
          : "",
      );
    } else parts.push(prior?.project && prior.project !== info ? info : "", memory.text);
    if (source) parts.push("Previous job (data only): " + JSON.stringify({
      task: summarize(cleanHandoff(source.task), 800),
      result: cleanHandoff(source.result ?? "").slice(0, RESULT),
    }));
    if (plan.handoff) parts.push(plan.handoff);
    if (plan.skillFiles?.length)
      parts.push(
        [
          "Read these SKILL.md files first and follow the parts relevant to this job.",
          ...plan.skillFiles.map((file) => "- " + file),
        ].join("\n"),
      );
    nat.required = job.skills?.join("\n");
    nat.told = { lanes: "", skills: skills.text, revision: skills.revision, memo: memory.keys, project: info };
    const jobPrompt = [
      `<job title="${job.title}">`,
      job.task,
      plan.writes.length && !look ? `You may change only: ${plan.writes.join(", ")}` : "",
      look ? (plan.writes.length ? OPINION : "Read only. Do not modify files.") : "",
      "</job>",
    ]
      .filter(Boolean)
      .join("\n");
    parts.push(again === "continue" ? `${jobPrompt}\n${CONTINUE_PROMPT}` : [jobPrompt, again].filter(Boolean).join("\n"));
    if ((recovering || again === "continue") && !plan.handoff) parts.push(checkpointText(ctx, s, job));
    if (
      again !== "continue" &&
      !ctx.store
        .thread(ses.id)
        .some((x) => x.t === "say" && x.by && x.at >= job.from && x.text === job.task && job.who === ses.who && !fresh)
    )
      ctx.store.item(ses.id, { id: newId("i"), at: Date.now(), t: "say", text: job.task, by: k.boss });
    // 运行中改档只影响下一次启动，排队或重试期间模型能力也可能变化。
    const brief = s.back.briefs?.[job.id];
    // 0.3.4 把继承档也写进了任务摘要，但只有明确指定才写进 worker 或原分工格。
    const chosen = brief?.effort ?? ses.codexEffort ?? ses.effort;
    const inherited = brief && codexOnly(chosen) && !job.worker?.effort && !slotEffort(plan.slot);
    const effort = inherited
      ? workerEffort(ctx, m, ses.model, undefined, chosen)
      : workerEffort(ctx, m, ses.model, chosen, k.effort);
    setSessionEffort(ses, effort);
    scribe = new Scribe(ctx.store, ses.id);
    const ran = await run(ctx, s, {
      m,
      lean: ctx.settings.lean,
      skillFiles: files,
      model: ses.model,
      effort,
      fast: ses.fast,
      perm: look ? "plan" : (plan.perm ?? k.perm),
      system: `${WORKER}${m.agent ? `\n\n${m.agent.job}` : ""}`,
      prompt: parts.filter(Boolean).join("\n\n"),
      nat,
      tools: [],
      scribe,
      cwd: job.dir ?? p.path,
      plan,
      used: (n) => {
        ses.used = n;
        if (n >= ses.cap) ses.full = true;
      },
      hold: (r) => {
        l.jobs.set(job.id, r);
        if (l.stop.has(job.id)) r.stop();
      },
    });
    end = ran;
    // 续跑不重复发，但下次换人时仍需合并此前的步骤。
    if (plan.handoff !== undefined && (end.ok || scribe.any)) {
      plan.previousHandoff = plan.handoff;
      delete plan.handoff;
    }
    if (!end.ok && !scribe.any) nat.told = prior;
    l.jobs.delete(job.id);
    ses.at = Date.now();
    if (end.ok || end.stopped || end.rejected || l.stop.has(job.id) || ctx.closing) break;
    const why = end.why ?? "error";
    // 一个字没回就断了：会话确实没了的换新会话，说不清的先在原会话重试两次。Codex 的失败另有出口
    const odd = !end.signal && !end.silent && why === "error" && !scribe.any && !fresh && !nets && !isCodexJob(ctx, plan);
    if (odd && (sessionGone(end) || (plan.odd ?? 0) >= 2)) {
      nets++;
      delete plan.odd;
      delete nat.id;
      again = half();
      continue;
    }
    if (reconnect(ctx, s, end, plan, odd)) return;
    l.retries.delete(job.id);
    if (why === "net" && !end.crowded) end.error = t("连续重试三次仍无法连接，请稍后再试");
    if (why === "login") end.error = t("多次重连仍无法确认登录状态，请稍后再试");
    // Codex 的失败必须停在原成员上，不能因为网络、登录、启动或模型错误自动换人。
    // 额度走下面的显式询问路径，其他失败在这里落盘并等用户明确选择。
    if (why !== "quota" && isCodexJob(ctx, plan)) {
      if (why === "plan") ctx.o.accounts.barred?.(job.who, t("当前套餐不支持此项"));
      codexFailure(ctx, plan, end, scribe?.last);
      pump(ctx);
      return;
    }
    if (why === "quota") {
      choice = ran.quotaChoice;
      held = true;
      continue;
    }
    if (why === "login" || why === "net" || end.silent) break;
    if (why === "plan") ctx.o.accounts.barred?.(job.who, t("当前套餐不支持此项"));
    if (!swap(ctx, plan, why)) break;
    again = "";
  }
  finishJob(ctx, s, job, l.stop.has(job.id) ? { ok: false, stopped: true, why: l.stop.get(job.id)!, error:plan.stopMessage } : end, scribe?.last);
}

export function finishJob(ctx: PoolState, s: Saved, job: Job, end: RunEnd, last?: string) {
  const l = lively(ctx, s);
  if (end.ok) progress(ctx, s);
  if (!end.stopped && s.back.interrupted) s.back.interrupted = s.back.interrupted.filter(id => id !== job.id);
  l.retries.delete(job.id);
  ctx.plans.delete(job.id);
  l.jobs.delete(job.id);
  l.stop.delete(job.id);
  // 整段恢复仍需原写入范围、权限和技能，单独停止才丢弃计划。
  if (!s.back.interrupted?.includes(job.id)) delete s.back.held?.[job.id];
  delete job.blocked;
  delete job.hold;
  job.state = "done";
  job.to = Date.now();
  const text = last?.trim();
  if (end.ok) job.result ??= text ? summarize(text, RESULT) : t("已完成，无返回说明");
  else {
    job.cut = end.why ?? "error";
    job.result =
      clip([end.error, text ? `${t("断开前的最后输出：{text}", { text })}` : ""].filter(Boolean).join("\n"), RESULT) || undefined;
    if (!job.result) delete job.result;
    if (job.ses)
      ctx.store.item(job.ses, { id: newId("i"), at: Date.now(), t: "cut", why: job.cut, text: end.error ?? "", done: true });
  }
  if (end.ok)
    ctx.store.item(job.ses, { id: newId("i"), at: Date.now(), t: "end", ms: job.to - job.from, jobs: 0, files: job.files.length });
  // 你叫停的不算「做完了」：不为它叫醒总控，等你下次说话时顺带告诉它。总控自己停的它当场就知道了
  if (job.cut !== "lead") (end.stopped ? (s.back.quiet ??= []) : s.back.inbox).push(job.id);
  pump(ctx);
  settle(ctx, s);
  if (!ctx.closing && !ctx.store.commit(s, job.ses)) holdForDisk(ctx, s);
}
