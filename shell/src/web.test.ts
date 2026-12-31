import { expect, test, vi } from "vitest";
import { clean, Out, parseAnthropicCredits, parseAnthropicOrg, parseGooglePageText, parseStitchText, parseKimi, parseMiniMax, parseBalanceText, XAI_LABELS, ALIYUN_LABELS, VOLC_LABELS, MINIMAXPAY_LABELS, parseOpenAIGrants, parseOpenAIPageText, parseQwen, parseWorkBuddy, parseZhipu, winName } from "./web-parse";

const now = Date.parse("2026-12-18T00:00:00Z");

test("Anthropic：挑能用 API 的组织，美分换成美元", () => {
  const orgs = JSON.stringify([{ uuid: "aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb", capabilities: ["chat"] }, { uuid: "cccccccc-1111-2222-3333-dddddddddddd", capabilities: ["api", "chat"] }]);
  expect(parseAnthropicOrg(orgs)).toBe("cccccccc-1111-2222-3333-dddddddddddd");
  expect(parseAnthropicOrg(JSON.stringify([{ uuid: "../x", capabilities: ["api"] }]))).toBeUndefined();
  expect(parseAnthropicOrg("不是 JSON")).toBeUndefined();
  expect(parseAnthropicCredits('{"amount":16918,"promo_tranches":[{"granted_amount_minor_units":10000}]}')).toEqual({ money: { left: 169.18, unit: "USD" } });
  expect(parseAnthropicCredits("{}")).toBeUndefined();
});

test("OpenAI：credit_grants 里没生效、已过期的不算", () => {
  const body = JSON.stringify({ total_available: 95.94, grants: { data: [
    { grant_amount: 96, used_amount: 0.06, effective_at: now / 1000 - 100, expires_at: now / 1000 + 100 },
    { grant_amount: 50, used_amount: 0, effective_at: now / 1000 - 100, expires_at: now / 1000 - 1 },
    { grant_amount: 20, used_amount: 0, effective_at: now / 1000 + 5 },
  ] } });
  expect(parseOpenAIGrants(body, now)).toEqual({ money: { left: 95.94, unit: "USD" } });
  expect(parseOpenAIGrants('{"total_available":12.5}', now)).toEqual({ money: { left: 12.5, unit: "USD" } });
  expect(parseOpenAIGrants("{}", now)).toBeUndefined();
});

test("OpenAI：改版后的页面文字，中英文都认", () => {
  expect(parseOpenAIPageText("Billing\nAPI credit balance US$92.71\nNext expiring credit: US$92.71")).toEqual({ money: { left: 92.71, unit: "USD" } });
  expect(parseOpenAIPageText("API 额度余额：$1,234.50")).toEqual({ money: { left: 1234.5, unit: "USD" } });
  // 2026-12 的额度表：只加可用的那几笔；表头是已用 / 总共
  const table = "Billing\nOverview\tPayment methods\tCredit grants\nCredit Grants\nUSD\nUS$114.36 / US$196.00\nReceived\tState\tBalance\tExpires\nDec 08, 2026\tAvailable\tUS$81.64 / US$100.00\tJan 08, 2027\nNov 06, 2026\tInactive\tUS$0.00 / US$96.00\t-";
  expect(parseOpenAIPageText(table)).toEqual({ money: { left: 81.64, unit: "USD" } });
  expect(parseOpenAIPageText(table.replace(/\t/g, "\n"))).toEqual({ money: { left: 81.64, unit: "USD" } });
  expect(parseOpenAIPageText("Credit Grants\nAvailable\nUS$1,200.50 / US$2,000.00\nActive\nUS$10 / US$10\nExpired\nUS$5.00 / US$50.00")).toEqual({ money: { left: 1210.5, unit: "USD" } });
  expect(parseOpenAIPageText("Credit Grants\nInactive\tUS$0.00 / US$96.00")).toEqual({ money: { left: 0, unit: "USD" } });
  expect(parseOpenAIPageText("Credit Grants\nUSD\nUS$114.36 / US$196.00\nLoading…")).toEqual({ money: { left: 81.64, unit: "USD" } });
  expect(parseOpenAIPageText("没有额度这一行")).toBeUndefined();
});

test("Google：预付余额优先，结算账号上限不算", () => {
  expect(parseGooglePageText("Prepay balance US$12.34")).toEqual({ money: { left: 12.34, unit: "USD" } });
  expect(parseGooglePageText("预付款余额：¥1,200")).toEqual({ money: { left: 1200, unit: "CNY" } });
  expect(parseGooglePageText("$300.00 credits remaining")).toEqual({ money: { left: 300, unit: "USD" } });
  expect(parseGooglePageText("Billing account spend cap $500\nPrepay balance $7")).toEqual({ money: { left: 7, unit: "USD" } });
  expect(parseGooglePageText("Credits\n$50 spend cap")).toBeUndefined();
  expect(parseGooglePageText("Nothing here")).toBeUndefined();
});

test("WorkBuddy：只算 credits 包的 Cycle*，不读终身的 Capacity*", () => {
  const body = JSON.stringify({ code: 0, data: { Packages: [
    { SubscriptionPackageName: "专业版", CapacityUnit: "credits", CycleTotalCapacity: "500", CycleRemainCapacity: "450", CapacityRemain: "9999" },
    { CapacityUnit: "tokens", CycleTotalCapacity: "100", CycleRemainCapacity: "0" },
  ] } });
  expect(parseWorkBuddy(body)).toEqual({ wins: [{ name: "month", left: 90 }], plan: "专业版" });
  // 结余超过额度：不低于 100%
  expect(parseWorkBuddy(JSON.stringify({ code: 0, data: { Packages: [{ CapacityUnit: "credits", CycleTotalCapacity: "100", CycleRemainCapacity: "130" }] } }))?.wins?.[0]?.left).toBe(100);
  // 总量是 0：只给套餐名
  expect(parseWorkBuddy(JSON.stringify({ code: 0, data: { Packages: [{ SubscriptionPackageName: "体验版", CycleTotalCapacity: "0", CycleRemainCapacity: "0" }] } }))).toEqual({ plan: "体验版" });
  expect(parseWorkBuddy('{"code":10001}')).toBeUndefined();
});

test("MiniMax：5 小时和每周窗口，按剩余百分比", () => {
  const end = now + 3600_000, wend = now + 3 * 86400_000;
  const body = JSON.stringify({ base_resp: { status_code: 0 }, data: { current_subscribe_title: "Plus", model_remains: [
    { model_name: "speech-hd", current_interval_remaining_percent: 10 },
    { model_name: "MiniMax-M2", current_interval_remaining_percent: 75.5, end_time: end, current_weekly_remaining_percent: 40, weekly_end_time: wend / 1000 },
  ] } });
  expect(parseMiniMax(body, now)).toEqual({ wins: [{ name: "5h", left: 75.5, reset: end }, { name: "week", left: 40, reset: wend }], plan: "Plus" });
});

test("MiniMax：用已用 / 总量百分比算（总量可超 100），再不行用次数；不限量和占位不给数", () => {
  const a = parseMiniMax(JSON.stringify({ data: { model_remains: [{ model_name: "general", current_interval_used_percent: 30, current_interval_total_percent: 150, remains_time: 1800 }] } }), now);
  expect(a?.wins).toEqual([{ name: "5h", left: 80, reset: now + 1800_000 }]);
  const b = parseMiniMax(JSON.stringify({ data: { model_remains: [{ model_name: "MiniMax-M2", current_interval_total_count: 1500, current_interval_usage_count: 300 }] } }), now);
  expect(b?.wins).toEqual([{ name: "5h", left: 20 }]);
  const c = parseMiniMax(JSON.stringify({ data: { model_remains: [{ model_name: "general", current_interval_remaining_percent: 60, current_weekly_remaining_percent: 100, current_weekly_status: 3, current_weekly_total_count: 0, current_weekly_usage_count: 0 }] } }), now);
  expect(c?.wins).toEqual([{ name: "5h", left: 60 }]);
  expect(parseMiniMax('{"data":{"model_remains":[]}}', now)).toBeUndefined();
  expect(() => parseMiniMax('{"base_resp":{"status_code":1004,"status_msg":"login fail"}}', now)).toThrow(Out);
});

test("Kimi：每周额度和滚动窗口（300 分钟 = 5 小时）", () => {
  const body = JSON.stringify({ usages: [{ scope: "FEATURE_CODING", detail: { limit: "2048", used: "214", remaining: "1834", resetTime: "2026-12-20T15:23:13.716839300Z" }, limits: [{ window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" }, detail: { limit: "200", used: "139", remaining: "61", resetTime: "2026-12-18T13:33:02.717479433Z" } }] }] });
  expect(parseKimi(body)).toEqual({ wins: [
    { name: "5h", left: 30.5, reset: Date.parse("2026-12-18T13:33:02.717Z") },
    { name: "week", left: 89.6, reset: Date.parse("2026-12-20T15:23:13.716Z") },
  ] });
  // Code API 的形状
  expect(parseKimi(JSON.stringify({ usage: { limit: "100", used: "25" }, limits: [] }))).toEqual({ wins: [{ name: "week", left: 75 }] });
  expect(parseKimi(JSON.stringify({ usages: [{ scope: "FEATURE_OTHER", detail: { limit: "1" } }] }))).toBeUndefined();
  expect(winName(120)).toBe("2h"); expect(winName(300)).toBe("5h"); expect(winName(10080)).toBe("week"); expect(winName(43200)).toBe("month");
});

test("千问：5 小时、每周、每月三个窗口，套餐名；「JSON 套 JSON」也能展开", () => {
  const inner = { codingPlanInstanceInfos: [{ planName: "Coding Plan Pro", codingPlanQuotaInfo: {
    per5HourUsedQuota: 90, per5HourTotalQuota: 6000, per5HourQuotaNextRefreshTime: 1766073600000,
    perWeekUsedQuota: 0, perWeekTotalQuota: 45000, perWeekQuotaNextRefreshTime: "2026-12-21 00:00:00",
    perBillMonthUsedQuota: 9000, perBillMonthTotalQuota: 90000,
  } }] };
  for (const body of [JSON.stringify({ code: "200", data: { DataV2: { data: { data: inner } } } }), JSON.stringify({ data: JSON.stringify({ data: inner }) })]) {
    expect(parseQwen(body)).toEqual({ wins: [
      { name: "5h", left: 98.5, reset: 1766073600000 },
      { name: "week", left: 100, reset: Date.parse("2026-12-20T16:00:00Z") },
      { name: "month", left: 90 },
    ], plan: "Coding Plan Pro" });
  }
  expect(() => parseQwen('{"code":"ConsoleNeedLogin","message":"need login"}')).toThrow(Out);
  expect(parseQwen('{"data":{}}')).toBeUndefined();
});

test("clean：只留有限的数字和短字符串", () => {
  expect(clean(undefined)).toBeUndefined();
  expect(clean({ wins: [{ name: "5h", left: Number.NaN }, { name: "week", left: 120, reset: Number.NaN }], money: { left: Infinity, unit: "USD" } })).toEqual({ wins: [{ name: "week", left: 100 }] });
  expect(clean({ plan: "x".repeat(200) })?.plan).toHaveLength(60);
});

test("xAI：标签后紧跟美元金额才认", () => {
  const p = (s: string) => parseBalanceText(s, XAI_LABELS, ["USD"]);
  expect(p("Available credits\n$12.34")).toEqual({ money: { left: 12.34, unit: "USD" } });
  expect(p("Prepaid credits: US$1,234.50")).toEqual({ money: { left: 1234.5, unit: "USD" } });
  expect(p("余额：$7")).toEqual({ money: { left: 7, unit: "USD" } });
  expect(p("Credit balance -$3.20")).toEqual({ money: { left: -3.2, unit: "USD" } });
  expect(p("Credits\n$50 spend cap\nAvailable credits $9")).toEqual({ money: { left: 9, unit: "USD" } });
  expect(p("Credits\n$50 spend cap")).toBeUndefined();
  expect(p("余额不足提醒 $5")).toBeUndefined();
  expect(p("Credits 85%")).toBeUndefined();
  expect(p("Credits are used for API calls. Top up anytime and your account will be credited within a few minutes $5")).toBeUndefined();
  expect(p("Credits ¥12.00")).toBeUndefined();
  expect(p("Credits 12.00")).toBeUndefined();
});

test("阿里云：人民币两种写法都认，国际站美元也认", () => {
  const p = (s: string) => parseBalanceText(s, ALIYUN_LABELS, ["CNY", "USD"]);
  expect(p("账户可用额度 ¥ 12.34")).toEqual({ money: { left: 12.34, unit: "CNY" } });
  expect(p("可用额度：1,234.56 元")).toEqual({ money: { left: 1234.56, unit: "CNY" } });
  expect(p("现金余额\n￥88")).toEqual({ money: { left: 88, unit: "CNY" } });
  expect(p("Available Credit: US$5.00")).toEqual({ money: { left: 5, unit: "USD" } });
  expect(p("Cash Balance CNY 20.5")).toEqual({ money: { left: 20.5, unit: "CNY" } });
  expect(p("可用额度不足提醒 ¥10")).toBeUndefined();
  expect(p("可用额度 12.34%")).toBeUndefined();
  expect(p("可用额度 ¥1.2万")).toBeUndefined();
  expect(p("可用额度 €10")).toBeUndefined();
  expect(p(`现金余额${" ".repeat(70)}¥10`)).toBeUndefined();
  expect(p("本月消费现金余额 ¥10")).toBeUndefined();
});

test("火山引擎：只认人民币", () => {
  const p = (s: string) => parseBalanceText(s, VOLC_LABELS, ["CNY"]);
  expect(p("可用余额\n¥ 1,000.00")).toEqual({ money: { left: 1000, unit: "CNY" } });
  expect(p("账户余额：56.78元")).toEqual({ money: { left: 56.78, unit: "CNY" } });
  expect(p("Available Balance: -¥3")).toEqual({ money: { left: -3, unit: "CNY" } });
  expect(p("现金余额 12 元，可用余额 ¥ 5")).toEqual({ money: { left: 5, unit: "CNY" } });
  expect(p("账户余额预警 ¥100")).toBeUndefined();
  expect(p("可用余额 $10")).toBeUndefined();
  expect(p("可用余额 10%")).toBeUndefined();
  expect(p("可用余额 10")).toBeUndefined();
});

test("MiniMax 按量：按域名给币种，余额不足提醒不认", () => {
  const cn = (s: string) => parseBalanceText(s, MINIMAXPAY_LABELS, ["CNY"]);
  const io = (s: string) => parseBalanceText(s, MINIMAXPAY_LABELS, ["USD"]);
  expect(cn("账户余额 ¥ 45.60")).toEqual({ money: { left: 45.6, unit: "CNY" } });
  expect(cn("余额：1,000元")).toEqual({ money: { left: 1000, unit: "CNY" } });
  expect(io("Balance\n$20.00")).toEqual({ money: { left: 20, unit: "USD" } });
  expect(io("Balance: ¥20")).toBeUndefined();
  expect(cn("余额不足提醒")).toBeUndefined();
  expect(cn("余额 30%")).toBeUndefined();
  expect(cn("Balancer ¥5")).toBeUndefined();
});

test("Stitch：设置页框里的「Daily Credits 已用 / 上限」换成今天剩下的百分比", () => {
  const page = "Settings\nUsage Today\nDaily Credits\n0 / 400\nShow Chrome notifications when background generations happen.\nDec 18, 2026";
  expect(parseStitchText(page)).toEqual({ wins: [{ name: "day", left: 100 }] });
  expect(parseStitchText("Daily credits: 120/400")).toEqual({ wins: [{ name: "day", left: 70 }] });
  expect(parseStitchText("每日额度 400 / 400")).toEqual({ wins: [{ name: "day", left: 0 }] });
  expect(parseStitchText("Usage\n 37 / 50 Daily Credits")).toEqual({ wins: [{ name: "day", left: 26 }] });
  for (const input of ["0 / 400", "Daily Credits", "Daily Credits 500 / 400", "Daily Credits 3 / 0", "Daily Credits 1.5 / 400", "Monthly credits 10 / 100", "78% remaining"])
    expect(parseStitchText(input)).toBeUndefined();
});

test("智谱用量页截到的 quota/limit：写代码的额度窗口照算，工具调用次数不算；没登录认出来", () => {
  const now = Date.parse("2026-12-19T00:00:00Z");
  const body = JSON.stringify({ code: 200, success: true, data: { level: "pro", limits: [
    { type: "TOKENS_LIMIT", unit: 3, number: 5, percentage: 25, nextResetTime: now + 3600000 },
    { type: "TOKENS_LIMIT", unit: 6, number: 1, percentage: 60 },
    { type: "TIME_LIMIT", unit: 5, number: 1, percentage: 90 },
  ] } });
  expect(parseZhipu(body, now)).toEqual({ plan: "pro", wins: [{ name: "5h", left: 75, reset: now + 3600000 }, { name: "week", left: 40, reset: undefined }] });
  expect(() => parseZhipu('{"code":401,"msg":"token expired","success":false}')).toThrow(Out);
  expect(parseZhipu('{"code":200,"success":true,"data":{"limits":[]}}')).toBeUndefined();
  expect(parseZhipu("<html>")).toBeUndefined();
});

test("静默窗口串行，超时清理后继续，登录窗口独立", async () => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.stubGlobal("process", { ...process, versions: { ...process.versions, chrome: "130" } });
  const windows: { show: boolean; stop: ReturnType<typeof vi.fn>; emit(e: object): void }[] = [];
  let active = 0, peak = 0;
  vi.doMock("electron", () => ({ app: { isPackaged: true } }));
  vi.doMock("./webkit", () => ({
    storeId: String, countCookies: async () => 1, killAllWebKit() {},
    openWebKit: ({ show }: { show: boolean }) => {
      if (!show) peak = Math.max(peak, ++active);
      let emit = (_e: object) => {};
      const stop = vi.fn(() => { if (!show) active--; });
      windows.push({ show, stop, emit: e => emit(e) });
      return { stop, on(fn: typeof emit) { emit = fn; }, onExit() {} };
    },
  }));
  try {
    const web = await import("./web");
    const send = vi.fn();
    web.setupWeb({ send, log() {} });
    web.askWeb(["google", "stitch"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(windows).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60350);
    expect(windows[0].stop).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ reason: "timeout" }));
    expect(windows).toHaveLength(2);
    web.openWeb("google");
    expect(windows[2].show).toBe(true);
    windows[1].emit({ t: "text", text: "100 credits remaining" });
    await vi.advanceTimersByTimeAsync(60350);
    expect(peak).toBe(1);
    expect(active).toBe(0);
    expect(windows[2].stop).not.toHaveBeenCalled();
    web.closeWeb();
  } finally {
    vi.doUnmock("./webkit");
    vi.doUnmock("electron");
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
