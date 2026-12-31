// 令牌读额度、额度实时、自定义 API 试读余额。全部用临时目录和假接口，不碰真实登录文件。
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Accounts } from "./accounts";
import { harnesses } from "./subscriptions";
import { codingUsage } from "./vendors";
import { kimiToken, minimaxToken, workbuddyReset, workbuddySummary, workbuddyToken } from "./tokens";

const T0 = Date.parse("2026-12-18T10:00:00Z");
let dir: string, env: NodeJS.ProcessEnv, a: Accounts, now = T0;
const log = vi.fn();
const options = () => ({ dir, env, log, now: () => now, changed() {} });
const SECRET = "tok-secret-9921";
const key = "relay-key-only-5533";

const ready = `while IFS= read -r line; do
 case "$line" in
  *'"method":"initialize"'*) echo '{"id":1,"result":{}}' ;;
  *'"method":"session/new"'*) echo '{"id":2,"result":{"sessionId":"s","configOptions":[{"id":"model","options":[{"name":"Model A","value":"a"}]}]}}' ;;
 esac
done`;
function fake(name: string, script: string) {
  // 假命令不能和系统中安装的真命令同名。
  const bin = join(dir, `fixture-${name}.stub`);
  fs.writeFileSync(bin, "#!/bin/sh\n" + script, { mode: 0o700 });
  env["SHARK_" + name.toUpperCase() + "_BIN"] = bin;
}
function put(rel: string, data: unknown) {
  const f = join(dir, rel);
  fs.mkdirSync(join(f, ".."), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(data));
}
const KIMI = ".kimi-code/credentials/kimi-code.json";
const MM = ".minimax/auth/prod/cn/mcode-public/auth.json";
const MM_EN = ".minimax/auth/prod/en/mcode-public/auth.json";
const WB = "Library/Application Support/CodeBuddyExtension/Data/Public/auth/Tencent-Cloud.coding-copilot.info";
const get = (id: string) => a.members().find((m) => m.id === id)!;

interface Call { url: string; method: string; auth: string | null; uid: string | null; redirect?: string }
let calls: Call[], route: (c: Call) => [number, unknown] | undefined;
beforeEach(() => {
  dir = fs.mkdtempSync(join(os.tmpdir(), "shark-token-test-"));
  now = T0;
  env = { HOME: dir, SHARK_HOME: dir, PATH: dir };
  for (const h of harnesses) env["SHARK_" + h.toUpperCase() + "_BIN"] = join(dir, "absent");
  vi.stubEnv("HOME", dir);
  vi.stubEnv("SHARK_HOME", dir);
  calls = [];
  route = () => undefined;
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const h = new Headers(init.headers);
    const c: Call = { url: String(input), method: init.method ?? "GET", auth: h.get("authorization"), uid: h.get("x-user-id"), redirect: init.redirect };
    calls.push(c);
    const [status, body] = route(c) ?? [404, {}];
    return new Response(JSON.stringify(body), { status });
  });
  log.mockClear();
  a = new Accounts(options());
});
afterEach(() => {
  a.stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

const kimiLogin = { access_token: SECRET, refresh_token: "r", expires_at: Math.floor(T0 / 1000) + 900 };
const mmReply = { model_remains: [
  { start_time: 1, end_time: T0 + 3600000, remains_time: 3950639, current_interval_total_count: 0, current_interval_usage_count: 0, model_name: "general",
    current_weekly_total_count: 0, current_weekly_usage_count: 0, weekly_end_time: T0 + 86400000, weekly_remains_time: 191150639,
    current_interval_remaining_percent: 76, current_weekly_remaining_percent: 98, weekly_boost_permille: 1500 },
  { end_time: T0 + 7200000, current_interval_remaining_percent: 90, weekly_end_time: T0 + 86400000, current_weekly_remaining_percent: 40 },
], base_resp: { status_code: 0, status_msg: "success" } };
const wbSummary = { code: 0, data: { Packages: [
  { CycleTotalCapacity: "500", CycleRemainCapacity: "495.31", CycleUsedCapacity: "4.69", CapacityUnit: "credits" },
  { CycleTotalCapacity: "500", CycleRemainCapacity: "100", CapacityUnit: "credits" },
  { CycleTotalCapacity: "9", CycleRemainCapacity: "9", CapacityUnit: "tokens" },
], TotalCredits: "1995.31", SubscriptionPackageName: "体验版" } };
const wbResource = { code: 0, data: { Response: { Data: { Accounts: [
  { CycleEndTime: "2027-01-10 19:59:46", CapacityUnit: "credits" }, { CycleEndTime: "2026-12-01 00:00:00", CapacityUnit: "credits" }, { CycleEndTime: "2027-02-10 19:59:46" },
] } } } };
const wbLogin = { account: { uid: "u-1" }, auth: { accessToken: SECRET, expiresAt: T0 + 3600000 } };

it("三家登录文件的解析：形状不对、过期、取最晚的有效记录", () => {
  expect(kimiToken(kimiLogin, now)).toEqual({ token: SECRET });
  expect(kimiToken({ ...kimiLogin, expires_at: now + 1000 }, now)).toEqual({ token: SECRET }); // 毫秒也认
  expect(kimiToken({ ...kimiLogin, expires_at: Math.floor(now / 1000) - 1 }, now)).toBeUndefined();
  expect(kimiToken({ access_token: SECRET }, now)).toBeUndefined();
  expect(kimiToken([], now)).toBeUndefined();
  const records = { a: { accessToken: "old", expiresAtMs: now + 10 }, b: { accessToken: "new", expiresAtMs: now + 99 }, c: { accessToken: "dead", expiresAtMs: now - 1 }, d: "x" };
  expect(minimaxToken({ records }, now)).toEqual({ token: "new" });
  expect(minimaxToken({ records: { c: records.c } }, now)).toBeUndefined();
  expect(minimaxToken({ records: 3 }, now)).toBeUndefined();
  expect(workbuddyToken(wbLogin, now)).toEqual({ token: SECRET, uid: "u-1" });
  expect(workbuddyToken({ ...wbLogin, auth: { accessToken: SECRET, expiresAt: now - 1 } }, now)).toBeUndefined();
  expect(workbuddyToken({ auth: wbLogin.auth }, now)).toBeUndefined();
});
it("WorkBuddy：只算 credits 的包，重置取北京时间里还没到的最早一个", () => {
  const got = workbuddySummary(wbSummary)!;
  expect(got.plan).toBe("体验版");
  expect(got.wins![0].left).toBeCloseTo((595.31 / 1000) * 100, 5);
  expect(workbuddySummary({ ...wbSummary, code: 1 })).toBeUndefined();
  expect(workbuddyReset(wbResource, now)).toBe(Date.parse("2027-01-10T11:59:46Z"));
  expect(workbuddyReset({ code: 5 }, now)).toBeUndefined();
});
it("MiniMax：优先用剩余百分比，没有才按次数，新旧字段名都认，报错不算", () => {
  const w = codingUsage("minimax", mmReply, now).wins;
  // 有 general（文本）那一条就只看它；别的模型（出图、视频）的额度不算进来
  expect(w).toEqual([{ name: "5h", left: 76, reset: now + 3600000 }, { name: "week", left: 98, reset: now + 86400000 }]);
  // 没有 general 时几种模型取最紧的
  const unnamed = { model_remains: mmReply.model_remains.map(({ model_name: _n, ...r }) => r) };
  expect(codingUsage("minimax", unnamed, now).wins).toEqual([{ name: "5h", left: 76, reset: now + 3600000 }, { name: "week", left: 40, reset: now + 86400000 }]);
  const old = { model_remains: [{ current_week_total_count: 10, current_week_usage_count: 8, week_remains_time: 3600000, week_end_time: undefined }] };
  expect(codingUsage("minimax", old, now).wins).toEqual([{ name: "week", left: 80, reset: now + 3600000 }]);
  const fresh = { model_remains: [{ current_weekly_total_count: 10, current_weekly_usage_count: 2, weekly_remains_time: 7200000 }] };
  expect(codingUsage("minimax", fresh, now).wins).toEqual([{ name: "week", left: 20, reset: now + 7200000 }]);
  expect(codingUsage("minimax", { ...mmReply, base_resp: { status_code: 1004 } }, now).wins).toEqual([]);
  expect(codingUsage("minimax", { model_remains: [{ current_interval_total_count: 0, current_interval_usage_count: 0 }] }, now).wins).toEqual([]);
});

it("Kimi：用本机登录问官方接口，回 {} 标 quota.none，有窗口时清掉 none，过期不发请求", async () => {
  fake("kimi", ready);
  put(KIMI, kimiLogin);
  route = (c) => (c.url === "https://api.kimi.com/coding/v1/usages" ? [200, {}] : undefined);
  a = new Accounts(options());
  await a.check(true);
  expect(calls).toEqual([{ url: "https://api.kimi.com/coding/v1/usages", method: "GET", auth: "Bearer " + SECRET, uid: null, redirect: "error" }]);
  expect(get("kimi")).toMatchObject({ state: "ready", quota: { via: "cli", at: now, none: true } });
  expect(get("kimi").wins).toBeUndefined();
  route = () => [200, { usage: { limit: "100", used: "30" }, user: { membership: { level: "Plus" } } }];
  await a.check(true);
  expect(get("kimi")).toMatchObject({ plan: "Plus", wins: [{ name: "month", left: 70 }], quota: { via: "cli", at: now } });
  expect(get("kimi").quota?.none).toBeUndefined();
  // 套餐到期后再回 {}：清掉旧窗口并重新标 quota.none
  route = () => [200, {}];
  await a.check(true);
  expect(get("kimi").quota).toEqual({ via: "cli", at: now, none: true });
  expect(get("kimi").wins).toBeUndefined();
  // 过期：不再发请求，落到官网读取
  a.stop();
  a = new Accounts(options());
  put(KIMI, { ...kimiLogin, expires_at: 1 });
  calls = [];
  await a.check(true);
  expect(calls).toEqual([]);
  expect(get("kimi").quota).toEqual({ via: "web", need: true });
  expect(JSON.stringify([a.members(), log.mock.calls])).not.toContain(SECRET);
});
it("MiniMax：cn 登录问 api.minimaxi.com，没有 cn 再看 en；401 保留上次数并提供官网入口", async () => {
  fake("minimax", ready);
  put(MM_EN, { records: { k: { accessToken: SECRET, expiresAtMs: now + 5000 } } });
  route = (c) => (c.url.startsWith("https://api.minimax.io/v1/api/openplatform/coding_plan/remains") ? [200, mmReply] : undefined);
  a = new Accounts(options());
  await a.check(true);
  expect(calls.map((c) => c.url)).toEqual(["https://api.minimax.io/v1/api/openplatform/coding_plan/remains"]);
  expect(get("minimax")).toMatchObject({ quota: { via: "cli", at: now }, wins: [{ name: "5h", left: 76 }, { name: "week", left: 98 }] });
  put(MM, { records: { k: { accessToken: SECRET, expiresAtMs: now + 5000 } } });
  route = () => [401, {}];
  a.stop();
  a = new Accounts(options());
  calls = [];
  await a.check(true);
  expect(calls.map((c) => c.url)).toEqual(["https://api.minimaxi.com/v1/api/openplatform/coding_plan/remains"]);
  expect(get("minimax")).toMatchObject({ quota: { via: "cli", at: now }, quotaSite: "minimax", refreshError: { at: now } });
  fs.writeFileSync(join(dir, MM), "{not json");
  fs.rmSync(join(dir, MM_EN));
  calls = [];
  await a.check(true);
  expect(calls).toEqual([]);
  expect(JSON.stringify([a.members(), log.mock.calls])).not.toContain(SECRET);
});
it("WorkBuddy：两个请求带 uid；第二个失败不影响第一个", async () => {
  fake("workbuddy", ready);
  put(WB, wbLogin);
  route = (c) => c.url.endsWith("get-user-resource-summary") ? [200, wbSummary] : c.url.endsWith("get-user-resource") ? [500, {}] : undefined;
  a = new Accounts(options());
  await a.check(true);
  expect(calls.map((c) => [c.method, c.url, c.auth, c.uid])).toEqual([
    ["POST", "https://www.codebuddy.cn/billing/meter/get-user-resource-summary", "Bearer " + SECRET, "u-1"],
    ["POST", "https://www.codebuddy.cn/billing/meter/get-user-resource", "Bearer " + SECRET, "u-1"],
  ]);
  expect(get("workbuddy")).toMatchObject({ plan: "体验版", quota: { via: "cli", at: now } });
  expect(get("workbuddy").wins![0].reset).toBeUndefined();
  route = (c) => c.url.endsWith("get-user-resource-summary") ? [200, wbSummary] : [200, wbResource];
  await a.check(true);
  expect(get("workbuddy").wins![0].reset).toBe(Date.parse("2027-01-10T11:59:46Z"));
  route = () => [200, { code: 7 }];
  put(WB, { ...wbLogin, auth: { accessToken: SECRET, expiresAt: now - 5 } });
  expect(JSON.stringify([a.members(), log.mock.calls])).not.toContain(SECRET);
});
it("千问没有接口：不发请求，走官网读取", async () => {
  fake("qwen", ready);
  a = new Accounts(options());
  await a.check(true);
  expect(calls).toEqual([]);
  expect(get("qwen").quota).toEqual({ via: "web", need: true });
});

it("空闲只查额度，完工按成员去重，到点强制核验不受限制", async () => {
  fake("kimi", `echo x >> "${dir}/ran"; ${ready}`);
  put(KIMI, kimiLogin);
  route = () => [200, { usage: { limit: "100", used: "30" } }];
  const ran = () => fs.readFileSync(join(dir, "ran"), "utf8").length / 2;
  a = new Accounts(options());
  await a.check();
  const first = ran();
  expect(first).toBeGreaterThan(0);
  now += 50000;
  await a.check();
  expect(calls).toHaveLength(1);
  await a.fresh(["kimi", "kimi"]);
  expect(calls).toHaveLength(2);
  await a.fresh(["kimi"]);
  expect(calls).toHaveLength(2);
  await a.fresh(["kimi"], true);
  expect(calls).toHaveLength(3);
  expect(ran()).toBe(first);
  await a.fresh(["nobody"]);
});

it("自定义 API：按顺序试余额，记住通的那条，都不通标 none 且半小时内不再问", async () => {
  fake("opencode", "exit 1");
  a = new Accounts(options());
  const base = "https://relay.example.com/v1";
  let sub: [number, unknown] = [404, {}], bal: [number, unknown] = [404, {}];
  route = (c) => {
    const p = new URL(c.url).pathname;
    if (c.auth !== "Bearer " + key) return [401, {}];
    if (p.endsWith("/models")) return [200, { data: [{ id: "m" }] }];
    if (p.endsWith("/dashboard/billing/subscription")) return sub;
    if (p.endsWith("/dashboard/billing/usage")) return [200, { total_usage: 2550 }];
    if (p.endsWith("/user/balance")) return bal;
    return undefined;
  };
  const { id } = await a.addApi({ vendor: "custom", url: base, key });
  const probes = () => calls.filter((c) => !c.url.endsWith("/models")).map((c) => new URL(c.url).pathname.replace("/v1", ""));
  calls = [];
  await a.check(true);
  expect(probes()).toEqual(["/usage", "/dashboard/billing/subscription", "/user/balance", "/credits", "/user/info", "/users/me/balance"]);
  expect(calls.every((c) => c.url.startsWith("https://relay.example.com") && c.redirect === "error")).toBe(true);
  expect(get(id).quota).toEqual({ none: true });
  // 自动检查半小时内不再问，手动刷新直接重试
  calls = [];
  now += 960000;
  await a.check();
  expect(probes()).toEqual([]);
  expect(get(id).quota).toEqual({ none: true });
  // 这回 billing 通了
  now += 1000;
  sub = [200, { hard_limit_usd: 100 }];
  calls = [];
  await a.check(true);
  expect(get(id)).toMatchObject({ quota: { via: "api" }, money: { left: 74.5, unit: "USD" } });
  const start = new Date(now - 100 * 86400000).toISOString().slice(0, 10), end = new Date(now + 86400000).toISOString().slice(0, 10);
  expect(calls.find((c) => c.url.includes("/dashboard/billing/usage"))!.url).toContain(`start_date=${start}&end_date=${end}`);
  // 只问上次通的那条
  calls = [];
  await a.check(true);
  expect(probes()).toEqual(["/usage", "/dashboard/billing/subscription", "/dashboard/billing/usage"]);
  // 它不通了，别的通：从头再试，并改记新的
  sub = [404, {}];
  bal = [200, { balance_infos: [{ currency: "CNY", total_balance: "12.5" }] }];
  calls = [];
  await a.check(true);
  expect(probes()).toEqual(["/usage", "/dashboard/billing/subscription", "/dashboard/billing/subscription", "/user/balance"]);
  expect(get(id).money).toMatchObject({ left: 12.5, unit: "CNY" });
  calls = [];
  await a.check(true);
  expect(probes()).toEqual(["/usage", "/user/balance"]);
  // 不限额当没有
  sub = [200, { hard_limit_usd: 1e9 }];
  bal = [404, {}];
  expect(JSON.stringify([a.members(), log.mock.calls])).not.toContain(key);
});

it("自定义 API：额度上限大于 1e8 当不限额，不算余额", async () => {
  fake("opencode", "exit 1");
  a = new Accounts(options());
  route = (c) => c.url.endsWith("/models") ? [200, { data: [{ id: "m" }] }] : c.url.endsWith("/dashboard/billing/subscription") ? [200, { hard_limit_usd: 100000001 }] : undefined;
  const { id } = await a.addApi({ vendor: "custom", url: "https://relay.example.com/v1", key });
  await a.check(true);
  expect(get(id)).toMatchObject({ quota: { none: true } });
  expect(get(id).money).toBeUndefined();
});

it("四个新站点的成员映射，MiniMax 读到窗口就不用官网", async () => {
  fake("opencode", "exit 1");
  a = new Accounts(options());
  route = (c) => c.url.endsWith("/models") ? [200, { data: [{ id: "m" }] }] : undefined;
  const ids: Record<string, string> = {};
  for (const v of ["xai", "qwen", "doubao", "minimax"]) ids[v] = (await a.addApi({ vendor: v, key })).id;
  await a.check(true);
  expect(a.webSites()).toEqual(["xai", "aliyun", "volc", "minimaxpay"]);
  expect(get(ids.xai).quota).toEqual({ via: "web", need: true, page: "https://console.x.ai" });
  a.web({ t: "web", site: "volc", state: "in", at: now, reading: { money: { left: 3, unit: "CNY" } } });
  a.web({ t: "web", site: "aliyun", state: "in", at: now, reading: { money: { left: 4, unit: "CNY" } } });
  expect(get(ids.doubao)).toMatchObject({ quota: { via: "web", at: now }, money: { left: 3 } });
  expect(get(ids.doubao).quota?.page).toBeUndefined();
  expect(get(ids.qwen)).toMatchObject({ quota: { via: "web", at: now }, money: { left: 4 } });
  route = (c) => c.url.endsWith("/models") ? [200, { data: [{ id: "m" }] }] : c.url.includes("api.minimax.cn") ? [200, mmReply] : undefined;
  await a.check(true);
  expect(get(ids.minimax)).toMatchObject({ quota: { via: "api" }, wins: [{ name: "5h", left: 76 }, { name: "week" }] });
  expect(a.webSites()).toEqual(["xai", "aliyun", "volc"]);
});

it("订阅 gemini 对外叫 Antigravity，base 是 antigravity，id 和 harness 不变", () => {
  const m = get("gemini");
  expect(m).toMatchObject({ id: "gemini", harness: "gemini", base: "antigravity", name: "Antigravity" });
});

import { grokUsageCli } from "./quota";
it("Grok 统一版命令行：usage --json 给百分比和重置时间；出错、部分失败、认不出的周期都不出窗口", () => {
  const ok = JSON.stringify({ status: "ok", plan: "Free", period: "weekly", usedPercent: 36, resetsAt: "2026-12-25T13:05:12Z", payAsYouGo: { mode: "unlimited", usedCents: 0 }, partialFailure: null });
  expect(grokUsageCli("warning line\n" + ok)).toEqual({ plan: "Free", wins: [{ name: "week", left: 64, reset: Date.parse("2026-12-25T13:05:12Z") }] });
  expect(grokUsageCli("Error: `grok usage` can't show your plan's usage here yet.")).toBeUndefined();
  expect(grokUsageCli(JSON.stringify({ status: "ok", plan: "Pro", period: "weekly", usedPercent: 10, partialFailure: { billing: "x" } }))).toBeUndefined();
  expect(grokUsageCli(JSON.stringify({ status: "ok", plan: "Pro", period: "yearly", usedPercent: 10, partialFailure: null }))).toEqual({ plan: "Pro", wins: undefined });
});

import { openCodeUsage } from "./quota";
it("OpenCode Go：命令行的 data.go 和密钥接口的 usage 两种形状都认，rate-limited 算剩 0", () => {
  expect(openCodeUsage(JSON.stringify({ data: { go: { rolling: { percent: 30, resetsAt: 5 } } } }))).toEqual([{ name: "5h", left: 70, reset: 5 }]);
  expect(openCodeUsage(JSON.stringify({ usage: { rolling: { status: "ok", percent: 10 }, weekly: { status: "rate-limited", percent: 100, resetsAt: "2026-12-21T00:00:00Z" }, monthly: { percent: 87 } } })))
    .toEqual([{ name: "5h", left: 90, reset: undefined }, { name: "week", left: 0, reset: Date.parse("2026-12-21T00:00:00Z") }, { name: "month", left: 13, reset: undefined }]);
});

it("官网刷新按站点等待，失败显示原因并保留旧数，手动重试绕过退避", async () => {
  fake("qwen", ready);
  fake("kimi", ready);
  let ok = true;
  const read = vi.fn((sites: string[], request: string) => {
    expect(sites).toEqual(["qwen"]);
    a.web(ok ? { t: "web", request, site: "qwen", state: "in", at: now, reading: { wins: [{ name: "week", left: 73 }] } }
      : { t: "web", request, site: "qwen", state: "fail", at: now, reason: "load" });
  });
  a = new Accounts({ ...options(), reread: read });
  await a.check(true, "qwen");
  const at = now++;
  ok = false;
  await a.check(true, "qwen");
  expect(get("qwen")).toMatchObject({ state: "ready", quota: { at }, refreshError: { at: now, why: expect.stringContaining("加载失败") } });
  expect(a.left("qwen")).toBe(73);
  ok = true;
  now++;
  await a.check(true, "qwen");
  expect(read).toHaveBeenCalledTimes(3);
  expect(get("qwen").refreshError).toBeUndefined();
  expect(get("qwen").quota?.at).toBe(now);
});

it("回拨后两次官网超时仍能启动第三家，迟到的回复不能结束下次刷新", async () => {
  vi.useFakeTimers();
  try {
    const sent: string[] = [];
    a = new Accounts({ ...options(), reread: (_sites, request) => { sent.push(request); } });
    for (const site of ["kimi", "qwen"] as const)
      a.web({ t: "web", site, state: "in", at: now, reading: { wins: [{ name: "5h", left: 74 }] } });
    now -= 3600000;
    const jobs = (["kimi", "qwen", "minimax"] as const).map(site => a["readSite"](site));
    await vi.advanceTimersByTimeAsync(180000);
    expect(sent).toHaveLength(3);
    const again = a["readSite"]("kimi");
    await vi.advanceTimersByTimeAsync(90000);
    expect(sent[3]).toBeTruthy();
    expect(sent[3]).not.toBe(sent[0]);
    const reply = (request: string, left: number) => a.web({ t: "web", site: "kimi", request, state: "in", at: now,
      reading: { wins: [{ name: "5h", left }] } });
    reply(sent[0], 9);
    expect(a["webReply"].has("kimi")).toBe(true);
    reply(sent[3], 60);
    expect(a.left("kimi")).toBe(60);
    await vi.advanceTimersByTimeAsync(90000);
    await Promise.all([...jobs, again]);
    expect(a["webJobs"].size).toBe(0);
  } finally { vi.useRealTimers(); }
});

it("换管理密钥清掉旧余额、读取时间和退避，同一密钥刷新失败保留余额", async () => {
  const id = "api-x";
  put("channels.json", { connections: [{ id, name: "fixture", preset: "xai", harness: "codex", protocol: "openai",
    baseUrl: "https://example.invalid/v1", apiKey: key, mgmtKey: "fake-first", models: [] }], agents: [] });
  let fail = false;
  route = ({ url }) => {
    if (url.endsWith("validation")) return [200, { teamId: "team" }];
    if (url.endsWith("balance")) {
      if (fail) throw Error();
      return [200, { total: { val: -1234 } }];
    }
    return [200, { data: [{ id: "test" }] }];
  };
  a = new Accounts(options());
  await a.check(true, id);
  expect(get(id).money?.left).toBe(12.34);
  fail = true;
  now++;
  await a.check(true, id);
  expect(get(id).money?.left).toBe(12.34);
  await a.setApi({ id, mgmt: "fake-second" });
  expect(get(id).money).toBeUndefined();
  expect(get(id).quota?.at).toBeUndefined();
  await a.check(false, id);
  expect(get(id).refreshError).toBeDefined();
  expect(a["retry"].get(id)?.count).toBe(1);
});

it("官网退出后拒收上一代和无编号的旧报告，重新登录不受回拨影响", () => {
  const report: import("../../../shared/web").WebReport = { t: "web", site: "kimi", state: "in", at: now, reading: { wins: [{ name: "5h", left: 74 }] } };
  a.web({ ...report, generation: 1 });
  expect(a.left("kimi")).toBe(74);
  a.web({ ...report, state: "out", generation: 2 });
  a.web({ ...report, at: now - 100 });
  a.web({ ...report, generation: 1 });
  expect(a.left("kimi")).toBeNull();
  expect(JSON.parse(fs.readFileSync(join(dir, "web-quota.json"), "utf8"))).toEqual([]);
  now -= 3600000;
  a.web({ ...report, at: now, generation: 2 });
  expect(a.left("kimi")).toBe(74);
});
