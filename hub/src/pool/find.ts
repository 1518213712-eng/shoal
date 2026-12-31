// 在说过的话里找字：你说的、总控说的、派出去的每一位说的。工具输出不搜，里面全是代码和日志，搜什么都有一大片。
// 一条线一个文件，逐个看；边打字边搜，新的一次进来，前一次就停。
import type { Found, Talk } from "../../../product/contract";
import type { Store } from "./store";

interface Line {
  item: string;
  at: number;
  by?: string;
  me: boolean;
  text: string;
  low: string;
}

/** 一段对话最多给三处，不然一段长对话就把别的全挤没了。 */
const HITS = 30,
  EACH = 3,
  WIDE = 420;

/** 命中的那一段前后各带一点，前面少后面多。 */
export function around(text: string, at: number, wide = WIDE): string {
  const from = Math.max(0, at - Math.round(wide * 0.25)),
    to = Math.min(text.length, from + wide);
  return `${from ? "…" : ""}${text.slice(from, to).replace(/\s+/g, " ").trim()}${to < text.length ? "…" : ""}`;
}
export const terms = (q: string) => [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 6);

export class Finder {
  private turn = 0;
  constructor(private readonly store: Store) {}

  cancel() { this.turn++; }

  async find(q: string, visible?: ReadonlySet<string>): Promise<{ hits: Found[]; more: boolean; talks: number }> {
    const mine = ++this.turn,
      words = terms(q.slice(0, 200)),
      hits: Found[] = [];
    if (!words.length) return { hits, more: false, talks: 0 };
    const talks = [...this.store.talks.values()]
      .map((s) => s.talk)
      .filter((k) => k.gone !== "deleted" && (!visible || visible.has(k.id)))
      .sort((a, b) => b.touched - a.touched);
    let done = 0;
    for (const k of talks) {
      const got: Found[] = [];
      for (const id of [k.id, ...k.ses.map((s) => s.id)]) {
        const items = await this.store.peek(id);
        if (mine !== this.turn) return { hits: [], more: true, talks: done };
        if (!Array.isArray(items)) continue;
        for (const it of items) {
          if (it.t !== "say" && it.t !== "me") continue;
          if (got.length === EACH && it.at <= got[EACH - 1]!.at) continue;
          const low = it.text.toLowerCase();
          if (!words.every((w) => low.includes(w))) continue;
          got.push(
            this.hit(
              k,
              id,
              { item: it.id, at: it.at, text: it.text, low, me: it.t === "me", by: it.t === "say" ? it.by : undefined },
              words,
            ),
          );
          got.sort((a, b) => b.at - a.at);
          if (got.length > EACH) got.pop();
        }
      }
      done++;
      hits.push(...got);
      if (hits.length > HITS) return { hits: hits.slice(0, HITS), more: true, talks: done };
    }
    return { hits, more: false, talks: done };
  }

  private hit(k: Talk, thread: string, l: Line, words: string[]): Found {
    // V8 的短切片可能仍引用几 MB 的原字符串，结果只保留摘录。
    const text = Buffer.from(around(l.text, l.low.indexOf(words[0]!)), "utf16le").toString("utf16le");
    const found = { talk: k.id, item: l.item, at: l.at, text };
    if (thread === k.id) return { ...found, who: l.me ? "me" : (k.leads?.findLast((x) => x.at <= l.at)?.who ?? k.boss) };
    // 同一条线上接过几件活，算在说这句话时手上那件
    const jobs = k.jobs.filter((j) => j.ses === thread),
      job = jobs.findLast((j) => j.from <= l.at + 2000) ?? jobs[0];
    return { ...found, who: l.by ?? k.ses.find((s) => s.id === thread)?.who ?? k.boss, ...(job ? { sub: job.id } : {}) };
  }
}
