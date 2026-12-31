// 时间怎么摆到格子上：派活卡片里的航迹和缩小的那张图共用。只算数，不碰页面。
import type { Job } from "../../product/contract";
import { hasStart, missingResult } from "./flow/metrics";
import { busiest } from "../../product/trail";

const MIN = 60000;
const STOPS = [0.5, 1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440];
/** 还在做的时候，轴的终点取整：格子不会每秒挪一次，看得出时间在往前走。 */
export const reach = (ms: number) => (STOPS.find((m) => m * MIN >= ms * 1.04) ?? Math.ceil(ms / (1440 * MIN)) * 1440) * MIN;
type Track = Pick<Job, "from" | "to" | "state" | "trail" | "ext" | "result" | "cut">;
// 格子也能从相对时间 0 起算。缺结果判断只用于有实际开工时刻的任务。
export const fades = (j: Track) => hasStart(j) && missingResult(j);
export function endOf(j: Track, now: number) {
  if (!fades(j)) return j.to ?? (j.state === "done" ? j.from : now);
  // 外部任务的 to 可能只是超时时刻，只有动静记录能证明它做到哪里。
  const at = j.trail?.at;
  return at && Number.isFinite(at) && at > 0 ? j.from + at * 1000 : j.from;
}

/** 一道航迹分成 cols 格：-1 是还没开工或者已经交回，0 在做但没动静，1 到 9 有动静，NaN 是老记录说不清。 */
export function lane(j: Track, t0: number, span: number, cols: number, now: number): number[] {
  const w = span / cols, a = j.from - t0, b = endOf(j, now) - t0;
  const first = Math.min(cols - 1, Math.max(0, Math.floor(a / w))), last = Math.max(first, Math.min(cols, Math.ceil(b / w)) - 1);
  return Array.from({ length: cols }, (_, i) => (i < first || i > last ? -1 : j.trail ? busiest(j.trail, i * w - a, (i + 1) * w - a) : NaN));
}

/** 时刻换成 0 到 1 的位置，没人在做的空档压短：隔几天接着说的，照实画就只剩几个点。 */
export function squeeze(spans: [number, number][]): (at: number) => number {
  const busy: [number, number][] = [];
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) { const last = busy.at(-1); if (last && a <= last[1]) last[1] = Math.max(last[1], b); else busy.push([a, Math.max(b, a + 1)]); }
  const all = busy.reduce((n, [a, b]) => n + b - a, 0), gap = busy.length > 1 ? (all * 0.12) / (busy.length - 1) : 0, whole = all + gap * (busy.length - 1) || 1;
  return (at) => { let sum = 0; for (const [a, b] of busy) { if (at <= a) return sum / whole; if (at <= b) return (sum + at - a) / whole; sum += b - a + gap; } return 1; };
}
/** 每件活放第几行：前一件做完了，下一件接着用同一行。有几行，就是最多几位同时在做。 */
export function stack(spans: [number, number][]): number[] {
  const free: number[] = [];
  return spans.map(([a, b]) => { let i = free.findIndex((end) => end <= a); if (i < 0) i = free.length; free[i] = b; return i; });
}
