// 手感里和浏览器较劲的那几样：轻震动、不让整页被拉动或放大、安卓的返回键先收面板。

/** 安卓才有，苹果的浏览器不给。 */
export function buzz(ms: number): void {
  if(document.documentElement?.dataset.haptics==="false")return;
  try { navigator.vibrate?.(ms); } catch { /* 有的环境一碰就抛 */ }
}

/** 整页不许动：能滚的地方标 data-scroll，只有里面真有东西可滚时才放行。 */
export function pinPage(): void {
  document.addEventListener("touchmove", (e) => {
    if (e.touches.length > 1) return e.preventDefault();
    // 一层套一层：卡片正文滚不动时，外面那排还能左右滑，要一路看上去
    for (let el = (e.target as HTMLElement).closest?.<HTMLElement>("[data-scroll]"); el; el = el.parentElement?.closest<HTMLElement>("[data-scroll]") ?? null)
      if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) return;
    e.preventDefault();
  }, { passive: false });
  // 苹果不理 user-scalable=no，双指放大要自己拦
  for (const name of ["gesturestart", "gesturechange", "dblclick", "contextmenu"]) document.addEventListener(name, (e) => { if (!(e.target as HTMLElement).closest?.("input")) e.preventDefault(); });
}

/** 按下的反应自己给（data-down）：浏览器的 :active 要等一百多毫秒，分清是点还是滑才算数，轻点一下根本看不见。 */
export function pressFeel(): void {
  let el: HTMLElement | null = null, x = 0, y = 0, at = 0;
  const up = (now = false) => {
    const was = el;
    el = null;
    if (!was) return;
    // 点得再快也得看见一下
    window.setTimeout(() => { if (el !== was) delete was.dataset.down; }, now ? 0 : Math.max(0, 90 - (performance.now() - at)));
  };
  document.addEventListener("pointerdown", (e) => {
    up(true);
    const b = (e.target as HTMLElement).closest?.<HTMLButtonElement>("button");
    if (!b || b.disabled) return;
    el = b; x = e.clientX; y = e.clientY; at = performance.now();
    b.dataset.down = "";
  }, { passive: true });
  document.addEventListener("pointermove", (e) => { if (el && Math.hypot(e.clientX - x, e.clientY - y) > 10) up(true); }, { passive: true });
  window.addEventListener("blur", () => up(true));
  document.addEventListener("visibilitychange", () => up(true));
  document.addEventListener("pointerup", () => up(), { passive: true });
  document.addEventListener("pointercancel", () => up(true), { passive: true });
}

const stack: (() => void)[] = [];
/** 要退掉的几格历史，攒到这一轮跑完一起退：连着叫两次 back 有的浏览器只算一次。 */
let owed = 0, going = false, late = 0;
/** 开了一层：返回键（或者侧滑返回）先收这一层，不是离开网页把连接断了。 */
export function pushLayer(close: () => void): void {
  if (window.shoalFar || stack.includes(close)) return;
  stack.push(close);
  // 刚关一层又开一层：那一格历史接着用，不退了再加
  if (owed) owed--;
  else if (going) late++;
  else history.pushState({ shoal: stack.length }, "");
}
export function dropLayer(close: () => void): void {
  const i = stack.lastIndexOf(close);
  if (i < 0) return;
  stack.splice(i, 1);
  if (late) { late--; return; }
  if (!owed++) queueMicrotask(settle);
}
function settle(): void {
  if (!owed || going) return;
  going = true;
  history.go(-owed);
  owed = 0;
}
addEventListener("popstate", () => {
  if (!going) { stack.pop()?.(); return; }
  going = false;
  while (late) { late--; history.pushState({ shoal: stack.length }, ""); }
  settle();
});

// iOS 15.4 及更早没有 inert。读屏、点按、硬件键盘分别隔开，动态插入的卡片也算。
export function block(el: HTMLElement, on: boolean): void {
  el.inert = on;
  el.toggleAttribute("data-blocked", on);
  if (on) el.setAttribute("aria-hidden", "true");
  else el.removeAttribute("aria-hidden");
}

let dialog: HTMLElement | null = null;
export function modal(layer: HTMLElement, on: boolean): void {
  dialog = on ? layer.querySelector('[role="dialog"]') : null;
  for (const child of layer.parentElement!.children) {
    if (!(child instanceof HTMLElement) || child === layer) continue;
    if (on && !child.hasAttribute("aria-hidden")) block(child, true);
    if (!on && child.hasAttribute("data-blocked")) block(child, false);
  }
}

document.addEventListener("focusin", e => {
  if ((e.target as Element).closest("[data-blocked]")) dialog?.focus({ preventScroll: true });
});
document.addEventListener("click", e => {
  if ((e.target as Element).closest("[data-blocked]")) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}, true);
document.addEventListener("keydown", e => {
  if (!dialog || e.key !== "Tab") return;
  const buttons = [...dialog.querySelectorAll("button")].filter(b => !b.disabled && b.offsetWidth && !b.closest("[data-blocked]"));
  const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
  e.preventDefault();
  buttons[(i + (e.shiftKey ? (i < 0 ? 0 : -1) : 1) + buttons.length) % buttons.length]?.focus();
});
