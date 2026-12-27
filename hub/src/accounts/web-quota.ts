import type { Win } from "../../../shared/contract";
import { isSite, type WebReading, type WebReport } from "../../../shared/web";

// 进程间消息和磁盘缓存都只复制白名单字段。
export function validReport(report: WebReport, now: number): WebReport | undefined {
  if (report?.t !== "web" || !isSite(report.site) || !Number.isSafeInteger(report.at) || report.at < 0 || report.at > now) return;
  const { site, state, at } = report;
  if (state === "out" || state === "fail") return { t: "web", site, state, at };
  if (state !== "in" || !report.reading) return;
  const { wins, money, plan } = report.reading;
  const reading: WebReading = {};
  if (wins !== undefined) {
    reading.wins = validWins(wins);
    if (!reading.wins) return;
  }
  if (money !== undefined) {
    if (!Number.isFinite(money?.left) || typeof money.unit !== "string" || !/^[a-z]{1,8}$/i.test(money.unit)) return;
    reading.money = { left: money.left, unit: money.unit };
  }
  if (plan !== undefined) {
    if (typeof plan !== "string" || plan.length > 40) return;
    reading.plan = plan;
  }
  if (reading.wins?.length || reading.money) return { t: "web", site, state, at, reading };
}

export function validWins(wins: unknown): Win[] | undefined {
  if (!Array.isArray(wins) || wins.length > 6) return;
  const clean: Win[] = [];
  for (const w of wins as Win[]) {
    if (!["2h", "5h", "day", "week", "month"].includes(w?.name) || !Number.isFinite(w.left) || w.left < 0 || w.left > 100) return;
    if (w.reset !== undefined && (!Number.isSafeInteger(w.reset) || w.reset < 1e12 || w.reset > 4102444800000)) return;
    clean.push({ name: w.name, left: w.left, reset: w.reset });
  }
  return clean;
}
