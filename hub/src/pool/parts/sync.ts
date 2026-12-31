import { disks } from "../../disk";
import { link, registered, terminal, validId } from "../../outside/desktop";
import { protocol } from "../../outside/protocol";
import { titleOf, type Session } from "../../outside/scan";
import { counted, readHistory, type Batch, type Cursor } from "../../outside/history";
import { type Calls, type Member, type Sync } from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { type Saved } from "../store";
import { MIN, bad, getSaved, PoolState } from "./state";
import { getMember, nameOf } from "./models";
import { getProject } from "./projects";
import { align } from "./align";
import { track } from "./follow";
import { spent } from "./run";

export function subscription(ctx: PoolState, m?: Member) {
  const base = m?.agent ? getMember(ctx, m.agent.of) : m;
  return base?.kind === "sub" ? base : undefined;
}

export function where(ctx: PoolState, id: string): Calls["talk.where"][1] {
  const k = getSaved(ctx, id).talk,
    m = subscription(ctx, getMember(ctx, k.boss));
  if (!k.native || !validId(k.native) || !m) return {};
  const cmd = terminal(getProject(ctx, k.project).path, m.harness, k.native);
  const app = m.app?.has && (m.harness === "claude" ? "Claude" : m.harness === "codex" ? "ChatGPT" : undefined);
  return { ...(cmd ? { terminal: cmd } : {}), ...(app ? { app } : {}) };
}

export async function show(ctx: PoolState, id: string) {
  const k = getSaved(ctx, id).talk,
    m = subscription(ctx, getMember(ctx, k.boss));
  if (!m || !["claude", "codex"].includes(m.harness))
    return bad(t("{name} 的桌面应用不支持打开指定对话", { name: nameOf(ctx, k.boss) }));
  if (!k.native || !validId(k.native)) return bad(t("未找到该对话"));
  if (!m.app?.has) bad(t("尚未安装桌面应用"));
  if ((await ctx.o.command("/usr/bin/open", [link(m.harness, k.native)])) === undefined) bad(t("无法打开桌面应用"));
  return {};
}

/** 这段已经在 Claude 桌面端里了：刷新它一次，那边才看得到这一轮。还没登记的由 handoff 交过去，交的时候它自己会读新的。 */
export function mirror(ctx: PoolState, s: Saved) {
  const id = s.talk.native;
  if (
    !ctx.reload ||
    !id ||
    !validId(id) ||
    subscription(ctx, getMember(ctx, s.talk.boss))?.harness !== "claude" ||
    ctx.settings.hidden?.includes("claude")
  )
    return;
  void registered(ctx.root, id).then(
    (r) => {
      if (r && !ctx.closing && !s.talk.gone && ctx.store.talks.get(s.talk.id) === s && s.talk.native === id &&
          ctx.settings.sync?.claude !== "manual" && !ctx.settings.hidden?.includes("claude")) ctx.reload!.want();
    },
    () => undefined,
  );
}

export function handoff(ctx: PoolState, s: Saved) {
  const k = s.talk,
    id = k.native;
  if (
    !id ||
    !(s.back.here ?? !k.adopted) ||
    s.back.desktop === id ||
    subscription(ctx, getMember(ctx, k.boss))?.harness !== "claude"
  )
    return;
  ctx.desktop?.add(
    id,
    () => ctx.store.talks.has(k.id) && !k.gone && k.native === id && k.state === "done" && !k.away,
    () => {
      s.back.desktop = id;
      ctx.store.saveTalk(s, true);
    },
  );
}

export function ready(m: Member) {
  return m.kind === "sub" && m.state === "ready" && m.cli?.has !== false;
}

export function syncs(ctx: PoolState) {
  return [...ctx.progress.values()].map((x) =>
    x.who === "claude" && ctx.reload?.trusted !== undefined ? { ...x, reload: ctx.reload.trusted } : x,
  );
}

function report(ctx: PoolState, value: Sync) {
  if (ctx.closing) return;
  ctx.progress.set(value.who, value);
  ctx.o.push({ t: "set", syncs: syncs(ctx) });
}

export function sync(ctx: PoolState, only?: string, check = disks.directories()) {
  if (ctx.closing) return;
  const at = Date.now();
  for (const m of ctx.o.accounts.members()) {
    const who = m.id,
      last = ctx.progress.get(who);
    if (!ready(m) || last?.state === "run") continue;
    if (
      only !== undefined
        ? only !== who
        : ctx.settings.sync?.[who] === "manual" || (protocol.has(who) && last && at - last.at < 5 * MIN)
    )
      continue;
    report(ctx, { who, at, state: "run" });
    void align(ctx, who, at, only !== undefined, check).then(
      (counts) => report(ctx, { who, at, state: "ok", ...counts }),
      () => report(ctx, { who, at, state: "fail", note: t("无法读取这家命令行的对话记录") }),
    );
  }
}

export function accountUsage(ctx: PoolState, s: Saved, batch: Batch, legacy = false) {
  const k = s.talk;
  if (!batch.usage?.length) return false;
  // 老对话的 end 只由本地回合写入，补历史时排除这些已实时记账的区间。
  const ends = legacy && s.back.here && batch.cursor.kind !== "time" ? ctx.store.thread(k.id).filter((x) => x.t === "end") : [];
  // 补账可以早于本地回合，但不能用旧请求覆盖之后的实测上下文。
  const lastLocal = ends.at(-1)?.at ?? 0;
  let changed = false;
  for (const d of batch.usage) {
    if (ends.some((e) => d.at >= e.at - e.ms && d.at <= e.at)) continue;
    ctx.store.spend(s, k.boss, d, d.at);
    changed = true;
    // OpenCode 只给会话累计差额。分类冲销即使合计为正也不是单次请求。
    if (k.boss === "opencode" || d.at <= lastLocal || d.in < 0 || d.read < 0 || d.write < 0 || d.out < 0) continue;
    const input = d.in + d.read + d.write;
    if (Number.isSafeInteger(input) && input > 0) k.used = input;
  }
  if (changed) spent(ctx);
  return changed;
}

export function usageBaseline(s: Saved, who: string) {
  const { cursor, beforeTurn } = s.back;
  if (cursor?.usage || beforeTurn) return cursor?.usage ?? beforeTurn;
  if (who === "opencode") return { pos: 0, cumulative: s.talk.tokens[s.talk.boss] };
  // 旧版在池内新开的会话也有文字游标，它之前的请求已经由引擎记过。
  if (!s.talk.adopted && cursor?.kind === "bytes") return { pos: cursor.pos };
}

export async function read(
  ctx: PoolState,
  row: Session,
  cwd: string,
  previous?: Cursor,
  endOnly = false,
  baseline = previous?.usage,
) {
  if (!protocol.has(row.who)) return readHistory(row.who, row.file, row.id, previous, endOnly, baseline);
  const lines = row.replay ?? (await ctx.scanner.acp!.load(row.who, cwd, row.id));
  if (!row.title) row.title = titleOf("", lines.find((x) => x.t === "me")?.text);
  const batch = counted(lines, previous);
  // 重放本身有时会刷新更新时间，记到重放完成，避免每轮重新加载。
  batch.cursor.at = row.at;
  batch.cursor.loaded = Date.now();
  return batch;
}

export function checkpoint(ctx: PoolState, s: Saved) {
  const id = s.talk.native,
    who = subscription(ctx, getMember(ctx, s.talk.boss))?.id;
  const cwd = ctx.store.project(s.talk.project)?.path;
  if (!id || !who || !cwd) return;
  // 先废弃旧游标。即使这时退出或记录还没落盘，下次也只定位到末尾。
  delete s.back.cursor;
  const job = Promise.resolve()
    .then(async () => {
      if (ctx.closing) return;
      const row = protocol.has(who)
        ? { who, id, title: "", at: 0, file: "" }
        : (await ctx.scanner.scan(cwd, true, who, { owned: new Set([id]) })).find((r) => r.id === id);
      if (!row) return;
      const legacy = !!s.talk.adopted && !s.back.beforeTurn;
      const batch = await read(ctx, row, cwd, undefined, true, usageBaseline(s, who));
      if (ctx.checkpoints.get(s) === job && s.talk.native === id && !ctx.closing &&
          ctx.store.talks.get(s.talk.id) === s && ctx.store.project(s.talk.project)?.path === cwd) {
        const backfill = legacy && !s.talk.gone && accountUsage(ctx, s, batch, true);
        delete s.back.beforeTurn;
        s.back.cursor = batch.cursor;
        track(ctx, s, row, batch);
        ctx.store.saveTalk(s, !backfill);
      }
    })
    .catch(() => {})
    .finally(() => {
      if (ctx.checkpoints.get(s) === job) ctx.checkpoints.delete(s);
    });
  ctx.checkpoints.set(s, job);
}
