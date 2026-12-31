import { askJobs, singleJob } from "../../../../product/asks";
import path from "node:path";
import { disks } from "../../disk";
import { reissue } from "../../language";
import { getMember } from "./models";
import { type Ask, type Job, type Mode, type Reply } from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { question, str } from "../../engine/text";
import { type AskAns, type AskReq } from "../../engine/types";
import { type Clip } from "../../accounts/speech";
import { skillRead } from "../../skills/skills";
import { delegates } from "../../engine/boundary";
import { PLAN_ONLY } from "../prompts";
import { newId, sameScope, type Saved } from "../store";
import { isDone, bad, getSaved, lively, PoolState } from "./state";
import { getProject } from "./projects";
import { begin, resumed, recordMark } from "./control";
import { refresh, settle } from "./settle";
import { projectArea, refreshBatch } from "./quota";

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

// 目标和回合只供后台复核，不把原始路径列表发给客户端。
type Origin = { mine: Set<string>; area?: string; paths: string[]; resolved?: string; signal?: AbortSignal };
const origins = new WeakMap<Ask, Origin>();
const saving = new WeakMap<Ask, Promise<void>>();

function live(ctx:PoolState, s:Saved, who:string, job?:Job, signal?:AbortSignal) {
  if (ctx.closing || signal?.aborted || !getMember(ctx,who) || ctx.store.talks.get(s.talk.id)!==s ||
      s.talk.gone==="deleted" || !ctx.store.project(s.talk.project)) return false;
  const l=lively(ctx,s);
  return job ? !job.cut && !isDone(job) && !l.stop.has(job.id) : !l.halt;
}

function current(ctx:PoolState, a:Ask) {
  if (!ctx.asks.includes(a)) return false;
  const s = ctx.store.talks.get(a.talk), origin = origins.get(a);
  if (!s || !ctx.store.project(a.project) || !getMember(ctx,a.who) || ctx.closing || s.talk.gone==="deleted") return false;
  if (origin?.area && !ctx.store.project(origin.area)) return false;
  if (!a.job) return !origin || live(ctx,s,a.who,undefined,origin.signal);
  return askJobs(a).every(id=>{
    const job = s.talk.jobs.find(j=>j.id===id);
    return !!job && live(ctx,s,job.who,job,origin?.signal);
  });
}

function related(ctx:PoolState,a:Ask,id:string) {
  if (a.project===id || a.area?.id===id || origins.get(a)?.area===id) return true;
  const s=ctx.store.talks.get(a.talk);
  return !!s && askJobs(a).some(j=>s.talk.jobs.some(job=>job.id===j && projectArea(ctx,s,job)===id));
}

export function invalidateProject(ctx:PoolState,id:string,renew=false) {
  for (const a of [...ctx.asks]) {
    if (!related(ctx,a,id)) continue;
    if (!renew) { close(ctx,a.id); continue; }
    if (a.batch) {
      close(ctx,a.id);
      refreshBatch(ctx,a,true);
      continue;
    }
    replaceAsk(ctx,a);
  }
  pushAsks(ctx);
}

function replaceAsk(ctx: PoolState, a: Ask) {
  const next = reissue(a,newId("a"));
  delete next.saving;
  ctx.asks[ctx.asks.indexOf(a)] = next;
  const origin = origins.get(a);
  if (origin) {
    origin.mine.delete(a.id);
    origin.mine.add(next.id);
    origins.set(next,origin);
  }
  const wait=ctx.waits.get(a.id), voices=ctx.voices.get(a.id);
  if (wait) ctx.waits.set(next.id,wait);
  if (voices) ctx.voices.set(next.id,voices);
  ctx.waits.delete(a.id);
  ctx.voices.delete(a.id);
  const s=ctx.store.talks.get(a.talk);
  if (s?.back.open===a.id) {
    s.back.open=next.id;
    if (s.back.asked?.id===a.id) s.back.asked=next;
    ctx.store.saveTalk(s);
  }
}

async function within(root:string, paths:string[]) {
  try {
    const info=await disks.info(root);
    if (!info?.dir || info.real!==root) return false;
    const resolved = await Promise.all([...new Set(paths)].map(async raw=>{
      if (!raw || raw.includes("\0") || /^~/.test(raw) || raw.split(path.sep).includes("..")) return false;
      const file=path.resolve(root,raw);
      if (file===root) return root;
      if (!file.startsWith(root+path.sep)) return false;
      const real=await disks.resolve(file);
      return real===root || real.startsWith(root+path.sep) ? real : false;
    }));
    return resolved.every(Boolean) ? JSON.stringify(resolved) : undefined;
  } catch { return false; }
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
  cwd?: string,
  signal?: AbortSignal,
): Promise<AskAns> {
  const p = s.talk.project,
    area = projectArea(ctx, s, job),
    folder = area ? ctx.store.project(area)?.path : undefined,
    paths = [...(q.targets ?? []), ...(q.readFile ? [q.readFile] : []), ...(cwd ? [cwd] : [])],
    active = () => live(ctx,s,who,job,signal) && (!area || !!ctx.store.project(area)),
    base = { project: p, talk: s.talk.id, ...(job ? { job: job.id, by: s.talk.boss } : {}), who };
  // 总控自己断了，派出去的活还在做，它们要问的照样问你
  if (!active()) return { ok: false };
  let resolved: string | undefined;
  const wait = (a: Omit<Ask, "id" | "at">) =>
    new Promise<Reply | undefined>((r) => {
      const ask: Ask = { ...a, id: newId("a"), at: Date.now() };
      origins.set(ask,{mine,area,paths,resolved,signal});
      mine.add(ask.id);
      ctx.asks.push(ask);
      ctx.waits.set(ask.id, r);
      pushAsks(ctx);
      refresh(ctx, s);
    });
  if (q.questions) {
    const answers: Record<string, string> = {};
    for (const x of q.questions) {
      if (!active()) return { ok: false };
      const r = await wait({
        ...base,
        kind: "choice",
        ...question(x.question,x.options),
        ...(x.multi ? { multi: true } : {}),
      });
      if (!active() || !r || r.do !== "choose") return { ok: false };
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
  if (q.kind === "tool" && q.readFile && await ctx.skills.nativePath(q.readFile, job?.dir ?? getProject(ctx, p).path))
    return { ok: false, say: "This skill is not in the Shoal selection. Use read_skill to find enabled skills." };
  if (!active()) return { ok: false };
  // 「只出方案」压过一切放行。工作流例外，照样来问：它的子 agent 跟着这一轮的权限走，还是只能读
  if (perm === "plan" && !q.flow) return { ok: false, say: PLAN_ONLY };
  if (perm === "bypass") return { ok: true };
  resolved = folder && !q.cut && await within(folder,paths) || undefined;
  if (!active()) return { ok:false };
  const project = area && ctx.store.project(area);
  const target = resolved && project && !project.lost && project.path===folder ? project : undefined;
  if (target && perm === "edits" && q.kind === "edit" && q.plain) return { ok:true };
  if (target && ctx.store.base.trusts.some((x) => x.project === area && x.who === who && (x.talk === undefined || x.talk === s.talk.id))) return { ok: true };
  const r = await wait({
    ...base,
    kind: q.kind,
    ...(q.cut ? {cut:q.cut} : {}),
    ...(q.rawBytes ? {rawBytes:q.rawBytes} : {}),
    ...(target ? { area: { id: target.id, name: target.name, path: target.path } } : {}),
    title: q.title,
    ...(q.detail ? { detail: q.detail } : {}),
    ...(q.extra ? { extra: q.extra } : {}),
    ...(q.why ? { why: q.why } : {}),
  });
  if (!r || !active()) return { ok: false };
  const ok = r.do === "yes" || r.do === "talk" || r.do === "always";
  return { ok, ...(!ok && str(r.text?.trim()) ? { say: `The user did not allow this and said: ${r.text!.trim()}` } : {}) };
}

export function answerAsk(ctx: PoolState, r: Reply): void | Promise<void> {
  const a = ctx.asks.find((x) => x.id === r.id);
  if (!a) return bad(t("此请求已处理或已过期"));
  const pending = saving.get(a);
  if (pending) {
    if (a.saving !== r.do) return bad(t("正在保存先前的选择，请稍候"));
    return pending;
  }
  if (a.batch) {
    refreshBatch(ctx,a);
    if (!ctx.asks.includes(a)) return bad(t("此请求已处理或已过期"));
  }
  if (!current(ctx,a)) {
    close(ctx,a.id);
    return bad(t("此请求已处理或已过期"));
  }
  const s = getSaved(ctx, a.talk),
    text = [...(r.picks ?? []).filter((x) => a.options?.some((y) => y.title === x)), r.text?.trim()].filter(Boolean).join("；");
  if (a.kind === "choice" ? r.do !== "choose" && r.do !== "no" : r.do === "choose") return bad(t("不支持此回复方式"));
  if (r.do === "choose" && !text) return bad(t("请选择至少一项"));
  const job = singleJob(a);
  const keep = r.do === "talk" || r.do === "always";
  const here = a.area?.id;
  // 不能将原先展示的范围替换成后来移动到的项目。
  const matches = (x: Ask) => {
    if (!current(ctx,x) || x.cut || !x.area) return false;
    const project = ctx.store.project(x.area.id);
    if (!project || project.lost || x.area.path!==project.path) return false;
    const saved = getSaved(ctx,x.talk);
    return !!here && x.area?.id === here && x.who === a.who && x.kind !== "choice"
      && (r.do !== "talk" || x.talk === a.talk)
      && projectArea(ctx,saved,saved.talk.jobs.find(j=>j.id===x.job)) === here;
  };
  if (keep && (!matches(a) || !here || !ctx.store.project(here))) return bad(t("不支持此回复方式"));
  const scope = r.do === "talk" ? t("这段对话里都允许") : t("本项目始终允许");
  if ((r.do === "talk" || r.do === "always") && here) {
    const trust={ id:newId("y"), project:here, who:a.who, at:Date.now(), ...(r.do==="talk" ? {talk:a.talk} : {}) };
    const version = ctx.store.trustVersion(trust);
    const valid=()=>matches(a);
    const check = async () => {
      const origin = origins.get(a);
      const real = await within(a.area!.path,origin?.paths ?? []);
      if (real && real === origin?.resolved && !ctx.store.project(here)?.lost) return true;
      if (current(ctx,a)) {
        replaceAsk(ctx,a);
        pushAsks(ctx);
      }
      return false;
    };
    const task = (async()=>{
      if (!await check() || !valid()) return bad(t("此请求已处理或已过期"));
      await ctx.store.grant(trust,valid,check,()=>finish(a),version);
      await Promise.all(ctx.asks.filter(x=>matches(x) && !saving.has(x)).map(async x=>{
        if (!await within(x.area!.path,origins.get(x)?.paths ?? []) || !matches(x) ||
            saving.has(x) || !ctx.store.base.trusts.includes(trust)) return;
        const at=getSaved(ctx,x.talk);
        recordMark(at,{at:Date.now(),kind:"ask",who:x.who,text:x.title,reply:scope,...(x.job ? {job:x.job} : {})});
        close(ctx,x.id,{id:x.id,do:"yes"});
        refresh(ctx,at);
      }));
    })().finally(()=>{
      saving.delete(a);
      delete a.saving;
      if (ctx.asks.includes(a)) {
        // 排队时收到丢盘通知，可能在进入最终路径查询前就失效。
        if (ctx.store.project(here)?.lost && current(ctx,a)) replaceAsk(ctx,a);
        pushAsks(ctx);
      }
    });
    a.saving = r.do;
    saving.set(a,task);
    pushAsks(ctx);
    return task;
  }
  return finish(a);

  function finish(a:Ask) {
    const open = s.back.open === a.id;
    const reply = text ? `Answer to "${a.title}": ${text}` : `No answer to "${a.title}". Decide yourself.`;
    if (open && s.back.asked?.id === a.id) {
      const before = s.back.reply;
      s.back.reply = reply;
      delete s.back.open;
      delete s.back.asked;
      if (!ctx.store.commit(s)) {
        s.back.reply = before;
        s.back.open = a.id;
        s.back.asked = a;
        return bad(t("消息未保存，草稿仍在，请检查磁盘空间后重试"));
      }
    }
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
            : keep
              ? scope
              : t("允许一次"),
      ...(job ? { job } : {}),
    });
    if (a.kind === "choice")
      ctx.store.item(job ? s.talk.jobs.find((j) => j.id === job)!.ses : a.talk, {
        id: newId("i"),
        at: Date.now(),
        t: "picked",
        who,
        ask: a.title,
        text: text || t("未选择，由其自行决定"),
      });
    const clips = ctx.voices.get(a.id);
    close(ctx, a.id, r);
    if (open) {
      // 它问完就断了的，你既然答了就接着往下
      delete s.back.open;
      resumed(ctx, s);
      if (clips && r.do === "choose" && r.picks?.includes(a.options![0]!.title)) return void voiced(ctx, s, clips);
      if (!s.talk.pause?.ask && s.talk.pause?.why === "net") lively(ctx, s).waits.get("")?.cancel();
      s.back.reply = reply;
      begin(ctx, s);
      settle(ctx, s);
    } else refresh(ctx, s);
  }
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
  const trust=ctx.store.base.trusts.find(x=>x.id===id);
  if (trust) return ctx.store.revoke(x=>sameScope(x,trust));
  ctx.o.push({t:"set",trusts:ctx.store.base.trusts});
  return bad(t("授权名单已变化，请重新查看"));
}
