import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { BlockList, isIP } from "node:net";
import type { Calls, Harness, Member, Model } from "../../../product/contract";
import { t } from "../../../product/i18n";
import { findBin } from "./bins";
import { model, openCodeUsage } from "./quota";
import { subs } from "./subscriptions";
import { choices, vendors, BALANCE_PATHS, parseBalance, codingUsage, zhipuBalance } from "./vendors";

export type ApiHarness = Extract<Harness, "claude" | "opencode" | "qwen" | "codex" | "gemini">;
export type ConnectionProtocol = "anthropic" | "openai";
export interface Channel {
  id: string;
  preset: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  mgmtKey?: string;
  protocol: ConnectionProtocol;
  harness?: ApiHarness;
  defaultModel?: string;
  models: Model[];
}
export const newId = (kind: "api" | "ag") => kind + "-" + randomBytes(4).toString("hex");

// 本机和局域网里自己搭的中转要能用；链路本地、云元数据和组播地址不会是中转站，发过去只会泄露密钥。
const blocked = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["169.254.0.0", 16], ["224.0.0.0", 4], ["240.0.0.0", 4], ["168.63.129.16", 32], ["100.100.100.200", 32]] as const) blocked.addSubnet(net, bits, "ipv4");

const blockedHost = (host: string) => {
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (["metadata", "metadata.google.internal", "metadata.azure.internal", "instance-data", "instance-data.ec2.internal"].includes(bare)) return true;
  if (isIP(bare) === 4) return blocked.check(bare, "ipv4");
  const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(bare);
  if (mapped) { const n = [mapped[1]!, mapped[2]!].map((x) => parseInt(x, 16)); return blocked.check([n[0]! >> 8, n[0]! & 255, n[1]! >> 8, n[1]! & 255].join("."), "ipv4"); }
  return isIP(bare) === 6 && (bare === "::" || /^fe[89ab]/.test(bare) || bare.startsWith("ff") || bare === "fd00:ec2::254");
};

const loopback = (host: string) => ["localhost", "127.0.0.1", "[::1]"].includes(host);

/** 统一把用户填的根地址变成可拼接接口路径的地址，并拒绝链路本地和云元数据地址。 */
export function normalizeApiUrl(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) throw new Error(t("接口地址格式无效"));
  let url: URL;
  try { url = new URL(raw.trim()); } catch { throw new Error(t("接口地址格式无效")); }
  if (url.username || url.password || url.search || url.hash || (url.protocol !== "http:" && url.protocol !== "https:"))
    throw new Error(t("接口地址格式无效"));
  if (blockedHost(url.hostname)) throw new Error(t("这个地址不能当接口用，请检查接口地址"));
  let path = url.pathname.replace(/\/+$/, "");
  if (!path) path = "/v1";
  url.pathname = path;
  url.search = "";
  url.hash = "";
  return url.href.replace(/\/+$/, "");
}

const oldTarget = (raw: unknown): raw is string => {
  if (typeof raw !== "string") return false;
  try {
    const u = new URL(raw);
    return u.protocol === "http:" && !u.username && !u.password && !u.search && !u.hash && isIP(u.hostname) === 4 && !blockedHost(u.hostname) && !!u.port && u.pathname.replace(/\/+$/, "") === "/v1";
  } catch { return false; }
};
const sameHash = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

/** 启动时把旧版内置转发的有效记录迁到真实接口地址，失效记录原样保留供用户处理。 */
export function migrateLegacyChannel(c: Channel): Channel {
  const old = c as Channel & { forward?: { target?: unknown; seal?: unknown } };
  const target = old.forward?.target, kept = old.forward?.seal;
  let local = false;
  try { local = loopback(new URL(c.baseUrl).hostname); } catch { /* 启动读取时会在外层报错 */ }
  if (c.preset !== "custom" || c.protocol !== "openai" || !local || !oldTarget(target) || typeof kept !== "string") return c;
  const seal = createHmac("sha256", c.apiKey).update(JSON.stringify([c.id, c.baseUrl, target])).digest("hex");
  if (!sameHash(kept, seal)) return c;
  const { forward: _, ...rest } = old;
  return { ...rest, baseUrl: normalizeApiUrl(target) };
}

const aliases: Record<string, string> = { anthropic: "claude", openai: "codex", xai: "grok", moonshot: "kimi" };
export function baseOf(c: Channel) {
  const host = new URL(c.baseUrl).hostname;
  const vendor = vendors().find((v) => v.id === c.preset && !v.custom)?.id ?? vendors().find((v) => v.base && new URL(v.base).hostname === host)?.id;
  if (vendor) return aliases[vendor] ?? vendor;
  const domains: Record<string, string> = {
    "anthropic.com": "claude",
    "openai.com": "codex",
    "googleapis.com": "gemini",
    "x.ai": "grok",
    "opencode.ai": "opencode",
    "moonshot.ai": "kimi",
    "moonshot.cn": "kimi",
    "kimi.com": "kimi",
    "aliyuncs.com": "qwen",
    "qwen.ai": "qwen",
    "minimax.io": "minimax",
    "minimax.cn": "minimax",
    "minimaxi.com": "minimax",
    "codebuddy.cn": "workbuddy",
    "workbuddy.cn": "workbuddy",
    "bigmodel.cn": "zhipu",
    "zhipuai.cn": "zhipu",
    "z.ai": "zhipu",
    "volces.com": "doubao",
    "deepseek.com": "deepseek",
  };
  return Object.entries(domains).find(([d]) => host === d || host.endsWith("." + d))?.[1] ?? "custom";
}

export function channel(a: Calls["api.add"][0], protocol?: ConnectionProtocol): Channel {
  const vendor = vendors().find((v) => v.id === a.vendor || aliases[v.id] === a.vendor);
  const apiKey = a.key?.trim();
  if (!apiKey || /[^!-~]/.test(apiKey)) throw new Error(t("请填写有效的密钥"));
  const baseUrl = normalizeApiUrl(a.url?.trim() || vendor?.base || "");
  const url = new URL(baseUrl);
  if ([a.name, a.model, url.href].some((s) => s?.includes(apiKey))) throw new Error(t("请仅在密钥栏填写密钥"));
  const preset = vendor?.id ?? "custom";
  protocol ??=
    preset === "anthropic" || (preset === "custom" && (/anthropic/i.test(url.pathname) || url.hostname === "api.anthropic.com")) ? "anthropic" : "openai";
  const h = a.harness;
  if (h !== undefined && !choices(preset, protocol).some(x => x === h))
    throw new Error(t("该命令行不支持所选接口"));
  const defaultModel = isTool({ preset }) ? undefined : a.model?.trim();
  return {
    id: newId("api"),
    preset,
    apiKey,
    name: a.name?.trim() || (preset === "custom" ? url.host : vendor!.name),
    protocol,
    baseUrl,
    harness: h as ApiHarness | undefined,
    defaultModel,
    models: defaultModel ? [model(defaultModel)] : [],
  };
}

export const isTool = (c: Pick<Channel, "preset">) => !!vendors().find((v) => v.id === c.preset)?.tool;

export function choose(c: Channel, env: NodeJS.ProcessEnv): ApiHarness {
  const list = choices(c.preset, c.protocol);
  if (!list.length) return "claude";
  return c.harness ?? list.find(h => findBin(h, env)) ?? list[0];
}

export function needCli(c: Channel) {
  const list = choices(c.preset, c.protocol).map(h => t(subs[h][0])).join(" / ");
  return t("{name} 需要放进命令行里运行，请先安装 {list} 中的任意一个", { name: c.name, list });
}

export function select(c: Channel, h: Harness, env: NodeJS.ProcessEnv): ApiHarness {
  const selected = choices(c.preset, c.protocol).find(x => x === h);
  if (!selected) throw new Error(t("该命令行不支持所选接口"));
  if (!findBin(selected, env)) throw new Error(t("请先安装 {name} 命令行", { name: t(subs[selected][0]) }));
  return selected;
}

const noCodingPlan = Symbol("noCodingPlan");


async function get(c: Channel, path: string, signal: AbortSignal, auth?: "raw" | "bearer" | "minimax"): Promise<any> {
  const headers: Record<string, string> =
    auth ? { Authorization: auth === "raw" ? c.apiKey : "Bearer " + c.apiKey } :
    c.protocol === "anthropic" ? { "x-api-key": c.apiKey, "anthropic-version": "2023-06-01" } : { Authorization: "Bearer " + c.apiKey };
  try {
    const res = await fetch(c.baseUrl + path, { headers, signal, redirect: "error" });
    if (!res.ok) {
      // Google 的密钥不对时回 400，不是 401，得看正文才分得清
      if (c.preset === "gemini" && res.status === 400) {
        if (/api key/i.test(await res.text())) return null;
        throw new Error();
      }
      await res.body?.cancel();
      if (auth === "raw" && res.status === 401) return get(c, path, signal, "bearer");
      if (auth === "minimax" && (res.status === 404 || res.status === 401)) return noCodingPlan;
      if (res.status === 401 || res.status === 403) return null;
      throw new Error();
    }
    const reader = res.body!.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 4194304) {
        await reader.cancel();
        throw new Error();
      }
      parts.push(value);
    }
    const text = Buffer.concat(parts).toString();
    if (/^\s*</.test(text)) throw new Error(t("接口返回的是网页，不是模型数据，请检查接口地址"));
    return JSON.parse(text);
  } catch (err) {
    if (err instanceof Error && err.message === t("接口返回的是网页，不是模型数据，请检查接口地址")) throw err;
    // 本机的中转没开时直接说是哪个端口，不然会让人去查密钥和网络
    const url = new URL(c.baseUrl), code = (err as { cause?: { code?: string } }).cause?.code;
    if (code === "ECONNREFUSED" && loopback(url.hostname)) throw new Error(t("{host} 上没有程序在运行，请打开后重试", { host: url.host }));
    throw new Error(t("无法连接接口，请检查接口地址和网络"));
  }
}

// 管理密钥只送到固定的管理域名，不沿用渠道地址或普通接口的认证方式。
function management(c: Channel, path: string, signal: AbortSignal) {
  return get({ ...c, baseUrl: "https://management-api.x.ai", apiKey: c.mgmtKey! }, path, signal, "bearer");
}

export async function xaiTeam(c: Channel, signal: AbortSignal): Promise<string | undefined> {
  if (c.preset !== "xai" || !c.mgmtKey) return;
  const data = await management(c, "/auth/management-keys/validation", signal);
  const id = data?.scopeId || data?.teamId;
  if (typeof id === "string" && /^[a-zA-Z0-9_-]+$/.test(id) && !id.includes(c.mgmtKey)) return id;
}

export async function listModels(c: Channel, signal: AbortSignal) {
  const query =
    c.preset === "anthropic" ? "?limit=1000" : c.preset === "openrouter" ? "?output_modalities=text" : c.preset === "siliconflow" ? "?sub_type=chat" : "";
  const origin = new URL(c.baseUrl).origin;
  let data: any;
  let failed: unknown;
  for (const baseUrl of [c.baseUrl, origin].filter((v, i, all) => all.indexOf(v) === i)) {
    try {
      data = await get({ ...c, baseUrl }, "/models" + query, signal);
      break;
    } catch (err) {
      failed = err;
    }
  }
  if (data === undefined && failed) throw failed;
  if (data === null) throw new Error(t("密钥验证未通过，请更换后重试"));
  const rows = Array.isArray(data) ? data : (data?.data ?? data?.models);
  if (data?.error || !Array.isArray(rows)) throw new Error(t("服务商未返回模型列表"));
  const ids = new Set<string>();
  if (c.defaultModel) ids.add(c.defaultModel);
  for (const row of rows) {
    const id = typeof row === "string" ? row : row?.id;
    if (
      typeof id !== "string" ||
      !id.trim() ||
      id.includes(c.apiKey) || (c.mgmtKey && id.includes(c.mgmtKey)) ||
      /embedding|whisper|tts|dall-e|image|audio|realtime|moderation|rerank|video|transcri/i.test(id)
    )
      continue;
    ids.add(id.replace(/^models\//, ""));
    if (ids.size >= 500) break;
  }
  return [...ids].map(model).filter((m) => !m.name.includes(c.apiKey));
}

const looksAnthropic = (id: string) => /(?:^|[-_/])(?:claude|anthropic)(?:[-_/]|$)/i.test(id);
const looksOpenAI = (id: string) => /(?:^|[-_/])(?:gpt|o[1345](?:[-_]|$)|openai|deepseek|qwen|glm|kimi|moonshot|minimax)(?:[-_/]|$)/i.test(id);

/** 只读模型目录，按模型名和本机已安装命令行决定协议。 */
export async function discover(c: Channel, env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<Channel> {
  const first = c.protocol;
  const candidates: ConnectionProtocol[] = [first, first === "openai" ? "anthropic" : "openai"];
  // 按这个渠道自己的类型问：Antigravity 只有 Gemini 渠道能用，按「自定义」问会把它判成不支持
  const fits = (p: ConnectionProtocol) => choices(c.preset, p), denied = t("密钥验证未通过，请更换后重试");
  let last: unknown;
  for (const protocol of candidates) {
    try {
      const probe = { ...c, protocol };
      let models = await listModels(probe, signal);
      if (!models.length) continue;
      const ids = models.map((m) => m.id);
      const hasAnthropic = ids.some(looksAnthropic), hasOpenAI = ids.some(looksOpenAI);
      let chosen = protocol;
      if (hasAnthropic !== hasOpenAI) chosen = hasAnthropic ? "anthropic" : "openai";
      else if (hasAnthropic && hasOpenAI) {
        if (c.harness && fits("openai").includes(c.harness)) chosen = "openai";
        else if (c.harness && fits("anthropic").includes(c.harness)) chosen = "anthropic";
        else {
          const ai = fits("anthropic").find((h) => findBin(h, env));
          const oi = fits("openai").find((h) => findBin(h, env));
          chosen = oi && !ai ? "openai" : ai && !oi ? "anthropic" : protocol;
        }
      }
      if (c.harness && !fits(chosen).includes(c.harness)) throw new Error(t("该命令行不支持所选接口"));
      if (chosen !== protocol) {
        const retry = { ...c, protocol: chosen };
        models = await listModels(retry, signal);
        if (models.length) return { ...retry, models, harness: retry.harness ?? choose(retry, env) };
      }
      return { ...probe, protocol: chosen, models, harness: probe.harness ?? choose({ ...probe, protocol: chosen }, env) };
    } catch (err) {
      // 密钥被拒是最准的说法，不让另一种协议试出来的「连不上」盖掉
      if (!(last instanceof Error && last.message === denied)) last = err;
    }
  }
  if (last instanceof Error && last.message !== t("服务商未返回模型列表")) throw last;
  throw new Error(t("接口没有返回可用模型，请检查接口地址或填写模型名"));
}

/** 自己填地址的渠道，上次是哪一条余额接口通的，和上次全都不通是什么时候（都只放内存）。 */
export type Memo = Map<string, { hit?: string; none?: number }>;
const NONE_RETRY = 1800000;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const eight = (signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(8000)]);
type Found = { amount: number; currency?: string } | undefined;

const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined;
/** 只认明确叫余额或剩余的字段，避免把 token 用量误显示成钱。 */
function customUsage(data: unknown): Found {
  if (!data || typeof data !== "object" || Array.isArray(data)) return;
  const row = data as Record<string, unknown>, nested = row.usage && typeof row.usage === "object" && !Array.isArray(row.usage) ? row.usage as Record<string, unknown> : undefined;
  for (const source of [row, nested]) {
    if (!source) continue;
    for (const key of ["remaining", "balance", "available_balance", "availableBalance", "credits"]) {
      const amount = finite(source[key]);
      if (amount !== undefined) return { amount, ...(typeof source.currency === "string" ? { currency: source.currency } : {}) };
    }
    const limit = finite(source.limit ?? source.total), used = finite(source.used ?? source.usage);
    if (limit !== undefined && used !== undefined && limit >= used) return { amount: limit - used, ...(typeof source.currency === "string" ? { currency: source.currency } : {}) };
  }
}

// one-api / new-api 这类中转站的通用写法：额度上限减去已用（已用单位是美分）。
async function billing(c: Channel, signal: AbortSignal, at: number): Promise<Found> {
  const limit = (await get(c, "/dashboard/billing/subscription", eight(signal), "bearer"))?.hard_limit_usd;
  if (typeof limit !== "number" || !Number.isFinite(limit) || limit > 1e8) return;
  const query = `?start_date=${day(at - 100 * 86400000)}&end_date=${day(at + 86400000)}`;
  const used = (await get(c, "/dashboard/billing/usage" + query, eight(signal), "bearer"))?.total_usage;
  if (typeof used !== "number" || !Number.isFinite(used)) return;
  return { amount: limit - used / 100, currency: "USD" };
}

const KNOWN = ["deepseek", "openrouter", "siliconflow", "moonshot"] as const;

/** 按顺序试，哪条先解析出数就用哪条；返回 undefined 是都不通。 */
async function guess(c: Channel, signal: AbortSignal, at: number, memo: Memo): Promise<Found> {
  const note = memo.get(c.id) ?? {};
  memo.set(c.id, note);
  const attempts: [string, () => Promise<Found>][] = [
    ["billing", () => billing(c, signal, at)],
    ...KNOWN.map((p): [string, () => Promise<Found>] => [p, async () => parseBalance(p, await get(c, BALANCE_PATHS[p], eight(signal), "bearer"))]),
  ];
  // 上次通的那条先单独问；它失败了再从头试一遍。
  for (const only of note.hit ? [note.hit, undefined] : [undefined]) {
    for (const [name, run] of attempts) {
      if (only && name !== only) continue;
      const b = await run().catch(() => undefined);
      if (b && !b.currency?.includes(c.apiKey)) {
        note.hit = name;
        delete note.none;
        return b;
      }
    }
    delete note.hit;
  }
}

export async function balance(c: Channel, signal: AbortSignal, at: number, memo?: Memo): Promise<Pick<Member, "wins" | "money" | "plan"> & { none?: boolean }> {
  const { hostname, pathname, origin } = new URL(c.baseUrl);
  const result: Pick<Member, "wins" | "money" | "plan"> & { none?: boolean } = {};
  if (c.preset === "xai" && c.mgmtKey) {
    const limited = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    const team = await xaiTeam(c, limited);
    if (!team) { result.money = undefined; return result; }
    const data = await management(c, `/v1/billing/teams/${team}/prepaid/balance`, limited).catch(() => undefined);
    if (data === null) result.money = undefined;
    const val = data?.total?.val;
    const cents = typeof val === "string" && /^-?\d+$/.test(val) ? Number(val) : val;
    if (Number.isSafeInteger(cents)) result.money = { left: -cents / 100, unit: "USD", at };
    return result;
  }
  const read = async (vendor: "zhipu" | "kimi" | "minimax", baseUrl: string, path: string) => {
    const auth = vendor === "zhipu" ? "raw" : vendor === "kimi" ? "bearer" : "minimax";
    const data = await get({ ...c, baseUrl }, path, signal, auth);
    if (data === noCodingPlan) {
      result.wins = undefined;
      return;
    }
    const { wins, plan } = codingUsage(vendor, data, at);
    if (wins.length) result.wins = wins;
    if (plan && !plan.includes(c.apiKey)) result.plan = plan;
  };
  // 预设可以被自定义地址覆盖，跨主机查询前必须核对实际域名。
  if (hostname === "api.z.ai" || /(^|\.)bigmodel\.cn$/.test(hostname)) {
    const overseas = hostname === "api.z.ai";
    const plan = read("zhipu", overseas ? "https://api.z.ai" : "https://open.bigmodel.cn", "/api/monitor/usage/quota/limit");
    const money = async () => {
      const data = await get({ ...c, baseUrl: "https://bigmodel.cn" }, "/api/biz/account/query-customer-account-report", signal, "bearer");
      const left = zhipuBalance(data);
      if (left !== undefined) result.money = { left, unit: "CNY", at };
    };
    await Promise.allSettled(overseas ? [plan] : [plan, money()]);
  } else if (hostname === "opencode.ai" && /\/go(?:\/|$)/.test(pathname)) {
    // OpenCode Go 的密钥：只问它自己的地址
    const data = await get({ ...c, baseUrl: "https://opencode.ai" }, "/inference/go/v1/usage", signal, "bearer");
    const wins = data && data !== noCodingPlan ? openCodeUsage(JSON.stringify(data)) : [];
    if (wins.length) { result.wins = wins; result.plan = "Go"; }
  } else if (hostname === "api.kimi.com" && /^\/coding(?:\/|$)/.test(pathname)) {
    await read("kimi", "https://api.kimi.com", "/coding/v1/usages");
  } else if (c.preset === "minimax") {
    // 套餐密钥先问 token_plan（MiniMax 现在的写法，用户的工作台和后台都用它），读不出再问老的 coding_plan。
    await read("minimax", origin, "/v1/token_plan/remains").catch(() => undefined);
    if (!result.wins?.length) await read("minimax", origin, "/v1/api/openplatform/coding_plan/remains");
  } else if (BALANCE_PATHS[c.preset]) {
    const b = parseBalance(c.preset, await get(c, BALANCE_PATHS[c.preset], signal));
    if (b && !b.currency?.includes(c.apiKey)) result.money = { left: b.amount, unit: b.currency ?? "", at };
  } else if (c.preset === "custom" && memo) {
    const note = memo.get(c.id);
    // 上一轮全都不通，半小时内不再问，照旧算「不提供余额」。
    if (note?.none !== undefined && at >= note.none && at - note.none < NONE_RETRY) return { none: true };
    const usage = await get(c, "/usage", eight(signal)).then(customUsage).catch(() => undefined);
    const b = usage ?? await guess(c, signal, at, memo);
    if (b) result.money = { left: b.amount, unit: b.currency ?? "", at };
    else {
      memo.get(c.id)!.none = at;
      result.none = true;
    }
  }
  return result;
}
