import type { Member, SpeedTier } from "./contract";

/** 新版用带 id 的 serviceTiers，老版才读字符串列表。只支持用户点名的快速档。 */
export function codexTier(raw: unknown): SpeedTier | undefined {
  if (!raw || typeof raw !== "object") return;
  const m = raw as Record<string, unknown>;
  const tiers = Array.isArray(m.serviceTiers) ? m.serviceTiers.map(x => x?.id)
    : Array.isArray(m.additionalSpeedTiers) ? m.additionalSpeedTiers : [];
  return tiers.includes("fast") ? "fast" : tiers.includes("priority") ? "priority" : undefined;
}

/** 只给本机直连订阅开放，API 中转和自建成员不能继承付费选项。 */
export function quickTier(m: Member | undefined, model: string): SpeedTier | undefined {
  if (m?.kind !== "sub") return;
  const entry = m.models.find(x => x.id === model);
  if (!entry) return;
  if (m.harness === "codex" && (entry.fast === "fast" || entry.fast === "priority")) return entry.fast;
  if (m.harness === "claude" && entry.fast === "fast") return "fast";
}

/**
 * ultracode 靠 Claude Code 自己的工作流，模型还得支持 xhigh。
 * 只给本机直连订阅开放：一次能开出上百个子 agent，按量计费的 API 不能一个开关就放出去。
 */
export const canUltracode = (m: Member | undefined, model: string): boolean =>
  m?.kind === "sub" && m.harness === "claude" && !!m.models.find(x => x.id === model)?.efforts?.includes("xhigh");
