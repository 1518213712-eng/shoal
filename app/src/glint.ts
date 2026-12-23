// 玻璃边沿的光跟着鼠标走，慢半拍。只有鼠标在动的时候才算，停下就不占用。
const at = { x: -400, y: -400 }, now = { x: -400, y: -400 };
const calm = matchMedia("(prefers-reduced-motion: reduce)");
let raf = 0, list: HTMLElement[] = [];
const tick = () => {
  now.x += (at.x - now.x) * 0.2; now.y += (at.y - now.y) * 0.2;
  const far = Math.abs(at.x - now.x) + Math.abs(at.y - now.y);
  for (const el of list) {
    if (el.hidden || !el.offsetWidth) continue;
    const r = el.getBoundingClientRect(), x = now.x - r.left, y = now.y - r.top;
    // 离得远的不改，省得白白重画
    if (x < -240 || y < -240 || x > r.width + 240 || y > r.height + 240) { if (el.style.getPropertyValue("--gx")) { el.style.removeProperty("--gx"); el.style.removeProperty("--gy"); } continue; }
    el.style.setProperty("--gx", `${x.toFixed(1)}px`); el.style.setProperty("--gy", `${y.toFixed(1)}px`);
  }
  raf = far > 0.4 ? requestAnimationFrame(tick) : 0;
};
export function glint(...els: HTMLElement[]) {
  list = els;
  calm.addEventListener("change", () => {
    cancelAnimationFrame(raf);
    raf = 0;
    for (const el of list) {
      el.style.removeProperty("--gx");
      el.style.removeProperty("--gy");
    }
  });
  addEventListener("pointermove", (e) => { if (calm.matches || e.pointerType === "touch") return; at.x = e.clientX; at.y = e.clientY; if (!raf) raf = requestAnimationFrame(tick); }, { passive: true });
}
