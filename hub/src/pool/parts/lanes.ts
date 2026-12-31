import os from "node:os";
import { refreshBatch } from "./quota";
import { syncRules } from "../../spread";
import { dispatchText, writeDispatch } from "../dispatch";
import {
  codexOnly,
  savedWorkerEffort,
  MOST,
  TALK_MOST,
  type Calls,
  type Lane,
  type Member,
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
import { getMember, leadEffort, leadFast, leadUltra, supportsWorkerEffort, workerEffort, workerFast, modelOf } from "./models";
import { checkLead } from "./projects";
import { refresh } from "./settle";
import { openSession } from "./jobs";
import { prepareHandoff } from "./pause";
import { rememberPlan } from "./quota";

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

// 读旧记录只清理档位，不重新排表，避免把暂未登录的成员和用户的顺序一起丢掉。
function cleanEffort(members: Map<string, Member>, slot: LooseSlot) {
  const m = members.get(slot.who);
  const base = m?.agent ? members.get(m.agent.of) : m;
  const model = m?.agent?.model ?? (slot.model || base?.models[0]?.id || "");
  const e = savedWorkerEffort(base, model, slotEffort(slot));
  delete slot.codexEffort;
  if (e) slot.effort = e;
  else delete slot.effort;
}

export function restoreLanes(ctx: PoolState, members: Map<string, Member>) {
  const clean = (lanes?: Lane[]) => {
    for (const l of lanes ?? []) for (const slot of [...l.team, ...l.spare]) cleanEffort(members, slot);
  };
  clean(ctx.store.base.lanes);
  for (const s of ctx.store.talks.values()) clean(s.talk.lanes);
}

/** 一份分工表收拾干净：不认识的成员、重复的去掉，各项截到上限。 */
function tidy(ctx: PoolState, lanes: Lane[], most = MOST): Lane[] {
  // 出图工具里只有 Stitch 接上了派活的路，能排进车道；别的出图工具照旧排不进
  const ids = new Map(
      ctx.o.accounts
        .members()
        .filter((m) => !m.tool || isStitch(m))
        .map((m) => [m.id, m]),
    ),
    seen = new Set<string>();
  return (Array.isArray(lanes) ? lanes : []).slice(0, 20).map((l) => {
    if (!str(l?.id) || seen.has(l.id) || !str(l.name?.trim())) return bad(t("该任务分类尚未命名"));
    seen.add(l.id);
    const had = new Set<string>();
    const slots = (v: Slot[], max: number) => {
      const accepted: Slot[] = [];
      for (const x of Array.isArray(v) ? v : []) {
        const m = ids.get(x?.who);
        if (!m) continue;
        const key = JSON.stringify([x.who, m.agent?.model ?? (x.model || m.models[0]?.id || "")]);
        if (had.has(key)) continue;
        had.add(key);
        accepted.push(x);
        if (accepted.length === max) break;
      }
      return accepted.map((x): Slot => {
        const raw = looseSlot(x),
          e = slotEffort(raw),
          out: LooseSlot = { who: x.who, ...(str(x.model) ? { model: x.model } : {}) };
        if (e) {
          out.effort = e;
          cleanEffort(ids, out);
        }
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
      spare: slots(l.spare, 6),
    };
  });
}

export function setLanes(ctx: PoolState, lanes: Lane[] | WorkerLane[]) {
  const before = ctx.store.base.lanes;
  ctx.store.base.lanes = tidy(ctx, lanes as Lane[]);
  if (!ctx.store.commitBase()) {
    ctx.store.base.lanes = before;
    bad(t("设置未保存，请检查磁盘空间后重试"));
  }
  for (const a of [...ctx.asks]) if (a.batch) refreshBatch(ctx,a);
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

/** 旧对话沿用自己保存的分类。只有明确恢复默认时才整份替换。 */
export function setTalkLanes(ctx: PoolState, k: Talk, lanes: Lane[] | null) {
  const base = structuredClone(lanes === null ? defaultLanes(ctx) : lanesOf(ctx, k));
  if (lanes !== null) {
    const mine = tidy(ctx, lanes, TALK_MOST);
    for (const b of base) {
      const x = mine.find(y => y.id === b.id);
      if (x) Object.assign(b, { how: x.how, team: x.team, spare: x.spare });
    }
  }
  k.lanes = base;
  // 即使人调回了相同的值，也只有明确恢复默认才重新标记来源。
  if (lanes === null) k.stock = true;
  else delete k.stock;
}

export function refreshLanes(ctx: PoolState, k: Talk) {
  for (const a of [...ctx.asks]) if (a.batch && a.talk === k.id) refreshBatch(ctx, a);
}

/** 换模型、强度之前，先把原来的记下：老记录里没有这一项。 */
export function led(k: Talk) {
  k.leads ??= [{ at: k.at, who: k.boss, model: k.model, effort: k.effort, fast: k.fast, ultracode: k.ultracode }];
}

/** 任务确认页和任务详情都走同一条路径，改动保存到 job.worker，重启后仍能重建同一份执行配置。 */
function workerChanges(ctx: PoolState, s: Saved, changes: Calls["talk.plan"][0]["jobs"], backup: (value: object) => void) {
  const threads: string[] = [];
  if (!changes?.length) return threads;
  const k = s.talk;
  k.ses.forEach(backup);
  k.ses = k.ses.slice();
  s.back.held = { ...s.back.held };
  for (const change of changes.slice(0, 12)) {
    const job = k.jobs.find((x) => x.id === change.job && !x.ext && !isDone(x));
    if (!job) continue;
    const plan = ctx.plans.get(job.id);
    if (!plan) continue;
    const m = getMember(ctx, job.who) ?? bad(t("未找到该 agent"));
    backup(job);
    backup(plan);
    const brief = s.back.briefs?.[job.id];
    if (brief) backup(brief);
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
      if (!validEffort(change.effort)) delete next.effort;
      else next.effort = change.effort;
    }
    if (change.fast !== undefined) {
      if (change.fast === null) delete next.fast;
      else next.fast = change.fast;
    }
    const slot = looseSlot(plan.slot),
      wanted = next.model ?? slot.model,
      model = modelOf(m, wanted),
      selected = m.agent?.model ?? (wanted || model);
    if (next.effort) {
      const base = m.agent ? getMember(ctx, m.agent.of) : m;
      if (!savedWorkerEffort(base, selected, next.effort)) delete next.effort;
    }
    if (Object.keys(next).length) job.worker = next;
    else delete job.worker;
    const fixed = next.effort ?? slotEffort(slot),
      fastFixed = next.fast ?? slot.fast;
    plan.fixed = Object.keys(next).length > 0 || slot.model !== undefined || fixed !== undefined || fastFixed !== undefined;
    const supported = fixed && supportsWorkerEffort(ctx, m, selected, fixed);
    const effort = workerEffort(ctx, m, model, supported ? fixed : undefined, k.effort),
      fast = workerFast(ctx, m, model, fastFixed, k.fast);
    // 已经在执行的进程继续使用当前参数，新的设置从下一次续跑或重试开始。
    const old = job.ses;
    if (!lively(ctx, s).jobs.has(job.id) || job.blocked) openSession(ctx, s, job, m, model, effort, fast);
    else if (change.effort !== undefined && brief) brief.effort = effort;
    if (job.blocked) {
      if (job.ses !== old) prepareHandoff(ctx, plan, { ...job, ses: old });
      const block = { ...job.blocked, who: job.who, model, session: s.back.ses[job.ses]?.id ?? job.ses, effort };
      if (fast) block.fast = true;
      else delete block.fast;
      job.blocked = block;
    }
    rememberPlan(plan);
    threads.push(job.ses);
  }
  return threads;
}

export function changeMode(s: Saved, mode: Talk["mode"]) {
  if (mode === s.talk.mode) return;
  s.back.lastMode ??= s.talk.mode;
  s.talk.mode = mode;
}

// 本轮关闭过派活就不再开放，等下一轮重新挂载工具。发送路径在写盘后才调用。
export function restrictTurn(ctx: PoolState, s: Saved) {
  const live = lively(ctx, s);
  if (live.active && s.talk.mode === "solo") live.dispatchOff = true;
}

export function applyPlan(ctx: PoolState, c: Calls["talk.plan"][0]) {
  const s = getSaved(ctx, c.talk),
    k = s.talk;
  if (c.mode !== undefined && c.mode !== "solo" && c.mode !== "split") bad(t("请选择单独或分工"));
  if (c.mode === "split") checkLead(ctx, k.boss);
  // 运行中的回调持有这些对象。失败时原地还原，延迟重试也只能写回旧值。
  const snapshots = new Map<object, object>();
  const backup = (value: object) => {
    if (!snapshots.has(value)) snapshots.set(value, { ...value });
  };
  backup(k);
  backup(s.back);
  try {
    const threads = updatePlan(ctx, s, c, backup);
    if (!ctx.store.commit(s, ...threads)) bad(t("设置未保存，请检查磁盘空间后重试"));
  } catch (error) {
    for (const [value, before] of snapshots) {
      for (const key of Object.keys(value)) if (!(key in before)) Reflect.deleteProperty(value, key);
      Object.assign(value, before);
    }
    throw error;
  }
  if (c.lanes !== undefined) refreshLanes(ctx, k);
  if (c.mode) restrictTurn(ctx, s);
  refresh(ctx, s);
}

function updatePlan(ctx: PoolState, s: Saved, c: Calls["talk.plan"][0], backup: (value: object) => void) {
  const k = s.talk;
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
      backup(deliveries);
      for (const id of queue) {
        const d = deliveries[id];
        if (!d || !sameDelivery(d, first)) break;
        deliveries[id] = { ...d, model, effort, fast, ultracode };
      }
    }
    led(k);
    delete s.back.next;
    Object.assign(k, { model, effort, fast, ultracode });
  }
  if (c.lanes !== undefined) setTalkLanes(ctx, k, c.lanes as unknown as Lane[]);
  if (c.mode) changeMode(s, c.mode);
  return workerChanges(ctx, s, c.jobs, backup);
}
