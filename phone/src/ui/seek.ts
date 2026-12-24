// 往前翻着找搜到的那一条。久远的对话要翻几十页：翻一阵就停下说一声，要不要接着翻由人定，不能一直转。
import type { DeskItem } from "../../../product/desk";
import { button, el, small, t, toast } from "./base";

const PAGES = 8, MS = 10000;
export function flash(node?: HTMLElement | null) {
  if (!node) return;
  node.classList.add("flash");
  setTimeout(() => node.classList.remove("flash"), 1800);
}
/** more 去要更早的一页，要到了再叫 next。show 把那一条滚进来，回它的节点。 */
export function seeker(target: string | undefined, host: HTMLElement, more: () => void) {
  const bar = el("div", "seek");
  bar.setAttribute("role", "status");
  let pages = 0, from = performance.now();
  const stop = () => { target = undefined; bar.remove(); };
  return {
    stop,
    get on() { return target !== undefined; },
    next(items: DeskItem[], left: boolean, show: (id: string) => HTMLElement | null | undefined) {
      if (target === undefined) return;
      if (items.some(i => i.id === target)) {
        const id = target;
        stop();
        return flash(show(id));
      }
      if (!left) { stop(); return toast(t("没翻到那一条，可能太靠前了")); }
      if (!bar.isConnected) host.prepend(bar);
      if (++pages >= PAGES || performance.now() - from > MS) {
        const go = button(t("继续"), () => { pages = 0; from = performance.now(); bar.replaceChildren(small(t("正在载入"))); more(); });
        return bar.replaceChildren(small(t("更早的记录未载入")), go, button(t("取消"), stop));
      }
      if (pages === 1) bar.replaceChildren(small(t("正在载入")));
      more();
    },
  };
}
