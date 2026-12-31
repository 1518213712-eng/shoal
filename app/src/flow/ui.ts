export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = "") {
  const node = document.createElement(tag);
  node.className = cls;
  if (text) node.textContent = text;
  if (node instanceof HTMLButtonElement) node.type = "button";
  return node;
}
export function describe(node: HTMLElement, label: string) {
  node.setAttribute("role", "img");
  node.setAttribute("aria-label", label);
}
export function fold(node: HTMLElement, key: string, title: string, change: (hide: boolean) => void, initiallyHidden=false) {
  const b = el("button", "fl-toggle", title);
  let hidden = initiallyHidden;
  try { const saved=localStorage.getItem("flow:"+key); if (saved!==null) hidden=saved==="1"; } catch {}
  const set = () => {
    node.classList.toggle("fl-fold", hidden);
    b.setAttribute("aria-expanded", String(!hidden));
    change(hidden);
  };
  b.onclick = () => {
    hidden = !hidden;
    try { localStorage.setItem("flow:"+key, hidden ? "1" : "0"); } catch {}
    set();
  };
  set();
  return b;
}
