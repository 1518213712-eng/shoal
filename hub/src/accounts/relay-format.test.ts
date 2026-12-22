// 上游用 200 回网页（接口地址少了 /v1 时常见）：中转要马上报错，不能当成一条空回复交出去。
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Channel } from "./api";
import { reason } from "../engine/text";
import { EN } from "../../../shared/en";
import { Relay, type RelayTicket } from "./relay";

const KEY = "sk-fake-upstream-key";
const PROMPT = "PROMPT-7f3a";
const HINT = "接口返回的是网页，不是模型数据。请检查接口地址，例如末尾是否缺少 /v1";
const PAGE = `<!doctype html>\n<html><head><title>SITE-91c2</title></head><body>${KEY}\ndata: {"choices":[{"delta":{"content":"SITE-91c2"}}]}\n</body></html>`;

type Answer = (res: http.ServerResponse) => void | Promise<void>;
let dir: string;
let relay: Relay;
let upstream: http.Server;
let answer: Answer;
let hits: string[];
let gone: Promise<void>;
let logs: string[];

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "relay-format-"));
  vi.stubEnv("HOME", dir);
  vi.stubEnv("SHARK_HOME", dir);
  logs = [];
  for (const m of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, m).mockImplementation((...a) => void logs.push(a.join(" ")));
  hits = [];
  relay = new Relay();
  let left!: () => void;
  gone = new Promise((r) => (left = r));
  upstream = http.createServer((req, res) => {
    hits.push(req.url!);
    res.on("close", left);
    req.resume().on("end", () => void answer(res));
  });
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
});
afterEach(async () => {
  relay.stop();
  upstream.closeAllConnections();
  await new Promise((r) => upstream.close(r));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const user = [{ role: "user", content: PROMPT }];
const routes = {
  "chat 原生": { preset: "custom", protocol: "openai", path: "/openai/v1/chat/completions", body: { messages: user } },
  "messages 原生": { preset: "custom", protocol: "anthropic", path: "/anthropic/v1/messages", body: { messages: user } },
  "responses 原生": { preset: "openai", protocol: "openai", path: "/openai/v1/responses", body: { input: PROMPT } },
  "gemini 原生": { preset: "gemini", protocol: "openai", path: "/v1beta/models/m", body: { contents: [{ parts: [{ text: PROMPT }] }] } },
  "messages 翻译": { preset: "custom", protocol: "openai", path: "/anthropic/v1/messages", body: { messages: user } },
  "responses 翻译": { preset: "custom", protocol: "openai", path: "/openai/v1/responses", body: { input: PROMPT } },
} as const;
type Route = keyof typeof routes;
const names = Object.keys(routes) as Route[];

async function ask(name: Route, stream: boolean) {
  const r = routes[name];
  const channel: Channel = {
    id: "api-test", preset: r.preset, name: "假渠道", protocol: r.protocol, apiKey: KEY, models: [],
    baseUrl: `http://127.0.0.1:${(upstream.address() as { port: number }).port}`,
  };
  const ticket: RelayTicket = await relay.open(channel, "m");
  const action = name === "gemini 原生" ? (stream ? ":streamGenerateContent" : ":generateContent") : "";
  const res = await fetch(ticket.url + r.path + action, {
    method: "POST",
    headers: { authorization: `Bearer ${ticket.token}`, "content-type": "application/json" },
    body: JSON.stringify({ ...r.body, ...(action ? {} : { stream }) }),
    signal: AbortSignal.timeout(3000),
  });
  return { status: res.status, type: res.headers.get("content-type") ?? "", text: await res.text(), ticket };
}
const send = (type: string | undefined, ...parts: (string | Buffer)[]): Answer => async (res) => {
  res.writeHead(200, type ? { "content-type": type } : {});
  for (const p of parts) {
    res.write(p);
    await new Promise((r) => setTimeout(r, 8));
  }
  res.end();
};
function refused(r: Awaited<ReturnType<typeof ask>>) {
  expect(r.status).toBe(400);
  expect(JSON.parse(r.text).error.message).toBe(HINT);
  expect(r.ticket.lastError()).toBe(HINT);
  for (const secret of [KEY, PROMPT, "SITE-91c2", "completed"]) expect(r.text + logs.join()).not.toContain(secret);
  expect(hits).toHaveLength(1);
}

for (const name of names)
  for (const stream of [true, false]) {
    const kind = `${name}，${stream ? "流式" : "非流式"}`;
    it(`${kind}：text/html 的网页报错，不重发`, async () => {
      answer = send("text/html; charset=utf-8", PAGE);
      refused(await ask(name, stream));
    });
    it(`${kind}：没标或标错类型、切得很碎的网页也认得`, async () => {
      for (const type of [undefined, stream ? "text/event-stream" : "application/json"]) {
        hits = [];
        answer = send(type, Buffer.from([0xef, 0xbb]), Buffer.from([0xbf]), "\r\n  ", "<", "!DOC", "TYPE", " html>", PAGE);
        refused(await ask(name, stream));
      }
    });
    it(`${kind}：网页只发了开头就不动了，也马上报错并断开上游`, async () => {
      answer = (res) => {
        res.writeHead(200, { "content-type": "text/plain" });
        res.write("<html><head>");
      };
      refused(await ask(name, stream));
      await gone;
    });
  }

it.each(["", "Not Found", "<div id=app></div>", "ok", "<", "<h1>404</h1>"])("标着 text/html、正文是 %j：按网页报错", async (body) => {
  for (const stream of [true, false]) {
    hits = [];
    answer = send("text/html", body);
    refused(await ask("responses 翻译", stream));
  }
});

it.each(["<?xml version='1.0'?><html/>", "<!-- x --><html></html>", "<HEAD><title>x</title>", "<body>"])("没标类型的 %j 也是网页", async (body) => {
  answer = send(undefined, body);
  refused(await ask("responses 翻译", true));
});

const chunk = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ id: "c1", choices: [{ delta, finish_reason: finish }] })}\n\n`;

it("正常的流照常转：标错成 text/html、没标类型、前面有空行或心跳都一样，正文里可以有网页代码", async () => {
  const tool = { tool_calls: [{ index: 0, id: "call_1", function: { name: "write", arguments: '{"a":"<html>"}' } }] };
  const events = chunk({ content: "<!doctype html><p>好</p>" }) + chunk(tool) + chunk({}, "tool_calls") + "data: [DONE]\n\n";
  const bytes = Buffer.from(events);
  const cut = bytes.indexOf(Buffer.from("好")) + 1; // 把一个汉字切成两半
  for (const type of ["text/event-stream", "text/html", undefined])
    for (const lead of ["", "\n\n", ": ping\n\n", "event: message\n"]) {
      answer = send(type, lead, bytes.subarray(0, 2), bytes.subarray(2, cut), bytes.subarray(cut));
      const codex = await ask("responses 翻译", true);
      expect(codex.status).toBe(200);
      expect(codex.type).toContain("text/event-stream");
      expect(codex.text).toContain("response.completed");
      expect(codex.text).toContain("<!doctype html><p>好</p>");
      expect(codex.text).toContain('"call_id":"call_1"');
      expect(codex.ticket.lastError()).toBeUndefined();
      const claude = await ask("messages 翻译", true);
      expect(claude.text).toContain('"type":"tool_use","id":"call_1"');
      expect(claude.text).toContain("message_stop");
      const chat = await ask("chat 原生", true);
      expect(chat.text.trimStart()).toBe((lead + events).trimStart());
    }
});

it("正常的整段 JSON 照常转：标错成 text/html、没标类型、前面有空行都一样", async () => {
  const reply = { id: "c1", choices: [{ message: { content: "<html>好</html>" }, finish_reason: "stop" }] };
  for (const type of ["application/json", "text/html", undefined])
    for (const name of ["chat 原生", "messages 翻译", "responses 翻译"] as const) {
      answer = send(type, "\n\n", JSON.stringify(reply));
      const r = await ask(name, false);
      expect(r.status).toBe(200);
      expect(r.text).toContain("<html>好</html>");
      expect(r.ticket.lastError()).toBeUndefined();
    }
});

it("别的错误说法不变", async () => {
  answer = send("text/plain", "hello");
  const plain = await ask("responses 翻译", false);
  expect([plain.status, JSON.parse(plain.text).error.message]).toEqual([502, "服务商返回格式非 JSON"]);

  answer = (res) => void res.writeHead(404, { "content-type": "text/html" }).end(PAGE);
  const missing = await ask("responses 翻译", true);
  expect([missing.status, JSON.parse(missing.text).error.message]).toEqual([404, "服务商接口错误（HTTP 404）"]);

  answer = send("text/event-stream", `data: {"error":{"message":"${KEY}"}}\n\n`);
  const inside = await ask("responses 翻译", true);
  expect(inside.status).toBe(200);
  expect(inside.text).toContain("response.failed");
  expect(inside.text).not.toContain(KEY);
  expect(inside.ticket.lastError()).toBe("服务商在响应过程中出错");

  answer = (res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write("\n", () => setTimeout(() => res.destroy(), 20));
  };
  const cut = await ask("responses 翻译", true);
  expect(cut.status).toBe(200);
  expect(cut.text).toContain("response.failed");
  expect(cut.ticket.lastError()).toBe("接口响应中途断开");
});

it("提示交给上层时不会被归成网络、登录或额度问题", () => {
  for (const s of [HINT, EN[HINT] ?? HINT]) {
    const r = reason("渠道", s);
    expect(r.why).toBe("error");
    expect(r.text).toContain("/v1");
  }
});
