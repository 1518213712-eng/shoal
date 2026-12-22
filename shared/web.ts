// 「登录官网读额度」：有几家的额度，命令行不给查、普通密钥也查不到，只有登录它的官网才看得到。
// 外壳替用户开一个单独的窗口（每个站点自己一份登录状态，只存在本机），用户自己登录；之后外壳读页面自己的接口，把数交给后台。
// 群游不填账号、不看密码；读到的只有数字和套餐名。
import type { Win } from "./contract";

/**
 * 站点 → 管哪些成员：
 * anthropic、openai、google、xai、aliyun（百炼）、volc（豆包）、minimaxpay（MiniMax 按量）：对应厂商 API 的余额；
 * kimi、minimax、workbuddy、qwen：对应那一家订阅的套餐额度（前三家现在先用命令行的登录直接问官方接口，问不到才用这条路）。
 * zcode：ZCode 用的智谱 GLM Coding Plan。账号登录的凭据是加密存的，没有 API 密钥时登录 bigmodel.cn 读。
 */
export const SITES = ["anthropic", "openai", "google", "stitch", "xai", "aliyun", "volc", "minimaxpay", "kimi", "minimax", "workbuddy", "qwen", "zcode"] as const;
export type Site = (typeof SITES)[number];
export const isSite = (x: unknown): x is Site => typeof x === "string" && (SITES as readonly string[]).includes(x);

export interface WebReading { wins?: Win[]; money?: { left: number; unit: string }; plan?: string }
/**
 * 外壳 → 后台（进程间消息）。
 * in：登录着，读到了数（reading）；out：没登录，或者登录过期了；fail：登录着但读不出来（多半是那一家改了页面）。
 */
export interface WebReport { t: "web"; site: Site; state: "in" | "out" | "fail"; reading?: WebReading; at: number }
/** 后台 → 外壳：到点了，把这些登录过的站点再读一遍（不弹窗口）。 */
export interface WebAsk { t: "web?"; sites: Site[] }
