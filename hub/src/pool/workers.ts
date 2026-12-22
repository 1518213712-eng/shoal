import type { Job } from "../../../shared/contract";

// 别处的总控在终端里派活（mcode exec、kimi -p、agy -p……），那一家会多出一段会话。
// Claude、Codex、Grok、OpenCode 的记录里标着「不是人开的」，同步时本来就跳过；MiniMax、Kimi、千问、Antigravity 的会话清单里分不出来，
// 不认的话它会被当成用户自己开的对话单独接进来，总控还成了 MiniMax（2026-12-19 工作台派 MiniMax 时用户看到的）。
// 所以拿派活时记下的「派给谁、什么时候、任务说明」去对：对上的算那件活开的，不单独接。

export interface Open { talk: string; job: string; who: string; from: number; to?: number; task: string }
export interface Seen { who: string; at: number; first?: string }

const HOUR = 3600_000;
// 经子 Agent 派的，提示词头一行可能是「model: …」，派活记录里已经去掉了
const norm = (s: string) => s.replace(/^\s*model:[^\n]*\n/i, "").replace(/\s+/g, "");
/** 两段文字开头一样（至少 12 个字，最多比 80 个字）。 */
export function sameStart(a: string, b: string) {
  const x = norm(a), y = norm(b), n = Math.min(x.length, y.length, 80);
  return n >= 12 && x.slice(0, n) === y.slice(0, n);
}
/** 任务说明在文件里的（只记了文件名）：对不了内容，只能对时间。 */
// 「$(cat …)」是这次修之前记下的旧写法
export const fromFile = (j: Pick<Job, "task">) => {
  const task = j.task.trim();
  return !task || /^(?:任务说明在 \S*|Task is in \S*)$|^\$\(|^`/.test(task);
};

/** 这段会话在不在这件活的时间里：派出前不会有；记下做完的，做完后最多再写几分钟；还没记下做完的，最多看 6 小时。 */
const during = (s: Seen, j: Open) => s.at >= j.from - 10_000 && s.at <= (j.to ? j.to + 5 * 60_000 : j.from + 6 * HOUR);
/** 派出后两分钟内就有了的（有几家的会话清单只记开始的时间）。 */
const right = (s: Seen, j: Open) => s.at >= j.from - 10_000 && s.at <= j.from + 2 * 60_000;

/** 有没有哪件活的时间对得上（对得上才值得去读它的第一句）。 */
export const near = (s: Seen, jobs: Open[]) => jobs.some(j => j.who === s.who && during(s, j));

/**
 * 找这段会话是哪件活开的。任务说明写在命令里的，第一句要对得上；任务在文件里的，只能看时间：
 * 派出后两分钟内开始的、或者落在记下的开始和做完之间的，挑离得最近的那件；还在做、时间又说不准的，先「等等」，做完了再认。
 * 第一句读不到、又只有写在命令里的活，不认：宁可多接一段，也不把用户自己开的藏起来。
 */
export function claim(s: Seen, jobs: Open[]): Open | "wait" | undefined {
  const fit = jobs.filter(j => j.who === s.who && during(s, j)).sort((a, b) => b.from - a.from);
  const said = s.first ? fit.find(j => !fromFile(j) && sameStart(j.task, s.first!)) : undefined;
  if (said) return said;
  const files = fit.filter(fromFile);
  return files.find(j => right(s, j)) ?? files.find(j => j.to) ?? (files.length ? "wait" : undefined);
}
