import { type Session } from "../../outside/scan";
import { importBatch } from "../import";
import { query, readHistory, type Batch } from "../../outside/history";
import fs from "node:fs";
import { type Saved } from "../store";
import { MIN, PoolState } from "./state";
import { getMember, modelOf, modelCap } from "./models";
import { led } from "./lanes";
import { accountUsage } from "./sync";

function status(s: Saved, row: Session) {
  const k = s.talk,
    age = Date.now() - row.at;
  let changed = false;
  if (!s.back.round && (row.who === "claude" || row.who === "codex" || row.who === "opencode")) {
    const active = !!s.back.cursor?.open && age < 90000;
    if (active !== !!k.away || active !== (k.state === "work")) changed = true;
    const round = k.rounds.at(-1);
    if (active) {
      k.away = true;
      k.state = "work";
      if (round) delete round.to;
      else k.rounds.push({ from: row.at });
    } else {
      delete k.away;
      k.state = "done";
      if (round && round.to === undefined) round.to = Math.max(round.from, row.at);
    }
  }
  for (const j of k.jobs)
    if (j.ext && !j.to) {
      // 没等到完成通知的：对话还热着不代表这件活还在做。派出去两小时没有下文就当它结束了，不然会一直挂在池子里
      const state = age < 30 * MIN && Date.now() - j.from < 120 * MIN ? "work" : "done";
      if (state !== j.state) {
        changed = true;
        j.state = state;
      }
    }
  return changed;
}

export function syncExternalSettings(ctx: PoolState, s: Saved, source: Session, batch: Batch) {
  // 在别处换了模型、推理强度或速度，跟着记录里最后用的走；池里正在跑的一轮不动
  const sourceModel = batch.settings?.model ?? source.model;
  const m = sourceModel && !s.back.round ? getMember(ctx, s.talk.boss) : undefined;
  let changed = false;
  if (m) {
    const model = modelOf(m, sourceModel);
    if (model !== s.talk.model) {
      led(s.talk);
      s.talk.model = model;
      s.talk.cap = modelCap(m, model);
      if (s.back.boss) s.back.boss.model = model;
      changed = true;
    }
    if (batch.settings?.effort) {
      const effort = batch.settings.effort;
      if (effort !== s.talk.effort) {
        led(s.talk);
        s.talk.effort = effort;
        changed = true;
      }
    }
    if (batch.settings?.fast !== undefined) {
      const fast = batch.settings.fast;
      if (fast !== !!s.talk.fast) {
        led(s.talk);
        s.talk.fast = fast;
        changed = true;
      }
    }
  }
  return changed;
}

export function track(ctx: PoolState, s: Saved, source: Session, batch: Batch) {
  const row = { ...source, at: batch.modified ?? source.at };
  const changed = syncExternalSettings(ctx, s, source, batch);
  if (row.file && !row.file.endsWith(".zst")) ctx.watching.set(s, row);
  return status(s, row) || changed;
}

export async function followSessions(ctx: PoolState) {
  if (ctx.closing || ctx.following) return;
  ctx.following = true;
  try {
    const recent: [Saved, Session][] = [];
    for (const [s, row] of ctx.watching) {
      const k = s.talk;
      if (k.gone || !ctx.store.talks.has(k.id) || k.native !== row.id || ctx.store.project(k.project)?.quiet) {
        ctx.watching.delete(s);
        continue;
      }
      if (s.back.round || ctx.checkpoints.has(s)) continue;
      if (status(s, row)) ctx.store.saveTalk(s);
      if (Date.now() - row.at > 30 * MIN) ctx.watching.delete(s);
      if (
        Date.now() - row.at <= 2 * MIN &&
        ctx.settings.sync?.[row.who] !== "manual" &&
        (s.back.cursor?.kind === "bytes" || s.back.cursor?.kind === "time")
      )
        recent.push([s, row]);
    }
    await Promise.allSettled(
      recent
        .sort((a, b) => b[1].at - a[1].at)
        .slice(0, 8)
        .map(async ([s, row]) => {
          const cursor = s.back.cursor!,
            k = s.talk;
          let at = row.at;
          if (cursor.kind === "time") {
            at = query(row.file, "SELECT time_updated FROM session_v2 WHERE id=?", row.id)[0]?.time_updated;
            if (!at || at <= row.at) return;
          } else {
            const stat = await fs.promises.lstat(row.file);
            if (!stat.isFile() || (stat.size === cursor.pos && stat.mtimeMs === row.at)) return;
          }
          const batch = await readHistory(row.who, row.file, row.id, cursor);
          // 整家同步、本地发话和退出都可能在读盘期间发生。
          if (
            ctx.closing ||
            cursor !== s.back.cursor ||
            ctx.watching.get(s) !== row ||
            k.gone ||
            ctx.store.project(k.project)?.quiet ||
            k.native !== row.id ||
            !ctx.store.talks.has(k.id) ||
            ctx.settings.sync?.[row.who] === "manual"
          )
            return;
          s.back.cursor = batch.cursor;
          accountUsage(ctx, s, batch);
          if (batch.lines.length) importBatch(ctx.store, s, batch, batch.modified ?? at, ctx.o.accounts.members());
          track(ctx, s, { ...row, at }, batch);
          ctx.store.saveTalk(s);
        }),
    );
  } finally {
    ctx.following = false;
  }
}
