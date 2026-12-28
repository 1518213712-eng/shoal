import os from "node:os";
import { syncRules } from "../../spread";
import { dispatchText, writeDispatch } from "../dispatch";
import {
  codexOnly,
  MOST,
  TALK_MOST,
  type Calls,
  type Lane,
  type Slot,
  type Talk,
  type WorkerLane,
} from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { shellBin } from "../../accounts/bins";
import { isStitch } from "../../accounts/stitch";
import { clip, str } from "../../engine/text";
import { type Saved } from "../store";
import {
  sameDelivery,
  isDone,
  bad,
  type LooseSlot,
  looseSlot,
  validEffort,
  slotEffort,
  getSaved,
  lively,
  PoolState,
} from "./state";
import { getMember, leadEffort, leadFast, leadUltra, workerEffort, workerFast, modelOf } from "./models";
import { refresh } from "./settle";
import { openSession } from "./jobs";
import { prepareHandoff } from "./pause";
import { keep } from "./quota";

export function defaultLanes(ctx: PoolState): Lane[] {
  if (ctx.store.base.lanes) return ctx.store.base.lanes;
  // 没改过分工表：按装了什么现排一份
  const here = new Map(
    ctx.o.accounts
      .members()
      .filter((m) => m.kind === "sub" && m.state !== "missing")
      .map((m) => [m.id, m]),
  );
  const slot = (who: string, model?: string): Slot[] => {
    const m = here.get(who);
    return m ? [{ who, ...(model && m.models.some((x) => x.id === model) ? { model } : {}) }] : [];
  };
  const lane = (id: string, name: string, hint: string, how: Lane["how"], order: Slot[][], n = 1): Lane => {
    const l = order.flat();
    return { id, name, hint, how, team: l.slice(0, n), spare: l.slice(n) };
  };
  // Claude 每个家族挑同步到的模型表里版本最新的那个，新模型出来不用改这里
  const newest = (family: string) => {
    const ver = (id: string) => /^claude-[a-z]+-([\d-]+)$/.exec(id)?.[1].split("-").map(Number) ?? [];
    const ids = (here.get("claude")?.models ?? [])
      .map((x) => x.id)
      .filter((id) => id.startsWith(`claude-${family}-`) && ver(id).length);
    return ids.sort((a, b) => {
      const x = ver(a),
        y = ver(b);
      for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
      return 0;
    })[0];
  };
  const haiku = slot("claude", newest("haiku")),
    sonnet = slot("claude", newest("sonnet")),
    opus = slot("claude", newest("opus")),
    gpt = slot("codex"),
    gem = slot("gemini"),
    grok = slot("grok"),
    open = slot("opencode"),
    kimi = slot("kimi"),
    qwen = slot("qwen");
  // 名字和说明一律存中文，换语言时由界面翻
  return [
    lane("small", "简单改动", "调整文案、批量重命名", "auto", [open, haiku, gpt, gem, qwen]),
    lane("build", "实现功能", "编写代码、补充测试", "auto", [gpt, sonnet, gem, open, kimi], 2),
    lane("search", "调研搜索", "阅读代码、检索资料", "auto", [gem, sonnet, kimi, gpt]),
    lane("review", "审查找茬", "审查方案与代码问题", "all", [grok, gpt, gem, opus], 2),
    lane("art", "画面美术", "界面、动效、图像生成", "auto", [gem, opus, gpt]),
    lane("hard", "难题架构", "复杂或不确定性高的任务", "auto", [opus, gpt, gem]),
  ];
}

/** 一份分工表收拾干净：不认识的成员、重复的去掉，各项截到上限。 */
function tidy(ctx: PoolState, lanes: Lane[], most = MOST): Lane[] {
  // 出图工具里只有 Stitch 接上了派活的路，能排进车道；别的出图工具照旧排不进
  const ids = new Set(
      ctx.o.accounts
        .members()
        .filter((m) => !m.tool || isStitch(m))
        .map((m) => m.id),
    ),
    seen = new Set<string>();
  return (Array.isArray(lanes) ? lanes : []).slice(0, 20).map((l) => {
    if (!str(l?.id) || seen.has(l.id) || !str(l.name?.trim())) return bad(t("该任务分类尚未命名"));
    seen.add(l.id);
    const slots = (v: Slot[], max: number) => {
      const had = new Set<string>();
      return (Array.isArray(v) ? v : [])
        .filter((x) => ids.has(x?.who) && !had.has(`${x.who}/${x.model ?? ""}`) && had.add(`${x.who}/${x.model ?? ""}`))
        .slice(0, max)
        .map((x): Slot => {
          const raw = looseSlot(x),
            e = slotEffort(raw),
            out: LooseSlot = { who: x.who, ...(str(x.model) ? { model: x.model } : {}) };
          if (e && validEffort(e)) out.effort = e;
          if (typeof raw.fast === "boolean") out.fast = raw.fast;
          return out as Slot;
        });
    };
    return {
      id: l.id,
      name: clip(l.name.trim(), 30),
      hint: clip(String(l.hint ?? "").trim(), 80),
      how: l.how === "all" ? "all" : "auto",
      team: slots(l.team, most),
      spare: slots(l.spare, 6).filter((x) => !slots(l.team, most).some((y) => y.who === x.who && y.model === x.model)),
    };
  });
}

export function setLanes(ctx: PoolState, lanes: Lane[] | WorkerLane[]) {
  ctx.store.base.lanes = tidy(ctx, lanes as Lane[]);
  ctx.store.saveBase();
  ctx.o.push({ t: "set", lanes: defaultLanes(ctx) });
  exportLanes(ctx);
}

export function exportLanes(ctx: PoolState, clean = false) {
  if (ctx.closing) return;
  const lanes = defaultLanes(ctx),
    members = ctx.o.accounts.members().filter((m) => m.kind !== "sub" || !ctx.settings.hidden?.includes(m.id));
  writeDispatch(
    ctx.o.dir,
    dispatchText(lanes, members, Date.now(), (h) => shellBin(h)),
  );
  if (!ctx.settings.spread && !clean) return;
  const base = ctx.store.base,
    created = new Set(base.createdRules);
  ctx.spread = syncRules(ctx.o.env.HOME || os.homedir(), ctx.o.dir, !!ctx.settings.spread, lanes, members, created);
  if (created.size !== base.createdRules?.length || base.createdRules.some((file) => !created.has(file))) {
    base.createdRules = [...created];
    ctx.store.saveBase();
  }
  ctx.o.push({ t: "set", spread: ctx.spread });
}

/** 这段对话用哪份分工：它自己调过的，不然就是分工表。 */
export function lanesOf(ctx: PoolState, k: Talk): Lane[] {
  return k.lanes ?? defaultLanes(ctx);
}

/** 给一段对话定它自己的分工。和分工表一模一样的不另存：以后分工表改了，它跟着走。只认分工表里有的那几类，类名和说明照分工表的。 */
export function setTalkLanes(ctx: PoolState, k: Talk, lanes: Lane[] | null) {
  if (lanes === null) return void delete k.lanes;
  const base = defaultLanes(ctx),
    mine = tidy(ctx, lanes, TALK_MOST),
    l = base.map((b) => {
      const x = mine.find((y) => y.id === b.id);
      return x ? { ...b, how: x.how, team: x.team, spare: x.spare } : b;
    });
  if (JSON.stringify(l) === JSON.stringify(base)) delete k.lanes;
  else k.lanes = l;
}

/** 换模型、强度之前，先把原来的记下：老记录里没有这一项。 */
export function led(k: Talk) {
  k.leads ??= [{ at: k.at, who: k.boss, model: k.model, effort: k.effort, fast: k.fast, ultracode: k.ultracode }];
}

/** 任务确认页和任务详情都走同一条路径，改动保存到 job.worker，重启后仍能重建同一份执行配置。 */
function workerChanges(ctx: PoolState, s: Saved, changes: Calls["talk.plan"][0]["jobs"]) {
  if (!changes?.length) return;
  const k = s.talk;
  for (const change of changes.slice(0, 12)) {
    const job = k.jobs.find((x) => x.id === change.job && !x.ext && !isDone(x));
    if (!job) continue;
    const plan = ctx.plans.get(job.id);
    if (!plan) continue;
    const m = getMember(ctx, job.who) ?? bad(t("未找到该 agent"));
    const next = { ...(job.worker ?? {}) };
    if (change.model !== undefined) {
      if (change.model === null) delete next.model;
      else {
        const model = m.agent?.model === change.model || m.models.some((x) => x.id === change.model);
        if (!model) bad(t("该模型不存在"));
        next.model = change.model;
      }
    }
    if (change.effort !== undefined) {
      if (change.effort === null) delete next.effort;
      else next.effort = change.effort;
    }
    if (change.fast !== undefined) {
      if (change.fast === null) delete next.fast;
      else next.fast = change.fast;
    }
    if (Object.keys(next).length) job.worker = next;
    else delete job.worker;
    const slot = looseSlot(plan.slot),
      model = modelOf(m, next.model ?? slot.model),
      fixed = next.effort ?? slotEffort(slot),
      fastFixed = next.fast ?? slot.fast;
    plan.fixed = Object.keys(next).length > 0 || slot.model !== undefined || fixed !== undefined || fastFixed !== undefined;
    const effort = workerEffort(ctx, m, model, fixed, k.effort),
      fast = workerFast(ctx, m, model, fastFixed, k.fast);
    // 已经在执行的进程继续使用当前参数，新的设置从下一次续跑或重试开始。
    const old = job.ses;
    if (!lively(ctx, s).jobs.has(job.id) || job.blocked) openSession(ctx, s, job, m, model, effort, fast);
    if (job.blocked) {
      if (job.ses !== old) prepareHandoff(ctx, plan, { ...job, ses: old });
      const block = { ...job.blocked, who: job.who, model, session: s.back.ses[job.ses]?.id ?? job.ses, effort };
      if (fast) block.fast = true;
      else delete block.fast;
      job.blocked = block;
    }
    keep(ctx, plan);
  }
}

export function applyPlan(ctx: PoolState, c: Calls["talk.plan"][0]) {
  const s = getSaved(ctx, c.talk),
    k = s.talk;
  if (k.mode === "solo" && c.lanes != null) bad(t("单独对话没有分工表"));
  if (c.model !== undefined || c.effort !== undefined || c.fast !== undefined || c.ultracode !== undefined) {
    const m = getMember(ctx, k.boss) ?? bad(t("未找到该 agent"));
    const wanted = c.model ?? k.model,
      model = modelOf(m, wanted);
    const effort = leadEffort(ctx, m, wanted, model, c.effort ?? (wanted !== k.model && codexOnly(k.effort) ? "medium" : k.effort));
    const fast = leadFast(ctx, m, wanted, model, c.fast ?? (wanted === k.model && k.fast));
    const ultracode = leadUltra(ctx, m, wanted, model, c.ultracode ?? (wanted === k.model && k.ultracode));
    // 中断后用户选择其他档位再继续，只改最前面这一组，后续队列的授权和计费保持原样。
    const { queue, deliveries } = s.back,
      first = queue[0] && deliveries?.[queue[0]];
    const live = lively(ctx, s);
    if (
      first &&
      deliveries &&
      !live.run &&
      !live.starting &&
      (live.halt || ctx.store.thread(k.id).some((x) => x.t === "cut" && !x.done))
    ) {
      for (const id of queue) {
        const d = deliveries[id];
        if (!d || !sameDelivery(d, first)) break;
        deliveries[id] = { ...d, model, effort, fast, ultracode };
      }
    }
    led(k);
    Object.assign(k, { model, effort, fast, ultracode });
  }
  if (c.lanes !== undefined) setTalkLanes(ctx, k, c.lanes as unknown as Lane[]);
  workerChanges(ctx, s, c.jobs);
  ctx.store.saveTalk(s, true);
  refresh(ctx, s);
}
