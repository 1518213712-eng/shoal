// 按项目、对话和操作配对。保留未变的分支和焦点。
function key(n: Node) {
  if (!(n instanceof HTMLElement)) return n.nodeName;
  const d = n.dataset;
  return [n.tagName, d.row, d.proj, d.act, d.id, d.quota, d.panel, n.matches("section") ? n.className : ""].join("/");
}
function sync(parent: Element, next: Element | DocumentFragment) {
  const bins = new Map<string, ChildNode[]>();
  for (const child of parent.childNodes) {
    const id = key(child);
    if (!bins.has(id)) bins.set(id, []);
    bins.get(id)!.push(child);
  }
  let before = parent.firstChild;
  for (const fresh of [...next.childNodes]) {
    const old = bins.get(key(fresh))?.shift();
    if (!old) { parent.insertBefore(fresh, before); continue; }
    if (old !== before) parent.insertBefore(old, before);
    before = old.nextSibling;
    if (old.isEqualNode(fresh)) continue;
    if (old instanceof HTMLElement && fresh instanceof HTMLElement) {
      for (const a of [...old.attributes])
        if (!fresh.hasAttribute(a.name) && a.name !== "aria-expanded" && a.name !== "data-keytip") old.removeAttribute(a.name);
      for (const a of fresh.attributes)
        if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value);
      sync(old, fresh);
    } else old.replaceWith(fresh);
  }
  for (const bin of bins.values()) for (const unused of bin) unused.remove();
}
export function patchSide(box: HTMLElement, html: string) {
  const t = document.createElement("template");
  t.innerHTML = html;
  const active = document.activeElement;
  sync(box, t.content);
  if (active instanceof HTMLElement && box.contains(active) && document.activeElement !== active)
    active.focus({ preventScroll: true });
}
