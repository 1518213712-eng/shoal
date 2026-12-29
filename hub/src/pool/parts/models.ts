import { type HistorySettings } from "../../outside/history";
import { codexOnly, EFFORTS, type Effort, type Member } from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { canUltracode, quickTier } from "../../../../product/speed";
import { type Delivery, type Saved } from "../store";
import { WINDOW, bad, lively, PoolState } from "./state";

// ---------- 成员 ----------
export function getMember(ctx: PoolState, id: string): Member | undefined {
  return ctx.o.accounts.members().find((m) => m.id === id);
}

export function nameOf(ctx: PoolState, id: string) {
  return getMember(ctx, id)?.name ?? id;
}

/** 这会儿能不能派给它。额度见底的也不派：做到一半断掉，前面的全白费。 */
export function usable(ctx: PoolState, id: string, model?: string): boolean {
  const m = getMember(ctx, id);
  if (!m || m.tool || m.state !== "ready" || (m.spent ?? 0) > Date.now()) return false;
  // ZCode 的命令行没有逐步批准的接口，群游自己起不了它；排在表里的照样写进各家的规则，由外面的会话去派，这里顺到下一位
  if (m.harness === "zcode" && !m.agent) return false;
  if (m.agent && !usable(ctx, m.agent.of, m.agent.model)) return false;
  return (ctx.o.accounts.left(id) ?? 100) >= 5 && (!model || (ctx.o.accounts.modelLeft?.(id, model) ?? 100) >= 2);
}

// 只接受本人为当前模型选的专有档。列表刷新或模型退场后，不能把高耗量任务交给默认模型。
export function leadEffort(
  ctx: PoolState,
  m: Member,
  wanted: string | undefined,
  model: string,
  e: Effort | undefined,
  downgrade = false,
): Effort {
  if (codexOnly(e)) {
    const base = workerBase(ctx, m);
    if (
      wanted !== model ||
      base.kind !== "sub" ||
      base.harness !== "codex" ||
      !base.models.some((x) => x.id === model && x.efforts?.includes(e))
    ) {
      if (downgrade) return "medium";
      bad(t("当前模型不支持 {e}，请重新选择推理强度", { e }));
    }
    return e;
  }
  return e && EFFORTS.includes(e) ? e : "medium";
}

export function leadFast(ctx: PoolState, m: Member, wanted: string | undefined, model: string, fast: unknown) {
  if (fast !== true) return false;
  if (wanted !== model || !quickTier(workerBase(ctx, m), model)) bad(t("这个模型当前不支持快速模式，请切回标准速度"));
  return true;
}

export function leadUltra(ctx: PoolState, m: Member, wanted: string | undefined, model: string, on: unknown) {
  if (on !== true) return false;
  if (wanted !== model || !canUltracode(workerBase(ctx, m), model)) bad(t("这个模型当前用不了 ultracode，请先关掉它"));
  return true;
}

function workerBase(ctx: PoolState, m: Member) {
  return m.agent ? (getMember(ctx, m.agent.of) ?? m) : m;
}

function workerEntry(ctx: PoolState, m: Member, model: string) {
  const base = workerBase(ctx, m);
  return { base, entry: base.models.find((x) => x.id === model) ?? m.models.find((x) => x.id === model) };
}

export function supportsWorkerEffort(ctx: PoolState, m: Member, model: string, effort: Effort) {
  const { base, entry } = workerEntry(ctx, m, model);
  if (codexOnly(effort))
    return base.kind === "sub" && base.harness === "codex" && base.models.some(x => x.id === model && x.efforts?.includes(effort));
  const declared = entry?.efforts;
  return EFFORTS.includes(effort) && (!declared?.length || declared.includes(effort));
}

/** 子任务可继承总控，也可在分工表或任务设置中固定自己的档位。 */
export function workerEffort(ctx: PoolState, m: Member, model: string, fixed: Effort | undefined, inherited: Effort): Effort {
  if (codexOnly(fixed) && supportsWorkerEffort(ctx, m, model, fixed)) return fixed;
  if (m.agent?.effort && EFFORTS.includes(m.agent.effort)) return m.agent.effort;
  const want = fixed ?? inherited;
  if (!codexOnly(want) && supportsWorkerEffort(ctx, m, model, want)) return want;
  const levels = workerEntry(ctx, m, model).entry?.efforts;
  return levels?.find(e => e === "medium") ?? levels?.find(e => !codexOnly(e)) ?? "medium";
}

/** 快速档可以显式关闭。开启时必须由当前模型能力确认，避免把设置静默降级。 */
export function workerFast(ctx: PoolState, m: Member, model: string, fixed: boolean | undefined, inherited: boolean | undefined) {
  const base = workerBase(ctx, m);
  if (fixed === true && !quickTier(base, model)) bad(t("这个模型当前不支持快速模式，请切回标准速度"));
  return fixed ?? (inherited === true && !!quickTier(base, model));
}

/** 执行前再次核对档位。历史记录仍保留用户选择，便于续聊和界面显示。 */
export function engineEffortFor(ctx: PoolState, m: Member, model: string, effort: Effort): Effort | undefined {
  const base = m.agent ? getMember(ctx, m.agent.of) : m,
    entry = base?.models.find((x) => x.id === model),
    declared = entry?.efforts;
  if (codexOnly(effort)) {
    if (base?.kind === "sub" && base.harness === "codex" && declared?.includes(effort)) return effort;
    return declared?.find(x => x === "medium") ?? declared?.find(x => !codexOnly(x));
  }
  // Claude 的账号探测有时不给模型能力清单，但公开的推理档仍可直接传给订阅模型。
  if (base?.harness === "claude" && base.kind === "sub") return effort;
  if (!declared?.length || declared.includes(effort)) return declared?.length ? effort : undefined;
  return declared.find((x) => x === "medium") ?? declared.find((x) => !codexOnly(x));
}

export function leadChoice(ctx: PoolState, s: Saved): Pick<Delivery, "effort" | "fast"> {
  const active = lively(ctx, s).active;
  return { effort: active?.effort ?? s.talk.effort, fast: !!(active?.fast ?? s.talk.fast) };
}

export function modelOf(m: Member, want?: string) {
  return m.agent?.model ?? (want && m.models.some((x) => x.id === want) ? want : m.models[0]?.id) ?? "";
}

export function modelCap(m: Member | undefined, model: string) {
  return m?.models.find((x) => x.id === model)?.ctx ?? WINDOW;
}

/** 外部桌面记录是事实来源，能力清单落后时也要保留实际使用过的参数。 */
export function outsideChoice(m: Member, fallback: string, settings?: HistorySettings) {
  const model = modelOf(m, settings?.model ?? fallback);
  // 外部记录已经是实际执行过的参数。能力清单落后时也要保留它，下一次发送再由执行器核验。
  const effort = settings?.effort ?? ("medium" as Effort);
  const fast = settings?.fast === true;
  return { model, effort, fast };
}
