import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import type { Site } from "../../../shared/web";
import { Accounts } from "./accounts";
import * as subscriptions from "./subscriptions";
import type { Channel } from "./api";

let dir: string, a: Accounts;
afterEach(() => {
  a?.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fs.rmSync(dir, { recursive: true, force: true });
});

const sites = ["kimi", "qwen", "minimax", "workbuddy"] as const;
const channel: Channel = { id: "api-x", name: "fixture", preset: "xai", apiKey: "fixture-key", mgmtKey: "fixture-first",
  baseUrl: "https://example.invalid/v1", protocol: "openai", harness: "codex", models: [] };
function fixture() {
  dir = fs.mkdtempSync(join(os.tmpdir(), "quota-refresh-"));
  const env: NodeJS.ProcessEnv = { HOME: dir, SHARK_HOME: dir, PATH: dir };
  const bin = join(dir, "fixture");
  fs.writeFileSync(bin, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  for (const h of subscriptions.harnesses) env["SHARK_" + h.toUpperCase() + "_BIN"] = bin;
  fs.writeFileSync(join(dir, "channels.json"), JSON.stringify({ connections: [channel], agents: [] }));
  const fetch = vi.fn(async (url: string) => Response.json(url.endsWith("validation") ? { teamId: "team" }
    : url.endsWith("balance") ? { total: { val: -1250 } } : { data: [{ id: "test" }] }));
  vi.stubGlobal("fetch", fetch);
  const probe = vi.spyOn(subscriptions, "probe").mockImplementation(async (_, c) =>
    c.slots!.use(c.signal, async () => ({ member: { state: "ready" as const } })));
  const options = { dir, env, changed() {}, log() {}, exec: async () => ({ ok: true, stdout: "1.0.0", stderr: "" }) };
  return { options, probe, fetch };
}

test("回拨或快进后自动扫描、重试和完工去重都能继续", async () => {
  const { options, probe } = fixture();
  let now = Date.now(), requests = 0;
  a = new Accounts({ ...options, now: () => now, reread: ([site], request) => {
    requests++;
    a.web({ t: "web", request, site, state: "fail", at: now });
  } });
  for (const jump of [0, -86400000, 864000000, -864000000]) {
    now += jump;
    await a.check(false, "qwen");
    await a.check(false, "gemini");
    await a.fresh(["workbuddy"]);
  }
  expect(probe).toHaveBeenCalledTimes(12);
  expect(requests).toBe(8);
});

test("换 API 密钥和地址立即作废旧额度、错误及查询时间", async () => {
  const { options } = fixture();
  a = new Accounts(options);
  let c = channel;
  for (const change of [{ apiKey: "fixture-next" }, { baseUrl: "https://other.invalid/v1" }]) {
    await a.check(true, c.id);
    const read = () => a.members().find(m => m.id === c.id)!;
    expect(read().money?.left).toBe(12.5);
    c = { ...c, ...change };
    a["save"]([c]);
    expect(read().money).toBeUndefined();
    expect(read().quota?.at).toBeUndefined();
    expect(a["asked"].has(c.id)).toBe(false);
    expect(a["retry"].has(c.id)).toBe(false);
  }
});

test("随机交错 500 步后所有位置空闲，手动重查每家都发出请求", async () => {
  vi.useFakeTimers();
  const { options, probe, fetch } = fixture();
  let seed = 1227, now = Date.now(), hidden: string[] = [], drain = false;
  const random = (n: number) => Math.floor((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 * n);
  const sent: Site[] = [];
  const generations = new Map<Site, number>();
  const generation = (site: Site) => generations.get(site) ?? 1;
  a = new Accounts({ ...options, hidden: () => hidden, now: () => now, reread: ([site], request) => {
    sent.push(site);
    const version = generation(site);
    const reply = () => a.web({ t: "web", site, generation: version, request, state: "in", at: now,
      reading: { wins: [{ name: "5h", left: 43 }] } });
    if (drain) reply();
    else setTimeout(reply, random(150000));
  } });
  const jobs: Promise<unknown>[] = [];
  const ids = [...sites, channel.id];
  let extra = false;
  for (let i = 0; i < 500; i++) {
    const id = ids[random(ids.length)], site = sites[random(sites.length)];
    switch (random(10)) {
      case 0: jobs.push(a.check(true, id)); break;
      case 1: jobs.push(a.check(false, id)); break;
      case 2: jobs.push(a.fresh([id], true).catch(() => {})); break;
      case 3: await vi.advanceTimersByTimeAsync(91000); break;
      case 4: await a.setApi({ id: channel.id, mgmt: "fixture-" + i }); break;
      case 5:
        if (extra) a.dropApi("api-extra");
        else {
          a["save"]([{ ...channel, mgmtKey: "fixture-" + i }, { ...channel, id: "api-extra" }]);
          jobs.push(a.check(true, "api-extra"));
        }
        extra = !extra;
        break;
      case 6: hidden = hidden.length ? [] : [site]; break;
      case 7:
        generations.set(site, generation(site) + 1);
        a.web({ t: "web", site, generation: generation(site), state: "out", at: now });
        break;
      case 8: now += random(2) ? 86400000 : -86400000; break;
      case 9: jobs.push(a.fresh([id])); break;
    }
    now += 10000;
    await vi.advanceTimersByTimeAsync(10000);
  }
  drain = true;
  hidden = [];
  await vi.runAllTimersAsync();
  await Promise.all(jobs);
  const idle = () => {
    expect(a["running"].size + a["webJobs"].size + a["webReply"].size).toBe(0);
    expect(a["slots"]["active"]).toBe(0);
    expect(a["webSlots"]["free"]).toBe(1);
    expect(a["slots"]["waiting"].length + a["webSlots"]["waiting"].length).toBe(0);
  };
  idle();
  sent.length = 0;
  probe.mockClear();
  fetch.mockClear();
  await a.check(true);
  expect(new Set(sent)).toEqual(new Set([...sites, "zcode"]));
  expect(new Set(probe.mock.calls.map(([h]) => h))).toEqual(new Set(subscriptions.harnesses));
  expect(fetch.mock.calls.filter(([url]) => url.endsWith("balance"))).toHaveLength(extra ? 2 : 1);
  idle();
}, 60000);

test("ZCode 借用智谱渠道的读数不写订阅缓存，换密钥和删渠道时一起失效", async () => {
  const { options, fetch } = fixture();
  fetch.mockImplementation(async () => Response.json({ data: {
    limits: [{ type: "TOKENS_LIMIT", unit: 3, number: 5, percentage: 20 }],
  } }));
  a = new Accounts(options);
  const c = { ...channel, preset: "zhipu", mgmtKey: undefined, baseUrl: "https://api.z.ai/api/paas/v4" };
  a["save"]([c]);
  await a.check(true, "zcode");
  expect(a.left("zcode")).toBe(80);
  expect(JSON.parse(fs.readFileSync(join(dir, "cli-quota.json"), "utf8")).zcode).toBeUndefined();
  a["save"]([{ ...c, apiKey: "fixture-next" }]);
  expect(a.left("zcode")).toBeNull();
  await a.check(true, "zcode");
  expect(a.left("zcode")).toBe(80);
  a.dropApi(c.id);
  expect(a.left("zcode")).toBeNull();
});
