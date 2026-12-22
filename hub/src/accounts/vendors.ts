import type { Vendor } from "../../../shared/contract";
import { t } from "../../../shared/i18n";
export { codingUsage } from "../../../shared/coding";

import type { ApiHarness, ConnectionProtocol } from "./api";

export function choices(preset: string, protocol?: ConnectionProtocol): ApiHarness[] {
  if (preset === "stitch") return [];
  if (protocol === "anthropic" || (!protocol && preset === "anthropic")) return ["claude", "opencode"];
  const list: ApiHarness[] = ["opencode", "codex", "qwen", "claude"];
  if (preset === "gemini" || (!protocol && preset === "custom")) list.push("gemini");
  return list;
}

export function vendors(): Vendor[] {
  return [
    { id: "anthropic", name: "Anthropic", base: "https://api.anthropic.com/v1", keyUrl: "https://console.anthropic.com/settings/keys" },
    { id: "openai", name: "OpenAI", base: "https://api.openai.com/v1", keyUrl: "https://platform.openai.com/api-keys" },
    { id: "gemini", name: "Google Gemini", base: "https://generativelanguage.googleapis.com/v1beta/openai", keyUrl: "https://aistudio.google.com/apikey" },
    { id: "xai", name: "xAI", base: "https://api.x.ai/v1", keyUrl: "https://console.x.ai/" },
    {
      id: "minimax",
      name: "MiniMax",
      base: "https://api.minimax.cn/v1",
      keyUrl: "https://platform.minimax.cn/user-center/basic-information/interface-key",
    },
    { id: "deepseek", name: "DeepSeek", base: "https://api.deepseek.com", keyUrl: "https://platform.deepseek.com/api_keys" },
    { id: "openrouter", name: "OpenRouter", base: "https://openrouter.ai/api/v1", keyUrl: "https://openrouter.ai/keys" },
    { id: "siliconflow", name: t("硅基流动"), base: "https://api.siliconflow.cn/v1", keyUrl: "https://cloud.siliconflow.cn/account/ak" },
    { id: "moonshot", name: "Kimi", base: "https://api.moonshot.cn/v1", keyUrl: "https://platform.kimi.com/console/api-keys" },
    { id: "zhipu", name: t("智谱 GLM"), base: "https://open.bigmodel.cn/api/paas/v4", keyUrl: "https://bigmodel.cn/usercenter/proj-mgmt/apikeys" },
    {
      id: "qwen",
      name: t("千问"),
      base: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      keyUrl: "https://bailian.console.aliyun.com/model/settings/api-key",
    },
    { id: "doubao", name: t("豆包"), base: "https://ark.cn-beijing.volces.com/api/v3", keyUrl: "https://docs.volcengine.com/docs/82379/1330626" },
    { id: "stitch", name: "Google Stitch", base: "https://stitch.googleapis.com/mcp", keyUrl: "https://stitch.withgoogle.com/settings", tool: true },
    { id: "custom", name: t("自定义"), base: "", custom: true },
  ].map(v => ({ ...v, harnesses: choices(v.id) }));
}

/** 这几家的余额接口，路径相对 baseUrl。 */
export const BALANCE_PATHS: Readonly<Record<string, string>> = {
  deepseek: "/user/balance",
  openrouter: "/credits",
  siliconflow: "/user/info",
  moonshot: "/users/me/balance",
};

export interface ParsedBalance {
  amount: number;
  currency?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
// DeepSeek、SiliconFlow 的金额是字符串（"110.00"）
const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** DeepSeek：{ balance_infos: [{ currency, total_balance }] } */
export function parseDeepSeekBalance(json: unknown): ParsedBalance | undefined {
  const infos = isObj(json) ? json.balance_infos : undefined;
  if (!Array.isArray(infos)) return undefined;
  // 一个账号会同时回人民币和美元两条，常常其中一条是 0（用户的账号实测 USD 0、CNY 8.86）：先认人民币，其次认不是 0 的，最后才是第一条。
  const rows = infos.flatMap((info) => { const amount = isObj(info) ? num(info.total_balance) : undefined; return amount === undefined ? [] : [{ amount, currency: str((info as Record<string, unknown>).currency) }]; });
  const pick = rows.find((r) => r.currency === "CNY") ?? rows.find((r) => r.amount !== 0) ?? rows[0];
  return pick && { amount: pick.amount, ...(pick.currency ? { currency: pick.currency } : {}) };
}

/** OpenRouter：{ data: { total_credits, total_usage } }，余额是两者相减。 */
export function parseOpenRouterBalance(json: unknown): ParsedBalance | undefined {
  const data = isObj(json) ? json.data : undefined;
  if (!isObj(data)) return undefined;
  const credits = num(data.total_credits);
  const usage = num(data.total_usage);
  if (credits === undefined || usage === undefined) return undefined;
  return { amount: credits - usage, currency: "USD" };
}

/** SiliconFlow：{ data: { totalBalance } } */
export function parseSiliconFlowBalance(json: unknown): ParsedBalance | undefined {
  const data = isObj(json) ? json.data : undefined;
  const amount = isObj(data) ? num(data.totalBalance) : undefined;
  return amount === undefined ? undefined : { amount, currency: "CNY" };
}

/** Moonshot：{ data: { available_balance } } */
export function parseMoonshotBalance(json: unknown): ParsedBalance | undefined {
  const data = isObj(json) ? json.data : undefined;
  const amount = isObj(data) ? num(data.available_balance) : undefined;
  return amount === undefined ? undefined : { amount, currency: "CNY" };
}

/** 按预设挑解析函数；格式对不上返回 undefined，调用方不填 amount。 */
export function parseBalance(preset: string, json: unknown): ParsedBalance | undefined {
  switch (preset) {
    case "deepseek":
      return parseDeepSeekBalance(json);
    case "openrouter":
      return parseOpenRouterBalance(json);
    case "siliconflow":
      return parseSiliconFlowBalance(json);
    case "moonshot":
      return parseMoonshotBalance(json);
    default:
      return undefined;
  }
}

export const pages: Record<string, string> = {
  xai: "https://console.x.ai",
  qwen: "https://billing-cost.console.aliyun.com/home",
  doubao: "https://console.volcengine.com/finance/account-overview/",
  minimax: "https://platform.minimax.io/user-center/payment/balance",
  stitch: "https://stitch.withgoogle.com/settings",
};

export function zhipuBalance(json: any) {
  return num(json?.data?.availableBalance) ?? num(json?.data?.balance);
}
