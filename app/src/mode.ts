import { t } from "../../product/i18n";
import { type Talk, say } from "./data";
import { A, call } from "./live";

type Mode = Talk["mode"];
interface Switch {
  wanted: Mode;
  done: Promise<Mode | undefined>;
}
const pending = new Map<string, Switch>();
// 回执可能早于推送。只对旧快照补上已确认的模式，新快照仍以后台为准。
const confirmed = new WeakMap<Talk["raw"], Mode>();
export const modeOf = (k: Talk) => pending.get(k.id)?.wanted ?? confirmed.get(k.raw) ?? k.mode;
export const switching = (id: string) => pending.get(id)?.done;

export function requestMode(k: Talk, wanted: Mode) {
  const active = pending.get(k.id);
  if (active) {
    active.wanted = wanted;
    return active.done;
  }
  const current = modeOf(k);
  if (current === wanted) return Promise.resolve(current);
  const change: Switch = { wanted, done: apply(k, current, wanted) };
  pending.set(k.id, change);
  return change.done;
}

async function apply(k: Talk, current: Mode, next: Mode): Promise<Mode | undefined> {
  try {
    while (next !== current) {
      const before = A.talks.find(x => x.id === k.id);
      try {
        await call("talk.plan", { talk: k.id, mode: next });
      } catch (error) {
        if (pending.get(k.id)?.wanted === current) return current;
        const detail = error instanceof Error && error.message !== "offline" ? " · " + error.message : "";
        say(t("模式未切换，请重试") + detail);
        return;
      }
      if (before) confirmed.set(before, next);
      current = next;
      next = pending.get(k.id)?.wanted ?? current;
    }
    return current;
  } finally {
    pending.delete(k.id);
  }
}
