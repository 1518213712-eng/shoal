// 有的厂商要求：带工具调用的那条回复，下一次要连它当时的思考（reasoning_content，DeepSeek、Kimi 一类）
// 或附带的签名（extra_content，Gemini）原样带回去，不带就报错。各个 agent 不会带，这里替它们记着、补上。
type Json = Record<string, any>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

const KEEP = 400;

interface Kept {
  reasoning?: string;
  extra?: unknown;
}

export class CallMemory {
  private readonly byCall = new Map<string, Kept>();
  /** 正在收的这一条流，按厂商给的回复 id 分开：有的 agent 会同时问两件事。 */
  private readonly open = new Map<string, { reasoning: string; ids: Set<string>; byIndex: Map<number, string> }>();

  /** 收到一条流式片段。 */
  learnChunk(chunk: Json): void {
    const choice = Array.isArray(chunk.choices) && isObj(chunk.choices[0]) ? chunk.choices[0] : undefined;
    if (!choice) return;
    const key = typeof chunk.id === "string" ? chunk.id : "";
    let cur = this.open.get(key);
    if (!cur) {
      cur = { reasoning: "", ids: new Set(), byIndex: new Map() };
      this.open.set(key, cur);
      trim(this.open, 8);
    }
    const delta = isObj(choice.delta) ? choice.delta : {};
    if (typeof delta.reasoning_content === "string") cur.reasoning += delta.reasoning_content;
    for (const call of Array.isArray(delta.tool_calls) ? delta.tool_calls.filter(isObj) : []) {
      const index = typeof call.index === "number" ? call.index : 0;
      if (typeof call.id === "string" && call.id) {
        cur.ids.add(call.id);
        cur.byIndex.set(index, call.id);
      }
      const id = cur.byIndex.get(index);
      if (id && call.extra_content !== undefined) this.keep(id, { extra: call.extra_content });
    }
    if (choice.finish_reason) {
      if (cur.reasoning) for (const id of cur.ids) this.keep(id, { reasoning: cur.reasoning });
      this.open.delete(key);
    }
  }

  /** 收到一条非流式回复。 */
  learnReply(reply: Json): void {
    const message = Array.isArray(reply.choices) && isObj(reply.choices[0]) ? reply.choices[0].message : undefined;
    if (!isObj(message) || !Array.isArray(message.tool_calls)) return;
    for (const call of message.tool_calls.filter(isObj)) {
      if (typeof call.id !== "string") continue;
      this.keep(call.id, {
        ...(typeof message.reasoning_content === "string" && message.reasoning_content ? { reasoning: message.reasoning_content } : {}),
        ...(call.extra_content !== undefined ? { extra: call.extra_content } : {}),
      });
    }
  }

  private keep(id: string, what: Kept): void {
    if (!Object.keys(what).length) return;
    this.byCall.set(id, { ...this.byCall.get(id), ...what });
    trim(this.byCall, KEEP);
  }

  /** 发出去之前把缺的补上；它自己带了的不动。 */
  restore(body: Json): Json {
    if (!this.byCall.size || !Array.isArray(body.messages)) return body;
    return {
      ...body,
      messages: body.messages.map((m: unknown) => {
        if (!isObj(m) || m.role !== "assistant" || !Array.isArray(m.tool_calls)) return m;
        const reasoning = m.tool_calls.map((c: unknown) => (isObj(c) ? this.byCall.get(c.id)?.reasoning : undefined)).find(Boolean);
        return {
          ...m,
          ...(reasoning && m.reasoning_content === undefined ? { reasoning_content: reasoning } : {}),
          tool_calls: m.tool_calls.map((c: unknown) => {
            const extra = isObj(c) ? this.byCall.get(c.id)?.extra : undefined;
            return isObj(c) && extra !== undefined && c.extra_content === undefined ? { ...c, extra_content: extra } : c;
          }),
        };
      }),
    };
  }
}

function trim(map: Map<string, unknown>, max: number): void {
  while (map.size > max) map.delete(map.keys().next().value!);
}
