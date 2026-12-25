import type { DeskItem } from "../../../product/desk";
import { el } from "./base";
// 离屏行用实测高度占位。按消息编号锚定，往前插页、字号变化都不以列表总高度猜位置。
export function historyWindow(parent: HTMLElement, rows: () => DeskItem[], render: (item: DeskItem) => HTMLElement, older: () => void) {
  const host = el("div", "history"), top = el("div"), bottom = el("div");
  host.append(top, bottom);
  parent.append(host);
  const heights = new Map<string, number>(), nodes = new Map<string, HTMLElement>();
  let width = 0, frame = 0;
  function anchor() {
    const y = parent.getBoundingClientRect().top;
    for (const node of host.querySelectorAll<HTMLElement>("[data-item]")) {
      const rect = node.getBoundingClientRect();
      if (rect.bottom >= y)
        return { id: node.dataset.item!, offset: rect.top - y };
    }
  }
  function draw() {
    const list = rows(), view = parent.clientHeight;
    if (width !== parent.clientWidth) {
      width = parent.clientWidth;
      heights.clear();
    }
    let above = 0, below = 0, y = 0;
    const start = parent.scrollTop - host.offsetTop;
    const keep = new Set<string>();
    for (const item of list) {
      const size = heights.get(item.id) ?? 104;
      if (list.length > 50 && y + size < start - view)
        above += size;
      else if (list.length > 50 && y > start + 2 * view)
        below += size;
      else {
        keep.add(item.id);
        let node = nodes.get(item.id);
        if (!node) {
          node = render(item);
          node.dataset.item = item.id;
          nodes.set(item.id, node);
        }
      }
      y += size;
    }
    for (const [id, node] of nodes)
      if (!keep.has(id)) {
        node.remove();
        nodes.delete(id);
      }
    top.style.height = above + "px";
    bottom.style.height = below + "px";
    let correction = 0, offset = above;
    // 先移掉窗口外的行，再按原序补缺。往下滚时不会把仍在视口内的整段摘下重挂。
    let prev: HTMLElement = top;
    for (const id of keep) {
      const node = nodes.get(id)!;
      if (prev.nextSibling !== node) prev.after(node);
      prev = node;
    }
    for (const id of keep) {
      const h = nodes.get(id)!.getBoundingClientRect().height, old = heights.get(id) ?? 104;
      if (offset + old <= start)
        correction += h - old;
      heights.set(id, h);
      offset += old;
    }
    if (correction)
      parent.scrollTop += correction;
  }
  function restore(a?: ReturnType<typeof anchor>) {
    if (a) {
      let y = host.offsetTop;
      for (const i of rows()) {
        if (i.id === a.id) {
          parent.scrollTop = y - a.offset;
          break;
        }
        y += heights.get(i.id) ?? 104;
      }
    }
    draw();
    if (a) {
      const node = nodes.get(a.id);
      if (node)
        parent.scrollTop += node.getBoundingClientRect().top - parent.getBoundingClientRect().top - a.offset;
    }
  }
  function scroll() {
    if (!frame)
      frame = requestAnimationFrame(() => { frame = 0; draw(); if (parent.scrollTop < 120)
        older(); });
  }
  parent.addEventListener("scroll", scroll);
  const size = new ResizeObserver(draw);
  size.observe(parent);
  return { draw, anchor, restore, node: (id: string) => nodes.get(id), refresh(id?: string) {
      // 旧的摘掉那一下列表变矮，浏览器会把滚动位置压到顶上：先把高度撑住
      host.style.minHeight = host.offsetHeight + "px";
      for (const [key, n] of nodes)
        if (!id || id === key) {
          nodes.delete(key);
          n.remove();
        }
      draw();
      host.style.minHeight = "";
    }, dispose() { cancelAnimationFrame(frame); size.disconnect(); parent.removeEventListener("scroll", scroll); } };
}
