import { t } from "../../../shared/i18n";
// Claude Code 讲的 Anthropic Messages ↔ 各家 API 讲的 chat/completions。只管转换，不碰网络和密钥。
import { arr, obj, str, text, copy, stringify, parse, usage, sse, newId, ChatChunks, type Json } from "./json";

function parts(value: unknown): Json[] {
  if (typeof value === "string") return value ? [{ type: "text", text: value }] : [];
  return arr(value).flatMap<Json>((raw) => {
    const b = obj(raw),
      source = obj(b.source);
    if (b.type === "thinking" || b.type === "redacted_thinking" || b.type === "tool_use" || b.type === "tool_result") return [];
    if (b.type === "text") return [{ type: "text", text: str(b.text) }];
    if (b.type === "image") {
      const url = source.type === "base64" ? `data:${str(source.media_type)};base64,${str(source.data)}` : str(source.url);
      return url ? [{ type: "image_url", image_url: { url } }] : [];
    }
    return [{ type: "text", text: t("[不支持的内容：{type}]", { type: str(b.type) || t("未知") }) }];
  });
}
function content(p: Json[]): string | Json[] {
  return p.every((b) => b.type === "text") ? p.map((b) => b.text).join("") : p;
}
export function messagesToChat(raw: Json, model: string): Json {
  const body = obj(raw),
    messages: Json[] = [];
  if (body.system !== undefined) messages.push({ role: "system", content: text(body.system) });
  for (const rawMessage of arr(body.messages)) {
    const m = obj(rawMessage),
      blocks = arr(m.content),
      p = parts(m.content);
    if (m.role === "assistant") {
      const calls = blocks
        .filter((b) => obj(b).type === "tool_use")
        .map((b) => ({ id: str(b.id), type: "function", function: { name: str(b.name), arguments: stringify(obj(b.input)) } }));
      messages.push({ role: "assistant", content: content(p) || null, ...(calls.length ? { tool_calls: calls } : {}) });
    } else if (m.role === "user") {
      const images: Json[] = [];
      for (const b of blocks.filter((b) => obj(b).type === "tool_result")) {
        messages.push({ role: "tool", tool_call_id: str(b.tool_use_id), content: (b.is_error ? t("[错误] ") : "") + text(b.content) });
        images.push(...parts(arr(b.content).filter((i) => obj(i).type === "image")));
      }
      if (p.length || images.length) messages.push({ role: "user", content: content([...p, ...images]) });
    } else if (m.role === "system") messages.push({ role: "system", content: text(m.content) });
  }
  const chat: Json = { model, messages };
  copy(body, chat, ["max_tokens", "temperature", "top_p", "stream"]);
  if (body.stop_sequences !== undefined) chat.stop = body.stop_sequences;
  if (body.stream === true) chat.stream_options = { include_usage: true };
  const tools = arr(body.tools)
    .filter((t) => obj(t).input_schema && typeof t.name === "string")
    .map((t) => ({ type: "function", function: { name: t.name, description: str(t.description), parameters: t.input_schema } }));
  if (tools.length) {
    chat.tools = tools;
    const c = obj(body.tool_choice);
    if (c.type === "tool") chat.tool_choice = { type: "function", function: { name: str(c.name) } };
    else if (["auto", "any", "none"].includes(c.type)) chat.tool_choice = c.type === "any" ? "required" : c.type;
  }
  return chat;
}
function stop(reason: string, tools: boolean): string {
  if (reason === "length") return "max_tokens";
  if (tools || reason === "tool_calls" || reason === "function_call") return "tool_use";
  return reason === "content_filter" ? "refusal" : "end_turn";
}
function messageUsage(raw: Json): Json {
  const u = usage(raw),
    cached = u.input_tokens_details.cached_tokens;
  return { input_tokens: Math.max(0, u.input_tokens - cached), output_tokens: u.output_tokens, cache_read_input_tokens: cached };
}
export function chatToMessage(raw: Json, model: string): Json {
  const reply = obj(raw),
    choice = obj(arr(reply.choices)[0]),
    m = obj(choice.message),
    blocks: Json[] = [];
  if (str(m.content)) blocks.push({ type: "text", text: m.content });
  for (const t of arr(m.tool_calls)) {
    const f = obj(obj(t).function);
    blocks.push({ type: "tool_use", id: str(obj(t).id) || newId("toolu"), name: str(f.name), input: parse(f.arguments) });
  }
  return {
    id: str(reply.id) || newId("msg"),
    type: "message",
    role: "assistant",
    model,
    content: blocks,
    stop_reason: stop(
      str(choice.finish_reason),
      blocks.some((b) => b.type === "tool_use"),
    ),
    stop_sequence: null,
    usage: messageUsage(obj(reply.usage)),
  };
}
export class MessagesStream {
  private chunks = new ChatChunks();
  private started = false;
  private ended = false;
  private index = 0;
  private textOpen = false;
  constructor(private model: string) {}
  private start(): string {
    if (this.started) return "";
    this.started = true;
    return sse("message_start", {
      type: "message_start",
      message: {
        id: this.chunks.id || newId("msg"),
        type: "message",
        role: "assistant",
        model: this.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: messageUsage(this.chunks.usage),
      },
    });
  }
  private closeText(): string {
    if (!this.textOpen) return "";
    this.textOpen = false;
    return sse("content_block_stop", { type: "content_block_stop", index: this.index++ });
  }
  push(chunk: Json): string {
    if (this.ended) return "";
    const d = this.chunks.take(chunk);
    let out = this.start();
    if (str(d.reasoning_content) || str(d.reasoning)) out += sse("ping", { type: "ping" });
    if (str(d.content)) {
      if (!this.textOpen) {
        this.textOpen = true;
        out += sse("content_block_start", { type: "content_block_start", index: this.index, content_block: { type: "text", text: "" } });
      }
      out += sse("content_block_delta", { type: "content_block_delta", index: this.index, delta: { type: "text_delta", text: d.content } });
    }
    arr(d.tool_calls).forEach((t, i) => this.chunks.add(t, i));
    // 参数攒到最后才发，写大文件要攒很久；不时吭一声，免得对方以为断了
    if (arr(d.tool_calls).length && !out) out = sse("ping", { type: "ping" });
    if (d.function_call) this.chunks.add({ function: d.function_call }, 0);
    return out;
  }
  end(): string {
    if (this.ended) return "";
    if (this.chunks.cut) return this.fail(t("接口响应中途断开"));
    let out = this.start() + this.closeText();
    // 参数可能交错到达，等上游结束再逐块发送，保证同一时刻只打开一块。
    for (const t of this.chunks.tools.values()) {
      out += sse("content_block_start", {
        type: "content_block_start",
        index: this.index,
        content_block: { type: "tool_use", id: t.id, name: t.name, input: {} },
      });
      out += sse("content_block_delta", {
        type: "content_block_delta",
        index: this.index,
        delta: { type: "input_json_delta", partial_json: t.arguments || "{}" },
      });
      out += sse("content_block_stop", { type: "content_block_stop", index: this.index++ });
    }
    out += sse("message_delta", {
      type: "message_delta",
      delta: { stop_reason: stop(this.chunks.finish, this.chunks.tools.size > 0), stop_sequence: null },
      usage: messageUsage(this.chunks.usage),
    });
    this.ended = true;
    return out + sse("message_stop", { type: "message_stop" });
  }
  fail(message: string): string {
    if (this.ended) return "";
    this.ended = true;
    return this.start() + this.closeText() + sse("error", { type: "error", error: { type: "api_error", message: str(message) } });
  }
}
