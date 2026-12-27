import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Harness, Member, Win } from "../../../product/contract";
import { harnesses } from "./subscriptions";
import { validWins } from "./web-quota";

// 模型名也来自外部，不能把任意字符串当键写进缓存。
const families = ["fable", "opus", "sonnet", "haiku"];
type Reading = { via: "cli"; at: number; wins: Win[]; special?: Record<string, Win> };

function clean(id: Harness, raw: Reading, now: number): Reading | undefined {
  if (raw?.via !== "cli" || !Number.isSafeInteger(raw.at) || raw.at < 0 || raw.at > now) return;
  const wins = validWins(raw.wins);
  if (!wins?.length) return;
  const row: Reading = { via: "cli", at: raw.at, wins };
  if (id === "claude") for (const key of families) {
    const w = validWins([raw.special?.[key]])?.[0];
    if (w) (row.special ??= {})[key] = w;
  }
  return row;
}

export function restoreQuota(dir: string, cache: Map<string, Member>, now: number) {
  const special = new Map<string, Win>();
  try {
    const data = JSON.parse(fs.readFileSync(join(dir, "cli-quota.json"), "utf8"));
    for (const id of harnesses) {
      const r = clean(id, data?.[id], now), m = cache.get(id);
      if (!m || !r) continue;
      m.wins = r.wins;
      m.quota = { via: r.via, at: r.at };
      for (const [name, w] of Object.entries(r.special ?? {})) special.set(name, w);
    }
  } catch { /* 首次启动或缓存损坏时重新查 */ }
  return special;
}

export function saveQuota(dir: string, cache: Map<string, Member>, special: Map<string, Win>, now: number) {
  const file = join(dir, "cli-quota.json"), tmp = file + "." + randomUUID();
  const rows: Partial<Record<Harness, Reading>> = {};
  for (const id of harnesses) {
    const m = cache.get(id);
    if (m?.quota?.via !== "cli" || m.quota.at === undefined || !m.wins?.length) continue;
    rows[id] = clean(id, { via: "cli", at: m.quota.at, wins: m.wins, special: Object.fromEntries(special) }, now);
  }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(tmp, JSON.stringify(rows), { mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, file);
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* 已经改名 */ }
  }
}
