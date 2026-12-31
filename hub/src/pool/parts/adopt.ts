import { protocol } from "../../outside/protocol";
import { type Session } from "../../outside/scan";
import { importBatch } from "../import";
import { disks } from "../../disk";
import { LEADS, type Calls, type Job, type Talk } from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { claim, fromFile, near, type Open } from "../workers";
import { newId, type Saved } from "../store";
import { bad, getSaved, PoolState } from "./state";
import { getMember, modelCap, outsideChoice } from "./models";
import { getProject } from "./projects";
import { ready, accountUsage, read } from "./sync";
import { track } from "./follow";

/** 别处的总控派给这一家、还没认出是哪段会话的活。 */
export function openJobs(ctx: PoolState, who: string): Open[] {
  const list: Open[] = [];
  for (const { talk: k, back } of ctx.store.talks.values()) {
    if (k.gone) continue;
    for (const j of k.jobs)
      if (j.ext && j.who === who && !back.workers?.[j.id])
        list.push({ talk: k.id, job: j.id, who, from: j.from, ...(j.to ? { to: j.to } : {}), task: j.task });
  }
  return list;
}

/** 认出了会话、但还没记下做完的活（在后台跑的命令，对话记录里等不到结果）：会话号 → 那件活。 */
export function workingJobs(ctx: PoolState, who: string) {
  const map = new Map<string, { s: Saved; job: Job }>();
  for (const s of ctx.store.talks.values()) {
    if (s.talk.gone || !s.back.workers) continue;
    for (const job of s.talk.jobs) {
      const id = s.back.workers[job.id];
      if (id && job.who === who && job.state === "work" && !job.to) map.set(id, { s, job });
    }
  }
  return map;
}

/**
 * 别处派出去的活开出来的会话：记到那件活上，不单独接成一段对话（workers.ts 说了为什么）。
 * 这次修之前已经单独接进来、在群游里也没说过话的那段，一并去掉（只去掉群游里的这条记录，那一家的会话不动）。
 * 返回认出来的会话号。
 */
export async function claimWorkers(
  ctx: PoolState,
  who: string,
  cwd: string,
  rows: Session[],
  open: Open[],
  owners: Map<string, string>,
  eligible: (id: string, at: number) => boolean,
  working: Map<string, { s: Saved; job: Job }>,
  hold: (id: string) => void,
) {
  const claimed = new Set<string>();
  const lastSay = async (row: Session) => {
    if (!row.replay && protocol.has(who) && ctx.scanner.acp)
      row.replay = await ctx.scanner.acp.load(who, cwd, row.id).catch(() => []);
    return row.replay?.findLast((x) => x.t === "say")?.text;
  };
  // 在后台跑的命令，对话记录里只有一句「跑完了」，结论拿它那段会话的最后一句
  const finish = (s: Saved, job: Job, row: Session, said?: string) => {
    if (row.busy) return;
    if (job.state === "work" && !job.to) {
      job.to = Math.max(job.from, row.at);
      job.state = "done";
    }
    if (job.result) return;

    if (said) {
      job.result = said.slice(0, 400);
      ctx.store.item(job.ses, { id: newId("i"), at: job.to ?? row.at, t: "say", text: said.slice(0, 40000) });
    }
  };
  for (const row of rows.sort((a, b) => a.at - b.at)) {
    if (ctx.closing) break;
    const was = working.get(row.id);
    if (was) {
      const said = !row.busy && !was.job.result ? await lastSay(row) : undefined;
      if (ctx.closing || ctx.store.talks.get(was.s.talk.id) !== was.s || was.s.back.workers?.[was.job.id] !== row.id) continue;
      finish(was.s, was.job, row, said);
      ctx.store.saveTalk(was.s);
      claimed.add(row.id);
      continue;
    }
    if (!open.length) continue;
    const owner = owners.get(row.id),
      dup = owner ? ctx.store.talks.get(owner) : undefined;
    const unused = () => !!dup && !!dup.talk.adopted && !dup.back.here && dup.talk.native === row.id && !dup.talk.jobs.length;
    const loose = unused();
    if ((owner !== undefined && !loose) || (!loose && !eligible(row.id, row.at))) continue;
    // 已经接进来的那段记着它第一句的时间，比会话清单里的「最后改动」更准
    const at = loose ? dup!.talk.at : row.at;
    if (!near({ who, at }, open)) continue;
    let first = row.replay?.find((x) => x.t === "me")?.text;
    if (!first && !loose && protocol.has(who) && ctx.scanner.acp && open.some((j) => !fromFile(j))) {
      row.replay = await ctx.scanner.acp.load(who, cwd, row.id).catch(() => []);
      first = row.replay.find((x) => x.t === "me")?.text;
    }
    const hit = claim({ who, at, first: first ?? row.title }, open);
    // 还说不准是不是派活开的：这一轮先不接，下一轮再看
    if (hit === "wait") {
      if (!loose) {
        claimed.add(row.id);
        hold(row.id);
      }
      continue;
    }
    const s = hit && ctx.store.talks.get(hit.talk),
      job = s?.talk.jobs.find((j) => j.id === hit!.job);
    if (!hit || !s || !job) continue;
    const said = !row.busy && !job.result ? await lastSay(row) : undefined;
    // 读历史时用户可能已接手原对话；重新认领和去重之间不能再让出执行权。
    if (ctx.closing || ctx.store.talks.get(hit.talk) !== s || s.talk.gone || !s.talk.jobs.includes(job) ||
        sessionOwners(ctx, true).get(row.id) !== owner || (loose && !unused())) continue;
    open.splice(open.indexOf(hit), 1);
    s.back.workers = { ...s.back.workers, [job.id]: row.id };
    finish(s, job, row, said);
    ctx.store.saveTalk(s);
    if (loose) ctx.store.dropTalk(dup!.talk.id);
    owners.set(row.id, s.talk.id);
    claimed.add(row.id);
  }
  return claimed;
}

export function sessionOwners(ctx: PoolState, includeSeen = false) {
  const ids = new Map<string, string>();
  for (const { talk, back } of ctx.store.talks.values()) {
    if (talk.native) ids.set(talk.native, talk.id);
    for (const id of Object.values(back.workers ?? {})) ids.set(id, talk.id);
    for (const n of [back.boss, ...Object.values(back.ses)]) if (n?.id) ids.set(n.id, talk.id);
    for (const id of back.previous ?? []) ids.set(id, talk.id);
  }
  if (includeSeen) for (const id of ctx.store.base.seen ?? []) if (!ids.has(id)) ids.set(id, "");
  return ids;
}

export async function outside(ctx: PoolState, project: string): Promise<Calls["outside.list"][1]> {
  const cwd = getProject(ctx, project).path,
    known = sessionOwners(ctx);
  const providers = ctx.o.accounts.members().filter((m) => ready(m) && protocol.has(m.id));
  const rows = (
    await Promise.all([
      ctx.scanner.scan(cwd),
      ...providers.map((m) => ctx.scanner.scan(cwd, false, m.id, { accept: (id) => !known.has(id) }).catch(() => [])),
    ])
  )
    .flat()
    .sort((a, b) => b.at - a.at);
  const owners = sessionOwners(ctx),
    counts = new Map<string, number>();
  const list = [];
  for (const { who, id, at, title, busy } of rows) {
    const n = counts.get(who) ?? 0;
    if (owners.has(id) || n >= 30) continue;
    counts.set(who, n + 1);
    owners.set(id, "");
    list.push({ who, id, at, title, ...(busy ? { busy } : {}) });
  }
  return { list };
}

export async function adopt(ctx: PoolState, c: Calls["talk.adopt"][0]) {
  const { talk } = await attach(ctx, c);
  return { talk };
}

export async function attach(ctx: PoolState, { project, who, id }: Calls["talk.adopt"][0], found?: Session) {
  const p = getProject(ctx, project),
    cwd = p.path;
  const existing = () => {
    const owner = sessionOwners(ctx).get(id);
    if (!owner) return;
    if (getSaved(ctx, owner).talk.project !== project) bad(t("这段对话不在当前项目文件夹里"));
    return { talk: owner, created: false };
  };
  const old = existing();
  if (old) return old;
  const row =
    found ?? (await ctx.scanner.scan(cwd, true, who, { accept: (key) => key === id })).find((x) => x.who === who && x.id === id);
  if (!row) return bad(t("在当前项目文件夹里找不到这段对话"));
  if (row.busy) bad(t("这段对话正在别处回复，请等回复结束后再接过来"));
  const batch = await read(ctx, row, cwd).catch(() => {
    if (found || protocol.has(who)) bad(t("无法读取这家命令行的对话记录"));
  });
  if (found && !row.title) return { talk: "", created: false };
  const lines = batch?.lines ?? [];
  if (ctx.closing) throw Error();
  // 读记录期间可能又点了一次，最后一次检查和存盘之间不能让出执行权。
  const duplicate = existing();
  if (duplicate) return duplicate;
  if (getProject(ctx, project).path !== cwd || !(await disks.info(cwd))?.dir) bad(t("在当前项目文件夹里找不到这段对话"));
  const m = getMember(ctx, who) ?? bad(t("未找到该 agent"));
  if (m.state === "missing" || m.cli?.has === false) bad(m.why || t("请先安装 {name} 的命令行", { name: m.name }));
  if (m.kind !== "sub" || m.state !== "ready") bad(m.why || t("{name} 尚未登录", { name: m.name }));
  const choice = outsideChoice(m, row.model ?? "", batch?.settings),
    model = choice.model,
    at = lines.find((x) => x.at)?.at || row.at;
  const k: Talk = {
    id: newId("t"),
    project,
    boss: who,
    native: id,
    adopted: true,
    title: row.title,
    mode: LEADS.includes(m.harness) ? "split" : "solo",
    model,
    effort: choice.effort,
    fast: choice.fast,
    perm: "ask",
    state: "done",
    at,
    touched: row.at,
    seen: Date.now(),
    ses: [],
    jobs: [],
    marks: [],
    rounds: [],
    used: 0,
    cap: modelCap(m, model),
    tokens: {},
  };
  const s: Saved = {
    talk: k,
    back: { rich: !!batch, cursor: batch?.cursor, boss: { who, id, model, solo: true }, ses: {}, queue: [], inbox: [], round: 0 },
  };
  if (batch) accountUsage(ctx, s, batch);
  if (batch) {
    importBatch(ctx.store, s, batch, batch.modified ?? row.at, ctx.o.accounts.members());
    track(ctx, s, row, batch);
  }
  ctx.store.saveTalk(s);
  return { talk: k.id, created: true };
}
