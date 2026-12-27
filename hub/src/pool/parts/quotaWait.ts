import type { QuotaWait, Win } from "../../../../product/contract";
import type { Saved } from "../store";
import { MIN, type PoolState, lively } from "./state";
import { usable } from "./models";
import { begin, resumed, holdForDisk } from "./control";
import { refresh, settle } from "./settle";
import { hasRoom } from "./jobs";

const HALF = 30 * MIN;

function reading(ctx: PoolState, id: string, model: string) {
  const members = ctx.o.accounts.members();
  const member = members.find(m => m.id === id);
  const source = member?.agent?.of ?? id;
  const base = member?.agent ? members.find(m => m.id === source) : member;
  const wins = ctx.o.accounts.modelWindows?.(id, member?.agent?.model ?? model) ?? base?.wins ?? [];
  return { member, source, base, wins };
}

function nextReset(wins: Win[]) {
  const now = Date.now();
  const resets = wins.filter(w => w.left < 5 && !w.guess && w.reset && w.reset > now);
  return resets.length ? Math.max(...resets.map(w => w.reset!)) : undefined;
}

export function backAt(ctx: PoolState, id: string, model = "") {
  return nextReset(reading(ctx, id, model).wins);
}

export function quotaDeadline(ctx: PoolState, id: string, model: string, saved?: QuotaWait) {
  const { source, wins } = reading(ctx, id, model);
  const until = saved?.until ?? nextReset(wins);
  const retry = until && !saved?.until ? until : saved?.retry ?? until ?? Date.now() + HALF;
  return { source: saved?.source ?? source, until, retry };
}

// 同一账号上的几个自建成员同时到点，只向官方问一遍。到点查询不能被平时的 20 秒去重吞掉。
function query(ctx: PoolState, id: string, due: boolean) {
  const key = (due ? "due:" : "start:") + id;
  let pending = ctx.quotaChecks.get(key);
  if (!pending) {
    // 首次查询悬住也要归还 checking，否则到达恢复点以后再也查不了。
    let timer: NodeJS.Timeout | undefined;
    pending = Promise.race([
      Promise.resolve().then(() => {
        if (!ctx.closing) return ctx.o.accounts.fresh?.([id], due);
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("quota check timeout")), 30000).unref();
      }),
    ]).finally(() => {
      clearTimeout(timer);
      ctx.quotaChecks.delete(key);
    });
    ctx.quotaChecks.set(key, pending);
  }
  return pending;
}

export function watchQuota(
  ctx: PoolState, s: Saved, who: string, model: string, hold: ReturnType<typeof quotaDeadline>, role: "lead" | "job",
  go: () => void, abandon: () => void,
) {
  let closed = false, checking = false, ready = false;
  const log = (action: string) => ctx.o.log(`quota ${action} ${role} ${who} reset=${hold.until ?? "unknown"}`);
  const invalid = ({ member, source, base }: ReturnType<typeof reading>) => {
    if (s.talk.gone === "deleted" || ctx.store.talks.get(s.talk.id) !== s) return "deleted";
    if (!member || !base || source !== hold.source) return "removed";
    // 临时探测失败也会报 off 并附原因。登录和探测恢复前只查状态，不启动引擎。
    if (ctx.settings.hidden?.includes(source) || base.state === "missing" ||
        (base.state === "off" && !base.why) || (role === "job" && member.agent && !member.agent.call)) return "disabled";
    if (role === "lead" && s.talk.boss !== who) return "changed";
  };
  const finish = (reason: string) => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    if (!ctx.closing) log(reason ? "cancel " + reason : "resume");
  };
  const save = (until: number | undefined, retry: number) => {
    hold.until = until;
    hold.retry = retry;
    refresh(ctx, s);
    ctx.store.saveTalk(s, true, true);
  };
  const check = async (initial = false) => {
    if (closed || ctx.closing || checking) return;
    const snapshot = reading(ctx, who, model);
    const reason = invalid(snapshot);
    if (reason) { finish(reason); abandon(); return; }
    const due = Date.now() >= hold.retry;
    if (!due && !initial) {
      // 刚断时还没有读数，后台稍后才拿到官方时间。
      if (!hold.until) {
        const at = nextReset(snapshot.wins);
        if (at) { ctx.o.accounts.spent(who, at); save(at, at); }
      }
      return;
    }
    if (!ready) {
      checking = true;
      if (due) log("check");
      let failed = false;
      try { await query(ctx, hold.source, due); } catch { failed = true; }
      checking = false;
      if (closed || ctx.closing) return;
      const latest = reading(ctx, who, model), why = invalid(latest);
      if (why) { finish(why); abandon(); return; }
      const { base, member, wins } = latest;
      const at = nextReset(wins);
      if (at && at !== hold.until && (!hold.until || due || at > hold.until)) {
        ctx.o.accounts.spent(who, at);
        save(at, at);
        return;
      }
      if (!due || Date.now() < hold.retry) return;
      // Accounts.current 会把过期窗口猜成 100%。有明确恢复点时必须看到过点后的实测值。
      const stale = hold.until && (!wins.length || wins.some(w => w.guess) ||
        (base?.quota?.at !== undefined && base.quota.at < hold.until));
      if (failed || stale || member?.state !== "ready" || base?.state !== "ready") {
        save(hold.until, Date.now() + MIN);
        return;
      }
      if (wins.some(w => w.left < 5 && !w.guess) || !usable(ctx, who, model)) {
        save(undefined, Date.now() + HALF);
        return;
      }
      ready = true;
    } else if (!usable(ctx, who, model)) {
      ready = false;
      return;
    }
    if (role === "lead" && (!hasRoom(ctx) || ctx.parked)) return;
    finish("");
    go();
  };
  const timer = setInterval(() => void check(), ctx.o.tick);
  log("wait");
  queueMicrotask(() => void check(true));
  return finish;
}

export function waitLead(ctx: PoolState, s: Saved) {
  const k = s.talk, l = lively(ctx, s);
  const hold = k.quotaWait = quotaDeadline(ctx, k.boss, k.model, k.quotaWait);
  l.halt = "quota";
  ctx.o.accounts.spent(k.boss, hold.retry);
  refresh(ctx, s);
  if (!ctx.store.commit(s, ...k.jobs.map(j => j.ses))) return holdForDisk(ctx, s);
  l.cancelQuota = watchQuota(ctx, s, k.boss, k.model, hold, "lead", () => {
    ctx.autoLeads.add(s);
    resumed(ctx, s);
    begin(ctx, s);
    settle(ctx, s, true);
  }, () => {
    delete l.cancelQuota;
    delete k.quotaWait;
    s.back.manual = true;
    refresh(ctx, s);
    ctx.store.saveTalk(s, true, true);
  });
}
