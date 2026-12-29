import type { Desk } from "../../../product/desk";
import type { ClientSnapshot } from "../client";
import type { Conversation } from "./chat";
// 页面随时会被系统清掉。走之前存一份，再打开先画出来，在后面接上。
// 记住过的设备存在本机；只连这一次的跟着标签页走，关掉就没了。另一台 Mac 的窗口里不落盘。
const KEY = "shoal.last", MOST = 1.5e6, ROWS = 60, FULL = 4;
export interface Kept {
  snap: Partial<ClientSnapshot>; desk: Desk; selected: string; page: number; /** 停在总览上。 */ home?: boolean;
  talks: [string, Omit<Conversation, "expanded"> & { expanded: string[] }][];
  /** 最后一帧，JPEG 的 data URL。 */ frame?: string;
}
const box = (remembered: boolean) => remembered ? localStorage : sessionStorage;
export function keep(k: Kept, remembered: boolean) {
  if (window.shoalFar) return;
  // 眼下这段在最后。只有最近几段带内容，别的只留草稿和滚到哪
  const talks = k.talks.map(([id, c], i): Kept["talks"][number] => {
    const items = i < k.talks.length - FULL ? [] : c.items.slice(-ROWS), here = c.anchor && !items.some(x => x.id === c.anchor!.id) ? c.items.findIndex(x => x.id === c.anchor!.id) : -1;
    // 停在很前面读的，从那儿往后存，不然回来就跳到底了
    return [id, { ...c, outgoing: c.outgoing?.filter(o => o.stage !== "sent").map(o => ({ ...o, stage: "failed" as const })), items: here >= 0 && items.length ? c.items.slice(here, here + ROWS * 4) : items, more: c.more || c.items.length > ROWS }];
  }).filter(([, c]) => c.items.length || c.draft.text || c.draft.files.length || c.outgoing?.length);
  let out = JSON.stringify({ ...k, talks });
  for (let i = 0; out.length > MOST && i < talks.length - 1; i++) {
    talks[i][1].items = [];
    out = JSON.stringify({ ...k, talks });
  }
  for (const text of [out, JSON.stringify({ ...k, talks, frame: undefined })])
    try { box(remembered).setItem(KEY, text); return; } catch { /* 存不下就不带画面再试一次 */ }
}
export function kept(remembered: boolean): Kept | undefined {
  if (window.shoalFar) return;
  try {
    const k = JSON.parse(box(remembered).getItem(KEY) ?? "null") as Kept | null;
    if (k && Array.isArray(k.desk?.talks) && Array.isArray(k.talks) && k.snap) return k;
  } catch { /* 坏了就当没有 */ }
}
export function forget() {
  if (window.shoalFar) return;
  for (const where of [true, false]) try { box(where).removeItem(KEY); } catch { /* 无痕窗口不给存 */ }
}
