// 画多快。水面和鲨鱼一直在动，原来不管有没有事，屏幕给多少帧就画多少帧（有的屏幕是 120）：开着窗口什么都不做，页面进程也占六成 CPU。
// 有活在跑、手在动的时候照常；闲着就慢下来，窗口不在最前面再慢一档。隐藏时不再提交画面，恢复焦点时立即补一帧。
let touched = 0, drawn = -Infinity, gap = 0, nap = 0, next: FrameRequestCallback | undefined;
const reduced = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : undefined;
let low = false, revision = 0;
export const calm = new class extends EventTarget {
  get matches() { return low || !!reduced?.matches; }
}();
export function setLowPower(on: boolean) {
  if (low === on) return;
  low = on;
  calm.dispatchEvent(new Event("change"));
}
reduced?.addEventListener("change", () => calm.dispatchEvent(new Event("change")));
calm.addEventListener("change", wake);
export function invalidateScene() { revision++; }
export function sceneVersion() { return revision; }
function wake() {
  if (document.hidden) { clearTimeout(nap); return; }
  invalidateScene();
  touched = performance.now();
  drawn = -Infinity;
  if (next) rouse();
}
document.addEventListener("visibilitychange", wake);
addEventListener("focus", wake);
addEventListener("resize", wake);
addEventListener("scroll", invalidateScene, { passive: true, capture: true });
for (const e of ["pointermove", "pointerdown", "pointerup", "keydown", "wheel"] as const) addEventListener(e, () => { if (document.hidden) return; touched = performance.now(); invalidateScene(); if (next) rouse(); }, { passive: true, capture: true });
// ---------- 一直循环的小动画 ----------
// 正在跑的点、转圈、流光。让浏览器自己放的话，只要有一个在动，整个窗口就跟着屏幕的刷新率重画（有的屏幕一秒 120 次），
// 有活在跑时一半以上的占用花在这上面。停住它们，主循环每画一帧推一下。
const beats = new Map<Animation, number>();
/** 分格跳的透明度和旋转不用管：浏览器只在跳的那一下才画，一秒三四次。接过来反而要带着水面一起快。 */
const cheap = (frames: ComputedKeyframe[]) => frames.every((f) => f.easing.startsWith("steps(") && Object.keys(f).every((k) => ["offset", "computedOffset", "easing", "composite", "opacity", "transform", "rotate"].includes(k)));
function hold(a: Animation) {
  if (beats.has(a) || a.effect?.getTiming().iterations !== Infinity || cheap((a.effect as KeyframeEffect).getKeyframes())) return;
  const from = performance.now() - Number(a.currentTime ?? 0);
  a.pause();
  beats.set(a, from);
}
/** 主循环开始跑的时候叫：停住了要有人推。 */
export function follow() {
  document.getAnimations().forEach(hold);
  document.addEventListener("animationstart", (e) => {
    for (const a of (e.target as Element).getAnimations({ subtree: true })) if ((a as CSSAnimation).animationName === e.animationName) hold(a);
  }, true);
}
export const beating = () => beats.size > 0;
/** 推一下。样式撤掉的先去掉，再推的话它又活过来。先看完再一起改：边看边改，每看一个都要重算一遍样式。 */
export function beat() {
  for (const a of beats.keys()) if (a.playState === "idle") beats.delete(a);
  const now = performance.now();
  for (const [a, from] of beats) a.currentTime = now - from;
}
/** 这一帧画不画。busy：有东西正在变（有活在跑、有动画在放、界面要重画）。 */
export function due(t: number, busy: boolean, immediate = false): boolean {
  if (document.hidden) return false;
  const idle = t - touched, front = document.hasFocus();
  // 忙的时候也封在 60：有的屏幕一秒给 120 帧，点阵的水面用不着
  const fps = immediate ? 60 : calm.matches ? 4 : !front ? (busy ? 6 : 1)
    : idle < 2500 ? 60 : busy ? (idle < 30000 ? 15 : 10) : idle < 30000 ? 5 : 2;
  gap = 1000 / fps;
  if (t - drawn < gap - 3) return false;
  drawn = t;
  return true;
}
/**
 * 约下一次。离下一帧还远就先睡一会儿，不跟着屏幕每刷新一次醒一次：闲着时从一秒 60 到 120 次降到十来次。
 * 一次最多睡 100 毫秒，后台来了新消息才不会显得慢；手一动马上醒。隐藏时只保留回调，等可见事件唤醒。
 */
export function again(fn: FrameRequestCallback) {
  const left = Math.min(100, drawn + gap - performance.now() - 8);
  if (document.hidden) { next = fn; return; }
  if (!(left > 20)) return void requestAnimationFrame(fn);
  next = fn;
  nap = window.setTimeout(rouse, left);
}
function rouse() {
  clearTimeout(nap);
  const fn = next;
  next = undefined;
  if (fn) requestAnimationFrame(fn);
}
