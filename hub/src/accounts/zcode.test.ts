// ZCode（智谱）：额度解析、本机设置读取、额度请求。全部用临时目录、假命令和假接口，不碰真的 ~/.zcode，不向智谱发请求。
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Accounts } from "./accounts";
import { harnesses } from "./subscriptions";
import { codingUsage } from "./vendors";
import { zcodeQuota } from "./tokens";
import { parseLegacyProviders, parseProviderConfig, readZcode, zcodeAccount, zcodeFacts } from "./zcode";
import { findBin, isBundled } from "./bins";

const T0 = Date.parse("2026-12-18T10:00:00Z");
const KEY = "zhipu-fake-key-7788";
let dir: string, env: NodeJS.ProcessEnv, a: Accounts;
const log = vi.fn();
interface Call { url: string; auth: string | null; redirect?: string }
let calls: Call[], route: (c: Call) => [number, unknown] | undefined;

beforeEach(() => {
  dir = fs.mkdtempSync(join(os.tmpdir(), "shark-zcode-test-"));
  env = { HOME: dir, SHARK_HOME: dir, PATH: dir };
  for (const h of harnesses) env["SHARK_" + h.toUpperCase() + "_BIN"] = join(dir, "absent");
  vi.stubEnv("HOME", dir);
  vi.stubEnv("SHARK_HOME", dir);
  calls = [];
  route = () => undefined;
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const c: Call = { url: String(input), auth: new Headers(init.headers).get("authorization"), redirect: init.redirect };
    calls.push(c);
    const [status, body] = route(c) ?? [404, {}];
    return new Response(JSON.stringify(body), { status });
  });
  log.mockClear();
});
afterEach(() => {
  a?.stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

function put(rel: string, data: unknown) {
  const f = join(dir, rel);
  fs.mkdirSync(join(f, ".."), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(data));
}
const providers = (baseUrl: string, apiKey = KEY, ids = ["glm-5.1"]) => ({
  schemaVersion: 1,
  config: {
    providerConfigRules: { providerRules: [
      { providerId: "mine", providerName: "智谱", config: { group: "standard-personal", access: { type: "api-key", apiKey }, api: { type: "openai-chat-completions", baseUrl }, personalModelIds: ids } },
      { providerId: "account:official", config: { group: "account" } },
    ] },
    modelConfigRules: { providerModelRules: [], manualProviderModelRules: [] },
    defaultModelSelection: { providerId: "mine", modelId: ids[0] },
  },
});
const PROVIDER = ".zcode/v2/provider_config.json";
const get = () => a.members().find((m) => m.id === "zcode")!;
function fakeBin() {
  const bin = join(dir, "version.stub");
  fs.writeFileSync(bin, "#!/bin/sh\necho 0.9.1\n", { mode: 0o700 });
  env.SHARK_ZCODE_BIN = bin;
}

it("智谱额度解析：CREDIT_LIMIT 和 TOKENS_LIMIT 一样算，套餐名回退 level，TIME_LIMIT（工具调用次数）不算进写代码的额度", () => {
  const now = T0;
  const reply = { data: { level: "pro", limits: [
    { type: "TOKENS_LIMIT", unit: 3, number: 5, percentage: 30, nextResetTime: now + 3600000 },
    { type: "CREDIT_LIMIT", unit: 6, number: 1, percentage: 60, nextResetTime: now + 86400000 },
    { type: "TIME_LIMIT", unit: 5, number: 1, usage: 1000, currentValue: 250, remaining: 750, percentage: 25, nextResetTime: now + 5 * 86400000 },
  ] } };
  const got = codingUsage("zhipu", reply, now);
  expect(got.plan).toBe("pro");
  expect(got.wins).toEqual([
    { name: "5h", left: 70, reset: now + 3600000 },
    { name: "week", left: 40, reset: now + 86400000 },
  ]);
  // planName 优先；有总量和剩余次数时按次数算，不用 percentage
  const counted = codingUsage("zhipu", { data: { planName: "Max", level: "x", limits: [{ type: "CREDIT_LIMIT", unit: 1, number: 1, usage: 200, remaining: 50, percentage: 1 }] } }, now);
  expect(counted.plan).toBe("Max");
  expect(counted.wins).toEqual([{ name: "day", left: 25, reset: undefined }]);
  // TIME_LIMIT 一律不算；周期认不出的不显示；没有百分比也没有次数的不显示；未知类型跳过
  expect(codingUsage("zhipu", { data: { limits: [{ type: "TIME_LIMIT", unit: 5, number: 5, percentage: 10 }, { type: "TOKENS_LIMIT" }, { type: "OTHER", percentage: 5 }, { type: "TOKENS_LIMIT", percentage: 120 }, { type: "TOKENS_LIMIT", unit: 9, number: 2, percentage: 30 }] } }, now).wins).toEqual([]);
});

it("本机设置：只看有没有带密钥的来源和模型名；现行格式和老格式都认", () => {
  const cfg = parseProviderConfig(providers("https://open.bigmodel.cn/api/coding/paas/v4", KEY, ["glm-5.1", "glm-4.7"]));
  expect(cfg).toMatchObject({ keyed: true, models: ["glm-5.1", "glm-4.7"], zhipu: { baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4" } });
  expect(parseProviderConfig(providers("https://example.com/v1")).zhipu).toBeUndefined();
  expect(parseProviderConfig(providers("https://api.z.ai/api/coding/paas/v4", "")).keyed).toBe(false);
  expect(parseProviderConfig(null)).toEqual({ keyed: false, models: [] });
  const old = parseLegacyProviders([{ id: "a", apiKey: "", models: ["x"] }, { id: "b", apiKey: KEY, endpoints: { openai: "https://api.z.ai/api/coding/paas/v4" }, models: ["glm-5"] }]);
  expect(old).toMatchObject({ keyed: true, models: ["glm-5"], zhipu: { apiKey: KEY } });
  // 没有文件：没登录
  expect(readZcode(dir)).toEqual({ keyed: false, models: [] });
  expect(zcodeFacts(dir)).toMatchObject({ state: "login" });
  put(PROVIDER, providers("https://open.bigmodel.cn/api/coding/paas/v4"));
  expect(zcodeFacts(dir)).toMatchObject({ state: "ready", models: [{ id: "glm-5.1" }] });
  expect(JSON.stringify(zcodeFacts(dir))).not.toContain(KEY);
});

it("额度：读 ZCode 配置里智谱那条的密钥，按地址选国内站，只发给 open.bigmodel.cn，原样放进 Authorization", async () => {
  fakeBin();
  put(PROVIDER, providers("https://open.bigmodel.cn/api/coding/paas/v4"));
  route = (c) => c.url.startsWith("https://open.bigmodel.cn/api/monitor/usage/quota/limit") ? [200, { data: { level: "lite", limits: [{ type: "TOKENS_LIMIT", unit: 3, number: 5, percentage: 20 }] } }] : undefined;
  a = new Accounts({ dir, env, log, now: () => T0, changed() {} });
  await a.check(true);
  expect(calls).toEqual([{ url: "https://open.bigmodel.cn/api/monitor/usage/quota/limit", auth: KEY, redirect: "error" }]);
  expect(get()).toMatchObject({ state: "ready", plan: "lite", quota: { via: "cli", at: T0 }, wins: [{ name: "5h", left: 80 }] });
  expect(get().cli?.has).toBe(true);
  // 密钥不进成员数据和日志
  expect(JSON.stringify([a.members(), log.mock.calls])).not.toContain(KEY);
});

it("额度：国际站的密钥发给 api.z.ai；没有智谱的来源不发请求；接口失败照旧只是没有数", async () => {
  fakeBin();
  put(PROVIDER, providers("https://api.z.ai/api/coding/paas/v4"));
  route = () => [500, {}];
  a = new Accounts({ dir, env, log, now: () => T0, changed() {} });
  await a.check(true);
  expect(calls.map((c) => c.url)).toEqual(["https://api.z.ai/api/monitor/usage/quota/limit"]);
  expect(get()).toMatchObject({ state: "ready" });
  expect(get().wins).toBeUndefined();
  put(PROVIDER, providers("https://example.com/v1"));
  calls.length = 0;
  await a.check(true);
  expect(calls).toEqual([]);
});

it("额度：原样的密钥被拒（401）就换 Bearer 再问同一个地址一次", async () => {
  put(PROVIDER, providers("https://open.bigmodel.cn/api/coding/paas/v4", "k1"));
  route = (c) => c.auth === "Bearer k1" ? [200, { data: { limits: [{ type: "TOKENS_LIMIT", unit: 3, number: 5, percentage: 40 }] } }] : [401, {}];
  const got = await zcodeQuota({ home: dir, now: T0 });
  expect(calls.map((c) => [c.url, c.auth])).toEqual([["https://open.bigmodel.cn/api/monitor/usage/quota/limit", "k1"], ["https://open.bigmodel.cn/api/monitor/usage/quota/limit", "Bearer k1"]]);
  expect(got).toEqual({ wins: [{ name: "5h", left: 60, reset: undefined }] });
});

it("额度：用户在群游里加的智谱渠道的密钥优先；不是智谱的地址不用", async () => {
  put(PROVIDER, providers("https://open.bigmodel.cn/api/coding/paas/v4", "from-zcode-file"));
  route = () => [200, { data: { planName: "Pro", limits: [{ type: "TOKENS_LIMIT", unit: 3, number: 5, percentage: 10 }, { type: "TIME_LIMIT", unit: 5, number: 1, percentage: 99 }] } }];
  const got = await zcodeQuota({ home: dir, now: T0, channel: { apiKey: "from-channel", baseUrl: "https://api.z.ai/api/paas/v4" } });
  expect(calls).toEqual([{ url: "https://api.z.ai/api/monitor/usage/quota/limit", auth: "from-channel", redirect: "error" }]);
  expect(got).toEqual({ wins: [{ name: "5h", left: 90, reset: undefined }], plan: "Pro" });
  calls.length = 0;
  await zcodeQuota({ home: dir, now: T0, channel: { apiKey: "other", baseUrl: "https://evil.example.com/v1" } });
  expect(calls[0]).toMatchObject({ url: "https://open.bigmodel.cn/api/monitor/usage/quota/limit", auth: "from-zcode-file" });
});

it("没装命令行：状态是没装，不读配置也不发请求", async () => {
  put(PROVIDER, providers("https://open.bigmodel.cn/api/coding/paas/v4"));
  a = new Accounts({ dir, env, log, now: () => T0, changed() {} });
  await a.check(true);
  expect(get()).toMatchObject({ state: "missing", cli: { has: false }, app: { has: false } });
  expect(calls).toEqual([]);
});

it("账号登录：只看凭据文件的键名（值是加密的），算登录了；额度给官网用量页；没有令牌的键不算", () => {
  const file = join(dir, ".zcode/v2/credentials.json");
  fs.mkdirSync(join(dir, ".zcode/v2"), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ "oauth:active_provider": "enc", "oauth:zai_cn:access_token": "enc-token" }));
  expect(zcodeAccount(dir)).toBe("cn");
  expect(zcodeFacts(dir)).toMatchObject({ state: "ready", quota: { page: "https://bigmodel.cn/coding-plan/personal/usage" } });
  fs.writeFileSync(file, JSON.stringify({ "oauth:zai:access_token": "enc" }));
  expect(zcodeFacts(dir)).toMatchObject({ state: "ready", quota: { page: "https://z.ai/manage-apikey/coding-plan/personal/my-plan" } });
  fs.writeFileSync(file, JSON.stringify({ "oauth:zai_cn:access_token": "", "zcodejwttoken": "x" }));
  expect(zcodeAccount(dir)).toBeUndefined();
  expect(zcodeFacts(dir)).toMatchObject({ state: "login" });
});

it("命令行：没单独装 zcode 时认客户端自带的那份，标成随客户端更新", () => {
  const cli = join(dir, "Applications/ZCode.app/Contents/Resources/glm/zcode.cjs");
  fs.mkdirSync(join(cli, ".."), { recursive: true });
  fs.writeFileSync(cli, "#!/usr/bin/env node\n");
  fs.chmodSync(cli, 0o755);
  const e = { HOME: dir, PATH: join(dir, "nothing") };
  expect(findBin("zcode", e)).toBe(cli);
  expect(isBundled(cli)).toBe(true);
});
