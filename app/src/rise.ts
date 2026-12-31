// 首尾共用一条台阶边缘，只改变高度，让格子始终一样大。
export function rise(update: () => void) {
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return update();
  const pass = document.startViewTransition(update);
  const skip = () => pass.skipTransition();
  addEventListener("pointerdown", skip, { once:true, capture:true });
  void pass.finished.finally(() => removeEventListener("pointerdown", skip, true));
  void pass.ready.then(() => {
    const edge = (y: number) => {
      let line = "0 100%,100% 100%";
      for (let x = Math.ceil(innerWidth / 12); x > 0; x--) {
        const h = y + [0,4,8,4,4,0,-4,-8,-4][x % 9]!;
        line += `,${x*12}px ${h}px,${(x-1)*12}px ${h}px`;
      }
      return `polygon(${line})`;
    };
    const root = document.documentElement;
    root.animate({clipPath:[edge(innerHeight+8), edge(-8)]}, {
      duration:480, easing:getComputedStyle(root).getPropertyValue("--silk").trim(),
      pseudoElement:"::view-transition-new(root)"
    });
  }).catch(() => {});
}
