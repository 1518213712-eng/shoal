import type { AppState, Ask } from "../../product/contract";
import type { Shell } from "./live";

// 页面和后台可能分别重载。先收到新快照再取点击，定位时只看此刻仍可见的待确认。
export function bindGlance(shell: Pick<Shell, "onGlance" | "takeGlance"> | undefined, online: () => boolean,
                           state: Pick<AppState, "projects" | "talks" | "asks">,
                           fresh: () => void, pending: (asks: Ask[]) => void) {
  function take() {
    if (!online()) return;
    const action = shell?.takeGlance?.();
    if (action === "new") fresh();
    if (action !== "pending" || !state.asks.length) return;
    const visible = new Set(state.projects.filter(p => !p.quiet).map(p => p.id));
    const ids = new Set(state.talks.filter(k => !k.gone && visible.has(k.project)).map(k => k.id));
    const asks = state.asks.filter(a => ids.has(a.talk));
    if (asks.length) pending(asks);
  }
  shell?.onGlance?.(take);
  return take;
}
