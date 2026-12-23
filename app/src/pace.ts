// 画多快。水面和鲨鱼一直在动，原来不管有没有事，屏幕给多少帧就画多少帧（有的屏幕是 120）：开着窗口什么都不做，页面进程也占六成 CPU。
// 有活在跑、手在动的时候照常；闲着就慢下来，窗口不在最前面再慢一档。隐藏时不再提交画面，恢复焦点时立即补一帧。
let touched = 0, drawn = 0, gap = 0, nap = 0, next: FrameRequestCallback | undefined;
function wake() {
  if (document.hidden) return;
  touched = performance.now();
  drawn = -Infinity;
  if (next) rouse();
}
document.addEventListener("visibilitychange", wake);
addEventListener("focus", wake);
for (const e of ["pointermove", "pointerdown", "keydown", "wheel"] as const) addEventListener(e, () => { touched = performance.now(); if (next) rouse(); }, { passive: true, capture: true });
/** 这一帧画不画。busy：有东西正在变（有活在跑、有动画在放、界面要重画）。 */
export function due(t: number, busy: boolean): boolean {
  if (document.hidden) return false;
  const idle = t - touched, front = document.hasFocus();
  // 忙的时候也封在 60：有的屏幕一秒给 120 帧，点阵的水面用不着
  const fps = !front ? (busy ? 6 : 2) : busy || idle < 2500 ? 60 : idle < 30000 ? 15 : 5;
  gap = 1000 / fps;
  if (t - drawn < gap - 3) return false;
  drawn = t;
  return true;
}
/**
 * 约下一次。离下一帧还远就先睡一会儿，不跟着屏幕每刷新一次醒一次：闲着时从一秒 60 到 120 次降到十来次。
 * 一次最多睡 100 毫秒，后台来了新消息才不会显得慢；手一动马上醒。隐藏时交给浏览器停。
 */
export function again(fn: FrameRequestCallback) {
  const left = Math.min(100, drawn + gap - performance.now() - 8);
  if (document.hidden || !(left > 20)) return void requestAnimationFrame(fn);
  next = fn;
  nap = window.setTimeout(rouse, left);
}
function rouse() {
  clearTimeout(nap);
  const fn = next;
  next = undefined;
  if (fn) requestAnimationFrame(fn);
}
