import { total, type AppState, type Member } from "../../../product/contract";
import type { DeskMember } from "../../../product/desk";
import { t } from "../../../product/i18n";
import { language } from "../language";
import { dayOf } from "../pool/store";

// 探测失败可能缓存着另一种语言的文案。只认群游自己的固定提示，不转发厂商原文。
const notices = new Map<string, string>();
for (const key of [
  "未读到 ZCode 配置，请在 ZCode 中检查登录", "命令行超时，稍后会自动重试", "命令行未能启动，请检查安装",
  "无法连接接口，请检查接口地址和网络", "命令行没有返回有效数据，稍后会自动重试", "接口没有返回额度，请稍后重试",
  "官网加载失败，请检查网络后重试", "官网读取工具未能启动，请重启群游后重试", "官网读取超时，请稍后重试",
  "没有官网登录记录，请先登录官网", "没读到每日积分，请打开官网检查设置页", "没读到余额，请打开官网检查账单页",
  "没收到智谱的额度数据，请打开官网检查用量页", "官网没有返回额度，请打开官网查看", "不提供余额",
]) {
  notices.set(key, key);
  notices.set(language.run("en", () => t(key)), key);
}
function notice(text?: string) {
  const key = text && notices.get(text);
  return key ? t(key) : undefined;
}

// 自填 API 不起名时，桌面用接口主机名作名字。
export function memberName(m: Member) {
  return /@|[/\\]|\b(?:localhost|[\w-]+\.[a-z]{2,}|\d+\.\d+\.\d+\.\d+|sk-|acct-|user-|org-)|:\d+/i.test(m.name) ? m.id : m.name;
}

export function reading(m: Member, source: Member | undefined, days?: number[]): Partial<DeskMember> {
  const { plan, money, quota, refreshError, spent, refreshing } = m;
  const kind = source?.kind;
  return {
    ...(kind === "sub" || kind === "api" ? { kind } : {}),
    ...(plan && /^[\p{L}\d +()（）×-]{1,40}$/u.test(plan) && !/\b(sk|acct|user|org)-|\d{6}|[a-z\d]{20}/i.test(plan) ? { plan } : {}),
    ...(money && { money: {
      left: money.left, at: money.at, unit: /^[a-z]{1,8}$/i.test(money.unit) ? money.unit : undefined, note: notice(money.note),
    } }),
    ...(spent !== undefined && { spent }),
    ...(quota && (quota.at !== undefined || quota.need !== undefined || quota.none !== undefined) &&
      { quota: { at: quota.at, need: quota.need, none: quota.none } }),
    ...(refreshing !== undefined && { refreshing }),
    ...(refreshError && { refreshError: { at: refreshError.at, why: notice(refreshError.why) } }),
    ...(days && { days }),
  };
}

export function week(days: AppState["days"] | undefined, members: Member[], now: number) {
  const result = new Map<string, number[]>();
  if (!days) return result;
  // 按当地日历退六天，换夏令时的那天未必是 24 小时。
  const date = new Date(now);
  const rows = Array.from({ length: 7 }, (_, i) => days[dayOf(new Date(date.getFullYear(), date.getMonth(), date.getDate() - 6 + i).getTime())]);
  for (const m of members) {
    if (m.tool) continue;
    // Store.spend 按执行成员记账。自建成员只取自己的行，不能再抄一遍底座的用量。
    result.set(m.id, rows.map(row => row?.[m.id] ? total(row[m.id]) : 0));
  }
  return result;
}
