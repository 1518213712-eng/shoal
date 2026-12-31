import type { Item, Step } from "../../../product/contract";
import type { Row } from "./segments";

export const CACHE_BYTES = 8 * 1024 * 1024;

// UTF-8 近似正文大小，另计对象、数组槽和短字符串开销。落盘的续写还含已替换的旧值，不能拿它当常驻大小。
// 旧底稿只校验顶层数组，估算大小不能因缺字段而阻断整段重读。
const bytes = (s?: string) => typeof s === "string" ? Buffer.byteLength(s) : 0;
const strings = (list?: string[]) => Array.isArray(list) ? list.reduce((n, s) => n + 24 + bytes(s), 0) : 0;
export const stepBytes = (s: Step) =>
  128 + bytes(s?.id) + bytes(s?.what) + bytes(s?.out);

export function itemBytes(it: Item): number {
  if (!it || typeof it !== "object") return 128;
  let n = 128 + bytes(it.id);
  if ("text" in it) n += bytes(it.text);
  switch (it.t) {
    case "steps": return Array.isArray(it.list) ? it.list.reduce((sum, s) => sum + stepBytes(s), n) : n;
    case "team": return n + strings(it.jobs);
    case "me": return n + strings(it.files);
    case "memo": return n + bytes(it.kept);
    case "picked": return n + bytes(it.ask);
    default: return n;
  }
}

export const threadBytes = (items: Item[]) => items.reduce((n, it) => n + itemBytes(it), 0);

export interface Reader {
  turn: number;
  rows: AsyncGenerator<Row>;
  next?: Row;
  pending: Row[];
  newest?: string;
  page: Row[];
  touched: number;
  bytes: number;
}

// 倒读时已有行字节数，补上解析成对象后的开销，不反复遍历整组步骤。
export function readerBytes(r: Reader) {
  function rowBytes({ row, size }: Row) {
    return size + 80 * (1 + (row.t === "steps" ? row.list?.length ?? 0 : 0));
  }
  let bytes = r.next ? rowBytes(r.next) : 0;
  for (const row of r.page) bytes += rowBytes(row);
  for (const row of r.pending) bytes += rowBytes(row);
  return bytes;
}

export function trimReaders(readers: Map<string, Reader>, cutoff: number) {
  let bytes = 0, count = 0;
  // 最近一页即使超大也留到空闲，否则连续翻页会重复从尾部解析。
  for (const [id, r] of [...readers].reverse()) {
    bytes += r.bytes;
    count++;
    if (r.touched <= cutoff || count > 4 || (count > 1 && bytes > CACHE_BYTES)) readers.delete(id);
  }
}
