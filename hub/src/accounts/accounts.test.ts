import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { claudeArgs, runClaude } from "../engine/claude";
import type { RunEvents } from "../engine/types";
import { Accounts, modelArg } from "./accounts";
import { grokUsage, agyModels, agyUsage, claudeModels, claudeModelsFrom, claudeUsage, codexUsage, openCodeUsage } from "./quota";
import { harnesses } from "./subscriptions";
import { parseBalance } from "./vendors";

let dir: string, env: NodeJS.ProcessEnv, a: Accounts, now: number;
const log = vi.fn();
const options = () => ({ dir, env, log, now: () => now, changed() {} });
const key = "test-key-only-8242";
const file = () => join(dir, "channels.json");
function fake(name: string, script: string) {
  // 假命令不能和系统中安装的真命令同名。
  const bin = join(dir, `fixture-${name}.stub`);
  fs.writeFileSync(bin, "#!/bin/sh\n" + script, { mode: 0o700 });
  env["SHARK_" + name.toUpperCase() + "_BIN"] = bin;
}
beforeEach(() => {
  dir = fs.mkdtempSync(join(os.tmpdir(), "shark-account-test-"));
  now = Date.parse("2026-12-17T19:00:00Z");
  env = { HOME: dir, SHARK_HOME: dir, PATH: dir, CLAUDECODE: "bad", OPENAI_API_KEY: "own" };
  for (const h of harnesses) env["SHARK_" + h.toUpperCase() + "_BIN"] = join(dir, "absent");
  vi.stubEnv("HOME", dir);
  vi.stubEnv("SHARK_HOME", dir);
  a = new Accounts(options());
});
afterEach(() => {
  a.stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

const usage =
  "Current session: 2% used · resets Dec 18 at 7am (Asia/Singapore)\nCurrent week (all models): 74% used · resets Dec 18 at 6am (Asia/Singapore)\nCurrent week (Fable): 100% used · …";
it.each([false, true])("旧版 Claude 不认识新参数仍能启动，精简模式=%s", async lean => {
  fake("claude", `case "$*" in
  --help) echo '  --tools <names>'; exit 0 ;;
  *ToolSearch*|*--exclude-dynamic-system-prompt-sections*) exit 2 ;;
esac
read -r line
echo '{"type":"result","subtype":"success"}'`);
  a.stop();
  a = new Accounts(options());
  const run = runClaude({
    launch: await a.launch("claude"), mode: "ask", lean, userMcp: true, tools: [], cwd: dir,
    system: "", name: "Claude", prompt: "test", on: { tokens() {}, pause() {} } as unknown as RunEvents,
  }, { server: "test", command: "fake", args: [], env: {}, close() {} });
  expect(await run.done).toMatchObject({ ok: true });
});

it("Claude 只加当前命令明确支持的参数，同一版本并发只问一次，原地升级后重查", async () => {
  const flag = "--exclude-dynamic-system-prompt-sections";
  const install = (help: string) => fake("claude", `[ "$1" = "--help" ] || exit 2
echo x >> "$HOME/help.count"
${help}`);
  const args = async (lean: boolean) => claudeArgs({
    launch: await a.launch("claude"), mode: "ask", lean, userMcp: true, tools: [], cwd: dir, system: "",
  }, "m.json", "pool");
  install("echo '  --tools <names>'");
  a.stop();
  a = new Accounts(options());
  const [old, slim] = await Promise.all([args(false), args(true)]);
  expect(old).not.toContain(flag);
  expect(slim.join(" ")).not.toContain("ToolSearch");
  install(`echo '  ${flag}  move dynamic context'
echo '  --tools Bash,ToolSearch'`);
  expect(await args(false)).toContain(flag);
  expect((await args(true)).join(" ")).toContain("ToolSearch");
  install(`echo '${flag} ToolSearch'; exit 1`);
  expect(await args(false)).not.toContain(flag);
  expect((await args(true)).join(" ")).not.toContain("ToolSearch");
  expect(fs.readFileSync(join(dir, "help.count"), "utf8")).toBe("x\nx\nx\n");
});

it("分开通用额度和模型额度，按厂商时区重置", async () => {
  const result = claudeUsage(usage, now);
  expect(result.wins).toEqual([
    { name: "5h", left: 98, reset: Date.parse("2026-12-17T23:00Z") },
    { name: "week", left: 26, reset: Date.parse("2026-12-17T22:00Z") },
  ]);
  fake("claude", `if [ "$1" = auth ]; then echo '{"loggedIn":true}'; else echo '${JSON.stringify({ result: usage }).replaceAll("\\", "\\\\")}'; fi`);
  a = new Accounts(options());
  await a.check();
  expect(a.left("claude")).toBe(26);
  expect(a.modelLeft("claude", "claude-fable-5-2")).toBe(0);
  expect(a.modelLeft("claude", "claude-opus-5-5")).toBe(26);
  expect(a.modelWindows("claude", "claude-fable-5-2")).toContainEqual(result.special.get("fable"));
  now += 4 * 3600000;
  expect(a.left("claude")).toBe(100);
  expect(a.members()[0].wins?.every((w) => w.guess)).toBe(true);
});
it("Claude 内置表能选到最新模型，命令行报的完整 id 并进来，别名不猜", () => {
  const ids = claudeModels.map((m) => m.id);
  expect(ids.slice(0, 4)).toEqual(["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-fable-5-2"]);
  expect(claudeModels[0]).toMatchObject({ name: "Opus 5.6", efforts: ["low", "medium", "high", "xhigh", "max"] });
  // Haiku 从 5.5 起五档都能调，更早的没有这个参数
  expect(claudeModels.find((m) => m.id === "claude-haiku-5-5")?.efforts).toEqual(["low", "medium", "high", "xhigh", "max"]);
  for (const id of ["claude-haiku-4-5", "claude-haiku-4-5-20251001"]) expect(claudeModelsFrom([{ value: id }]).find((m) => m.id === id)).not.toHaveProperty("efforts");
  expect(claudeModelsFrom([{ value: "claude-haiku-6" }, { value: "claude-haiku-5-5", supportedEffortLevels: ["low", "medium"] }]).filter((m) => /haiku/.test(m.id)).map((m) => m.efforts?.length)).toEqual([2, 5]);
  const merged = claudeModelsFrom([
    { value: "default" },
    { value: "opus" },
    { value: "sonnet[1m]" },
    { value: "claude-opus-5-6", supportedEffortLevels: ["low", "high", "bogus"] },
    { value: "claude-test-9-9" },
  ]);
  expect(merged.map((m) => m.id)).toEqual([...ids, "claude-test-9-9"]);
  expect(merged[0].efforts).toEqual(["low", "high"]);
  expect(claudeModelsFrom(undefined)).toEqual(claudeModels);
});
it("Claude 快速模式只认官方写明的几版，命令行报了的以它为准", () => {
  const quick = (list: ReturnType<typeof claudeModelsFrom>) => list.filter((m) => m.fast).map((m) => m.id);
  expect(quick(claudeModels)).toEqual(["claude-fable-5-2", "claude-opus-5-5"]);
  expect(quick(claudeModelsFrom([
    { value: "claude-opus-5-6", supportsFastMode: true },
    { value: "claude-opus-5-5", supportsFastMode: false },
    { value: "claude-test-9-9" },
  ]))).toEqual(["claude-opus-5-6", "claude-fable-5-2"]);
});
it("Claude 订阅握手取模型表，同一份命令行只问一次，问不到退回内置表", async () => {
  const hello = '{"type":"control_response","response":{"subtype":"success","request_id":"sharkpool-models","response":{"models":[{"value":"default"},{"value":"claude-test-9-9"}]}}}';
  const script = (answer: string) => `case "$*" in
 *stream-json*) echo x >> "$HOME/hello.count"; read -r line; ${answer}; sleep 5 ;;
 auth*) echo '{"loggedIn":true}' ;;
 *) echo '{"result":""}' ;;
esac`;
  fake("claude", script(`case "$line" in *initialize*) echo '${hello}' ;; esac`));
  a = new Accounts(options());
  await a.check(true);
  const ids = () => a.members().find((m) => m.id === "claude")!.models.map((m) => m.id);
  expect(ids()).toContain("claude-opus-5-6");
  expect(ids().at(-1)).toBe("claude-test-9-9");
  await a.check(true);
  expect(fs.readFileSync(join(dir, "hello.count"), "utf8").trim().split("\n")).toHaveLength(1);
  // 换了一份不回话的命令行：不卡住，退回内置表
  fs.rmSync(join(dir, "fixture-claude.stub"));
  fake("claude", script("exit 0"));
  await a.check(true);
  expect(ids()).toEqual(claudeModels.map((m) => m.id));
});
it("解析官方窗口和余额", () => {
  expect(agyUsage("Gemini Models\tFive Hour Limit Remaining\t54%\t2026-12-17T19:04:59Z")).toEqual([{ name: "5h", left: 54, reset: now + 299000 }]);
  expect(
    codexUsage({ primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 1234 }, secondary: { usedPercent: 13, windowDurationMins: 10080 } }),
  ).toEqual([
    { name: "5h", left: 75, reset: 1234000 },
    { name: "week", left: 87 },
  ]);
  expect(openCodeUsage('{"data":{"go":{"rolling":{"percent":45},"monthly":{"percent":12}}}}')).toEqual([
    { name: "5h", left: 55 },
    { name: "month", left: 88 },
  ]);
  for (const [id, data] of Object.entries({
    moonshot: { data: { available_balance: 5 } },
    deepseek: { balance_infos: [{ total_balance: "5" }] },
    siliconflow: { data: { totalBalance: "5" } },
    openrouter: { data: { total_credits: 7, total_usage: 2 } },
  }))
    expect(parseBalance(id, data)?.amount).toBe(5);
});
it("合并 agy 强度，按自建成员的选择启动，额度跟账号走", async () => {
  const raw = "gemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-neon-low\tGemini 4 Neon (Low)";
  expect(agyModels(raw)).toEqual([{ id: "gemini-4-neon", name: "Gemini 4 Neon", efforts: ["low", "high"] }]);
  fake("agy", `if [ "$1" = models ]; then echo '${raw}'; fi`);
  a = new Accounts(options());
  await a.check();
  const { id } = a.addAgent({ name: "a", of: "gemini", model: "gemini-4-neon", effort: "high", job: "job" });
  a.setAgent({ id, call: false });
  const agent = a.members().find((m) => m.id === id)!;
  expect(agent.agent?.call).toBe(false);
  expect(modelArg(agent, "gemini-4-neon", "low")).toBe("gemini-4-neon-low");
  expect((await a.launch(id)).model).toBe("gemini-4-neon-high");
  a.spent(id);
  expect(a.left("gemini")).toBe(0);
  now += 1800000;
  expect(a.left(id)).toBeNull();
  // 套餐用不了：登录是好的，查起来照样「就绪」，要记着别再派；用户点「再试一次」才重新算
  a.barred(id, "套餐现在用不了这一项");
  expect(a.members().filter((m) => m.state === "off").map((m) => [m.id, m.why])).toEqual([["gemini", "套餐现在用不了这一项"], [id, "套餐现在用不了这一项"]]);
  a.unbar();
  expect(a.members().find((m) => m.id === "gemini")!.state).toBe("ready");
  a.dropAgent(id);
  expect(a.members()).toHaveLength(10);
});
it("慢命令不阻塞别家，首次超时不标不可用", async () => {
  // 验证两个位置可并行探测。高负载或低内存时只留一个位置，Grok 的下一条命令会排在 Kimi 后面。
  vi.spyOn(os, "loadavg").mockReturnValue([0, 0, 0]);
  vi.spyOn(os, "freemem").mockReturnValue(2 ** 33);
  fake("grok", "echo 'logged in'; echo ' * grok-4.6'");
  fake("kimi", '[ "$1" = --version ] || exec /bin/sleep 90');
  a = new Accounts(options());
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const task = a.check();
    expect(a.members().find((m) => m.id === "kimi")?.refreshing).toBe(true);
    await vi.waitFor(() => expect(a.members().find((m) => m.id === "grok")?.state).toBe("ready"), { timeout: 10000 });
    vi.advanceTimersByTime(60000);
    await task;
    expect(a.members().find((m) => m.id === "kimi")).toMatchObject({ state: "checking", refreshError: { at: now } });
    fake("grok", "echo 'not logged in'");
    await a.check();
    expect(a.members().find((m) => m.id === "grok")?.state).toBe("ready");
    fs.unlinkSync(env.SHARK_KIMI_BIN!);
    await a.check(true);
    expect(a.members().find((m) => m.id === "grok")?.state).toBe("login");
  } finally {
    vi.useRealTimers();
  }
});
it("只搬选中的渠道，保留密钥，列表不暴露密钥", () => {
  expect(a.town()).toEqual([]);
  const town = join(dir, ".baigongzhen");
  fs.mkdirSync(town);
  fs.writeFileSync(
    join(town, "channels.json"),
    JSON.stringify({
      connections: ["one", "two"].map((id) => ({
        id,
        name: id,
        apiKey: key,
        baseUrl: "https://api.deepseek.com",
        preset: "deepseek",
        protocol: "openai",
        defaultModel: "v4",
      })),
    }),
  );
  expect(a.town()).toEqual([]);
  now += 30000;
  expect(a.town()).toEqual([
    { id: "one", name: "one" },
    { id: "two", name: "two" },
  ]);
  a.importTown(["two"]);
  expect(JSON.parse(fs.readFileSync(file(), "utf8")).connections[0].apiKey === key).toBe(true);
  expect(fs.statSync(file()).mode & 0o777).toBe(0o600);
  const b = new Accounts(options());
  expect(b.members()).toHaveLength(11);
  expect(b.members().at(-1)).toMatchObject({ name: "two", base: "deepseek" });
  expect(JSON.stringify(b.members()).includes(key)).toBe(false);
  b.stop();
});

// 沙箱不准绑定端口时，给同一对 HTTP 处理器接上内存流。
async function vendor(want = key, quota?: http.RequestListener) {
  const requests: string[] = [];
  let mode = "ok";
  const server = http.createServer(async (req, res) => {
    if (quota) return quota(req, res);
    const url = req.url!;
    const path = new URL(url, "http://fixture").pathname;
    const authorized = req.headers.authorization === "Bearer " + want || req.headers["x-api-key"] === want;
    if (!authorized) {
      res.writeHead(401).end();
      return;
    }
    requests.push(path);
    if (mode === "redirect") {
      res.writeHead(302, { location: "/unexpected" }).end();
      return;
    }
    if (mode === "error") {
      res.writeHead(401).end(JSON.stringify({ error: { message: key } }));
      return;
    }
    if (path.endsWith("/models")) {
      if (mode === "empty") {
        res.end(JSON.stringify({ data: [] }));
        return;
      }
      res.end(JSON.stringify({ data: [{ id: "m" }, { id: key }] }));
      return;
    }
    if (path.endsWith("/credits")) {
      res.end('{"data":{"total_credits":8,"total_usage":1}}');
      return;
    }
    if (path.endsWith("/usage")) {
      res.writeHead(404).end();
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    if (JSON.parse(body).model !== "m") {
      res.writeHead(400).end();
      return;
    }
    if (mode === "stream") {
      res.write('data: {"error":{"message":"' + key.slice(0, 5));
      res.end(key.slice(5) + '"}}\n\n');
      return;
    }
    res.end(JSON.stringify({ model: "m", choices: [], text: key }));
  });
  let port = 0;
  try {
    port = await new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
    });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EPERM") throw e;
    port = 32320;
    const servers = new Map([[port, server]]);
    vi.spyOn(http.Server.prototype, "listen").mockImplementation(function (this: http.Server, ...args: any[]) {
      const id = port + servers.size;
      servers.set(id, this);
      this.address = () => ({ address: "127.0.0.1", family: "IPv4", port: id });
      queueMicrotask(() => args.at(-1)());
      return this;
    });
    vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
      const url = new URL(input);
      return new Promise<Response>((resolve, reject) => {
        const req = Object.assign(Readable.from(init.body ? [Buffer.from(String(init.body))] : []), {
          url: url.pathname + url.search,
          headers: Object.fromEntries(new Headers(init.headers)),
          method: init.method ?? "GET",
        });
        let status = 200,
          body = "";
        const res = Object.assign(
          new Writable({
            write(chunk, _, cb) {
              body += chunk;
              cb();
            },
          }),
          {
            writeHead(n: number) {
              status = n;
              return this;
            },
          },
        );
        res.on("finish", () => (status === 302 && init.redirect === "error" ? reject(new Error()) : resolve(new Response(body, { status }))));
        servers.get(+url.port)!.emit("request", req, res);
      });
    });
  }
  return {
    url: "http://127.0.0.1:" + port,
    requests,
    set: (value: string) => {
      mode = value;
    },
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
it.each(["anthropic", "openrouter"])(
  "验钥、隔离环境、中转与撤销 %s",
  async (vendorId) => {
    const v = await vendor();
    try {
      env.OTHER_VALUE = key;
      fake("claude", "exit 0");
      fake("qwen", "exit 0");
      a = new Accounts(options());
      const input = { vendor: vendorId, url: v.url, key };
      await expect(a.addApi({ ...input, key: "wrong" })).rejects.toThrow();
      expect(fs.existsSync(file())).toBe(false);
      v.set("redirect");
      await expect(a.addApi(input)).rejects.toThrow();
      expect(fs.existsSync(file())).toBe(false);
      v.set("ok");
      const added = await a.addApi(input);
      await a.check(true);
      const launch = await a.launch(added.id);
      const anthropic = vendorId === "anthropic";
      if (!anthropic) expect(a.members().at(-1)?.money?.left).toBe(7);
      expect(launch.harness).toBe(anthropic ? "claude" : "qwen");
      const child = { ...launch.env, ...launch.flavor?.env };
      expect(child.SHARK_HOME ?? child.CLAUDECODE).toBeUndefined();
      const target = anthropic ? child.ANTHROPIC_BASE_URL + "/v1/messages" : child.OPENAI_BASE_URL + "/chat/completions";
      const token = anthropic ? child.ANTHROPIC_AUTH_TOKEN : child.OPENAI_API_KEY;
      const post = () => fetch(target, { method: "POST", headers: { authorization: "Bearer " + token }, body: '{"model":"other","stream":false}' });
      expect((await (await post()).text()).includes(key)).toBe(false);
      expect(v.requests.at(-1)).toBe(anthropic ? "/v1/messages" : "/v1/chat/completions");
      v.set("error");
      const error = await post();
      expect(error.status).toBe(400);
      expect(
        JSON.stringify([a.members(), a.vendors(), a.town(), launch, launch.lastError?.(), added, log.mock.calls, await error.text()]).includes(key),
      ).toBe(false);
      v.set("stream");
      const stream = await fetch(target, { method: "POST", headers: { authorization: "Bearer " + token }, body: '{"stream":true}' });
      expect((await stream.text()).includes(key)).toBe(false);
      v.set("redirect");
      expect((await post()).status).toBe(502);
      expect(v.requests).not.toContain("/unexpected");
      v.set("ok");
      // 分批等响应体读完，仍逐一验证第 5 到第 300 次，避免串行放大调度延迟。
      for (let i = 4; i < 300; i += 8) {
        const responses = await Promise.all(Array.from({ length: 8 }, async () => {
          const r = await post();
          await r.text();
          return r.status;
        }));
        for (const status of responses) expect(status).toBe(200);
      }
      expect((await post()).status).toBe(400);
      launch.close();
      expect((await post()).status).toBe(403);
      a.dropApi(added.id);
      expect(a.members()).toHaveLength(10);
    } finally {
      v.close();
    }
  },
  60_000,
);

it("Codex 与 ACP 只问状态和模型，保留上次查到的额度", async () => {
  const script = `while IFS= read -r line; do
 case "$line" in
  *'"method":"initialize"'*) echo '{"id":1,"result":{}}' ;;
  *'"method":"model/list"'*) echo '{"id":2,"result":{"data":[{"id":"gpt-6.3-astra","supportedReasoningEfforts":["persistent",{"reasoningEffort":"high"},{"reasoningEffort":"ultra"},"unknown"]}]}}' ;;
  *'"method":"account/rateLimits/read"'*) echo '{"id":3,"result":{"rateLimits":{"planType":"plus","primary":{"usedPercent":18,"windowDurationMins":300}}}}' ;;
  *'"method":"account/read"'*) echo '{"id":4,"result":{"account":{"type":"chatgpt"}}}' ;;
  *'"method":"session/new"'*) echo '{"id":2,"result":{"sessionId":"s","configOptions":[{"id":"model","options":[{"name":"Model A","value":"a"}]},{"id":"reasoning_effort","options":[{"value":"low"}]}]}}' ;;
 esac
done`;
  fake("codex", script);
  fake("kimi", script);
  a = new Accounts(options());
  await a.check(true);
  expect(a.members().find((m) => m.id === "codex")).toMatchObject({
    state: "ready",
    plan: "Plus",
    models: [{ name: "GPT-6.3 Astra", efforts: ["high", "ultra", "persistent"] }],
  });
  expect(a.members().find((m) => m.id === "kimi")).toMatchObject({ state: "ready", models: [{ id: "a", name: "Model A", efforts: ["low"] }] });
  expect(a.left("codex")).toBe(82);
  fake("codex", "exit 1");
  await a.check(true);
  expect(a.left("codex")).toBe(82);
});
it("只执行假登录命令，登录后重查，停止时取消登录", async () => {
  fake("grok", `if [ "$2" = "--oauth" ]; then echo ok > "$HOME/done"; elif [ -f "$HOME/done" ]; then echo 'logged in'; else echo 'not logged in'; fi`);
  a = new Accounts(options());
  await a.login("grok");
  expect(a.members().find((m) => m.id === "grok")?.state).toBe("ready");
  fake("grok", "exec /bin/sleep 60");
  const task = a.login("grok");
  a.stop();
  await expect(task).rejects.toThrow();
});
it("本机模型随手填的短密钥：不把 PATH、HOME 当成密钥删掉", async () => {
  const v = await vendor("a");
  try {
    fake("opencode", "exit 0");
    a = new Accounts(options());
    const { id } = await a.addApi({ vendor: "custom", url: v.url, key: "a" }), launch = await a.launch(id);
    expect(launch.env.PATH).toBeTruthy();
    expect(launch.env.HOME).toBeTruthy();
    launch.close();
  } finally {
    v.close();
  }
});

it("模型目录为空时允许用手填模型名接入", async () => {
  const v = await vendor();
  try {
    v.set("empty");
    fake("codex", "exit 0");
    a = new Accounts(options());
    const { id } = await a.addApi({ vendor: "custom", url: v.url, key, model: "manual-model", harness: "codex" });
    expect(JSON.parse(fs.readFileSync(file(), "utf8")).connections.find((c: { id: string }) => c.id === id).models).toEqual([{ id: "manual-model", name: "Manual Model" }]);
  } finally {
    v.close();
  }
});

it("自定义双协议网关切换命令行时同步切换协议", () => {
  fake("claude", "exit 0");
  fake("codex", "exit 0");
  fs.writeFileSync(file(), JSON.stringify({
    connections: [{
      id: "api-dual", preset: "custom", name: "Dual", baseUrl: "http://localhost:1234/v1", apiKey: key,
      protocol: "openai", harness: "codex", models: [{ id: "gpt", name: "gpt" }],
    }], agents: [],
  }));
  a = new Accounts(options());
  a.setApi({ id: "api-dual", harness: "claude" });
  expect(JSON.parse(fs.readFileSync(file(), "utf8")).connections[0]).toMatchObject({ protocol: "anthropic", harness: "claude" });
  a.setApi({ id: "api-dual", harness: "codex" });
  expect(JSON.parse(fs.readFileSync(file(), "utf8")).connections[0]).toMatchObject({ protocol: "openai", harness: "codex" });
});
it("Gemini 渠道放进 Antigravity 运行也能刷新，读不到时写真正的原因", async () => {
  const v = await vendor();
  try {
    fake("gemini", "exit 0");
    a = new Accounts(options());
    const { id } = await a.addApi({ vendor: "gemini", url: v.url, key, harness: "gemini" });
    const get = () => a.members().find((m) => m.id === id);
    await a.check(true);
    expect(get()).toMatchObject({ state: "ready", harness: "gemini", models: [{ id: "m" }] });
    v.set("error");
    await a.check(true);
    expect(get()).toMatchObject({ state: "off", why: "密钥验证未通过，请更换后重试" });
  } finally { v.close(); }
});
it("OpenCode 单独配置，删除渠道立即撤销口令", async () => {
  const v = await vendor();
  try {
    fake("opencode", "exit 0");
    a = new Accounts(options());
    const { id } = await a.addApi({ vendor: "custom", url: v.url, key });
    const launch = await a.launch(id);
    expect(launch.harness).toBe("opencode");
    const cfg = JSON.parse(launch.flavor!.env!.OPENCODE_CONFIG_CONTENT);
    expect(cfg.enabled_providers).toEqual(["pool"]);
    expect(cfg.permission.bash).toBe("ask");
    expect(JSON.stringify(launch).includes(key)).toBe(false);
    const { baseURL, apiKey } = cfg.provider.pool.options;
    a.dropApi(id);
    const r = await fetch(baseURL + "/chat/completions", { method: "POST", headers: { authorization: "Bearer " + apiKey }, body: "{}" });
    expect(r.status).toBe(403);
    launch.close();
  } finally {
    v.close();
  }
});
it("Codex 走 Responses 转 Chat Completions，不能指定其他模型或地址", async () => {
  const v = await vendor();
  try {
    fake("codex", "exit 0");
    a = new Accounts(options());
    const { id } = await a.addApi({ vendor: "custom", url: v.url, key });
    const launch = await a.launch(id);
    expect(launch.harness).toBe("codex");
    const base = JSON.parse(launch.args!.find((s) => s.includes(".base_url="))!.split("=")[1]);
    const r = await fetch(base + "/responses", {
      method: "POST",
      headers: { authorization: "Bearer " + launch.env.POOL_RELAY },
      body: '{"model":"other","input":[]}',
    });
    expect(await r.json()).toMatchObject({ model: "m", object: "response" });
    expect(v.requests.at(-1)).toBe("/v1/chat/completions");
    launch.close();
  } finally {
    v.close();
  }
});

it("按协议和本机安装选择命令行，切换后持久化，卸载后提示可用选项", async () => {
  const v = await vendor();
  try {
    const input = { vendor: "custom", url: v.url, key };
    await expect(a.addApi(input)).rejects.toThrow(/OpenCode.*Codex.*千问.*Claude/);
    fake("qwen", "exit 0");
    a = new Accounts(options());
    const first = await a.addApi(input);
    expect(a.members().at(-1)?.harness).toBe("qwen");
    fake("codex", "exit 0");
    a.stop();
    a = new Accounts(options());
    const { id } = await a.addApi(input);
    expect(a.members().at(-1)).toMatchObject({ harness: "codex", harnesses: ["opencode", "codex", "qwen", "claude"] });
    await expect(a.addApi({ ...input, harness: "opencode" })).rejects.toThrow(/安装/);
    await expect(a.addApi({ ...input, url: v.url + "/anthropic", harness: "codex" })).rejects.toThrow(/不支持/);
    expect(() => a.setApi({ id, harness: "gemini" })).toThrow(/不支持/);
    expect(() => a.setApi({ id, harness: "claude" })).toThrow(/安装/);
    a.setApi({ id: first.id, harness: "codex" });
    expect(JSON.parse(fs.readFileSync(file(), "utf8")).connections[0].harness).toBe("codex");
    fs.unlinkSync(env.SHARK_CODEX_BIN!);
    await expect(a.launch(first.id)).rejects.toThrow(/需要放进命令行/);
  } finally { v.close(); }
});

it("分别检测应用和命令行，版本只在强制刷新时重读", async () => {
  delete env.SHARK_OPENCODE_BIN;
  const root = join(dir, "Applications");
  const resources = join(root, "OpenCode.app/Contents/Resources");
  fs.mkdirSync(resources, { recursive: true });
  fs.writeFileSync(join(resources, "opencode-cli"), "#!/bin/sh\nexit 0", { mode: 0o700 });
  for (const name of ["Cursor", "Qwen Code", "MiniMax Code"]) fs.mkdirSync(join(root, name + ".app"));
  fake("grok", "echo 'logged in'");
  const exec = vi.fn(async (bin: string) => ({ ok: true, stdout: bin.endsWith("plutil") ? "4.5.6" : "v1.2.3 extra", stderr: "" }));
  a = new Accounts({ ...options(), exec });
  await a.check();
  const get = (id: string) => a.members().find(x => x.id === id);
  expect(get("grok")).toMatchObject({ cli: { has: true, version: "1.2.3" }, app: { has: true } });
  expect(get("opencode")).toMatchObject({ cli: { has: true }, app: { has: true, version: "4.5.6" } });
  expect(get("qwen")).toMatchObject({ cli: { has: false }, app: { has: true } });
  expect(get("minimax")?.app?.has).toBe(true);
  const n = exec.mock.calls.length;
  now += 200000;
  await a.check();
  expect(exec).toHaveBeenCalledTimes(n);
  await a.check(true);
  expect(exec).toHaveBeenCalledTimes(2 * n);
});

it("已登录时不再登录", async () => {
  fake("grok", 'if [ "$1" = login ]; then /usr/bin/touch "$HOME/again"; else echo "logged in"; fi');
  a = new Accounts(options());
  await a.login("grok");
  await a.check();
  expect(fs.existsSync(join(dir, "again"))).toBe(false);
});

it("停止真实进程组中的假登录，清掉网址和设备码并重查", async () => {
  fake("grok", `if [ "$1" = login ]; then
    echo "https://auth.grok.com/test" >&2
    echo "User code: TEST-1234"
    exec /bin/sleep 60
  else echo "not logged in"; fi`);
  a = new Accounts(options());
  const task = a.setup({ who: "grok", form: "cli", step: "login" });
  await vi.waitFor(() => expect(a.setups()[0]).toMatchObject({ state: "run", url: "https://auth.grok.com/test", code: "TEST-1234" }));
  a.stopTool("grok");
  await expect(task).rejects.toThrow(/停止/);
  await a.check();
  expect(a.setups()[0]).toMatchObject({ state: "fail" });
  expect(a.setups()[0]).not.toHaveProperty("url");
  expect(a.setups()[0]).not.toHaveProperty("code");
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/TEST-1234|auth.grok.com/);
});
it("Grok 按顺序认证、查额度，免费档不推测百分比，查不到不影响模型", async () => {
  const end = "2026-12-25T03:27:49.941486+00:00";
  const config = { currentPeriod: { type: "USAGE_PERIOD_TYPE_WEEKLY", end }, prepaidBalance: { val: 0 } };
  const free = { config, subscription_tier: "Free" };
  expect(grokUsage(free)).toEqual({ plan: "Free" });
  const paid = { config: { ...config, creditUsagePercent: 41, prepaidBalance: { val: 125 } }, subscription_tier: "Pro" };
  const script = (data: object) => `if [ "$2" = models ]; then echo 'logged in'; echo ' * grok-4'; exit; fi
[ "$*" = "--no-auto-update agent --no-leader stdio" ] || exit 1
while IFS= read -r line; do
 case "$line" in
  *'"method":"initialize"'*) echo '{"id":1,"result":{}}' ;;
  *'"method":"authenticate"'*'"methodId":"cached_token"'*) echo '{"id":2,"result":{}}' ;;
  *'"method":"_x.ai/billing"'*) echo '{"id":3,"result":${JSON.stringify(data)}}'; exit ;;
  *) exit 1 ;;
 esac
done`;
  fake("grok", script(paid));
  a = new Accounts(options());
  await a.check();
  const grok = () => a.members().find(m => m.id === "grok")!;
  expect(grok()).toMatchObject({ plan: "Pro", wins: [{ name: "week", left: 59, reset: Date.parse(end) }],
    money: { left: 1.25, unit: "USD" }, quota: { via: "cli", at: now } });
  expect(log).toHaveBeenCalledWith("quota grok: cli week 59 money");
  fake("grok", script(free));
  await a.check(true);
  expect(grok().wins).toBeUndefined();
  expect(grok().money).toBeUndefined();
  expect(grok().quota).toEqual({ via: "cli", at: now });
  fake("grok", 'if [ "$2" = models ]; then echo "logged in"; echo " * grok-4"; fi');
  await a.check(true);
  expect(grok()).toMatchObject({ state: "ready", models: [{ id: "grok-4" }], plan: "Free" });
});

it("官网读数整条校验、原子保存，重启后恢复，退出与过期时调度也不再使用", async () => {
  fake("kimi", "exit 1");
  const changed = vi.fn();
  a = new Accounts({ ...options(), changed });
  const kimi = () => a.members().find(m => m.id === "kimi")!;
  expect(a.webSites()).toEqual(["kimi"]);
  expect(kimi().quota).toEqual({ via: "web", need: true });
  const report = { t: "web", site: "kimi", at: now, state: "in" } as const;
  const win = { name: "5h", left: 36, reset: now + 3600000 } as const;
  const path = join(dir, "web-quota.json");
  for (const reading of [
    { wins: [win, null] }, { wins: Array(7).fill(win) }, { wins: [{ ...win, name: "other" }] },
    { wins: [{ ...win, reset: 12345 }] }, { wins: [{ ...win, left: 101 }] }, { wins: [{ ...win, left: NaN }] },
    { money: { left: Infinity, unit: "USD" } }, { money: { left: 1, unit: "US$" } }, { wins: [win], plan: "a".repeat(41) },
  ]) a.web({ ...report, reading: reading as any });
  expect(changed).not.toHaveBeenCalled();
  const reading = { plan: "Plus", wins: [win], money: { left: 2, unit: "USD", extra: key } };
  a.web({ ...report, reading });
  expect(changed).toHaveBeenCalledTimes(1);
  expect(fs.statSync(path).mode & 0o777).toBe(0o600);
  expect(fs.readFileSync(path, "utf8")).not.toContain(key);
  a.stop();
  a = new Accounts(options());
  await a.check();
  expect(kimi()).toMatchObject({ plan: "Plus", quota: { via: "web", at: now }, money: { left: 2 } });
  a.web({ ...report, state: "fail" });
  expect(log).toHaveBeenLastCalledWith("quota web kimi: fail");
  expect(a.left("kimi")).toBe(36);
  now += 86400001;
  expect(a.left("kimi")).toBeNull();
  expect(kimi().quota?.need).toBe(true);
  expect(kimi().money).toBeUndefined();
  a.web({ ...report, at: now, reading });
  a.web({ ...report, at: now, state: "out" });
  expect(kimi().quota?.need).toBe(true);
  expect(kimi().plan).toBeUndefined();
  expect(JSON.parse(fs.readFileSync(path, "utf8"))).toEqual([]);
});

it("智谱鉴权回退、域名隔离、编程套餐窗口、网页余额与官网入口", async () => {
  const calls: string[] = [];
  let fail = false, plainKey = false;
  const v = await vendor(key, (req, res) => {
    const path = req.url!;
    const send = (data: unknown) => res.end(JSON.stringify(data));
    if (path.endsWith("/models")) return send({ data: [{ id: "m" }, { id: key }] });
    if (fail) return res.writeHead(503).end(key);
    if (req.headers.authorization !== "Bearer " + key) return res.writeHead(401).end();
    if (path.endsWith("/query-customer-account-report")) return send({ data: { availableBalance: "0", balance: 8 } });
    if (path.endsWith("/quota/limit")) return send({ data: { planName: path.startsWith("/api.z.ai/") ? key : "Max", limits: [
      { type: "OTHER", percentage: 100 }, { type: "TOKENS_LIMIT", unit: 3, number: 5, percentage: 41, nextResetTime: now + 60000 },
      { type: "TOKENS_LIMIT", unit: "day", number: 7, percentage: 74 }, { type: "TOKENS_LIMIT", unit: "MONTH", number: 1, percentage: 20 },
    ] } });
    if (path.endsWith("/usages")) return send({ usage: { limit: "200", used: "20" }, user: { membership: { level: "Plus" } },
      limits: [300, 1440, 10080].map(duration => ({ window: { duration: String(duration), timeUnit: "minutes" },
        detail: { limit: "10", remaining: "4", resetTime: String(now + 60000) } })) });
    if (plainKey && path.startsWith("/api.minimax.cn/")) return res.writeHead(401).end();
    if (path.startsWith("/api.minimax.cn/")) return send({ model_remains: [
      { current_interval_total_count: 100, current_interval_usage_count: 75 },
      { current_interval_total_count: "50", current_interval_usage_count: "15", remains_time: (now + 60000) / 1000,
        current_week_total_count: 10, current_week_usage_count: 8, week_remains_time: 3600000 },
    ] });
    res.writeHead(404).end();
  });
  const local = fetch;
  vi.stubGlobal("fetch", (input: string, init: RequestInit) => {
    const u = new URL(input);
    const auth = new Headers(init.headers).get("authorization");
    calls.push([u.hostname + u.pathname, auth === key ? "raw" : auth === "Bearer " + key ? "bearer" : "other", init.redirect].join(" "));
    return local(v.url + "/" + u.hostname + u.pathname, init);
  });
  try {
    fake("opencode", "exit 1");
    a = new Accounts(options());
    const add = async (vendor: string, url?: string) => {
      const { id } = await a.addApi({ vendor, url, key });
      return () => a.members().find(m => m.id === id)!;
    };
    const z = await add("zhipu"), overseas = await add("custom", "https://api.z.ai/api/coding/paas/v4");
    const kimi = await add("custom", "https://api.kimi.com/coding/v1"), mini = await add("minimax");
    const other = await add("custom", "https://bigmodel.cn.example.org/v1");
    const plain = await add("minimax", "https://api.minimax.io/v1");
    const openai = await add("openai");
    await add("anthropic");
    await add("gemini");
    const links = await Promise.all(["xai", "qwen", "doubao"].map(id => add(id)));
    calls.length = 0;
    await a.check();
    expect(calls.filter(x => !x.includes("/models ")).sort()).toEqual([
      "bigmodel.cn/api/biz/account/query-customer-account-report bearer error",
      ...["open.bigmodel.cn", "api.z.ai"].flatMap(host => ["raw", "bearer"].map(auth => host + "/api/monitor/usage/quota/limit " + auth + " error")),
      "api.kimi.com/coding/v1/usages bearer error",
      // 自己填地址的：按顺序试，密钥只发给它自己的域名
      ...["usage", "dashboard/billing/subscription", "user/balance", "credits", "user/info", "users/me/balance"].map(p => "bigmodel.cn.example.org/v1/" + p + " bearer error"),
      // 套餐密钥先问 token_plan；cn 那把读到了就不再问老接口，io 那把读不到才退回 coding_plan
      ...["cn", "io"].map(tld => "api.minimax." + tld + "/v1/token_plan/remains bearer error"),
      "api.minimax.io/v1/api/openplatform/coding_plan/remains bearer error",
    ].sort());
    expect(z()).toMatchObject({ plan: "Max", quota: { via: "api", at: now }, money: { left: 0, unit: "CNY" },
      wins: [{ name: "5h", left: 59, reset: now + 60000 }, { name: "week", left: 26 }, { name: "month", left: 80 }] });
    expect(overseas().money).toBeUndefined();
    expect(overseas().wins).toEqual(z().wins);
    expect(kimi()).toMatchObject({ plan: "Plus", wins: [{ name: "5h", left: 40, reset: now + 60000 }, { name: "day", left: 40 },
      { name: "week", left: 40 }, { name: "month", left: 90 }] });
    // remains_time 给的是秒级时间戳时照时刻算；week_remains_time 这种小数是「还有多少毫秒」
    expect(mini().wins).toEqual([{ name: "5h", left: 30, reset: now + 60000 }, { name: "week", left: 80, reset: now + 3600000 }]);
    expect(other().quota).toEqual({ none: true });
    expect([...links, plain].map(get => get().quota)).toEqual([...links, plain].map(get => ({ via: "web", need: true, page: get().quota?.page })));
    expect([...links, plain].map(get => get().quota?.page)).toEqual(["https://console.x.ai", "https://billing-cost.console.aliyun.com/home",
      "https://console.volcengine.com/finance/account-overview/", "https://platform.minimax.io/user-center/payment/balance"]);
    expect(a.webSites()).toEqual(["anthropic", "openai", "google", "xai", "aliyun", "volc", "minimaxpay"]);
    expect(openai().quota?.need).toBe(true);
    a.web({ t: "web", site: "openai", state: "in", at: now, reading: { money: { left: 3, unit: "USD" } } });
    expect(openai()).toMatchObject({ quota: { via: "web", at: now }, money: { left: 3 } });
    fail = true;
    const before = z();
    now += 1000;
    await a.check(true);
    expect(z()).toMatchObject({ quota: before.quota, wins: before.wins, money: before.money, plan: "Max" });
    expect(mini().wins?.[0].left).toBe(30);
    fail = false;
    plainKey = true;
    await a.check(true);
    expect(mini().wins).toBeUndefined();
    expect(mini().quota).toEqual(plain().quota);
    expect(JSON.stringify([a.members(), log.mock.calls])).not.toContain(key);
  } finally { v.close(); }
});

import { parseDeepSeekBalance } from "./vendors";
it("DeepSeek 余额：人民币和美元两条时先认人民币，其次认不是 0 的", () => {
  expect(parseDeepSeekBalance({ balance_infos: [{ currency: "USD", total_balance: "0.00" }, { currency: "CNY", total_balance: "8.86" }] })).toEqual({ amount: 8.86, currency: "CNY" });
  expect(parseDeepSeekBalance({ balance_infos: [{ currency: "USD", total_balance: "0.00" }, { currency: "EUR", total_balance: "3" }] })).toEqual({ amount: 3, currency: "EUR" });
  expect(parseDeepSeekBalance({ balance_infos: [{ currency: "USD", total_balance: "0" }] })).toEqual({ amount: 0, currency: "USD" });
  expect(parseDeepSeekBalance({ balance_infos: [] })).toBeUndefined();
});

const gemini = () => a.members().find(m => m.id === "gemini")!;
const agy = (left = 67) => `case "$1" in
  models) echo 'gemini-4-neon-high	Gemini 4 Neon (High)' ;;
  usage) echo 'Gemini Models	Five Hour Limit Remaining	${left}%	2026-12-18T00:00:00Z' ;;
  --version) echo 1.2.3 ;;
esac`;

it("手动单家刷新排在当前检查后，多次点击合并，其他家不动", async () => {
  fake("agy", `echo "$1" >> "$HOME/ran"; ${agy()}`);
  fake("grok", 'echo hit >> "$HOME/other"');
  a = new Accounts(options());
  const first = a.check(true, "gemini");
  const again = a.check(true, "gemini");
  const third = a.check(true, "gemini");
  expect(gemini()).toMatchObject({ refreshing: true, queued: true });
  await Promise.all([first, again, third]);
  expect(gemini().refreshing).toBeFalsy();
  expect(fs.readFileSync(join(dir, "ran"), "utf8").trim().split("\n").filter(s => s === "usage")).toHaveLength(2);
  expect(fs.existsSync(join(dir, "other"))).toBe(false);
});

it("超时、断网保留旧读数和时间，退避后连续三次探测失败才暂停，明确未登录才报登录", async () => {
  fake("agy", agy());
  a = new Accounts(options());
  await a.check();
  const at = now;
  expect(a.left("gemini")).toBe(67);
  now += 1000;
  fake("agy", 'if [ "$1" = models ]; then echo $$ > "$HOME/pid"; exec /bin/sleep 90; fi');
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const check = a.check(true, "gemini");
    await vi.waitFor(() => expect(fs.existsSync(join(dir, "pid"))).toBe(true), { timeout: 5000 });
    vi.advanceTimersByTime(60000);
    await check;
    expect(gemini()).toMatchObject({ state: "ready", quota: { at }, refreshError: { at: now, why: expect.stringContaining("超时") } });
    expect(a.left("gemini")).toBe(67);
    const pid = Number(fs.readFileSync(join(dir, "pid"), "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
  } finally { vi.useRealTimers(); }
  fake("agy", 'echo "network error" >&2; exit 1');
  now += 59999;
  await a.check();
  expect(gemini().refreshError?.why).toContain("超时");
  now++;
  await a.check();
  expect(gemini()).toMatchObject({ state: "ready", quota: { at }, refreshError: { at: now } });
  now += 119999;
  await a.check();
  expect(gemini().state).toBe("ready");
  now++;
  await a.check();
  expect(gemini().state).toBe("off");
  fake("agy", "echo 'not logged in'");
  await a.check(true, "gemini");
  expect(gemini().state).toBe("login");
  fake("agy", agy());
  await a.check(true, "gemini");
  expect(gemini().state).toBe("ready");
  expect(gemini().refreshError).toBeUndefined();
});

it("手动清过期，实测有余量才清耗尽，到点核验失败不能用猜测值续跑", async () => {
  fake("agy", agy());
  a = new Accounts(options());
  await a.check();
  a.expired("gemini");
  a.spent("gemini");
  expect(gemini().state).toBe("login");
  fake("agy", "exit 1");
  await a.check(true, "gemini");
  expect(gemini().state).toBe("ready");
  expect(a.left("gemini")).toBe(0);
  fake("agy", agy(76));
  await a.check(true, "gemini");
  expect(a.left("gemini")).toBe(76);
  a.expired("gemini");
  await a.fresh(["gemini"], true);
  expect(gemini().state).toBe("ready");
  now += 6 * 3600000;
  fake("agy", "exit 1");
  await expect(a.fresh(["gemini"], true)).rejects.toThrow();
  expect(gemini().wins?.[0].guess).toBe(true);
});

it("命令行读数只落白名单字段，重启立即显示，过点才估算", async () => {
  fake("claude", `if [ "$1" = auth ]; then echo '{"loggedIn":true,"subscriptionType":"private-plan"}'; else echo '${JSON.stringify({ result: usage + "\\nCurrent week (private-name): 61% used" }).replaceAll("\\", "\\\\")}'; fi`);
  a = new Accounts(options());
  await a.check();
  a.stop();
  const file = join(dir, "cli-quota.json");
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  const raw = fs.readFileSync(file, "utf8");
  expect(raw).not.toMatch(/private|loggedIn|plan|models|token/);
  const rows = JSON.parse(raw);
  rows.claude.wins[0].token = "private";
  rows.claude.special["private-name"] = { name: "week", left: 1 };
  rows.gemini = { via: "cli", at: now, wins: [{ name: "week", left: 101 }] };
  fs.writeFileSync(file, JSON.stringify(rows));
  a = new Accounts(options());
  expect(a.members()[0].quota?.at).toBe(now);
  expect(a.left("claude")).toBe(26);
  expect(a.modelLeft("claude", "fable")).toBe(0);
  expect(a.modelLeft("claude", "private-name")).toBe(26);
  expect(JSON.stringify(a.members())).not.toContain("private");
  expect(a.left("gemini")).toBeNull();
  now += 4 * 3600000;
  expect(a.members()[0].wins?.every(w => w.guess)).toBe(true);
});

it("空闲一小时内每分钟唤醒，Antigravity 只起 4 次 usage、一次 models 和一次版本", async () => {
  fake("agy", `echo "$1" >> "$HOME/ran"; ${agy()}`);
  a = new Accounts(options());
  for (let i = 0; i < 60; i++, now += 60000) await a.check();
  const ran = () => fs.readFileSync(join(dir, "ran"), "utf8").trim().split("\n");
  expect(ran()).toEqual(["models", "usage", "--version", "usage", "usage", "usage"]);
  await a.check();
  expect(ran().slice(-3)).toEqual(["models", "usage", "--version"]);
});

it("所有成员及版本检测共用两个进程位置，排队时间不占命令期限", async () => {
  for (const name of ["kimi", "qwen", "minimax", "workbuddy"]) fake(name, `
    if [ "$1" = --version ]; then exit; fi
    echo start >> "$HOME/ran"; exec /bin/sleep 90`);
  // 位置数跟着系统负载和空闲内存变，这里固定成不忙，免得跑测试的机器一忙就只剩一个。
  const load = vi.spyOn(os, "loadavg").mockReturnValue([0, 0, 0]);
  const free = vi.spyOn(os, "freemem").mockReturnValue(2 ** 33);
  a = new Accounts(options());
  const count = () => fs.existsSync(join(dir, "ran")) ? fs.readFileSync(join(dir, "ran"), "utf8").trim().split("\n").length : 0;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const task = a.check();
    await vi.waitFor(() => expect(count()).toBe(2), { timeout: 5000 });
    vi.advanceTimersByTime(60000);
    await vi.waitFor(() => expect(count()).toBe(4), { timeout: 5000 });
    expect(a.members().find(m => m.id === "workbuddy")?.refreshError).toBeUndefined();
    vi.advanceTimersByTime(60000);
    await task;
    expect(a.members().filter(m => m.refreshError?.why.includes("超时"))).toHaveLength(4);
  } finally {
    vi.useRealTimers();
    load.mockRestore();
    free.mockRestore();
  }
});
