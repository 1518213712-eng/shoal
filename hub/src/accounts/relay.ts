// 本机中转：API 放进 agent 里跑的时候，那个 agent 的命令行把请求发到这里，由这里换上真密钥、再发给厂商。
//
// 为什么要中转：密钥不能到 Agent 手里（它能跑命令，环境变量、配置文件它都读得到）。Agent 只拿到一个一次性口令：
// 只在本机有用、只能问这条渠道的这个模型、活一结束就作废。
import http from "node:http";
import { randomBytes } from "node:crypto";
import type { Channel } from "./api";
import { t } from "../../../shared/i18n";
import { CallMemory } from "./memory";
import { chatToMessage, messagesToChat, MessagesStream } from "./messages";
import { chatToResponse, responsesToChat, ResponsesStream } from "./responses";

type Json = Record<string, any>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

const MAX_BODY = 48 * 1024 * 1024;
/** 一件活最多问这么多次：按量计费，跑飞了要有个头。 */
export const MAX_CALLS = 300;
export interface RelayTicket {
  /** http://127.0.0.1:<端口>，末尾没有斜杠。 */
  url: string;
  token: string;
  /** 厂商最近一次报的错，写成人话；没出过错就没有。 */
  lastError(): string | undefined;
  close(): void;
}

interface Grant {
  channel: Channel;
  model: string;
  calls: number;
  memory: CallMemory;
  error?: string;
  live: Set<AbortController>;
}

// 厂商有时会把请求头写进报错，只给出状态码对应的提示。
function upstreamError(status: number): string {
  if (status === 401 || status === 403) return t("密钥验证未通过，请更换后重试");
  if (status === 402) return t("余额不足");
  if (status === 429) return t("请求过于频繁或额度已用尽");
  return t("服务商接口错误（HTTP {status}）", { status });
}

const join = (base: string, suffix: string): string => `${base.trim().replace(/\/+$/, "")}${suffix}`;

/** 接口地址填错（常见的是少了 /v1）时，对方会用 200 回自家网站的网页。 */
class WebPage extends Error {}

const PAGE = /^<(?:!--|(?:!doctype|\?xml|html|head|body|title|meta|link|script|style)\b)/i;

/**
 * 看正文开头是不是网页，还看不出来就回 undefined。head 已去掉开头的空白。
 * 响应头不能全信：有的网页不标类型，也有中转把正常的数据标成 text/html。
 */
function isPage(head: string, html: boolean, ended: boolean): boolean | undefined {
  if (PAGE.test(head)) return true;
  if (!html) return ended || !/^(?:<[!?]?[a-z-]{0,8})?$/i.test(head) ? false : undefined;
  if (/^(?:[{[]|(?:data|event|id|retry)?:)/.test(head)) return false;
  return ended || !/^[a-z]{0,5}$/.test(head) ? true : undefined;
}

/** 边收边解码。认出网页马上抛 WebPage 并断开，不等它收完，内容也不往外带。 */
async function* readText(up: Response): AsyncGenerator<string> {
  const html = /^\s*(?:text\/html|application\/xhtml\+xml)\b/i.test(up.headers.get("content-type") ?? "");
  const decoder = new TextDecoder();
  let head: string | undefined = "";
  for await (const bytes of (up.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    let part = decoder.decode(bytes, { stream: true });
    if (head !== undefined) {
      part = (head + part).trimStart();
      const page = isPage(part, html, false);
      if (page) throw new WebPage();
      head = page === undefined ? part : undefined;
      if (page === undefined) continue;
    }
    yield part;
  }
  const rest = (head ?? "") + decoder.decode();
  if (head !== undefined && isPage(rest, html, true)) throw new WebPage();
  if (rest) yield rest;
}

/** 按行切 SSE，把 data 里的 JSON 交出去。 */
class SseReader {
  private buf = "";
  private readonly decoder = new TextDecoder();
  constructor(private readonly on: (chunk: Json) => void) {}
  push(bytes: Uint8Array): void {
    this.buf += this.decoder.decode(bytes, { stream: true });
    let i: number;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        const j = JSON.parse(data) as unknown;
        if (isObj(j)) this.on(j);
      } catch {
        // 坏的一条跳过
      }
    }
  }
}

type Dialect = "chat" | "messages" | "responses" | "gemini";

function dialectOf(pathname: string): { dialect: Dialect; action?: string } | undefined {
  if (pathname === "/openai/v1/chat/completions") return { dialect: "chat" };
  if (pathname === "/openai/v1/responses") return { dialect: "responses" };
  if (pathname === "/anthropic/v1/messages") return { dialect: "messages" };
  const gemini = /^\/v1beta\/models\/[^/:]+:(generateContent|streamGenerateContent)$/.exec(pathname);
  return gemini ? { dialect: "gemini", action: gemini[1]! } : undefined;
}

export class Relay {
  private readonly grants = new Map<string, Grant>();
  private server?: http.Server;
  private starting?: Promise<number>;
  private stopped = false;

  async open(channel: Channel, model: string): Promise<RelayTicket> {
    if (this.stopped) throw new Error(t("中转已停止"));
    const port = await this.listen();
    if (this.stopped) {
      this.stop();
      throw new Error(t("中转已停止"));
    }
    const token = randomBytes(32).toString("hex");
    const g: Grant = { channel, model, calls: 0, memory: new CallMemory(), live: new Set() };
    this.grants.set(token, g);
    return {
      url: `http://127.0.0.1:${port}`,
      token,
      lastError: () => g.error,
      close: () => {
        this.revoke(token, g);
      },
    };
  }

  private revoke(token: string, g: Grant) {
    this.grants.delete(token);
    for (const c of g.live) c.abort();
  }

  drop(id: string) {
    for (const [token, g] of this.grants) if (g.channel.id === id) this.revoke(token, g);
  }

  stop(): void {
    this.stopped = true;
    for (const g of this.grants.values()) for (const c of g.live) c.abort();
    this.grants.clear();
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = undefined;
    this.starting = undefined;
  }

  private listen(): Promise<number> {
    this.starting ??= new Promise<number>((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this.handle(req, res).catch(() => {
          if (!res.headersSent) fail(res, 502, t("中转服务异常"));
          else res.destroy();
        });
      });
      server.on("error", (err) => {
        this.starting = undefined;
        reject(err);
      });
      server.listen(0, "127.0.0.1", () => {
        this.server = server;
        resolve((server.address() as { port: number }).port);
      });
      server.unref();
    });
    return this.starting;
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // 网页永远不该到这里来
    if (req.headers.origin !== undefined) return fail(res, 403, t("不支持来自网页的请求"));
    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? one(req.headers["x-api-key"]) ?? one(req.headers["x-goog-api-key"]);
    const grant = given ? this.grants.get(given) : undefined;
    if (!grant) return fail(res, 403, t("口令无效"));
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const route = req.method === "POST" ? dialectOf(url.pathname) : undefined;
    if (!route) return fail(res, 404, t("无效地址"));

    if (++grant.calls > MAX_CALLS) {
      grant.error = t("当前任务已达 {n} 次请求上限", { n: MAX_CALLS });
      return fail(res, 400, grant.error);
    }
    const body = await readJson(req);
    if (!body) return fail(res, 400, t("请求格式非 JSON 或体积超限"));
    if (!given || !this.grants.has(given)) return fail(res, 403, t("口令无效"));
    await this.forward(grant.channel, grant, route, body, req, res);
  }

  private async forward(
    conn: Channel,
    grant: Grant,
    route: { dialect: Dialect; action?: string },
    body: Json,
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const { dialect } = route;
    const model = grant.model;
    const anthropic = conn.protocol === "anthropic";
    // 只有这几种走得通；别的组合在选 agent 的时候就已经挡掉了
    const native =
      (dialect === "chat" && !anthropic) ||
      (dialect === "messages" && anthropic) ||
      (dialect === "responses" && conn.preset === "openai") ||
      (dialect === "gemini" && conn.preset === "gemini");
    if (!native && (anthropic || dialect === "gemini")) return fail(res, 400, t("该服务商接口格式不兼容此 agent，请更换"));

    const headers: Record<string, string> = { "content-type": "application/json" };
    let url: string;
    let out: Json;
    let names: ReturnType<typeof responsesToChat> | undefined;
    const stream = dialect === "gemini" ? route.action === "streamGenerateContent" : body.stream === true;

    if (dialect === "gemini") {
      headers["x-goog-api-key"] = conn.apiKey;
      url = `${new URL(conn.baseUrl).origin}/v1beta/models/${encodeURIComponent(model.replace(/^models\//, ""))}:${route.action}${stream ? "?alt=sse" : ""}`;
      out = body;
    } else if (native && anthropic) {
      headers["x-api-key"] = conn.apiKey;
      headers["anthropic-version"] = one(req.headers["anthropic-version"]) ?? "2023-06-01";
      const beta = one(req.headers["anthropic-beta"]);
      if (beta) headers["anthropic-beta"] = beta;
      url = join(conn.baseUrl, "/messages");
      out = { ...body, model };
    } else {
      headers.authorization = `Bearer ${conn.apiKey}`;
      if (dialect === "responses" && native) {
        url = join(conn.baseUrl, "/responses");
        out = { ...body, model };
      } else {
        url = join(conn.baseUrl, "/chat/completions");
        if (dialect === "messages") out = messagesToChat(body, model);
        else if (dialect === "responses") {
          names = responsesToChat(body, model);
          out = names.chat;
        } else out = { ...body, model };
        // OpenAI 自己的新模型不认 max_tokens
        if (conn.preset === "openai" && out.max_tokens !== undefined) {
          const { max_tokens, ...rest } = out;
          out = { ...rest, max_completion_tokens: max_tokens };
        }
        out = grant.memory.restore(out);
      }
    }

    const abort = new AbortController();
    grant.live.add(abort);
    res.on("close", () => abort.abort());
    try {
      const up = await fetch(url, { method: "POST", headers, body: JSON.stringify(out), redirect: "error", signal: abort.signal });
      if (!up.ok) {
        grant.error = upstreamError(up.status);
        await up.body?.cancel();
        // 密钥不对、没钱，再问也没用：用 400 回，免得 agent 以为是它自己没登录，或者一直重试
        const status = up.status === 401 || up.status === 402 || up.status === 403 ? 400 : up.status;
        return fail(res, status, grant.error);
      }
      grant.error = undefined;

      if (stream && up.body) await this.pipe(up, res, abort, grant, dialect, native, names);
      else {
        let raw = "";
        for await (const part of readText(up)) raw += part;
        raw = raw.replaceAll(conn.apiKey, "***");
        let j: unknown;
        try {
          j = JSON.parse(raw);
        } catch {
          j = undefined;
        }
        if (!isObj(j)) return fail(res, 502, t("服务商返回格式非 JSON"));
        if (j.error) {
          grant.error = t("服务商无法处理此请求");
          return fail(res, 502, grant.error);
        }
        if (!native || dialect === "chat") grant.memory.learnReply(j);
        const reply = native ? j : dialect === "messages" ? chatToMessage(j, model) : chatToResponse(j, model, names!);
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(reply));
      }
    } catch (err) {
      if (abort.signal.aborted) {
        res.destroy();
        return;
      }
      if (err instanceof WebPage) {
        // 地址不对，再问也没用：用 400 回，免得 agent 一直重试
        grant.error = t("接口返回的是网页，不是模型数据。请检查接口地址，例如末尾是否缺少 /v1");
        return fail(res, 400, grant.error);
      }
      grant.error = t("无法连接服务商接口，或请求被重定向至其他地址");
      if (!res.headersSent) fail(res, 502, grant.error);
      else res.destroy(err instanceof Error ? err : undefined);
    } finally {
      grant.live.delete(abort);
    }
  }

  private async pipe(
    up: Response,
    res: http.ServerResponse,
    abort: AbortController,
    grant: Grant,
    dialect: Dialect,
    native: boolean,
    names: ReturnType<typeof responsesToChat> | undefined,
  ): Promise<void> {
    // 认出不是网页之后才写响应头，不然就没法再回错误状态了
    const start = () => {
      if (!res.headersSent && !res.destroyed) res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" });
    };
    const write = async (data: string | Uint8Array): Promise<void> => {
      if (!data.length || res.destroyed) return;
      start();
      if (!res.write(data))
        await new Promise<void>((resolve) => {
          const done = () => {
            res.off("drain", done);
            res.off("close", done);
            resolve();
          };
          res.on("drain", done);
          res.on("close", done);
        });
    };
    const translator = native ? undefined : dialect === "messages" ? new MessagesStream(grant.model) : new ResponsesStream(grant.model, names!);
    let pending = "";
    let bad: string | undefined;
    const reader = new SseReader((chunk) => {
      // 有的厂商 200 之后才在流里说出错了
      if (chunk.error) {
        bad = t("服务商在响应过程中出错");
        return;
      }
      grant.memory.learnChunk(chunk);
      if (translator) pending += translator.push(chunk);
    });
    try {
      // 按行过滤，密钥可能刚好跨过两个网络分块。
      let tail = "";
      const consume = async (line: string) => {
        const safe = line.replaceAll(grant.channel.apiKey, "***");
        reader.push(Buffer.from(safe));
        if (bad) return;
        if (!translator) await write(safe);
        else if (pending) {
          await write(pending);
          pending = "";
        }
      };
      for await (const part of readText(up)) {
        tail += part;
        const end = tail.lastIndexOf("\n") + 1;
        if (end) await consume(tail.slice(0, end));
        tail = tail.slice(end);
        if (bad) break;
      }
      if (!bad && tail) await consume(tail + "\n");
      if (bad) {
        grant.error = bad;
        if (!translator) await write("data: " + JSON.stringify({ error: { message: bad } }) + "\n\n");
      }
      if (translator) await write(bad ? translator.fail(bad) : translator.end());
      start();
      res.end();
    } catch (err) {
      if (err instanceof WebPage) throw err;
      if (abort.signal.aborted) {
        res.destroy();
        return;
      }
      grant.error = t("接口响应中途断开");
      if (translator) {
        await write(translator.fail(grant.error));
        res.end();
      } else res.destroy(err instanceof Error ? err : undefined);
    }
  }
}

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** 三家的错误格式都认得的写法。 */
function fail(res: http.ServerResponse, status: number, message: string): void {
  if (res.destroyed) return;
  res
    .writeHead(status, { "content-type": "application/json" })
    .end(
      JSON.stringify({
        type: "error",
        error: {
          type: status === 429 ? "rate_limit_error" : status >= 500 ? "api_error" : "invalid_request_error",
          message,
          code: status,
          status: String(status),
        },
      }),
    );
}

async function readJson(req: http.IncomingMessage): Promise<Json | undefined> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY) return undefined;
    parts.push(buf);
  }
  try {
    const j = JSON.parse(Buffer.concat(parts).toString("utf8")) as unknown;
    return isObj(j) ? j : undefined;
  } catch {
    return undefined;
  }
}
