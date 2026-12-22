import { t } from "../../../shared/i18n";
// Codex 讲的 OpenAI Responses ↔ 各家 API 讲的 chat/completions。只管转换，不碰网络和密钥。
import { arr, obj, str, text, copy, stringify, parse, usage, sse, newId, ChatChunks, type Json, type Tool } from "./json";
export interface ResponsesRequest {
  chat: Json;
  custom: Set<string>;
  names: Map<string, { namespace?: string; name: string }>;
}
function inputContent(value: unknown): string | Json[] {
  if (typeof value === "string") return value;
  const parts = arr(value).flatMap<Json>((raw) => {
    const b = obj(raw);
    if (b.type === "input_text" || b.type === "output_text" || b.type === "text") return [{ type: "text", text: str(b.text) }];
    if (b.type === "input_image") return [{ type: "image_url", image_url: { url: str(b.image_url), ...(b.detail ? { detail: b.detail } : {}) } }];
    return [];
  });
  return parts.every((p) => p.type === "text") ? parts.map((p) => p.text).join("") : parts;
}
export function responsesToChat(raw: Json, model: string): ResponsesRequest {
  const body = obj(raw),
    custom = new Set<string>(),
    names: ResponsesRequest["names"] = new Map(),
    tools: Json[] = [],
    messages: Json[] = [];
  function flatten(rawTool: unknown, namespace?: string): void {
    const tool = obj(rawTool);
    if (tool.type === "namespace") {
      for (const child of arr(tool.tools)) flatten(child, str(tool.name));
      return;
    }
    if (!["function", "custom", "local_shell"].includes(tool.type)) return;
    const name = tool.type === "local_shell" ? "local_shell" : str(tool.name);
    if (!name) return;
    const flat = namespace ? `${namespace}__${name}` : name;
    if (namespace) names.set(flat, { namespace, name });
    let parameters = obj(tool.parameters),
      description = str(tool.description);
    if (tool.type === "custom") {
      custom.add(flat);
      parameters = { type: "object", properties: { input: { type: "string" } }, required: ["input"], additionalProperties: false };
      if (tool.format) description += "\n" + t("工具格式：{format}", { format: stringify(tool.format) });
    }
    if (tool.type === "local_shell") parameters = { type: "object", properties: { action: { type: "object" } }, required: ["action"] };
    tools.push({ type: "function", function: { name: flat, description, parameters } });
  }
  // Codex 0.179 把动态工具放在 input 的 additional_tools 项里，顶层 tools
  // 仍然保留给原生 Responses 工具。两处都要收，additional_tools 自己不能
  // 变成一条聊天消息。
  const declaredTools = [...arr(body.tools)];
  for (const rawItem of arr(body.input)) {
    const item = obj(rawItem);
    // 0.179 明确写 developer。旧版省略 role 时也只按这个专用项认，显式 user 不认。
    if (item.type === "additional_tools" && (item.role === "developer" || item.role === undefined)) declaredTools.push(...arr(item.tools));
  }
  declaredTools.forEach((t) => flatten(t));
  if (typeof body.instructions === "string") messages.push({ role: "system", content: body.instructions });
  const flatName = (item: Json): string => (item.namespace ? `${str(item.namespace)}__${str(item.name)}` : str(item.name));
  if (typeof body.input === "string") messages.push({ role: "user", content: body.input });
  for (const rawItem of arr(body.input)) {
    const item = obj(rawItem),
      type = item.type;
    if (type === "message" || (!type && typeof item.role === "string")) {
      if (["developer", "system", "user", "assistant"].includes(item.role))
        messages.push({ role: item.role === "developer" ? "system" : item.role, content: inputContent(item.content) });
    } else if (["function_call", "custom_tool_call", "local_shell_call"].includes(type)) {
      const name = type === "local_shell_call" ? "local_shell" : flatName(item);
      const args =
        type === "custom_tool_call"
          ? stringify({ input: str(item.input) })
          : type === "local_shell_call"
            ? stringify({ action: obj(item.action) })
            : str(item.arguments) || "{}";
      const call = { id: str(item.call_id) || str(item.id), type: "function", function: { name, arguments: args } };
      const last = messages[messages.length - 1];
      if (last?.role === "assistant") (last.tool_calls ??= []).push(call);
      else messages.push({ role: "assistant", content: null, tool_calls: [call] });
    } else if (["function_call_output", "custom_tool_call_output", "local_shell_call_output"].includes(type)) {
      messages.push({ role: "tool", tool_call_id: str(item.call_id) || str(item.id), content: text(item.output) });
    }
  }
  const chat: Json = { model, messages };
  copy(body, chat, ["temperature", "top_p", "stream"]);
  if (body.max_output_tokens !== undefined) chat.max_tokens = body.max_output_tokens;
  if (body.stream === true) chat.stream_options = { include_usage: true };
  if (tools.length) {
    chat.tools = tools;
    copy(body, chat, ["parallel_tool_calls"]);
    if (typeof body.tool_choice === "string" && ["auto", "required", "none"].includes(body.tool_choice)) chat.tool_choice = body.tool_choice;
    else {
      const c = obj(body.tool_choice);
      if (["function", "custom", "local_shell"].includes(c.type))
        chat.tool_choice = { type: "function", function: { name: c.type === "local_shell" ? "local_shell" : flatName(c) } };
    }
  }
  return { chat, custom, names };
}
type Request = Pick<ResponsesRequest, "custom" | "names">;
function toolItem(t: Tool, id: string, req: Request, status: string): Json {
  const name = req.names.get(t.name) ?? { name: t.name };
  if (req.custom.has(t.name)) {
    const parsed = parse(t.arguments, null);
    return { id, type: "custom_tool_call", status, call_id: t.id, ...name, input: typeof parsed?.input === "string" ? parsed.input : t.arguments };
  }
  return { id, type: "function_call", status, call_id: t.id, ...name, arguments: t.arguments || "{}" };
}
function messageItem(id: string, value: string, status: string): Json {
  return { id, type: "message", role: "assistant", status, content: [{ type: "output_text", text: value, annotations: [] }] };
}
function reasoningItem(id: string, value: string, status: string): Json {
  return { id, type: "reasoning", status, summary: [{ type: "summary_text", text: value }] };
}
function response(id: string, model: string, output: Json[], u: Json, status: string): Json {
  return {
    id,
    object: "response",
    model,
    status,
    output,
    usage: usage(u),
    error: null,
    incomplete_details: status === "incomplete" ? { reason: "max_output_tokens" } : null,
  };
}
export function chatToResponse(raw: Json, model: string, req: Request): Json {
  const reply = obj(raw),
    choice = obj(arr(reply.choices)[0]),
    m = obj(choice.message),
    output: Json[] = [],
    id = str(reply.id) || newId("resp");
  const status = choice.finish_reason === "length" ? "incomplete" : "completed";
  const reasoning = str(m.reasoning_content) || str(m.reasoning);
  if (reasoning) output.push(reasoningItem(`${id}_reasoning`, reasoning, status));
  if (str(m.content)) output.push(messageItem(`${id}_message`, m.content, status));
  arr(m.tool_calls).forEach((rawTool, i) => {
    const t = obj(rawTool),
      f = obj(t.function);
    output.push(toolItem({ id: str(t.id) || newId("toolu"), name: str(f.name), arguments: str(f.arguments) }, `${id}_tool_${i}`, req, status));
  });
  return response(id, model, output, obj(reply.usage), status);
}
interface Entry {
  item: Json;
  value: string;
  tool?: Tool;
}
export class ResponsesStream {
  private chunks = new ChatChunks();
  private started = false;
  private ended = false;
  private sequence = 0;
  private id = newId("resp");
  private entries: Entry[] = [];
  private textEntry?: Entry;
  private reasoningEntry?: Entry;
  private toolEntries = new Map<Tool, Entry>();
  constructor(
    private model: string,
    private req: Request,
  ) {}
  private event(type: string, data: Json): string {
    return sse(type, { type, ...data, sequence_number: this.sequence++ });
  }
  private start(): string {
    if (this.started) return "";
    this.started = true;
    this.id = this.chunks.id || this.id;
    const r = response(this.id, this.model, [], {}, "in_progress");
    return this.event("response.created", { response: r }) + this.event("response.in_progress", { response: r });
  }
  private add(entry: Entry): string {
    this.entries.push(entry);
    return this.event("response.output_item.added", { output_index: this.entries.length - 1, item: entry.item });
  }
  private append(kind: "text" | "reasoning", value: string): string {
    let entry = kind === "text" ? this.textEntry : this.reasoningEntry,
      out = "";
    if (!entry) {
      const id = `${this.id}_${kind}`;
      entry = { item: kind === "text" ? messageItem(id, "", "in_progress") : reasoningItem(id, "", "in_progress"), value: "" };
      if (kind === "text") this.textEntry = entry;
      else this.reasoningEntry = entry;
      out += this.add(entry);
      const part = kind === "text" ? entry.item.content[0] : entry.item.summary[0];
      out += this.event(kind === "text" ? "response.content_part.added" : "response.reasoning_summary_part.added", {
        item_id: id,
        output_index: this.entries.indexOf(entry),
        ...(kind === "text" ? { content_index: 0 } : { summary_index: 0 }),
        part,
      });
    }
    entry.value += value;
    return (
      out +
      this.event(kind === "text" ? "response.output_text.delta" : "response.reasoning_summary_text.delta", {
        item_id: entry.item.id,
        output_index: this.entries.indexOf(entry),
        ...(kind === "text" ? { content_index: 0 } : { summary_index: 0 }),
        delta: value,
      })
    );
  }
  push(chunk: Json): string {
    if (this.ended) return "";
    const d = this.chunks.take(chunk);
    let out = this.start();
    const reasoning = str(d.reasoning_content) || str(d.reasoning);
    if (reasoning) out += this.append("reasoning", reasoning);
    if (str(d.content)) out += this.append("text", d.content);
    const calls = [...arr(d.tool_calls)];
    if (d.function_call) calls.push({ function: d.function_call });
    calls.forEach((rawTool, i) => {
      const t = this.chunks.add(rawTool, i);
      let entry = this.toolEntries.get(t);
      // 名字未齐前先攒参数；custom 和 function 的事件类型必须从第一条就一致。
      if (!entry && t.name) {
        entry = { item: toolItem({ ...t, arguments: "" }, `${this.id}_tool_${this.toolEntries.size}`, this.req, "in_progress"), value: "", tool: t };
        this.toolEntries.set(t, entry);
        out += this.add(entry);
      }
      if (entry && entry.item.type !== "custom_tool_call") {
        const delta = t.arguments.slice(entry.value.length);
        entry.value = t.arguments;
        if (delta)
          out += this.event("response.function_call_arguments.delta", { item_id: entry.item.id, output_index: this.entries.indexOf(entry), delta });
      }
    });
    return out;
  }
  private finalize(status: string): string {
    let out = "";
    for (const t of this.chunks.tools.values()) {
      if (!this.toolEntries.has(t)) {
        const entry = { item: toolItem({ ...t, arguments: "" }, `${this.id}_tool_${this.toolEntries.size}`, this.req, "in_progress"), value: "", tool: t };
        this.toolEntries.set(t, entry);
        out += this.add(entry);
      }
    }
    this.entries.forEach((e, index) => {
      const base = { item_id: e.item.id, output_index: index };
      if (e.tool) {
        e.item = toolItem(e.tool, e.item.id, this.req, status);
        const custom = e.item.type === "custom_tool_call",
          field = custom ? "input" : "arguments";
        const value = e.item[field],
          delta = custom ? value : value.slice(e.value.length);
        if (delta) out += this.event(custom ? "response.custom_tool_call_input.delta" : "response.function_call_arguments.delta", { ...base, delta });
        out += this.event(custom ? "response.custom_tool_call_input.done" : "response.function_call_arguments.done", { ...base, [field]: value });
      } else {
        const reasoning = e.item.type === "reasoning";
        e.item = reasoning ? reasoningItem(e.item.id, e.value, status) : messageItem(e.item.id, e.value, status);
        const position = reasoning ? { summary_index: 0 } : { content_index: 0 };
        out += this.event(reasoning ? "response.reasoning_summary_text.done" : "response.output_text.done", { ...base, ...position, text: e.value });
        out += this.event(reasoning ? "response.reasoning_summary_part.done" : "response.content_part.done", {
          ...base,
          ...position,
          part: reasoning ? e.item.summary[0] : e.item.content[0],
        });
      }
      out += this.event("response.output_item.done", { output_index: index, item: e.item });
    });
    return out;
  }
  end(): string {
    if (this.ended) return "";
    if (this.chunks.cut) return this.fail(t("接口响应中途断开"));
    const status = this.chunks.finish === "length" ? "incomplete" : "completed";
    const out = this.start() + this.finalize(status);
    this.ended = true;
    return (
      out +
      this.event(`response.${status}`, {
        response: response(
          this.id,
          this.model,
          this.entries.map((e) => e.item),
          this.chunks.usage,
          status,
        ),
      })
    );
  }
  fail(message: string): string {
    if (this.ended) return "";
    // 不收尾没说完的工具：Codex 一看到收尾就会照着做
    const out = this.start();
    this.ended = true;
    const r = response(this.id, this.model, [], this.chunks.usage, "failed");
    r.error = { code: "server_error", message: str(message) };
    return out + this.event("response.failed", { response: r });
  }
}
