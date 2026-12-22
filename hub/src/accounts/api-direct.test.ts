import { createHmac } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { setLang } from "../../../product/i18n";
import { discover, migrateLegacyChannel, normalizeApiUrl, type Channel } from "./api";

afterEach(() => { vi.unstubAllGlobals(); setLang("zh"); });

it("规范化 HTTP/HTTPS 接口地址并补齐 v1", () => {
  expect(normalizeApiUrl("http://203.0.113.10:8888")).toBe("http://203.0.113.10:8888/v1");
  expect(normalizeApiUrl("http://203.0.113.10:8888/v1/")).toBe("http://203.0.113.10:8888/v1");
  expect(normalizeApiUrl("https://api.example.test/v1///")).toBe("https://api.example.test/v1");
  for (const value of ["http://169.254.169.254:80", "http://168.63.129.16:80", "http://metadata.google.internal", "http://instance-data.ec2.internal", "http://203.0.113.10:8888?x=1", "http://u:p@203.0.113.10:8888"]) {
    expect(() => normalizeApiUrl(value)).toThrow();
  }
});

it("本机和局域网里的中转也能填", () => {
  expect(normalizeApiUrl("http://localhost:3000")).toBe("http://localhost:3000/v1");
  expect(normalizeApiUrl("http://192.168.1.20:8080/v1")).toBe("http://192.168.1.20:8080/v1");
});

it("启动时迁移有效的旧内置转发记录", () => {
  const base: Channel = { id: "api-old", preset: "custom", name: "old", baseUrl: "http://127.0.0.1:9000/v1", apiKey: "fixture-key", protocol: "openai", models: [] };
  const target = "http://203.0.113.10:8888/v1";
  const seal = createHmac("sha256", base.apiKey).update(JSON.stringify([base.id, base.baseUrl, target])).digest("hex");
  const migrated = migrateLegacyChannel({ ...base, forward: { target, seal } } as Channel & { forward: { target: string; seal: string } });
  expect(migrated.baseUrl).toBe(target);
  expect(migrated).not.toHaveProperty("forward");
  expect(migrateLegacyChannel({ ...base, forward: { target, seal: "bad" } } as Channel & { forward: { target: string; seal: string } })).toHaveProperty("forward");
});

const google: Channel = { id: "api-g", preset: "gemini", name: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", apiKey: "fixture-key", protocol: "openai", harness: "gemini", models: [] };
const find = (c: Channel) => discover(c, {}, AbortSignal.timeout(5000));

it("Gemini 渠道选了 Antigravity 也认，自定义渠道仍不能选它", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ data: [{ id: "models/gemini-3-pro" }] }));
  await expect(find(google)).resolves.toMatchObject({ protocol: "openai", harness: "gemini", models: [{ id: "gemini-3-pro" }] });
  await expect(find({ ...google, preset: "custom" })).rejects.toThrow("该命令行不支持所选接口");
});

it("Google 密钥不对回的是 400，另一种协议试出来的 404 不能盖掉它", async () => {
  // 前两段正文是官方接口的真实回复
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => new Headers(init.headers).has("authorization")
    ? Response.json({ error: { code: 400, message: "Please pass a valid API key", status: "INVALID_ARGUMENT" } }, { status: 400 })
    : Response.json({ error: { code: 404, message: "Requested entity was not found.", status: "NOT_FOUND" } }, { status: 404 }));
  await expect(find(google)).rejects.toThrow("密钥验证未通过，请更换后重试");
  // 别的 400 不能说成密钥不对
  vi.stubGlobal("fetch", async () => Response.json({ error: { code: 400, message: "User location is not supported" } }, { status: 400 }));
  await expect(find(google)).rejects.toThrow("无法连接接口，请检查接口地址和网络");
});

it("本机的中转没开时说清是哪个端口，别处连不上仍是原来的说法", async () => {
  vi.stubGlobal("fetch", async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }); });
  const local: Channel = { ...google, preset: "custom", harness: "codex", baseUrl: "http://127.0.0.1:18888" };
  await expect(find(local)).rejects.toThrow("127.0.0.1:18888 上没有程序在运行，请打开后重试");
  await expect(find({ ...local, baseUrl: "http://192.168.1.20:8080/v1" })).rejects.toThrow("无法连接接口，请检查接口地址和网络");
  setLang("en");
  await expect(find(local)).rejects.toThrow("Nothing is running at 127.0.0.1:18888");
});
