import { askJobs, singleJob } from "../../../../product/asks";
import path from "node:path";
import { type Ask, type Job, type Mode, type Reply } from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { clip, str } from "../../engine/text";
import { type AskAns, type AskReq } from "../../engine/types";
import { type Clip } from "../../accounts/speech";
import { skillRead } from "../../skills/skills";
import { delegates } from "../../engine/boundary";
import { PLAN_ONLY } from "../prompts";
import { newId, type Saved } from "../store";
import { isDone, bad, getSaved, lively, PoolState } from "./state";
import { getProject } from "./projects";
import { begin, resumed, recordMark } from "./control";
import { refresh, settle } from "./settle";
import { projectArea } from "./quota";

// ---------- 要人点头的 ----------
export function pushAsks(ctx: PoolState) {
  ctx.o.push({ t: "set", asks: ctx.asks });
}

export function close(ctx: PoolState, id: string, r?: Reply) {
  ctx.voices.delete(id);
  ctx.asks = ctx.asks.filter((a) => a.id !== id);
  const w = ctx.waits.get(id);
  ctx.waits.delete(id);
  pushAsks(ctx);
  w?.(r);
}

export async function askUser(
  ctx: PoolState,
  s: Saved,
  who: string,
  perm: Mode,
  q: AskReq,
  mine: Set<string>,
  job?: Job,
  skillFiles?: string[],
): Promise<AskAns> {
  const p = s.talk.project,
    area = projectArea(ctx, s, job),
    l = lively(ctx, s),
    base = { project: p, talk: s.talk.id, ...(job ? { job: job.id, by: s.talk.boss } : {}), who };
  // 总控自己断了，派出去的活还在做，它们要问的照样问你
  if (ctx.closing || (job ? l.stop.has(job.id) || isDone(job) : l.halt)) return { ok: false };
  const wait = (a: Omit<Ask, "id" | "at">) =>
    new Promise<Reply | undefined>((r) => {
      const ask: Ask = { ...a, id: newId("a"), at: Date.now() };
      mine.add(ask.id);
      ctx.asks.push(ask);
      ctx.waits.set(ask.id, r);
      pushAsks(ctx);
      refresh(ctx, s);
    });
  if (q.questions) {
    const answers: Record<string, string> = {};
    for (const x of q.questions) {
      if (ctx.closing || (job ? l.stop.has(job.id) || isDone(job) : l.halt)) return { ok: false };
      const r = await wait({
        ...base,
        kind: "choice",
        title: clip(x.question, 400),
        options: x.options.slice(0, 6),
        ...(x.multi ? { multi: true } : {}),
      });
      if (!r || r.do !== "choose") return { ok: false };
      answers[x.question] = [...(r.picks ?? []), r.text].filter(Boolean).join(", ");
    }
    return { ok: true, answers };
  }
  if (q.kind === "run" && delegates(q.title))
    return { ok: false, say: "Nested agents are disabled. Only use the provided dispatch tool when available." };
  if (q.kind === "tool" && q.readFile && skillFiles?.length && skillRead(q.readFile, skillFiles)) {
    return {
      ok: skillRead(
        q.readFile,
        ctx.skills.selected().map((x) => x.file),
      ),
    };
  }
  if (q.kind === "tool" && q.readFile && ctx.skills.nativePath(q.readFile, job?.dir ?? getProject(ctx, p).path))
    return { ok: false, say: "This skill is not in the Shoal selection. Use read_skill to find enabled skills." };
  // 「只出方案」压过一切放行。工作流例外，照样来问：它的子 agent 跟着这一轮的权限走，还是只能读
  if (perm === "plan" && !q.flow) return { ok: false, say: PLAN_ONLY };
  if (perm === "bypass" || (perm === "edits" && q.kind === "edit" && q.plain)) return { ok: true };
  if (ctx.store.base.trusts.some((x) => x.project === area && x.who === who)) return { ok: true };
  const r = await wait({
    ...base,
    kind: q.kind,
    title: q.title,
    ...(q.detail ? { detail: q.detail } : {}),
    ...(q.extra ? { extra: q.extra } : {}),
    ...(q.why ? { why: q.why } : {}),
  });
  if (!r) return { ok: false };
  const ok = r.do === "yes" || r.do === "always";
  return { ok, ...(!ok && str(r.text?.trim()) ? { say: `The user did not allow this and said: ${r.text!.trim()}` } : {}) };
}

export function answerAsk(ctx: PoolState, r: Reply) {
  const a = ctx.asks.find((x) => x.id === r.id);
  if (!a) return;
  const s = getSaved(ctx, a.talk),
    text = [...(r.picks ?? []).filter((x) => a.options?.some((y) => y.title === x)), r.text?.trim()].filter(Boolean).join("；");
  if (a.kind === "choice" ? r.do !== "choose" && r.do !== "no" : r.do === "choose") return bad(t("不支持此回复方式"));
  if (r.do === "choose" && !text) return bad(t("请选择至少一项"));
  const job = singleJob(a);
  const who = askJobs(a).length > 1 ? s.talk.boss : a.who;
  recordMark(s, {
    at: Date.now(),
    kind: "ask",
    who,
    text: a.title,
    reply:
      a.kind === "choice"
        ? text || t("未选择")
        : r.do === "no"
          ? t("拒绝")
          : r.do === "always"
            ? t("本项目始终允许")
            : t("允许一次"),
    ...(job ? { job } : {}),
  });
  const area = (x: Ask) =>
      projectArea(
        ctx,
        getSaved(ctx, x.talk),
        getSaved(ctx, x.talk).talk.jobs.find((j) => j.id === x.job),
      ),
    here = area(a);
  if (r.do === "always" && here) {
    ctx.store.base.trusts.push({ id: newId("y"), project: here, who: a.who, at: Date.now() });
    ctx.store.saveBase();
    ctx.o.push({ t: "set", trusts: ctx.store.base.trusts });
  }
  if (a.kind === "choice")
    ctx.store.item(job ? s.talk.jobs.find((j) => j.id === job)!.ses : a.talk, {
      id: newId("i"),
      at: Date.now(),
      t: "picked",
      who,
      ask: a.title,
      text: text || t("未选择，由其自行决定"),
    });
  const open = s.back.open === a.id,
    clips = ctx.voices.get(a.id);
  close(ctx, a.id, r);
  // 「都允许」：它这会儿排着的其他几条也一起放行
  if (r.do === "always")
    for (const x of ctx.asks.filter((y) => area(y) === here && y.who === a.who && y.kind !== "choice")) {
      const at = getSaved(ctx, x.talk);
      recordMark(at, {
        at: Date.now(),
        kind: "ask",
        who: x.who,
        text: x.title,
        reply: t("本项目始终允许"),
        ...(x.job ? { job: x.job } : {}),
      });
      close(ctx, x.id, { id: x.id, do: "yes" });
      if (at !== s) refresh(ctx, at);
    }
  if (open) {
    // 它问完就断了的，你既然答了就接着往下
    delete s.back.open;
    resumed(ctx, s);
    if (clips && r.do === "choose" && r.picks?.includes(a.options![0]!.title)) return void voiced(ctx, s, clips);
    if (!s.talk.pause?.ask && s.talk.pause?.why === "net") lively(ctx, s).waits.get("")?.cancel();
    s.back.reply = text ? `Answer to "${a.title}": ${text}` : `No answer to "${a.title}". Decide yourself.`;
    begin(ctx, s);
    settle(ctx, s);
  } else refresh(ctx, s);
}

/** 点了头才到这儿。做完把文件交回总控，它接着往下。 */
async function voiced(ctx: PoolState, s: Saved, clips: Clip[]) {
  const l = lively(ctx, s),
    root = getProject(ctx, s.talk.project).path,
    stop = (l.voice = new AbortController());
  s.back.speaking = true;
  begin(ctx, s);
  refresh(ctx, s);
  let said: string;
  try {
    const r = await ctx.o.accounts.speak!(root, clips, stop.signal);
    for (const f of r.made) l.files.add(f);
    said = [
      `The user approved. ${r.made.length} of ${clips.length} voice clips were written.`,
      ...r.made.map((f) => `- ${path.join(root, f)}`),
      ...(r.failed.length ? ["Failed (do not retry without asking):", ...r.failed.map((f) => `- ${f.file}: ${f.why}`)] : []),
      "The voice is AI-generated; say so to the user when the audio is meant to be published.",
    ].join("\n");
  } catch (e) {
    said = `No voice clips were made: ${(e as Error).message}`;
  }
  l.voice = undefined;
  if (ctx.closing) return;
  delete s.back.speaking;
  s.back.reply = [s.back.reply, stop.signal.aborted ? "The user stopped the voice generation. Some files may already exist." : said]
    .filter(Boolean)
    .join("\n\n");
  settle(ctx, s);
}

export function dropTrust(ctx: PoolState, id: string) {
  ctx.store.base.trusts = ctx.store.base.trusts.filter((x) => x.id !== id);
  ctx.store.saveBase();
  ctx.o.push({ t: "set", trusts: ctx.store.base.trusts });
}
