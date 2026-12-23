import { EFFORTS, type Effort, type Member, type Model, type Win } from "../../../product/contract";

export function model(id: string): Model {
  const short = id.split("|")[2]?.split("(")[0] || id.split("/").at(-1)!;
  const name = short
    .replace(/^claude-/, "")
    .replace(/^(opus|sonnet|haiku|fable)-(\d+)-(\d+)$/, "$1-$2.$3")
    .replace(/-/g, " ")
    .replace(/\b[a-z]/g, (c) => c.toUpperCase())
    .replace(/^Gpt /, "GPT-");
  return { id, name };
}

/**
 * Claude 订阅的内置模型表，新模型出来只改这一处。
 * Claude 命令行不像 Codex 那样给模型目录接口，它握手时报的大多是别名（opus、sonnet[1m]），对不上具体版本；
 * 所以以这张表为底，命令行报出的完整 id 再并进来（claudeModelsFrom）。
 * 排第一的是默认模型。上一代留着：存下来的对话、分工表里还写着它们。
 */
const CLAUDE_BUILTIN = ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5"];
/** 官方写明有快速模式的几版。新版不一定有（Opus 5.6 就没有），所以不按家族猜；命令行报了完整 id 的以它为准。 */
const CLAUDE_FAST = ["claude-fable-5-2", "claude-opus-5-5"];
/** Haiku 从 5.5 起能调推理强度，4.5 和更早的没有这个参数。 */
const noEffort = (id: string) => /haiku-[1-4](-|$)|-\d-haiku/.test(id);
const claudeModel = (id: string, efforts?: Effort[], fast = CLAUDE_FAST.includes(id)): Model => ({
  ...model(id),
  ...(noEffort(id) ? {} : { efforts: efforts?.length ? efforts : [...EFFORTS] }),
  ...(fast ? { fast: "fast" as const } : {}),
});
export const claudeModels: Model[] = CLAUDE_BUILTIN.map((id) => claudeModel(id));

/** 命令行 initialize 回包里的 models，并到内置表上。只认完整 id；别名不猜它指哪一版。 */
export function claudeModelsFrom(list: unknown): Model[] {
  const told = new Map<string, Effort[] | undefined>();
  const fast = new Map<string, boolean>();
  for (const m of Array.isArray(list) ? list : []) {
    const id = typeof m?.value === "string" ? m.value : m?.id;
    if (typeof id !== "string" || !/^claude-[a-z]+-[\d-]+$/.test(id) || told.has(id)) continue;
    const levels = m.supportedEffortLevels;
    told.set(id, Array.isArray(levels) ? EFFORTS.filter((e) => levels.includes(e)) : undefined);
    if (typeof m.supportsFastMode === "boolean") fast.set(id, m.supportsFastMode);
  }
  const ids = [...CLAUDE_BUILTIN, ...[...told.keys()].filter((id) => !CLAUDE_BUILTIN.includes(id))];
  return ids.map((id) => claudeModel(id, told.get(id), fast.get(id)));
}

export function agyModels(raw: string) {
  const models = new Map<string, Model>();
  for (const line of raw.split(/\r?\n/)) {
    const match = /^([\w.:-]+)\t+(.+)$/.exec(line.trim());
    if (!match) continue;
    const [, full, name] = match;
    const effort = EFFORTS.find((e) => full.endsWith("-" + e));
    const id = effort ? full.slice(0, -effort.length - 1) : full;
    const entry = models.get(id) ?? { id, name: effort ? name.replace(/\s*[-(]?\s*\b(low|medium|high|xhigh|max)\)?$/i, "") : name };
    if (effort) entry.efforts = EFFORTS.filter((e) => e === effort || entry.efforts?.includes(e));
    models.set(id, entry);
  }
  return [...models.values()];
}

export function modelArg(member: Member, id: string, effort?: Effort) {
  const choices = member.models.find((m) => m.id === id)?.efforts;
  if (member.harness !== "gemini" || !choices?.length) return id;
  return id + "-" + (effort && choices.includes(effort) ? effort : choices[0]);
}

// 月日和钟点属于括号里的时区。先按 UTC 构造，再用当地钟点校正偏移（含夏令时）。
function resetAt(line: string, now: number) {
  const m = /resets (\w+) (\d+) at (\d+)(?::(\d+))?\s*(am|pm) \(([^)]+)\)/i.exec(line);
  if (!m) return;
  try {
    const fmt = new Intl.DateTimeFormat("en-US", { timeZone: m[6], timeZoneName: "longOffset" });
    const month = new Date(m[1] + " 1 2000 UTC").getUTCMonth();
    const hour = (+m[3] % 12) + (m[5].toLowerCase() === "pm" ? 12 : 0);
    const year = new Date(now).getUTCFullYear();
    for (let y = year - 1; y <= year + 1; y++) {
      const target = Date.UTC(y, month, +m[2], hour, +(m[4] || 0));
      let at = target;
      for (let i = 0; i < 2; i++) {
        const zone = fmt.formatToParts(at).find((p) => p.type === "timeZoneName")?.value;
        const offset = /GMT([+-])(\d+):(\d+)/.exec(zone ?? "");
        if (offset) at = target - (offset[1] === "-" ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3])) * 60000;
      }
      if (Math.abs(at - now) < 180 * 86400000) return at;
    }
  } catch {
    return;
  }
}

export function claudeUsage(raw: string, now: number) {
  const wins: Win[] = [];
  const special = new Map<string, Win>();
  for (const line of raw.split("\n")) {
    const m = /Current (session|week)(?: \(([^)]+)\))?:\s*([\d.]+)% used/i.exec(line);
    if (!m || !(+m[3] <= 100)) continue;
    const win: Win = { name: m[1].toLowerCase() === "week" ? "week" : "5h", left: 100 - Number(m[3]), reset: resetAt(line, now) };
    if (m[2] && !/^all models$/i.test(m[2])) special.set(m[2].toLowerCase(), win);
    else wins.push(win);
  }
  return { wins, special };
}

export function agyUsage(raw: string): Win[] {
  const wins: Win[] = [];
  for (const line of raw.split("\n")) {
    const [group, label, value, time] = line.trim().split("\t");
    if (!/^Gemini Models$/i.test(group) || !/^\d+(\.\d+)?%$/.test(value)) continue;
    const name = /five hour|5 hour/i.test(label)
      ? "5h"
      : /week/i.test(label)
        ? "week"
        : /daily|day/i.test(label)
          ? "day"
          : /month/i.test(label)
            ? "month"
            : undefined;
    const left = parseFloat(value);
    if (name && left <= 100) wins.push({ name, left, reset: Date.parse(time) || undefined });
  }
  return wins;
}

export function codexUsage(limits: any): Win[] {
  const wins: Win[] = [];
  for (const w of [limits?.primary, limits?.secondary]) {
    const durations: Record<number, Win["name"]> = { 120: "2h", 300: "5h", 1440: "day", 10080: "week" };
    const name = durations[w?.windowDurationMins];
    if (name && w.usedPercent >= 0 && w.usedPercent <= 100 && typeof w.usedPercent === "number")
      wins.push({ name, left: 100 - w.usedPercent, reset: w.resetsAt * 1000 || undefined });
  }
  return wins;
}

/**
 * 两种来源同一个形状：订阅走命令行 `opencode api GET /api/experimental/usage/limits`（`data.go`），
 * Go 的 API 密钥走 `GET https://opencode.ai/inference/go/v1/usage`（`usage`，用户的工作台在用）。
 * 每个窗口 {status, percent（已用）, resetsAt}；status 是 rate-limited 时算剩 0。
 */
export function openCodeUsage(raw: string): Win[] {
  const top = JSON.parse(raw), go = top.data?.go ?? top.usage;
  const wins: Win[] = [];
  for (const [key, name] of [
    ["rolling", "5h"],
    ["weekly", "week"],
    ["monthly", "month"],
  ] as const) {
    const w = go?.[key], reset = typeof w?.resetsAt === "number" ? w.resetsAt : typeof w?.resetsAt === "string" ? Date.parse(w.resetsAt) || undefined : undefined;
    if (w?.status === "rate-limited") wins.push({ name, left: 0, reset });
    else if (typeof w?.percent === "number" && w.percent >= 0 && w.percent <= 100) wins.push({ name, left: 100 - w.percent, reset });
  }
  return wins;
}

/**
 * `grok usage --json`（统一版命令行 2.x 起能用，2026-12-18 本机实测）：
 * {"status":"ok","plan":"Free","period":"weekly","usedPercent":36.0,"resetsAt":"2026-12-25T13:05:12Z","payAsYouGo":{…},"partialFailure":null}
 * 只在 status 是 ok、没有 partialFailure、百分比在 0–100 时采用；认不出的周期不出窗口。
 */
export function grokUsageCli(raw: string): Pick<Member, "wins" | "plan"> | undefined {
  let o: Record<string, any>;
  try { o = JSON.parse(raw.slice(raw.indexOf("{"))); } catch { return; }
  if (!o || o.status !== "ok" || o.partialFailure) return;
  const name = ({ weekly: "week", monthly: "month", daily: "day" } as const)[String(o.period) as "weekly" | "monthly" | "daily"];
  const used = o.usedPercent, reset = typeof o.resetsAt === "string" ? Date.parse(o.resetsAt) : NaN;
  return {
    plan: typeof o.plan === "string" && o.plan ? o.plan : undefined,
    wins: name && typeof used === "number" && used >= 0 && used <= 100 ? [{ name, left: 100 - used, reset: Number.isFinite(reset) ? reset : undefined }] : undefined,
  };
}

export function grokUsage(result: Record<string, any>): Pick<Member, "wins" | "money" | "plan"> {
  const { currentPeriod, creditUsagePercent: used, prepaidBalance } = result.config ?? {};
  const period = typeof currentPeriod?.type === "string" ? currentPeriod.type.replace(/^USAGE_PERIOD_TYPE_/, "") : undefined;
  const name = period === "WEEKLY" ? "week" : period === "MONTHLY" ? "month" : period === "DAILY" ? "day" : undefined;
  const reset = typeof currentPeriod?.end === "string" ? Date.parse(currentPeriod.end) : NaN;
  const cents = prepaidBalance?.val;
  return {
    plan: typeof result.subscription_tier === "string" ? result.subscription_tier : undefined,
    wins: name && typeof used === "number" && used >= 0 && used <= 100
      ? [{ name, left: 100 - used, reset: Number.isFinite(reset) ? reset : undefined }] : undefined,
    money: Number.isFinite(cents) && cents > 0 ? { left: cents / 100, unit: "USD" } : undefined,
  };
}
