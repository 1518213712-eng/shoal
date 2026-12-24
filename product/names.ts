// 同一位同时开着几个对话时怎么区分：桌面、手机和待确认卡用同一种数法。
import type { Job, Talk } from "./contract";

/** 每个子 agent 对话算哪条鲨鱼：总控派给自家人，是另一条；同一位同时开着两个对话，再分一条，末尾带 ^2。 */
export function keysOf(k: Pick<Talk, "ses" | "jobs" | "leads" | "boss">) {
  const out = new Map<string, string>(), taken = new Map<string, [number, number][]>();
  for (const s of k.ses) {
    // 「自家人」看的是派这件活的时候谁当总控：中途换过总控的，不能拿现在这一位去比
    const span = k.jobs.filter((j) => j.ses === s.id).map((j) => [j.from, j.to ?? Infinity] as [number, number]), at = Math.min(...span.map(([a]) => a)), lead = (k.leads?.findLast((l) => l.at <= at) ?? k.leads?.[0])?.who ?? k.boss, base = s.who === lead ? `${s.who}~${s.model}` : s.who;
    for (let n = 1; ; n++) {
      const key = n > 1 ? `${base}^${n}` : base, had = taken.get(key) ?? [];
      if (had.some(([a, b]) => span.some(([c, d]) => a < d && c < b))) continue;
      taken.set(key, [...had, ...span]); out.set(s.id, key); break;
    }
  }
  return (j: Pick<Job, "ses" | "who">) => out.get(j.ses) ?? j.who;
}
/** 名字后面的号：第二个起写「Codex 2」。 */
export const nth = (key: string) => { const n = key.split("^")[1]; return n ? ` ${n}` : ""; };
