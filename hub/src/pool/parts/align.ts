import { grokAnchor } from "../../outside/grok";
import { protocol } from "../../outside/protocol";
import { type Session } from "../../outside/scan";
import { importBatch } from "../import";
import fs from "node:fs";
import path from "node:path";
import { LEADS, type Member } from "../../../../product/contract";
import { DAY, DISCOVER, PoolState } from "./state";
import { getMember } from "./models";
import { makeProject } from "./projects";
import { subscription, handoff, accountUsage, usageBaseline, read } from "./sync";
import { openJobs, workingJobs, claimWorkers, sessionOwners, attach } from "./adopt";
import { syncExternalSettings, track } from "./follow";

export async function align(ctx: PoolState, who: string, at: number, manual: boolean) {
  // 起点按「哪一家 + 哪个项目」各记各的：后来才加进来的项目，头一轮同样往前看 7 天。
  // 只按家记的话，应用一启动（或者别的项目）先跑过一轮，新项目里前几天开的对话就再也不会自动进来了（2026-12-18 本机实测撞到的）。
  const base = ctx.store.base,
    seen: string[] = [];
  const pending = new Set(base.pending[who]),
    next = new Set<string>();
  const candidates: { project: string; cwd: string; row: Session }[] = [];
  let got = 0,
    grew = 0,
    made = 0,
    failed = false,
    foundMark: string | undefined;
  if (DISCOVER.has(who)) {
    const canLead = (m?: Member) => {
      if (!m || m.tool || m.state !== "ready" || m.cli?.has === false) return false;
      const h = m.agent ? getMember(ctx, m.agent.of)?.harness : m.harness;
      return !!h && LEADS.includes(h);
    };
    const self = getMember(ctx, who);
    const boss = (canLead(self) ? self : ctx.o.accounts.members().find(canLead))?.id;
    if (boss) {
      const mark = "found:" + who,
        since = base.floors[mark] ?? at - 7 * DAY;
      foundMark = mark;
      const dirs = await ctx.scanner.folders(who, since);
      const norm = (dir: string) => {
        try {
          return fs.realpathSync(dir);
        } catch {
          return path.resolve(dir);
        }
      };
      const existing = new Set([...base.projects.map((p) => norm(p.path)), ...(base.dropped ?? []).map(norm)]);
      for (const { cwd } of dirs) {
        if (ctx.closing || made >= 12) break;
        if (existing.has(cwd)) continue;
        try {
          const { project, created } = makeProject(ctx, { path: cwd, boss, found: true });
          existing.add(project.path);
          if (created) made++;
        } catch {
          /* 建不了的文件夹跳过 */
        }
      }
    }
  }
  const open = openJobs(ctx, who);
  for (const p of base.projects) {
    if (ctx.closing || p.quiet || !fs.existsSync(p.path)) continue;
    const cwd = p.path,
      owners = sessionOwners(ctx, true),
      mark = who + ":" + p.id,
      floor = base.floors[mark] ?? at - 7 * DAY;
    seen.push(mark);
    const talks = [...ctx.store.talks.values()].filter(
      ({ talk: k }) => k.project === p.id && k.native && !k.gone && subscription(ctx, getMember(ctx, k.boss))?.id === who,
    );
    const working = workingJobs(ctx, who);
    const owned = new Set([...talks.map((s) => s.talk.native!), ...working.keys()]);
    const eligible = (id: string, time: number) => !owners.has(id) && (time >= floor || pending.has(id));
    const rows = await ctx.scanner.scan(cwd, true, who, { owned, accept: eligible, deferTitles: true });
    const index = new Map(rows.map((r) => [r.id, r]));
    const claimed = await claimWorkers(ctx, who, cwd, rows, open, owners, eligible, working, (id) => next.add(id));
    for (const row of rows)
      if (eligible(row.id, row.at) && !claimed.has(row.id)) {
        if (row.busy) next.add(row.id);
        else candidates.push({ project: p.id, cwd, row });
      }
    for (const s of talks) {
      const k = s.talk,
        id = k.native!,
        row = index.get(id);
      const current = () =>
        !ctx.closing &&
        !k.gone &&
        k.native === id &&
        ctx.store.project(p.id)?.path === cwd &&
        ctx.store.talks.get(k.id) === s;
      const idle = () => current() && (k.state === "done" || !!k.away);
      if (!current()) continue;
      if (!idle()) {
        // 外部桌面端正在回复时也要先同步它刚写下的会话设置，避免窗口一边显示 Persistent、这里还停在中等。
        // 不推进文字游标，等回合结束后再由正常路径导入正文和用量。
        if (row && k.adopted && k.native === row.id && !s.back.round && s.back.cursor?.kind === "bytes") {
          const cursor = s.back.cursor;
          // 老版本游标没有设置快照时，从头只读一次元数据，避免错过回合开始时已经写下的参数。
          const batch = await read(ctx, row, cwd, cursor.settings ? cursor : undefined).catch(() => undefined);
          // 跟读可能在等待期间换过游标，旧设置不能回写到新位置。
          if (batch?.settings && current() && !s.back.round && cursor === s.back.cursor) {
            const changed = syncExternalSettings(ctx, s, row, batch);
            cursor.settings = batch.settings;
            if (changed) ctx.store.saveTalk(s, true);
          }
        }
        continue;
      }
      await ctx.checkpoints.get(s);
      if (!idle()) continue;
      const cursor = s.back.cursor;
      const rebuild = !!k.adopted && !s.back.rich;
      const changed = rebuild || !cursor || !protocol.has(who) || (row && row.at > (cursor.loaded ?? 0));
      // 旧 Codex 压缩记录只存条数时也要补算，池内已记账的回合由 accountUsage 排除。
      const legacy = (!!k.adopted || (who === "codex" && cursor?.kind === "count")) && !cursor?.usage && !s.back.beforeTurn;
      const baseline = usageBaseline(s, who);
      const previous = row && who === "grok" && cursor && !cursor.grok?.source && !rebuild
        ? { ...cursor, grok: grokAnchor(ctx.store.thread(k.id), cursor.grok) }
        : cursor;
      const batch =
        row && changed
          ? await read(ctx, row, cwd, rebuild ? undefined : previous, !cursor && !rebuild, baseline).catch(() => {
              failed = true;
              return undefined;
            })
          : undefined;
      if (!idle() || cursor !== s.back.cursor || ctx.checkpoints.has(s)) continue;
      let notify = false;
      if (who !== "claude" && who !== "codex" && who !== "opencode") {
        const away = !!row?.busy && (!protocol.has(who) || !!changed || (k.away === true && row.at === cursor?.at));
        notify = away !== !!k.away;
        if (away) k.away = true;
        else delete k.away;
      }
      if (batch && row) {
        const follow = cursor && (cursor.usage || cursor.kind !== "count");
        if ((legacy || follow) && accountUsage(ctx, s, batch, legacy)) notify = true;
        delete s.back.beforeTurn;
        s.back.cursor = batch.cursor;
        if (rebuild || (cursor && batch.lines.length)) {
          importBatch(ctx.store, s, batch, batch.modified ?? row.at, ctx.o.accounts.members(), rebuild);
          s.back.rich = true;
          grew++;
          notify = true;
        }
        if (track(ctx, s, row, batch)) notify = true;
      }
      if (
        notify ||
        (batch &&
          (!!cursor?.usage !== !!batch.cursor.usage ||
            cursor?.grok?.source !== batch.cursor.grok?.source ||
            cursor?.pos !== batch.cursor.pos ||
            cursor?.at !== batch.cursor.at ||
            cursor?.kind !== batch.cursor.kind))
      )
        ctx.store.saveTalk(s, !notify);
    }
  }
  for (const { project, cwd, row } of candidates.sort((a, b) => b.row.at - a.row.at)) {
    if (ctx.closing) break;
    if (ctx.store.project(project)?.path !== cwd) continue;
    if (got >= 30) {
      next.add(row.id);
      continue;
    }
    try {
      const result = await attach(ctx, { project, who, id: row.id }, row);
      if (result.created) got++;
    } catch {
      // 一份坏记录不能挡住同一家其余对话，保留下次重试的机会。
      failed = true;
      next.add(row.id);
    }
  }
  if (ctx.closing) return { got, grew, made };
  if (who === "claude" && (manual || ctx.settings.sync?.claude !== "manual")) {
    for (const s of ctx.store.talks.values())
      if (!s.talk.gone && !s.talk.away && s.talk.state === "done" && !ctx.store.project(s.talk.project)?.quiet) handoff(ctx, s);
  }
  // 手动刷新可能命中上一分钟的列表，不能跳过缓存期间新开的对话。
  const from = Math.min(at, ctx.scanner.acp?.listedAt(who) ?? at);
  if (foundMark) base.floors[foundMark] = from;
  for (const mark of seen) base.floors[mark] = from;
  for (const mark of Object.keys(base.floors))
    if (!mark.startsWith("found:") && !base.projects.some((p) => mark.endsWith(":" + p.id))) delete base.floors[mark];
  base.pending[who] = [...next];
  ctx.store.saveBase();
  if (failed) throw Error();
  return { got, grew, made };
}
