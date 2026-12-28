import { createRequire } from "node:module";
import type { DatabaseSync } from "node:sqlite";

export type Row = Record<string, any>;
export const text = (x: unknown): string => typeof x === "string" ? x.trim() : "";
export const ms = (x: unknown): number => typeof x === "number" ? x < 1e12 ? x * 1000 : x : Date.parse(text(x)) || 0;
export function parse(line: string): Row {
  try { return JSON.parse(line) ?? {}; } catch { return {}; }
}
export function query(file: string, sql: string, ...args: (string | number)[]): Row[] {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
  const db: DatabaseSync = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare(sql).all(...args); } finally { db.close(); }
}

// 最后一行可能还没写完，按原始字节回退，连写到一半的中文也能在下一轮读全。
export async function* records(input: AsyncIterable<Buffer>, cursor: { pos: number }, offset: number) {
  cursor.pos = offset;
  const max = 64 * 1024 * 1024;
  let tail: Buffer[] = [], length = 0;
  for await (const chunk of input) {
    let start = 0;
    for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, start)) {
      const part = chunk.subarray(start, end);
      length += part.length;
      cursor.pos = offset + length + 1;
      if (length <= max) yield { row: parse((tail.length ? Buffer.concat([...tail, part]) : part).toString()), offset, next: offset + length + 1 };
      offset += length + 1;
      tail = [];
      length = 0;
      start = end + 1;
    }
    if (start < chunk.length) {
      length += chunk.length - start;
      if (length <= max) tail.push(chunk.subarray(start));
      else tail = [];
    }
  }
  if (tail.length) {
    let row;
    try { row = JSON.parse(Buffer.concat(tail).toString()); }
    catch { return; }
    cursor.pos = offset + length;
    if (row) yield { row, offset, next: offset + length };
  }
}
