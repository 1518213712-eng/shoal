// 画多快。水面和鲨鱼一直在动，原来不管有没有事，屏幕给多少帧就画多少帧（有的屏幕是 120）：开着窗口什么都不做，页面进程也占六成 CPU。
// 有活在跑、手在动的时候照常；闲着就慢下来，窗口不在最前面再慢一档。藏起来时浏览器自己会停。
let touched = 0, drawn = 0;
for (const e of ["pointermove", "pointerdown", "keydown", "wheel"] as const) addEventListener(e, () => { touched = performance.now(); }, { passive: true, capture: true });
/** 这一帧画不画。busy：有东西正在变（有活在跑、有动画在放、界面要重画）。 */
export function due(t: number, busy: boolean): boolean {
  const idle = t - touched, front = document.hasFocus();
  // 忙的时候也封在 60：有的屏幕一秒给 120 帧，点阵的水面用不着
  const fps = !front ? 6 : busy || idle < 2500 ? 60 : idle < 30000 ? 20 : 10;
  if (t - drawn < 1000 / fps - 3) return false;
  drawn = t;
  return true;
}
