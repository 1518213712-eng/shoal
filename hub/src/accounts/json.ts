// 两套转换共用的小工具。
import { randomUUID } from "node:crypto";

export type Json = Record<string, any>;
export const isObj = (v: unknown): v is Json => v !== null && typeof v === "object" && !Array.isArray(v);
export const obj = (v: unknown): Json => (isObj(v) ? v : {});
export const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
export const str = (v: unknown): string => (typeof v === "string" ? v : "");
export const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, v) : 0);
export const sse = (event: string, data: Json): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
export function stringify(v: unknown): string {
  try {
    return JSON.stringify(v) ?? "";
  } catch {
    return "";
  }
}
export function parse(v: unknown, fallback: any = {}): any {
  try {
    return JSON.parse(str(v));
  } catch {
    return fallback;
  }
}
export function text(v: unknown): string {
  if (typeof v === "string") return v;
  return arr(v)
    .map((b) => str(obj(b).text))
    .join("");
}
export function copy(source: Json, target: Json, keys: string[]): void {
  for (const key of keys) if (source[key] !== undefined) target[key] = source[key];
}
export function usage(v: unknown): Json {
  const u = obj(v),
    input = num(u.prompt_tokens),
    output = num(u.completion_tokens);
  return {
    input_tokens: input,
    input_tokens_details: { cached_tokens: num(obj(u.prompt_tokens_details).cached_tokens ?? u.prompt_cache_hit_tokens) },
    output_tokens: output,
    output_tokens_details: { reasoning_tokens: num(obj(u.completion_tokens_details).reasoning_tokens) },
    total_tokens: num(u.total_tokens ?? input + output),
  };
}
export const newId = (prefix: string): string => `${prefix}_${randomUUID().replace(/-/g, "")}`;
export interface Tool {
  id: string;
  name: string;
  arguments: string;
}
export class ChatChunks {
  tools = new Map<number, Tool>();
  usage: Json = {};
  finish = "";
  id = "";
  take(raw: unknown): Json {
    const chunk = obj(raw);
    if (isObj(chunk.usage)) this.usage = { ...this.usage, ...chunk.usage };
    if (typeof chunk.id === "string") this.id = chunk.id;
    const choice = obj(arr(chunk.choices)[0]);
    if (typeof choice.finish_reason === "string") this.finish = choice.finish_reason;
    return obj(choice.delta);
  }
  /** 没说完就断了：没有结束标记，又有工具的参数不完整。这种不能当成完整的调用交出去。 */
  get cut(): boolean {
    return !this.finish && [...this.tools.values()].some((t) => t.arguments.startsWith("{") && parse(t.arguments, null) === null);
  }
  add(raw: unknown, position: number): Tool {
    const t = obj(raw),
      f = obj(t.function);
    const matching = [...this.tools].find(([, v]) => t.id && v.id === t.id)?.[0];
    let index = Number.isInteger(t.index) && t.index >= 0 ? t.index : (matching ?? position);
    if (t.index === undefined && str(t.id) && matching === undefined && this.tools.has(index)) index = Math.max(...this.tools.keys()) + 1;
    let tool = this.tools.get(index);
    // id 定了就不再换（事件里已经用出去了）；自己编的要每次不同，不然下一轮的会和这一轮的撞上
    if (!tool) {
      tool = { id: str(t.id) || newId("toolu"), name: "", arguments: "" };
      this.tools.set(index, tool);
    }
    // 有的厂商每一片都带着完整的工具名，有的把名字也切开发
    const name = str(f.name);
    if (name && name !== tool.name) tool.name += name;
    tool.arguments += str(f.arguments);
    return tool;
  }
}
