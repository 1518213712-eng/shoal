// 用各家命令行存在本机的登录令牌，去问它自己官方的额度接口（用户 2026-12-18 明说可以这么读）。
// 登录文件只读；令牌只放进发往下面写死域名的请求头，不进日志、不进返回值、不进报错。
// 任何一步出问题（文件不在、形状不对、令牌过期、401/403、超时）都当没读到，调用方照旧落到「登录官网读取」。
import fs from "node:fs";
import { join } from "node:path";
import type { Member, Win } from "../../../product/contract";
import { codingUsage } from "./vendors";
import { readZcode, zhipuHost } from "./zcode";

/** 读到了：wins/plan 是额度；none 是登录着但没有这一家的编程套餐（Kimi 回 {}）。 */
export type TokenQuota = Pick<Member, "wins" | "plan"> & { none?: boolean };

const isObj = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const count = (v: unknown) => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};
const asMs = (n: number) => (n > 1e11 ? n : n * 1000);

function readJson(file: string): unknown {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 1048576) return undefined;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

// ---------- 纯解析：文件内容 → 令牌 ----------

export interface Credential { token: string; uid?: string }

export function kimiToken(json: unknown, now: number): Credential | undefined {
  if (!isObj(json)) return;
  const token = text(json.access_token), exp = count(json.expires_at);
  if (!token || exp === undefined || asMs(exp) <= now) return;
  return { token };
}

/** records 里取 expiresAtMs 最晚且没过期的那条。 */
export function minimaxToken(json: unknown, now: number): Credential | undefined {
  const records = isObj(json) && isObj(json.records) ? Object.values(json.records) : [];
  let best: { token: string; exp: number } | undefined;
  for (const r of records) {
    if (!isObj(r)) continue;
    const token = text(r.accessToken), exp = count(r.expiresAtMs);
    if (!token || exp === undefined || exp <= now) continue;
    if (!best || exp > best.exp) best = { token, exp };
  }
  return best && { token: best.token };
}

export function workbuddyToken(json: unknown, now: number): Credential | undefined {
  if (!isObj(json) || !isObj(json.auth) || !isObj(json.account)) return;
  const token = text(json.auth.accessToken), uid = text(json.account.uid) ?? (count(json.account.uid) !== undefined ? String(json.account.uid) : undefined);
  const exp = count(json.auth.expiresAt);
  if (!token || !uid) return;
  if (exp !== undefined && asMs(exp) <= now) return;
  return { token, uid };
}

/** 「credits」的包：剩余求和 ÷ 总量求和 → 一个月度窗口。 */
export function workbuddySummary(json: unknown): TokenQuota | undefined {
  if (!isObj(json) || json.code !== 0 || !isObj(json.data)) return;
  const plan = text(json.data.SubscriptionPackageName);
  let total = 0, remain = 0;
  for (const p of Array.isArray(json.data.Packages) ? json.data.Packages : []) {
    if (!isObj(p) || String(p.CapacityUnit).toLowerCase() !== "credits") continue;
    const t = count(p.CycleTotalCapacity), r = count(p.CycleRemainCapacity);
    if (t === undefined || r === undefined) continue;
    total += t;
    remain += r;
  }
  const wins: Win[] = total > 0 ? [{ name: "month", left: Math.min(100, Math.max(0, (remain * 100) / total)) }] : [];
  if (!wins.length && !plan) return;
  return { ...(wins.length ? { wins } : {}), ...(plan ? { plan } : {}) };
}

/** CycleEndTime 是北京时间（UTC+8）的字符串，取还没到的里面最早的一个。 */
export function workbuddyReset(json: unknown, now: number): number | undefined {
  if (!isObj(json) || json.code !== 0) return;
  const rows = json.data?.Response?.Data?.Accounts;
  let best: number | undefined;
  for (const a of Array.isArray(rows) ? rows : []) {
    const s = isObj(a) ? text(a.CycleEndTime) : undefined;
    if (!s || !/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(s)) continue;
    const at = Date.parse(s.replace(" ", "T") + "+08:00");
    if (Number.isFinite(at) && at > now && (best === undefined || at < best)) best = at;
  }
  return best;
}

// ---------- 发请求 ----------

async function ask(url: string, token: string, signal: AbortSignal | undefined, extra?: { uid: string }, raw = false): Promise<any> {
  // 智谱的接口认原样的密钥（不加 Bearer），和 api.ts 里读 Coding Plan 额度的写法一致。
  const headers: Record<string, string> = { Authorization: raw ? token : "Bearer " + token };
  if (extra) Object.assign(headers, { "content-type": "application/json", "X-User-Id": extra.uid });
  const timeout = AbortSignal.timeout(15000);
  try {
    const res = await fetch(url, {
      method: extra ? "POST" : "GET",
      headers,
      ...(extra ? { body: "{}" } : {}),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: "error",
    });
    if (!res.ok) {
      await res.body?.cancel();
      // 原样不认就换 Bearer 再问一次，同一个地址（CodexBar 实测智谱两种都认，api.ts 也是这样退的）
      if (raw && res.status === 401) return ask(url, token, signal, extra, false);
      return;
    }
    const reader = res.body!.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1048576) {
        await reader.cancel();
        return;
      }
      parts.push(value);
    }
    return JSON.parse(Buffer.concat(parts).toString());
  } catch {
    return; // 错误对象里可能带请求头，一律不往外传。
  }
}

export interface TokenOpts {
  home: string; now: number; signal?: AbortSignal;
  /** 用户在群游里加的智谱 GLM 渠道：ZCode 读额度时先用它的密钥。 */
  channel?: { apiKey: string; baseUrl: string };
}

export function kimiExpired(home: string, now: number): boolean {
  const json = readJson(join(home, ".kimi-code/credentials/kimi-code.json"));
  const exp = isObj(json) ? count(json.expires_at) : undefined;
  return exp !== undefined && asMs(exp) <= now;
}

export async function kimiQuota({ home, now, signal }: TokenOpts): Promise<TokenQuota | undefined> {
  const cred = kimiToken(readJson(join(home, ".kimi-code/credentials/kimi-code.json")), now);
  if (!cred) return;
  const json = await ask("https://api.kimi.com/coding/v1/usages", cred.token, signal);
  if (!isObj(json)) return;
  const { wins, plan } = codingUsage("kimi", json, now);
  const hasUsage = json.usage != null;
  const hasLimits = Array.isArray(json.limits) ? json.limits.length > 0 : json.limits != null;
  const none = !wins.length && !hasUsage && !hasLimits;
  return { ...(wins.length ? { wins } : {}), ...(plan ? { plan } : {}), ...(none ? { none: true } : {}) };
}

export async function minimaxQuota({ home, now, signal }: TokenOpts): Promise<TokenQuota | undefined> {
  for (const [dir, host] of [["cn", "api.minimaxi.com"], ["en", "api.minimax.io"]] as const) {
    const cred = minimaxToken(readJson(join(home, ".minimax/auth/prod", dir, "mcode-public/auth.json")), now);
    if (!cred) continue;
    const json = await ask(`https://${host}/v1/api/openplatform/coding_plan/remains`, cred.token, signal);
    if (!isObj(json)) return;
    const { wins } = codingUsage("minimax", json, now);
    return wins.length ? { wins } : undefined;
  }
}

export async function workbuddyQuota({ home, now, signal }: TokenOpts): Promise<TokenQuota | undefined> {
  const cred = workbuddyToken(readJson(join(home, "Library/Application Support/CodeBuddyExtension/Data/Public/auth/Tencent-Cloud.coding-copilot.info")), now);
  if (!cred) return;
  const base = "https://www.codebuddy.cn/billing/meter/";
  const [summary, resource] = await Promise.all([
    ask(base + "get-user-resource-summary", cred.token, signal, { uid: cred.uid! }),
    ask(base + "get-user-resource", cred.token, signal, { uid: cred.uid! }),
  ]);
  const got = workbuddySummary(summary);
  if (!got) return;
  const reset = workbuddyReset(resource, now);
  if (reset !== undefined && got.wins) got.wins = got.wins.map((w) => ({ ...w, reset }));
  return got;
}

/**
 * ZCode 用的是 GLM Coding Plan，额度接口和群游里「智谱 GLM」那条 API 渠道的一样。
 * 密钥来源：先是用户在群游里加的智谱渠道，没有再读 ZCode 自己配置里智谱那一条；
 * 只发给 open.bigmodel.cn / api.z.ai 自己（按那条密钥的地址选国内站或国际站）。
 */
export async function zcodeQuota({ home, now, signal, channel }: TokenOpts): Promise<TokenQuota | undefined> {
  const found = channel && zhipuHost(channel.baseUrl) ? channel : readZcode(home).zhipu;
  if (!found) return;
  const host = new URL(found.baseUrl).hostname.endsWith("z.ai") ? "api.z.ai" : "open.bigmodel.cn";
  const json = await ask(`https://${host}/api/monitor/usage/quota/limit`, found.apiKey, signal, undefined, true);
  if (!isObj(json)) return;
  const { wins, plan } = codingUsage("zhipu", json, now);
  return wins.length || plan ? { ...(wins.length ? { wins } : {}), ...(plan ? { plan } : {}) } : undefined;
}

/** 按成员挑读取函数；没有对应的家（含千问）返回 undefined。 */
export function tokenReader(harness: string): ((o: TokenOpts) => Promise<TokenQuota | undefined>) | undefined {
  return harness === "kimi" ? kimiQuota : harness === "minimax" ? minimaxQuota : harness === "workbuddy" ? workbuddyQuota : harness === "zcode" ? zcodeQuota : undefined;
}
