// ZCode（智谱）在本机的设置：看有没有配好的模型来源、模型有哪些、智谱那条的密钥。
// 只读 ~/.zcode/v2/provider_config.json（官方文档 apps/zcode-cli/docs/usage/03-config.md 的现行格式），
// 老版桌面端的 ~/.zcode/v2/model-providers.json 也认（本机四月留下的那份：数组，每条带 apiKey 和 endpoints）。
// 密钥只在这里读出来交给额度读取用，不进日志、不进返回给界面的成员数据、不进报错。
import fs from "node:fs";
import { join } from "node:path";
import type { Member } from "../../../product/contract";
import { t } from "../../../shared/i18n";
import { model } from "./quota";

const isObj = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

export interface ZcodeConfig {
  /** 有没有至少一条带密钥的模型来源。 */
  keyed: boolean;
  /** 模型 id（只有名字，没有密钥）。 */
  models: string[];
  /** 智谱那条（地址在 open.bigmodel.cn 或 api.z.ai 底下）的密钥和地址。 */
  zhipu?: { apiKey: string; baseUrl: string };
}

/** 智谱的地址：国内站、国际站，以及它们的子域名。 */
export function zhipuHost(url: string | undefined): boolean {
  try {
    const h = new URL(url ?? "").hostname;
    return h === "api.z.ai" || h === "z.ai" || /(^|\.)bigmodel\.cn$/.test(h);
  } catch {
    return false;
  }
}

/** 现行格式：config.providerConfigRules.providerRules[].config.{access.apiKey, api.baseUrl, personalModelIds}。 */
export function parseProviderConfig(json: unknown): ZcodeConfig {
  const out: ZcodeConfig = { keyed: false, models: [] };
  const config = isObj(json) && isObj(json.config) ? json.config : {};
  const rules = isObj(config.providerConfigRules) && Array.isArray(config.providerConfigRules.providerRules) ? config.providerConfigRules.providerRules : [];
  const add = (id: unknown) => { const s = text(id); if (s && !out.models.includes(s)) out.models.push(s); };
  for (const rule of rules) {
    const c = isObj(rule) && isObj(rule.config) ? rule.config : undefined;
    const apiKey = text(c?.access?.apiKey);
    if (!c || !apiKey) continue;
    out.keyed = true;
    for (const id of Array.isArray(c.personalModelIds) ? c.personalModelIds : []) add(id);
    const baseUrl = text(c.api?.baseUrl);
    if (!out.zhipu && baseUrl && zhipuHost(baseUrl)) out.zhipu = { apiKey, baseUrl };
  }
  if (out.keyed) add(config.defaultModelSelection?.modelId);
  return out;
}

/** 老版：[{ id, name, endpoints: { anthropic, openai }, apiKey, models: [id] }]。 */
export function parseLegacyProviders(json: unknown): ZcodeConfig {
  const out: ZcodeConfig = { keyed: false, models: [] };
  for (const p of Array.isArray(json) ? json : []) {
    const apiKey = isObj(p) ? text(p.apiKey) : undefined;
    if (!isObj(p) || !apiKey) continue;
    out.keyed = true;
    for (const id of Array.isArray(p.models) ? p.models : []) { const s = text(id); if (s && !out.models.includes(s)) out.models.push(s); }
    const baseUrl = [p.endpoints?.openai, p.endpoints?.anthropic].map(text).find(zhipuHost);
    if (!out.zhipu && baseUrl) out.zhipu = { apiKey, baseUrl };
  }
  return out;
}

function readJson(file: string): unknown {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 4194304) return undefined;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

export function readZcode(home: string | undefined): ZcodeConfig {
  const dir = join(home ?? "", ".zcode/v2");
  const now = parseProviderConfig(readJson(join(dir, "provider_config.json")));
  if (now.keyed) return now;
  const old = parseLegacyProviders(readJson(join(dir, "model-providers.json")));
  return old.keyed ? old : now;
}

/**
 * 用账号登录（zcode login，客户端里登录也是这个）的：凭据存在 ~/.zcode/v2/credentials.json，值是加密的。
 * 只看键名有没有 oauth:<哪个站>:access_token，不读值；zai_cn 是国内站（bigmodel.cn），别的当国际站（z.ai）。
 */
export function zcodeAccount(home: string | undefined): "cn" | "intl" | undefined {
  const json = readJson(join(home ?? "", ".zcode/v2/credentials.json"));
  const keys = isObj(json) ? Object.keys(json).filter((k) => /^oauth:[\w-]+:access_token$/.test(k) && text(json[k])) : [];
  if (!keys.length) return;
  return keys.some((k) => k.startsWith("oauth:zai_cn:")) ? "cn" : "intl";
}

/** 官网上看 Coding Plan 用量的页面（CodexBar docs/zai.md 里写的地址）。 */
const usagePage = { cn: "https://bigmodel.cn/coding-plan/personal/usage", intl: "https://z.ai/manage-apikey/coding-plan/personal/my-plan" };

/**
 * 命令行的登录状态：配了带密钥的来源，或者用账号登录过，都是能用。
 * 账号登录的密钥是加密存的，群游读不到额度：给官网用量页的链接；用户在群游里加一条智谱 API 密钥就能直接读。
 */
export function zcodeFacts(home: string | undefined): Partial<Member> {
  const cfg = readZcode(home), account = zcodeAccount(home);
  if (cfg.keyed) return { state: "ready", why: undefined, models: cfg.models.map(model) };
  if (account) return { state: "ready", why: undefined, models: [], quota: { page: usagePage[account] } };
  return { state: "login", why: t("请先登录"), models: [] };
}
