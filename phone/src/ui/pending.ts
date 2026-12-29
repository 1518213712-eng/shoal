// 点了马上存的几样：先按点的显示，一段对话一次只问一句，等回话时又点了的照最后那次。
import type { DeskTalk } from "../../../product/desk";
import { call, desk, problem } from "./api";
type Patch = Partial<Pick<DeskTalk, "mode" | "model" | "effort">> & { fast?: boolean };
/** 摆到对话上的样子：快速没开就是不带。 */
const worn = ({ fast, ...rest }: Patch): Partial<DeskTalk> => fast === undefined ? rest : { ...rest, fast: fast || undefined };
const waits = new Map<string, Patch>(), missed = new Set<string>();
export const changedEvent = "talk-set";
const tell = () => document.dispatchEvent(new Event(changedEvent));
/** 还没等到回话的那几样。电脑这时推来的旧值不能盖掉它。 */
export const pending = (id: string) => worn(waits.get(id) ?? {});
/** 换分工和单独没存上。 */
export const unsaved = (id: string) => missed.has(id);
export const forgive = (id: string) => missed.delete(id);
export function save(id: string, patch: Patch) {
  if ("mode" in patch) missed.delete(id);
  const going = waits.has(id);
  waits.set(id, { ...waits.get(id), ...patch });
  tell();
  if (!going) void flush(id);
}
async function flush(id: string) {
  for (let want = waits.get(id)!; ; want = waits.get(id)!) {
    let failed: unknown;
    try { await call("talk.plan", { talk: id, ...want }); }
    catch (e) { failed = e ?? Error(); }
    const now = desk.talks.find(s => s.id === id);
    if (!failed && now) Object.assign(now, worn(want));
    const next = waits.get(id)!;
    if (next !== want) {
      const rest = Object.fromEntries(Object.entries(next).filter(([k, v]) => (now?.[k as keyof Patch] ?? (k === "fast" ? false : undefined)) !== v));
      if (Object.keys(rest).length) { waits.set(id, rest); continue; }
    }
    else if (failed) {
      if ("mode" in want) missed.add(id);
      if (Object.keys(want).some(k => k !== "mode")) problem(failed);
    }
    waits.delete(id);
    return tell();
  }
}
