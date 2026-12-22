import { total, type Tokens } from "../../../shared/contract";
import { ms, query, type Row } from "./records";

export type RequestUsage = Tokens & { at: number };
export interface UsageMark {
  pos: number;
  cumulative?: Tokens;
  total?: number;
  last?: { id: string; request: RequestUsage };
}

const n = (x: unknown): number => typeof x === "number" && Number.isSafeInteger(x) && x > 0 ? x : 0;
function delta(a: Tokens, b?: Tokens): Tokens {
  return b ? { in: a.in - b.in, read: a.read - b.read, write: a.write - b.write, out: a.out - b.out } : a;
}

export function openUsage(file: string, id: string, mark: UsageMark): RequestUsage[] {
  try {
    const r = query(file, `SELECT time_updated,tokens_input,tokens_cache_read,tokens_cache_write,tokens_output,tokens_reasoning
      FROM session_v2 WHERE id=?`, id)[0];
    if (!r || !n(r.time_updated)) return [];
    const sum = { in: n(r.tokens_input), read: n(r.tokens_cache_read), write: n(r.tokens_cache_write),
      out: n(r.tokens_output) + n(r.tokens_reasoning) };
    const d = delta(sum, mark.cumulative);
    if (Object.values(d).some(x => x < 0)) return [];
    mark.cumulative = sum;
    return total(d) ? [{ at: r.time_updated, ...d }] : [];
  } catch { return []; } // 旧版数据库没有用量列。
}

function codex(u: Row): Tokens {
  const read = n(u.cached_input_tokens);
  return { in: Math.max(0, n(u.input_tokens) - read), read, write: 0, out: n(u.output_tokens) };
}

// 和文字共用一次流式读取，只留下请求的数字和去重所需的标识。
export class UsageReader {
  private requests = new Map<string | number, RequestUsage>();
  constructor(private mark: UsageMark) {}

  add(who: string, row: Row) {
    if (who === "claude" && row.type === "assistant" && !row.isSidechain && row.message?.usage) {
      const u = row.message.usage, at = ms(row.timestamp);
      const request = { at, in: n(u.input_tokens), read: n(u.cache_read_input_tokens),
        write: n(u.cache_creation_input_tokens), out: n(u.output_tokens) };
      if (!n(at) || !total(request)) return;
      const id = row.message.id;
      if (typeof id === "string" && id) {
        this.requests.delete(id);
        this.requests.set(id, request);
      } else this.requests.set(this.requests.size, request);
    } else if (who === "codex" && row.payload?.type === "token_count" && row.payload.info) {
      const info = row.payload.info, at = ms(row.timestamp);
      const sum = info.total_token_usage, count = n(sum?.total_tokens);
      if (!n(at) || count && count === this.mark.total) return;
      const cumulative = sum && typeof sum === "object" ? codex(sum) : undefined;
      const d = info.last_token_usage ? codex(info.last_token_usage) : cumulative && delta(cumulative, this.mark.cumulative);
      if (!d || total(d) <= 0) return;
      this.mark.total = count || undefined;
      this.mark.cumulative = cumulative;
      this.requests.set(this.requests.size, { at, ...d });
    }
  }

  finish(): RequestUsage[] {
    const result: RequestUsage[] = [];
    const previous = this.mark.last;
    for (const [id, request] of this.requests) {
      // 流式消息跨过游标时，撤回上一版再按最终时间记账。
      if (previous && previous.id === id) {
        result.push({ at: previous.request.at, ...delta({ in: 0, read: 0, write: 0, out: 0 }, previous.request) });
      }
      result.push(request);
      this.mark.last = typeof id === "string" ? { id, request } : undefined;
    }
    return result;
  }
}
