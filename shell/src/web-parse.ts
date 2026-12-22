// 「登录官网读额度」的解析：接口返回的 JSON（或页面文字）整理成 WebReading。
// 纯函数，不引 electron，方便测试。只留窗口百分比、金额、套餐名；页面返回的其他东西（账号、组织、订单号）读完就丢。
//
// 每一家的依据写在各自函数上头。标「照文档写」的，字段名来自 CodexBar（steipete/CodexBar）的文档和源码，
// 没有在真站点上验证过；标「照参考应用」的，来自用户自己的 Mac 实用工作台里已经跑过的做法。
import type { Win } from "../../shared/contract";
import type { WebReading } from "../../shared/web";
import { codingUsage } from "../../shared/coding";

/** 没登录（或登录过期了）。和「读不出来」分开：前者让用户重新登录，后者多半是那一家改了页面。 */
export class Out extends Error {}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x);
const num = (x: unknown): number | undefined => {
  if (typeof x === "number") return Number.isFinite(x) ? x : undefined;
  if (typeof x === "string" && x.trim() !== "") { const n = Number(x.replace(/,/g, "")); return Number.isFinite(n) ? n : undefined; }
  return undefined;
};
const str = (x: unknown): string | undefined => (typeof x === "string" && x.trim() ? x.trim() : undefined);
const clamp = (n: number) => Math.min(100, Math.max(0, n));
const round1 = (n: number) => Math.round(n * 10) / 10;
const json = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };
/** 剩余百分比，保留一位小数；total 不是正数就算不出。 */
const leftOf = (used: number, total: number) => (total > 0 ? round1(clamp(100 - (used / total) * 100)) : undefined);
/** 时间戳可能是秒也可能是毫秒。 */
const epoch = (x: unknown): number | undefined => { const n = num(x); return n === undefined || n <= 0 ? undefined : n >= 1e12 ? n : n * 1000; };
const win = (name: Win["name"], left: number | undefined, reset?: number): Win | undefined => (left === undefined ? undefined : reset ? { name, left, reset } : { name, left });

// ---------- Anthropic（照参考应用 ProviderConsole.swift，API 控制台的预付额度） ----------

/** `/api/organizations` 返回的列表里，能用 API 的那个组织（Claude 订阅自己还有一个只管聊天的组织）。组织号要拼进下一个请求的路径，所以只认 uuid 的样子。 */
export function parseAnthropicOrg(text: string): string | undefined {
  const list = json(text);
  if (!Array.isArray(list)) return undefined;
  for (const o of list) {
    if (!isObj(o) || !Array.isArray(o.capabilities) || !o.capabilities.includes("api")) continue;
    const id = str(o.uuid);
    if (id && /^[0-9a-f-]{8,64}$/i.test(id)) return id;
  }
  return undefined;
}
/** `{"amount":16918,...}`，单位是美分。 */
export function parseAnthropicCredits(text: string): WebReading | undefined {
  const o = json(text);
  const cents = isObj(o) ? num(o.amount) : undefined;
  return cents === undefined ? undefined : { money: { left: round1(cents) / 100, unit: "USD" } };
}

// ---------- OpenAI（照参考应用：截取页面自己请求的 credit_grants；2026-11 改版后读页面文字） ----------

/** `{"total_available":95.94,"grants":{"data":[{"grant_amount":96,"used_amount":0.06,"effective_at":…,"expires_at":…}]}}`，美元，时间是 Unix 秒。还没生效的、已过期的不算。 */
export function parseOpenAIGrants(text: string, now = Date.now()): WebReading | undefined {
  const o = json(text);
  if (!isObj(o) || (o.grants === undefined && o.total_available === undefined)) return undefined;
  const rows = isObj(o.grants) && Array.isArray(o.grants.data) ? o.grants.data : [];
  let sum = 0, any = false;
  for (const r of rows) {
    if (!isObj(r)) continue;
    const granted = num(r.grant_amount);
    if (granted === undefined) continue;
    const from = num(r.effective_at), to = num(r.expires_at);
    if (from !== undefined && from * 1000 > now) continue;
    if (to !== undefined && to * 1000 <= now) continue;
    sum += Math.max(0, granted - (num(r.used_amount) ?? 0)); any = true;
  }
  const left = any ? sum : (num(o.total_available) ?? 0);
  return { money: { left: Math.round(left * 100) / 100, unit: "USD" } };
}
/** 改版后的额度页上的文字：「API credit balance US$92.71」，中英文都认；没有这一行就读额度表（openAIGrantTable）。 */
export function parseOpenAIPageText(text: string): WebReading | undefined {
  const flat = text.replace(/\u00a0/g, " ");
  for (const label of ["API credit balance", "credit balance", "API 额度余额", "API 余额", "额度余额"]) {
    const m = new RegExp(`${label.replace(/ /g, "\\s+")}\\s*[:：]?\\s*(?:US)?\\$\\s*([0-9][0-9,]*(?:\\.[0-9]+)?)`, "i").exec(flat);
    const n = m ? num(m[1]) : undefined;
    if (n !== undefined) return { money: { left: n, unit: "USD" } };
  }
  const left = openAIGrantTable(flat);
  return left === undefined ? undefined : { money: { left, unit: "USD" } };
}
const USD = String.raw`(?:US)?\$\s*([0-9][0-9,]*(?:\.[0-9]+)?)`;
const LIVE = /^(?:available|active|可用|有效|生效中)$/i;
/**
 * Credit grants 页（2026-12-19 真站点）：每笔一行「Dec 08, 2026 · Available · US$81.64 / US$100.00 · Jan 08, 2027」，
 * 余额是「剩下 / 给了多少」，只加状态可用的那几笔。表头那条「US$114.36 / US$196.00」是已用 / 总共，认不出表格时用它倒推。
 */
function openAIGrantTable(flat: string): number | undefined {
  const row = new RegExp(String.raw`(?<![A-Za-z])(available|active|inactive|expired|depleted|pending|scheduled|used up|可用|有效|生效中|已失效|已过期|已用完|未生效)(?![A-Za-z])[^$]{0,40}?` + USD + String.raw`\s*\/\s*` + USD, "gi");
  let sum = 0, rows = 0;
  for (const m of flat.matchAll(row)) {
    const left = num(m[2]!.replace(/,/g, "")), all = num(m[3]!.replace(/,/g, ""));
    if (left === undefined || all === undefined) continue;
    rows++;
    if (LIVE.test(m[1]!)) sum += left;
  }
  if (rows) return Math.round(sum * 100) / 100;
  const head = new RegExp(String.raw`credit\s+grants[^$]{0,40}?` + USD + String.raw`\s*\/\s*` + USD, "i").exec(flat);
  const used = head && num(head[1]!.replace(/,/g, "")), all = head && num(head[2]!.replace(/,/g, ""));
  return typeof used === "number" && typeof all === "number" && all >= used ? Math.round((all - used) * 100) / 100 : undefined;
}

// ---------- Google AI Studio（照参考应用 OpsGoogleBalance.swift：读 billing 页上的文字） ----------

const CODES: Record<string, string> = { "US$": "USD", $: "USD", "SG$": "SGD", S$: "SGD", "CN¥": "CNY", "CN￥": "CNY", "¥": "CNY", "￥": "CNY", "€": "EUR", "£": "GBP" };
const LABEL_PREPAY = /(?:\b(?:prepay|prepayment|prepaid)\s+balance\b|预付(?:款)?余额)/iy;
const LABEL_CREDITS = /(?:\b(?:eligible\s+)?(?:(?:GCP|Google Cloud)\s+)?credits?\b|(?:符合条件的\s*)?(?:GCP\s*)?赠金)/iy;
const MONEY = /(?<![A-Za-z0-9+\-.$])([A-Z]{3}(?![A-Za-z])|US\$|SG\$|S\$|CN[¥￥]|[¥￥$€£])\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(\.[0-9]+)?(?![0-9]|[.,][0-9]|[ \t ]*(?:的?结算账号(?:层级)?上限|(?:[Bb]illing account\s+)?[Ss]pend [Cc]ap))/y;
const SEP = /\s*[:：·]?\s*/y;
const sticky = (re: RegExp, text: string, at: number) => { re.lastIndex = at; const m = re.exec(text); return m ? { m, end: re.lastIndex } : undefined; };
function moneyAt(text: string, at: number) {
  const s = sticky(SEP, text, at), m = s && sticky(MONEY, text, s.end);
  if (!m) return undefined;
  const amount = Number(`${m.m[2]!.replace(/,/g, "")}${m.m[3] ?? ""}`);
  return Number.isFinite(amount) ? { left: amount, unit: CODES[m.m[1]!] ?? m.m[1]! } : undefined;
}
/** 先找「预付余额」，再找「赠金 / credits」；各自既认「标签 金额」也认「金额 标签」。「结算账号上限」「spend cap」不算余额。 */
export function parseGooglePageText(text: string): WebReading | undefined {
  for (const label of [LABEL_PREPAY, LABEL_CREDITS]) {
    // 标签在前
    for (const m of text.matchAll(new RegExp(label.source, "gi"))) {
      const got = moneyAt(text, m.index! + m[0].length);
      if (got) return { money: got };
    }
    // 金额在前
    for (const m of text.matchAll(new RegExp(MONEY.source, "g"))) {
      const s = sticky(SEP, text, m.index! + m[0].length), l = s && sticky(label, text, s.end);
      if (!l) continue;
      const amount = Number(`${m[2]!.replace(/,/g, "")}${m[3] ?? ""}`);
      if (Number.isFinite(amount)) return { money: { left: amount, unit: CODES[m[1]!] ?? m[1]! } };
    }
  }
  return undefined;
}

// ---------- WorkBuddy（照文档 CodexBar docs/workbuddy.md，没在真站点上验证） ----------

/**
 * `POST https://www.workbuddy.cn/billing/meter/get-user-resource-summary`，body `{}`，带网站 cookie。
 * 返回 `code:0`，`data.Packages[]` 里有 `CycleTotalCapacity`、`CycleRemainCapacity`（小数字符串）、`CapacityUnit`（只算 `credits`）、`SubscriptionPackageName`。
 * 包月套餐读 Cycle*，不读终身的 Capacity*。多个包求和，剩余百分比 = 剩余 / 总量。重置时间要另外调套餐列表接口（要带客户端写死的套餐码），没做，不给 reset。
 */
export function parseWorkBuddy(text: string): WebReading | undefined {
  const o = json(text);
  if (!isObj(o)) return undefined;
  if (o.code !== undefined && num(o.code) !== 0) return undefined;
  const pk = isObj(o.data) && Array.isArray(o.data.Packages) ? o.data.Packages : undefined;
  if (!pk) return undefined;
  let total = 0, remain = 0, plan: string | undefined;
  for (const p of pk) {
    if (!isObj(p)) continue;
    const unit = str(p.CapacityUnit);
    if (unit && unit.toLowerCase() !== "credits") continue;
    total += num(p.CycleTotalCapacity) ?? 0; remain += num(p.CycleRemainCapacity) ?? 0;
    plan ??= str(p.SubscriptionPackageName);
  }
  const w = win("month", leftOf(Math.max(0, total - remain), total));
  const r: WebReading = {};
  if (w) r.wins = [w];
  if (plan) r.plan = plan;
  return r.wins || r.plan ? r : undefined;
}

// ---------- MiniMax（照文档 CodexBar docs/minimax.md 和它的 MiniMaxModelRemains.swift，没在真站点上验证） ----------

const miniText = (name: string) => { const l = name.toLowerCase(); return l === "general" || l.includes("minimax-m") || l.startsWith("m2."); };
/**
 * 页面自己请求的 `/backend/account/token_plan/remains_percent`：`data.model_remains[]`，每项有 5 小时窗口（current_interval_*）和每周窗口（current_weekly_*）。
 * 百分比字段：`*_remaining_percent`；没有时用 `*_used_percent` / `*_total_percent`（总量可以超过 100，提升过的额度）算；再没有就用 `*_total_count` 和 `*_usage_count`（后者是「剩余」不是「已用」）。
 * 取文字模型那一项（general / MiniMax-M*）。status 为 3 且总量为空、剩余 100% 的是套餐里没有的占位，不算；文字模型 status 为 3 的是不限量，也不给数。
 * 重置：end_time（秒或毫秒），没有就用 remains_time（大于 1e6 当毫秒）加当前时间。
 */
export function parseMiniMax(text: string, now = Date.now()): WebReading | undefined {
  const root = json(text);
  if (!isObj(root)) return undefined;
  const base = isObj(root.base_resp) ? root.base_resp : isObj(isObj(root.data) ? root.data.base_resp : undefined) ? (root.data as Obj).base_resp as Obj : undefined;
  if (base) {
    const code = num(base.status_code), msg = (str(base.status_msg) ?? "").toLowerCase();
    if (code === 1004 || /cookie|log ?in|login/.test(msg)) throw new Out();
    if (code !== undefined && code !== 0) return undefined;
  }
  const d = isObj(root.data) ? root.data : root;
  const list = Array.isArray(d.model_remains) ? d.model_remains.filter(isObj) : [];
  const m = list.find((x) => typeof x.model_name === "string" && miniText(x.model_name)) ?? list[0];
  if (!m) return undefined;
  const textual = typeof m.model_name === "string" && miniText(m.model_name);
  const one = (p: "interval" | "weekly", name: Win["name"]): Win | undefined => {
    const k = (s: string) => m[p === "interval" ? `current_interval_${s}` : `current_weekly_${s}`];
    const status = num(k("status")), total = num(k("total_count")), cnt = num(k("usage_count"));
    let used = num(typeof k("used_percent") === "string" ? String(k("used_percent")).replace(/%$/, "") : k("used_percent"));
    let cap = num(typeof k("total_percent") === "string" ? String(k("total_percent")).replace(/%$/, "") : k("total_percent"));
    let left: number | undefined = num(k("remaining_percent"));
    if (left === undefined && used !== undefined && used >= 0) { cap = cap && cap > 0 ? cap : 100; left = clamp(100 - (used / cap) * 100); }
    if (left === undefined && total && total > 0 && cnt !== undefined) left = clamp((cnt / total) * 100);
    if (left === undefined) return undefined;
    if (status === 3 && (total ?? 0) === 0 && (cnt ?? 0) === 0 && left >= 100) return undefined;
    if (status === 3 && textual) return undefined;
    const end = epoch(m[p === "interval" ? "end_time" : "weekly_end_time"]), remains = num(m[p === "interval" ? "remains_time" : "weekly_remains_time"]);
    const reset = end && end > now ? end : remains && remains > 0 ? now + (remains > 1e6 ? remains : remains * 1000) : undefined;
    return win(name, round1(clamp(left)), reset);
  };
  const wins = [one("interval", "5h"), one("weekly", "week")].filter((w): w is Win => !!w);
  let plan: string | undefined;
  for (const v of [d.current_subscribe_title, d.plan_name, d.combo_title, d.current_plan_title, isObj(d.current_combo_card) ? d.current_combo_card.title : undefined]) { plan = str(v); if (plan) break; }
  if (!wins.length && !plan) return undefined;
  return { ...(wins.length ? { wins } : {}), ...(plan ? { plan } : {}) };
}

// ---------- Kimi（照文档 CodexBar docs/kimi.md 和它的 KimiModels.swift，没在真站点上验证） ----------

const UNIT_MIN: Record<string, number> = { TIME_UNIT_MINUTE: 1, TIME_UNIT_HOUR: 60, TIME_UNIT_DAY: 1440 };
/** 窗口长度（分钟）归到最近的一档：2 小时、5 小时、天、周、月。 */
export function winName(minutes: number): Win["name"] {
  return minutes <= 180 ? "2h" : minutes <= 600 ? "5h" : minutes <= 2880 ? "day" : minutes <= 20160 ? "week" : "month";
}
const detailLeft = (d: unknown) => {
  if (!isObj(d)) return undefined;
  const limit = num(d.limit);
  if (!limit || limit <= 0) return undefined;
  const rem = num(d.remaining), used = num(d.used);
  return rem !== undefined ? round1(clamp((rem / limit) * 100)) : used !== undefined ? leftOf(used, limit) : undefined;
};
const iso = (x: unknown) => { const s = str(x); const t = s ? Date.parse(s) : NaN; return Number.isFinite(t) ? t : undefined; };
/**
 * `POST https://www.kimi.com/apiv2/kimi.gateway.billing.v1.BillingService/GetUsages`，body `{"scope":["FEATURE_CODING"]}`，Bearer 令牌就是 kimi-auth cookie 的值。
 * `usages[]` 里 scope 为 FEATURE_CODING 的那项：`detail` 是每周额度（limit / used / remaining 都是字符串，resetTime 是 ISO 时间），
 * `limits[0]` 是滚动窗口（window.duration + timeUnit，文档里是 300 分钟 = 5 小时）。也认 Code API 的形状（顶层 usage / limits）。
 * 套餐名要另外调 GetSubscription，没做，不给 plan。
 */
export function parseKimi(text: string): WebReading | undefined {
  const o = json(text);
  if (!isObj(o)) return undefined;
  let weekly: unknown, limits: unknown;
  if (Array.isArray(o.usages)) {
    const u = o.usages.find((x) => isObj(x) && x.scope === "FEATURE_CODING");
    if (!isObj(u)) return undefined;
    weekly = u.detail; limits = u.limits;
  } else { weekly = o.usage; limits = o.limits; }
  const wins: Win[] = [];
  const first = Array.isArray(limits) ? limits.find(isObj) : undefined;
  if (first && isObj(first.detail)) {
    const w = isObj(first.window) ? first.window : {};
    const minutes = (num(w.duration) ?? 300) * (UNIT_MIN[String(w.timeUnit)] ?? 1);
    const x = win(winName(minutes), detailLeft(first.detail), iso(first.detail.resetTime));
    if (x) wins.push(x);
  }
  const wk = win("week", detailLeft(weekly), isObj(weekly) ? iso(weekly.resetTime ?? weekly.resetAt ?? weekly.reset_time ?? weekly.reset_at) : undefined);
  if (wk) wins.push(wk);
  return wins.length ? { wins } : undefined;
}

// ---------- 千问 / 阿里百炼 Coding Plan（照文档 CodexBar docs/alibaba-coding-plan.md 和它的 AlibabaCodingPlanUsageFetcher.swift，没在真站点上验证） ----------

/** 返回里有些字段是「JSON 套 JSON」的字符串，展开。 */
function expand(x: unknown, depth = 0): unknown {
  if (depth > 6) return x;
  if (typeof x === "string" && /^\s*[{[]/.test(x)) { const j = json(x); return j === undefined ? x : expand(j, depth + 1); }
  if (Array.isArray(x)) return x.map((v) => expand(v, depth + 1));
  if (isObj(x)) return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, expand(v, depth + 1)]));
  return x;
}
function find(x: unknown, keys: string[], depth = 0): unknown {
  if (depth > 8) return undefined;
  if (isObj(x)) {
    for (const k of keys) if (x[k] !== undefined) return x[k];
    for (const v of Object.values(x)) { const r = find(v, keys, depth + 1); if (r !== undefined) return r; }
  } else if (Array.isArray(x)) for (const v of x) { const r = find(v, keys, depth + 1); if (r !== undefined) return r; }
  return undefined;
}
const anyDate = (x: unknown): number | undefined => {
  const n = epoch(x);
  if (n) return n;
  const s = str(x);
  if (!s) return undefined;
  // 没带时区的「2026-12-18 12:00:00」按北京时间
  const t = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(s) ? Date.parse(`${s.replace(" ", "T")}${s.length === 16 ? ":00" : ""}+08:00`) : Date.parse(s);
  return Number.isFinite(t) ? t : undefined;
};
/**
 * 控制台自己请求的 `queryCodingPlanInstanceInfoV2`（`/data/api.json?action=…`），返回里：
 * `codingPlanInstanceInfos[].planName / instanceName / packageName` 是套餐名；`codingPlanQuotaInfo` 里
 * `per5HourUsedQuota / per5HourTotalQuota / per5HourQuotaNextRefreshTime`（5 小时）、`perWeek*`（每周）、`perBillMonth*`（每月）。
 * 剩余百分比 = 100 - 已用 / 总量；总量不是正数的窗口不给。返回里说要登录（ConsoleNeedLogin、login）就是没登录。
 */
export function parseQwen(text: string): WebReading | undefined {
  const raw = json(text);
  if (raw === undefined) return undefined;
  const o = expand(raw);
  const code = String(find(o, ["code", "status"]) ?? "").toLowerCase(), msg = String(find(o, ["message", "msg", "statusMessage"]) ?? "").toLowerCase();
  if (code.includes("login") || msg.includes("log in") || msg.includes("login")) throw new Out();
  const q = find(o, ["codingPlanQuotaInfo", "coding_plan_quota_info"]);
  const g = (isObj(q) ? q : {}) as Obj;
  const one = (name: Win["name"], keys: string[]) => {
    const [u, t, r] = keys.map((k) => g[k]) as [unknown, unknown, unknown];
    const total = num(t), used = num(u);
    return total && total > 0 && used !== undefined ? win(name, leftOf(used, total), anyDate(r)) : undefined;
  };
  const wins = [
    one("5h", ["per5HourUsedQuota", "per5HourTotalQuota", "per5HourQuotaNextRefreshTime"]),
    one("week", ["perWeekUsedQuota", "perWeekTotalQuota", "perWeekQuotaNextRefreshTime"]),
    one("month", ["perBillMonthUsedQuota", "perBillMonthTotalQuota", "perBillMonthQuotaNextRefreshTime"]),
  ].filter((w): w is Win => !!w);
  let plan: string | undefined;
  const infos = find(o, ["codingPlanInstanceInfos", "coding_plan_instance_infos"]);
  if (Array.isArray(infos)) for (const i of infos) if (isObj(i)) { plan = str(i.planName) ?? str(i.instanceName) ?? str(i.packageName); if (plan) break; }
  if (!wins.length && !plan) return undefined;
  return { ...(wins.length ? { wins } : {}), ...(plan ? { plan } : {}) };
}

/** 交给后台之前的最后一道：只留数字和套餐名，数值不是有限数的丢掉，字符串截短。 */
export function clean(r: WebReading | undefined): WebReading | undefined {
  if (!r) return undefined;
  const out: WebReading = {};
  const wins = (r.wins ?? []).filter((w) => Number.isFinite(w.left)).map((w): Win => ({ name: w.name, left: clamp(w.left), ...(w.reset && Number.isFinite(w.reset) ? { reset: w.reset } : {}) }));
  if (wins.length) out.wins = wins;
  if (r.money && Number.isFinite(r.money.left)) out.money = { left: r.money.left, unit: r.money.unit.slice(0, 8) };
  if (r.plan) out.plan = r.plan.slice(0, 60);
  return out.wins || out.money || out.plan ? out : undefined;
}

// ---------- xAI / 阿里云百炼 / 火山引擎 / MiniMax 按量：读页面上的文字 ----------

// 这四家的页面内部接口没有公开资料，只能读页面上的文字。标签是照常见写法猜的，没在真站点上验证过。
// 原则：宁可读不出也不能读错。标签后面（60 字以内）必须紧跟一个带币种的金额，其他一律不认。
const BAL_PREFIX = /(?:US\$|CN[¥￥]|RMB|[A-Z]{3}(?![A-Za-z])|[¥￥$])/y;
const BAL_SUFFIX = /(?:美元|人民币|元|RMB|[A-Z]{3}(?![A-Za-z]))/y;
const BAL_UNIT: Record<string, string> = { "US$": "USD", $: "USD", USD: "USD", "美元": "USD", "CN¥": "CNY", "CN￥": "CNY", "¥": "CNY", "￥": "CNY", CNY: "CNY", RMB: "CNY", "元": "CNY", "人民币": "CNY" };
const BAL_NUM = /(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?/y;
/** 标签前面紧挨着这些词时是别的东西（充值余额、消费账单……），不认。 */
const BAL_BEFORE = /(?:充值|开票|消费|账单|欠费|冻结|预警|不足)$/;

/** 标签之后 60 个字符内读一个金额；第一个非空白字符必须是冒号、币种符号或数字，币种必须在 currencies 里。 */
function balanceAfter(win: string, currencies: readonly string[]): { left: number; unit: string } | undefined {
  let i = 0;
  const ws = () => { while (i < win.length && /\s/.test(win[i]!)) i++; };
  ws();
  if (win[i] === ":" || win[i] === "：") { i++; ws(); }
  else if (!/[-−\d¥￥$A-Z]/.test(win[i] ?? "")) return undefined;
  let neg = false, unit: string | undefined;
  const sign = () => { if (win[i] === "-" || win[i] === "−") { neg = true; i++; ws(); } };
  sign();
  const pre = sticky(BAL_PREFIX, win, i);
  if (pre) { unit = BAL_UNIT[pre.m[0]]; if (!unit) return undefined; i = pre.end; ws(); sign(); }
  const n = sticky(BAL_NUM, win, i);
  if (!n) return undefined;
  i = n.end;
  const next = win[i] ?? "";
  if (/[0-9]/.test(next) || ((next === "." || next === ",") && /[0-9]/.test(win[i + 1] ?? ""))) return undefined;
  if (/^\s*[%％]/.test(win.slice(i)) || /^[万千亿百kKmMbB]/.test(win.slice(i))) return undefined;
  if (!unit) {
    ws();
    const suf = sticky(BAL_SUFFIX, win, i);
    unit = suf ? BAL_UNIT[suf.m[0]] : undefined;
    if (!unit) return undefined;
  }
  if (!currencies.includes(unit)) return undefined;
  const amount = Number(`${n.m[1]!.replace(/,/g, "")}${n.m[2] ?? ""}`);
  return Number.isFinite(amount) ? { left: neg ? -amount : amount, unit } : undefined;
}

/**
 * 四家共用：按 labels 的先后，取第一个「标签 + 金额」都对得上的。
 * 「余额不足提醒」「余额预警」这类（标签后面不是冒号、币种、数字）和「充值余额」这类（前面是别的词）不认；金额后面是 % 也不认。
 */
export function parseBalanceText(text: string, labels: readonly string[], currencies: readonly string[]): WebReading | undefined {
  const flat = text.replace(/[  ]/g, " ");
  for (const label of labels) {
    const ascii = /^[\x20-\x7e]+$/.test(label);
    const re = new RegExp(`${ascii ? "(?<![A-Za-z])" : ""}${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")}${ascii ? "(?![A-Za-z])" : ""}`, "gi");
    for (const m of flat.matchAll(re)) {
      if (BAL_BEFORE.test(flat.slice(Math.max(0, m.index! - 2), m.index!))) continue;
      const got = balanceAfter(flat.slice(m.index! + m[0].length, m.index! + m[0].length + 60), currencies);
      if (got) return { money: got };
    }
  }
  return undefined;
}

// 不认光秃秃的「Credits」：页面上「Credits $50 spend cap」这种是上限不是余额，宁可读不出也不能读错。
export const XAI_LABELS = ["Available credits", "Prepaid credits", "Credit balance", "余额"] as const;
export const ALIYUN_LABELS = ["账户可用额度", "可用额度", "现金余额", "Available Credit", "Cash Balance"] as const;
export const VOLC_LABELS = ["可用余额", "账户余额", "现金余额", "Available Balance"] as const;
export const MINIMAXPAY_LABELS = ["账户余额", "可用余额", "余额", "Balance"] as const;

/**
 * Stitch 设置页（正文在 app-companion-430619.appspot.com 的框里）：「Usage Today · Daily Credits · 0 / 400」，
 * 斜杠前是今天已用、后面是每天的上限（2026-12-19 在真站点上看到，和工作台的读法一样）。
 */
export function parseStitchText(text: string): WebReading | undefined {
  const label = String.raw`(?:(?<![A-Za-z])daily\s+credits(?![A-Za-z])|每日\s*(?:额度|积分|点数|用量))`;
  const ratio = String.raw`(?<![0-9+\-/.])([0-9]+)\s*\/\s*([0-9]+)(?![0-9./])`;
  const sep = String.raw`\s*[:：·]?\s*`;
  for (const re of [new RegExp(label + sep + ratio, "i"), new RegExp(String.raw`(?:^|\n)[ \t]*` + ratio + sep + label, "i")]) {
    const m = re.exec(text);
    if (!m) continue;
    const used = Number(m[1]), limit = Number(m[2]);
    if (!(limit > 0) || used > limit) continue;
    return { wins: [{ name: "day", left: round1(((limit - used) / limit) * 100) }] };
  }
  return undefined;
}

// ---------- 智谱 GLM Coding Plan（ZCode 用的套餐） ----------
/**
 * 用量页自己请求 /api/monitor/usage/quota/limit，回包和用 API 密钥问的一样（CodexBar docs/zai.md）：
 * data.limits[] 里 TOKENS_LIMIT / CREDIT_LIMIT 是写代码的额度窗口；没登录时 code 401 或 success false。没在真站点上验证过。
 */
export function parseZhipu(text: string, now = Date.now()): WebReading | undefined {
  const root = json(text);
  if (!isObj(root)) return undefined;
  const code = num(root.code);
  if (code === 401 || code === 1001 || /log ?in|token|unauthor/i.test(str(root.msg) ?? "")) throw new Out();
  if (root.success === false || !isObj(root.data)) return undefined;
  const { wins, plan } = codingUsage("zhipu", root, now);
  return wins.length ? { wins, ...(plan ? { plan } : {}) } : undefined;
}
