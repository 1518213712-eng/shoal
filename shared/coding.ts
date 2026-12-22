// 几家 Coding Plan 的额度回包（智谱、Kimi、MiniMax）。后台拿密钥或命令行的令牌直接问，外壳在官网页面里截取页面自己的请求，
// 回包是同一个形状，两边共用这一份解析。
import type { Win } from "./contract";

const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function timestamp(value: unknown) {
  const n = num(value);
  if (n !== undefined) return n > 1e10 ? n : n * 1000;
  const date = Date.parse(str(value) ?? "");
  return Number.isFinite(date) ? date : undefined;
}

function duration(unit: unknown, amount: unknown): Win["name"] | undefined {
  const n = num(amount);
  if (!n) return;
  const u = str(unit)?.toLowerCase().replace(/s$/, "");
  const hours = u === "second" ? n / 3600 : u === "minute" || u === "min" ? n / 60 :
    u === "hour" ? n : u === "day" ? n * 24 : u === "week" ? n * 168 : undefined;
  if (hours === 5) return "5h";
  if (hours === 24) return "day";
  if (hours === 168) return "week";
  if (u === "month" || hours === 720) return "month";
}


/**
 * MiniMax 的 remains_time 是「还有多少毫秒重置」，不是时刻（它同时给 end_time 才是时刻）；别家给的是时刻。
 * 小于 1e9 的数当时长（一周才 6e8 毫秒），再大的当时间戳（秒或毫秒）。
 */
function until(value: unknown, now: number) {
  const n = num(value);
  if (n !== undefined && n >= 0 && n < 1e9) return now + n;
  return timestamp(value);
}

export function codingUsage(vendor: "zhipu" | "kimi" | "minimax", json: any, now = Date.now()) {
  const tightest = new Map<Win["name"], Win>();
  function add(name: Win["name"], total: number | undefined, remaining: number | undefined, reset?: number) {
    if (!total || total <= 0 || remaining === undefined) return;
    const left = Math.min(100, Math.max(0, remaining * 100 / total));
    if (left < (tightest.get(name)?.left ?? Infinity)) tightest.set(name, { name, left, reset });
  }
  let plan: string | undefined;
  if (vendor === "kimi") {
    const read = (name: Win["name"], detail: any) => {
      const total = num(detail?.limit), used = num(detail?.used);
      add(name, total, total && used !== undefined ? total - used : num(detail?.remaining), timestamp(detail?.resetTime));
    };
    plan = str(json?.user?.membership?.level);
    read("month", json?.usage);
    for (const row of json?.limits ?? []) {
      const name = duration(row?.window?.timeUnit, row?.window?.duration);
      if (name && name !== "month") read(name, row.detail);
    }
  } else if (vendor === "minimax") {
    // 接口自己报错（base_resp.status_code 不是 0）就当没读到。
    const code = num(json?.base_resp?.status_code);
    if (code !== undefined && code !== 0) return { wins: [] as Win[], plan };
    const left = (name: Win["name"], percent: number | undefined, reset?: number) => {
      if (percent === undefined || percent < 0 || percent > 100) return false;
      if (percent < (tightest.get(name)?.left ?? Infinity)) tightest.set(name, { name, left: percent, reset });
      return true;
    };
    // 一个账号有好几种模型的额度（文本、出图、视频……）；有 general（文本）那一条就只看它，那才是编程用的。
    const all: any[] = Array.isArray(json?.model_remains) ? json.model_remains : [];
    const general = all.filter((row) => row?.model_name === "general");
    for (const row of general.length ? general : all) {
      // 优先用接口直接给的剩余百分比；没有才按次数算（usage_count 实际是剩余量，total 为 0 不算）。
      const day = timestamp(row?.end_time) ?? until(row?.remains_time, now);
      if (!left("5h", num(row?.current_interval_remaining_percent), day))
        add("5h", num(row?.current_interval_total_count), num(row?.current_interval_usage_count), day);
      const week = timestamp(row?.weekly_end_time) ?? timestamp(row?.week_end_time) ?? until(row?.weekly_remains_time ?? row?.week_remains_time, now);
      if (!left("week", num(row?.current_weekly_remaining_percent), week))
        add("week", num(row?.current_weekly_total_count ?? row?.current_week_total_count), num(row?.current_weekly_usage_count ?? row?.current_week_usage_count), week);
    }
  } else {
    const data = json?.data;
    // 套餐名：照 CodexBar 的写法，几个字段名都认；没拿真实回包核对过哪个是现行的。
    plan = str(data?.planName) ?? str(data?.plan) ?? str(data?.plan_type) ?? str(data?.packageName) ?? str(data?.level);
    for (const row of data?.limits ?? []) {
      const kind = row?.type;
      if (kind !== "TOKENS_LIMIT" && kind !== "CREDIT_LIMIT" && kind !== "TIME_LIMIT") continue;
      // 有总量又有已用或剩余次数时，按次数算（照 CodexBar）；否则用接口给的整数百分比。
      const total = num(row.usage), spent = num(row.currentValue), rest = num(row.remaining), percent = num(row.percentage);
      const counted = total && total > 0 ? (rest !== undefined ? (total - rest) * 100 / total : spent !== undefined ? spent * 100 / total : undefined) : undefined;
      if (counted === undefined && (percent === undefined || percent < 0 || percent > 100)) continue;
      const used = Math.min(100, Math.max(0, counted ?? percent!));
      // TIME_LIMIT 是联网搜索这类工具（MCP）每月的调用次数，不是写代码的额度：用完了照样能写代码，算进来会让群游以为这家没额度了、不再派活。CodexBar 也把它单列，不当成套餐的月度窗口
      if (kind === "TIME_LIMIT") continue;
      // 周期单位的编码照 CodexBar 的 zai.js：1 天、3 小时、5 分钟、6 周。认不出周期的不显示，不硬套成 5 小时
      const units: Record<string, string> = { 1: "day", 3: "hour", 5: "minute", 6: "week" };
      const period = duration(units[row.unit] ?? row.unit, row.number ?? 1);
      if (!period) continue;
      add(period, 100, 100 - used, num(row.nextResetTime));
    }
  }
  const wins = (["5h", "day", "week", "month"] as const).flatMap(name => tightest.get(name) ?? []);
  return { wins, plan };
}
