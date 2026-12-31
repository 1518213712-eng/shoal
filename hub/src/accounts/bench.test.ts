// 订阅移出（hidden）、从 Mac 实用工作台导入 API（bench / importBench）、工具型厂商 Google Stitch。
// 全程用假命令、假接口、临时目录，不碰真实钥匙串或系统偏好设置。
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Exec } from "../setup/tools";
import { Accounts } from "./accounts";
import { parseBenchPlist } from "./bench";
import { harnesses } from "./subscriptions";

const T0 = Date.parse("2026-12-18T12:00:00Z");
let dir: string, env: NodeJS.ProcessEnv, a: Accounts, now = T0;
const log = vi.fn();

function fake(name: string, script: string) {
  // 假命令不能和系统中安装的真命令同名。
  const bin = join(dir, `fixture-${name}.stub`);
  fs.writeFileSync(bin, "#!/bin/sh\n" + script, { mode: 0o700 });
  env["SHARK_" + name.toUpperCase() + "_BIN"] = bin;
}
function plistOf(payload: unknown): string {
  const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>other</key><string>x</string>
  <key>apiPool.v1</key>
  <data>
    ${b64.slice(0, 24)}
    ${b64.slice(24)}
  </data>
</dict></plist>`;
}

interface Req { redirect?: RequestRedirect; url: string; method: string; headers: Headers; body: string }
let reqs: Req[];
let route: (r: Req) => [number, unknown] | undefined;

beforeEach(() => {
  dir = fs.mkdtempSync(join(os.tmpdir(), "shark-bench-test-"));
  now = T0;
  env = { HOME: dir, SHARK_HOME: dir, PATH: dir };
  for (const h of harnesses) env["SHARK_" + h.toUpperCase() + "_BIN"] = join(dir, "absent");
  vi.stubEnv("HOME", dir);
  vi.stubEnv("SHARK_HOME", dir);
  reqs = [];
  route = () => undefined;
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const req: Req = {
      redirect: init.redirect,
      url: String(input),
      method: init.method ?? "GET",
      headers: new Headers(init.headers),
      body: typeof init.body === "string" ? init.body : "",
    };
    reqs.push(req);
    const [status, body] = route(req) ?? [404, {}];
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

it("hidden：被移出的订阅不列、check/fresh 不起命令行、不进 webSites、放回来后下一轮检查恢复", async () => {
  let hidden = ["qwen"];
  const acpReady = `echo hit >> "${dir}/qwen-ran"
while IFS= read -r line; do
 case "$line" in
  *'"method":"initialize"'*) echo '{"id":1,"result":{}}' ;;
  *'"method":"session/new"'*) echo '{"id":2,"result":{"sessionId":"s","configOptions":[{"id":"model","options":[{"name":"Qwen 3","value":"q3"}]}]}}' ;;
 esac
done`;
  fake("qwen", acpReady);
  a = new Accounts({ dir, env, log, now: () => now, changed() {}, hidden: () => hidden });

  expect(a.members().some((m) => m.id === "qwen")).toBe(false);
  expect(a.webSites()).not.toContain("qwen");
  await a.check(true);
  await a.fresh(["qwen"]);
  expect(fs.existsSync(join(dir, "qwen-ran"))).toBe(false);
  await expect(a.launch("qwen")).rejects.toThrow("账号不可用");
  expect(() => a.addAgent({ name: "my-qwen", of: "qwen", model: "q3", effort: "medium", job: "work" })).toThrow("未找到该账号");

  // 放回来后重新出现在成员清单，下一轮检查恢复就绪
  hidden = [];
  expect(a.members().some((m) => m.id === "qwen")).toBe(true);
  expect(a.webSites()).toContain("qwen");
  await a.check(true);
  expect(fs.existsSync(join(dir, "qwen-ran"))).toBe(true);
  expect(a.members().find((m) => m.id === "qwen")?.state).toBe("ready");

  // 基于订阅建的自建 agent 也会随订阅一起隐藏
  const { id: agId } = a.addAgent({ name: "q-agent", of: "qwen", model: "q3", effort: "medium", job: "work" });
  expect(a.members().some((m) => m.id === agId)).toBe(true);
  hidden = ["qwen"];
  expect(a.members().some((m) => m.id === agId)).toBe(false);
});

it("Stitch：无命令行也能接入，MCP initialize 验密钥，不能起命令行，区分密钥拒绝和临时故障", async () => {
  const stitchKey = "stitch-secret-key-4242";
  a = new Accounts({ dir, env, log, now: () => now, changed() {} });
  const v = a.vendors().find((x) => x.id === "stitch");
  expect(v).toEqual({
    id: "stitch",
    name: "Google Stitch",
    base: "https://stitch.googleapis.com/mcp",
    keyUrl: "https://stitch.withgoogle.com/settings",
    harnesses: [],
    tool: true,
  });

  // 401 拒绝时不存
  route = () => [401, { error: "bad key" }];
  await expect(a.addApi({ vendor: "stitch", key: stitchKey })).rejects.toThrow("密钥验证未通过");
  expect(a.members().some((m) => m.kind === "api")).toBe(false);

  // 500 暂时连不上时不存
  route = () => [500, {}];
  await expect(a.addApi({ vendor: "stitch", key: stitchKey })).rejects.toThrow("无法连接接口");

  // 200 接入成功：注意此时本机没有任何命令行
  reqs = [];
  route = (r) => (r.url === "https://stitch.googleapis.com/mcp" && r.method === "POST" ? [200, { jsonrpc: "2.0", id: 1, result: {} }] : undefined);
  const { id } = await a.addApi({ vendor: "stitch", key: stitchKey });
  expect(reqs).toHaveLength(1);
  expect(reqs[0].headers.get("content-type")).toBe("application/json");
  expect(reqs[0].headers.get("accept")).toBe("application/json, text/event-stream");
  expect(reqs[0].headers.get("x-goog-api-key")).toBe(stitchKey);
  expect(JSON.parse(reqs[0].body)).toEqual({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "shoal", version: "0.1.0" } },
  });

  const m = a.members().find((x) => x.id === id)!;
  expect(m).toMatchObject({
    id,
    kind: "api",
    base: "stitch",
    name: "Google Stitch",
    harness: "claude",
    tool: true,
    models: [],
    state: "ready",
    quota: { via: "web", need: true, page: "https://stitch.withgoogle.com/settings" },
    note: "出图工具。放进分工表后，总控派的出图任务由它生成设计图，保存在项目的 design/stitch/",
  });
  expect(m.harnesses).toBeUndefined();
  expect(a.webSites()).toEqual(["stitch"]);
  const wins = [{ name: "month" as const, left: 64 }];
  a.web({ t: "web", site: "stitch", state: "in", at: now, reading: { wins } });
  expect(a.members().find(x => x.id === id)).toMatchObject({ wins, quota: { via: "web", at: now } });

  expect(() => a.setApi({ id, mgmt: "fake-management" })).toThrow("管理密钥验证未通过");
  // 不能换命令行、不能建自建 agent、不能 launch
  expect(() => a.setApi({ id, harness: "claude" })).toThrow("该命令行不支持所选接口");
  expect(() => a.addAgent({ name: "s-ag", of: id, model: "x", effort: "medium", job: "draw" })).toThrow("Google Stitch 是出图工具，不能直接接活");
  await expect(a.launch(id)).rejects.toThrow("Google Stitch 是出图工具，不能直接接活");

  route = () => [503, {}];
  await a.check(true, id);
  expect(a.members().find(x => x.id === id)).toMatchObject({ state: "ready", refreshError: { at: now } });
  // 明确拒绝密钥后，临时断网不能抹掉上一次确认的状态。
  route = () => [401, {}];
  await a.check(true);
  expect(a.members().find((x) => x.id === id)).toMatchObject({ state: "off", why: "密钥验证未通过，请更换后重试" });
  route = () => [503, {}];
  await a.check(true);
  expect(a.members().find((x) => x.id === id)).toMatchObject({ state: "off", why: "密钥验证未通过，请更换后重试", refreshError: { why: "无法连接接口，请检查接口地址和网络" } });
  route = () => [200, { jsonrpc: "2.0", id: 1, result: {} }];
  await a.check(true);
  expect(a.members().find((x) => x.id === id)).toMatchObject({ state: "ready", models: [] });

  expect(JSON.stringify([a.members(), log.mock.calls])).not.toContain(stitchKey);
});

it("parseBenchPlist：格式不对一律当没有", () => {
  expect(parseBenchPlist(undefined)).toEqual([]);
  expect(parseBenchPlist("<plist><dict></dict></plist>")).toEqual([]);
  expect(parseBenchPlist("<key>apiPool.v1</key><data>not-json</data>")).toEqual([]);
  expect(parseBenchPlist(plistOf({ personal: "bad" }))).toEqual([]);
});

it("Mac 实用工作台：解析 plist、过滤 opencode 和同名渠道、缓存 30 秒、串行从假钥匙串导入并严守密钥不外泄", async () => {
  fake("claude", "exit 0");
  fake("opencode", "exit 0");

  const secrets: Record<string, string> = {
    "id-anthropic": "sk-ant-bench-secret-1111",
    "id-minimax": "sk-mm-bench-secret-2222",
    "id-stitch": "sk-st-bench-secret-3333",
    "id-custom-ant": "sk-ca-bench-secret-4444",
    "id-custom-oai": "sk-co-bench-secret-5555",
    "id-badkey": "sk-bad-bench-secret-6666",
    // id-denied 模拟 security 退出码 44（用户拒绝）
  };

  let plist: string | undefined = plistOf({
    personal: [
      { id: "id-opencode", scope: "personal", brand: "opencode", name: "OpenCode", baseURL: "https://opencode.ai/v1", wire: "openai_compat", enabled: true },
      { id: "id-dup", scope: "personal", brand: "deepseek", name: "ExistingDS", baseURL: "https://api.deepseek.com", wire: "deepseek", enabled: true },
      { id: "id-anthropic", scope: "personal", brand: "anthropic", name: "Claude API", baseURL: "https://api.anthropic.com", wire: "anthropic", enabled: true },
      { id: "id-minimax", scope: "personal", brand: "minimax", name: "MiniMax CN", baseURL: "https://api.minimaxi.com/v1", wire: "openai_compat", enabled: true },
      { id: "id-stitch", scope: "personal", brand: "stitch", name: "My Stitch", baseURL: "https://stitch.googleapis.com/mcp", wire: "stitch", enabled: true },
      { id: "id-custom-ant", scope: "personal", brand: "myproxy", name: "Proxy Ant", baseURL: "https://proxy.example.com/v1", wire: "anthropic", enabled: true },
      { id: "id-custom-oai", scope: "personal", brand: "myrelay", name: "Relay OAI", baseURL: "https://relay.example.com/v1", wire: "openai_compat", enabled: true },
      { id: "id-denied", scope: "personal", brand: "xai", name: "Denied xAI", baseURL: "https://api.x.ai/v1", wire: "openai_compat", enabled: true },
      { id: "id-badkey", scope: "personal", brand: "openai", name: "Bad OpenAI", baseURL: "https://api.openai.com/v1", wire: "openai_compat", enabled: true },
    ],
  });

  const secCalls: { bin: string; args: string[]; timeout: number }[] = [];
  let inFlight = 0, maxInFlight = 0;
  const exec: Exec = async (bin, args, opts) => {
    secCalls.push({ bin, args, timeout: opts.timeout });
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
    if (bin !== "/usr/bin/security") return { ok: false, stdout: "", stderr: "" };
    const account = args[args.indexOf("-a") + 1]!;
    if (account === "id-denied") return { ok: false, stdout: "", stderr: "security: SecKeychainSearchCopyNext: User canceled (44)" };
    const val = secrets[account];
    return val ? { ok: true, stdout: val + "\n", stderr: "" } : { ok: false, stdout: "", stderr: "" };
  };

  route = (r) => {
    if (r.url === "https://api.deepseek.com/models") return [200, { data: [{ id: "deepseek-chat" }] }];
    if (r.url === "https://api.anthropic.com/v1/models?limit=1000" && r.headers.get("x-api-key") === secrets["id-anthropic"])
      return [200, { data: [{ id: "claude-sonnet-5-5" }] }];
    if (r.url === "https://api.minimaxi.com/v1/models" && r.headers.get("authorization") === "Bearer " + secrets["id-minimax"])
      return [200, { data: [{ id: "MiniMax-M2" }] }];
    if (r.url === "https://stitch.googleapis.com/mcp" && r.method === "POST" && r.headers.get("x-goog-api-key") === secrets["id-stitch"])
      return [200, { jsonrpc: "2.0", id: 1, result: {} }];
    if (r.url === "https://proxy.example.com/v1/models" && r.headers.get("x-api-key") === secrets["id-custom-ant"])
      return [200, { data: [{ id: "proxy-claude" }] }];
    if (r.url === "https://relay.example.com/v1/models" && r.headers.get("authorization") === "Bearer " + secrets["id-custom-oai"])
      return [200, { data: [{ id: "relay-gpt" }] }];
    if (r.url === "https://api.openai.com/v1/models") return [401, { error: "invalid_api_key" }];
    return [404, {}];
  };

  const benchPlist = vi.fn(() => plist);
  a = new Accounts({ dir, env, log, now: () => now, changed() {}, exec, benchPlist });

  // 先手工加一条同名渠道 ExistingDS
  await a.addApi({ vendor: "deepseek", key: "existing-key-9999", name: "ExistingDS" });

  // bench() 不列 opencode，也不列已有同名的 ExistingDS
  const list = a.bench();
  expect(list.map((x) => x.id)).toEqual(["id-anthropic", "id-minimax", "id-stitch", "id-custom-ant", "id-custom-oai", "id-denied", "id-badkey"]);
  expect(list.every((x) => Object.keys(x).sort().join(",") === "id,name")).toBe(true);
  // 30 秒内走缓存，不再读 plist
  expect(benchPlist).toHaveBeenCalledTimes(1);
  now += 10000;
  expect(a.bench()).toEqual(list);
  expect(benchPlist).toHaveBeenCalledTimes(1);
  // 满 30 秒重新读
  now += 20000;
  expect(a.bench()).toEqual(list);
  expect(benchPlist).toHaveBeenCalledTimes(2);

  // 未点导入前绝不调 security
  expect(secCalls).toEqual([]);

  // 导入（含 opencode 也会被忽略）
  const res = await a.importBench(["id-opencode", "id-anthropic", "id-minimax", "id-stitch", "id-custom-ant", "id-custom-oai", "id-denied", "id-badkey"]);
  expect(res).toEqual({ added: 5, skipped: ["Denied xAI", "Bad OpenAI"] });
  expect(maxInFlight).toBe(1); // 串行读取钥匙串
  expect(secCalls.every((c) => c.bin === "/usr/bin/security" && c.timeout === 120000 && c.args[0] === "find-generic-password" && c.args[1] === "-s" && c.args[2] === "com.calvin.macworkbench.apipool" && c.args[3] === "-a" && c.args[5] === "-w")).toBe(true);
  expect(secCalls.map((c) => c.args[4])).toEqual(["id-anthropic", "id-minimax", "id-stitch", "id-custom-ant", "id-custom-oai", "id-denied", "id-badkey"]);

  // 校验存盘后的渠道映射和协议
  const saved = JSON.parse(fs.readFileSync(join(dir, "channels.json"), "utf8")).connections as Array<{ name: string; preset: string; baseUrl: string; protocol: string; apiKey: string }>;
  expect(saved.find((c) => c.name === "Claude API")).toMatchObject({ preset: "anthropic", baseUrl: "https://api.anthropic.com/v1", protocol: "anthropic", apiKey: secrets["id-anthropic"] });
  expect(saved.find((c) => c.name === "MiniMax CN")).toMatchObject({ preset: "minimax", baseUrl: "https://api.minimaxi.com/v1", protocol: "openai", apiKey: secrets["id-minimax"] });
  expect(saved.find((c) => c.name === "My Stitch")).toMatchObject({ preset: "stitch", baseUrl: "https://stitch.googleapis.com/mcp", apiKey: secrets["id-stitch"] });
  expect(saved.find((c) => c.name === "Proxy Ant")).toMatchObject({ preset: "custom", baseUrl: "https://proxy.example.com/v1", protocol: "anthropic", apiKey: secrets["id-custom-ant"] });
  expect(saved.find((c) => c.name === "Relay OAI")).toMatchObject({ preset: "custom", baseUrl: "https://relay.example.com/v1", protocol: "openai", apiKey: secrets["id-custom-oai"] });

  // 已导入的条目马上不再出现在 bench() 中，剩下没导入的两条
  expect(a.bench().map((x) => x.name)).toEqual(["Denied xAI", "Bad OpenAI"]);

  // 任何返回值、成员列表、日志中绝不出现任何一把密钥
  const leaked = JSON.stringify([list, res, a.bench(), a.members(), log.mock.calls]);
  for (const s of Object.values(secrets)) expect(leaked).not.toContain(s);

  // 偏好设置不存在时返回空数组
  plist = undefined;
  now += 30000;
  expect(a.bench()).toEqual([]);
});

it("收件文件：工作台交过来的密钥直接用、不问钥匙串；取完删文件；别人读得了的、过期的不认", async () => {
  fake("claude", "exit 0");
  fake("opencode", "exit 0");
  const inbox = join(dir, "import"), file = join(inbox, "bench-keys.json");
  const write = (items: unknown[], at = T0, mode = 0o600) => { fs.mkdirSync(inbox, { recursive: true, mode: 0o700 }); fs.writeFileSync(file, JSON.stringify({ version: 1, exportedAt: new Date(at).toISOString(), items }), { mode }); fs.chmodSync(file, mode); };
  const items = [
    { id: "w-ant", name: "Claude", brand: "anthropic", baseURL: "https://api.anthropic.com", wire: "anthropic", key: "sk-ant-inbox-secret-1" },
    { id: "w-ds", name: "Deepseek", brand: "deepseek", baseURL: "https://api.deepseek.com", wire: "deepseek", key: "sk-ds-inbox-secret-2" },
    { id: "w-go", name: "OpenCode Go", brand: "opencode", baseURL: "https://opencode.ai", wire: "openai_compat", key: "sk-go-inbox-secret-3" },
  ];
  const secCalls: string[][] = [];
  const exec: Exec = async (_bin, args) => { secCalls.push(args); return { ok: false, stdout: "", stderr: "" }; };
  // 接口：Anthropic 的密钥对，DeepSeek 这会儿连不上
  route = (req) => req.url.includes("api.anthropic.com") ? [200, { data: [{ id: "claude-x" }] }] : req.url.includes("api.deepseek.com") ? [503, {}] : undefined;
  a = new Accounts({ dir, env, log, changed() {}, now: () => now, exec, benchPlist: () => undefined });

  // 别人读得了的文件不认
  write(items, T0, 0o644);
  expect(a.bench()).toEqual([]);
  // 过期的不认，并且删掉
  write(items, T0 - 25 * 3600000);
  now += 31000; expect(a.bench()).toEqual([]);
  expect(fs.existsSync(file)).toBe(false);

  write(items);
  now += 31000;
  expect(a.bench()).toEqual([{ id: "w-ant", name: "Claude" }, { id: "w-ds", name: "Deepseek" }]);
  const res = await a.importBench(["w-ant", "w-ds", "w-go"]);
  expect(res).toEqual({ added: 1, skipped: ["Deepseek"] });
  expect(secCalls).toEqual([]);
  // 取走的那条不在文件里了；没取成的留着，密钥还在文件里但不在任何返回值和日志里
  const left = JSON.parse(fs.readFileSync(file, "utf8")) as { items: { id: string }[] };
  expect(left.items.map((x) => x.id)).toEqual(["w-ds"]);
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  const seen = JSON.stringify([res, a.members(), a.bench(), log.mock.calls]);
  for (const secret of ["sk-ant-inbox-secret-1", "sk-ds-inbox-secret-2", "sk-go-inbox-secret-3"]) expect(seen).not.toContain(secret);
  // 接口通了再导一次：文件取空就删
  route = (req) => req.url.includes("api.deepseek.com") ? [200, { data: [{ id: "deepseek-x" }], balance_infos: [] }] : [200, { data: [{ id: "claude-x" }] }];
  now += 31000;
  expect(await a.importBench(["w-ds"])).toEqual({ added: 1, skipped: [] });
  expect(fs.existsSync(file)).toBe(false);
});

it("xAI：管理密钥单独验证，余额按负美分计算，失效或移除后恢复网页读数", async () => {
  fake("codex", "exit 0");
  a = new Accounts({ dir, env, log, now: () => now, changed() {} });
  const key = "fake-ordinary-8242", mgmt = "fake-management-8242";
  const root = "https://management-api.x.ai";
  let valid = false, teamOnly = false, denied = false, val = -1234;
  route = r => {
    if (r.url === "https://api.x.ai/v1/models") return [200, { data: [{ id: "grok" }] }];
    if (r.url === root + "/auth/management-keys/validation")
      return valid ? [200, teamOnly ? { teamId: "test" } : { scopeId: "test", teamId: "other" }] : [401, { error: mgmt }];
    if (r.url === root + "/v1/billing/teams/test/prepaid/balance")
      return denied ? [401, { error: mgmt }] : [200, { total: { val } }];
  };
  const added = await a.addApi({ vendor: "xai", key });
  const { id } = added;
  const get = () => a.members().find(x => x.id === id)!;
  const file = join(dir, "channels.json");
  const saved = () => fs.readFileSync(file, "utf8");
  const before = saved();
  await expect(a.setApi({ id, mgmt })).rejects.toThrow(/^管理密钥验证未通过，请检查后重试$/);
  expect(saved()).toBe(before);
  expect(get()).toMatchObject({ hasMgmt: false, mgmtFailure: { n: 1, text: "管理密钥验证未通过，请检查后重试" } });
  expect(JSON.stringify([a.members(), log.mock.calls])).not.toContain(mgmt);
  valid = true;
  expect(await a.setApi({ id, mgmt })).toBeUndefined();
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  expect(JSON.parse(saved()).connections[0].mgmtKey).toBe(mgmt);
  await a.check(true);
  expect(get()).toMatchObject({ hasMgmt: true });
  expect(get().money).toEqual({ left: 12.34, unit: "USD", at: now });
  expect(get().quota).toEqual({ via: "api", at: now });
  expect(a.webSites()).not.toContain("xai");
  teamOnly = true;
  val = 210;
  await a.check(true);
  expect(get().money?.left).toBe(-2.1);
  valid = false;
  const count = reqs.length;
  await a.check(true);
  expect(reqs.slice(count).some(r => r.url.endsWith("/prepaid/balance"))).toBe(false);
  expect(get().money).toBeUndefined();
  expect(get().quota?.need).toBe(true);
  valid = true;
  await a.check(true);
  expect(get().money?.left).toBe(-2.1);
  denied = true;
  await a.check(true);
  expect(get().money).toBeUndefined();
  expect(get().quota).toEqual({ via: "web", need: true, page: "https://console.x.ai" });
  expect(a.webSites()).toContain("xai");
  a.web({ t: "web", site: "xai", at: now, state: "in", reading: { money: { left: 8, unit: "USD" } } });
  expect(get().money?.left).toBe(8);
  denied = false;
  await a.check(true);
  expect(get().money?.left).toBe(-2.1);
  for (const secret of [key, mgmt]) expect(JSON.stringify([added, a.members(), log.mock.calls])).not.toContain(secret);
  expect(await a.setApi({ id, mgmt: null })).toBeUndefined();
  expect(saved()).not.toContain(mgmt);
  expect(get().money?.left).toBe(8);
  for (const r of reqs) {
    expect(r.method).toBe("GET");
    expect(r.redirect).toBe("error");
    expect(r.headers.get("authorization")).toBe("Bearer " + (r.url.startsWith(root + "/") ? mgmt : key));
    expect(r.url + r.body).not.toContain(mgmt);
  }
});

it("窗口快照不等偏好设置命令，读完再推一次，过期结果不能覆盖新清单", async () => {
  const changed = vi.fn();
  const pending: ((s: string) => void)[] = [];
  const benchPlist = () => new Promise<string>(resolve => pending.push(resolve));
  a = new Accounts({ dir, env, log, now: () => now, changed, benchPlist });
  const list = (id: string) => {
    const value = Buffer.from(JSON.stringify({ personal: [{ id, name: id, brand: "openai" }] })).toString("base64");
    return `<key>apiPool.v1</key><data>${value}</data>`;
  };
  expect(a.bench()).toEqual([]);
  now += 31000;
  expect(a.bench()).toEqual([]);
  pending[1]!(list("new"));
  await Promise.resolve();
  expect(a.bench()).toEqual([{ id: "new", name: "new" }]);
  pending[0]!(list("old"));
  await Promise.resolve();
  expect(a.bench()).toEqual([{ id: "new", name: "new" }]);
  expect(changed).toHaveBeenCalled();
});
