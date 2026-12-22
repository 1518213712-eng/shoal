// 吸住的一屏：外面是一段很长的轨道，里面那一屏不动，滚了多远就演到哪里。
import { calm } from "./prefs";

export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
/** 从 a 到 b 之间平滑地由 0 走到 1。 */
export const ease = (a: number, b: number, v: number) => { const k = clamp((v - a) / (b - a)); return k * k * (3 - 2 * k); };
export const hash = (n: number) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };

/**
 * frame(p, t, dt)：p 是演到哪了（0 到 1，带一点惯性），t 是秒。
 * 减少动态时轨道收成一屏，直接画 rest 那一刻，不跟着滚；点了标签（go）就换成那一刻。
 */
export function pin(track: HTMLElement, rest: number, frame: (p: number, t: number, dt: number) => void) {
  let seen = false, raf = 0, last = 0, p = -1;
  const target = () => { const r = track.getBoundingClientRect(), room = r.height - innerHeight; return calm() || room < 8 ? rest : clamp(-r.top / room); };
  const tick = (now: number) => {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016), to = target(); last = now;
    p = p < 0 || calm() || Math.abs(to - p) > 0.6 ? to : p + (to - p) * (1 - Math.exp(-dt * 11));
    frame(p, calm() ? 12 : now / 1000, dt);
    if (seen && !document.hidden && !calm()) raf = requestAnimationFrame(tick);
  };
  const wake = () => { if (!raf && (seen || p < 0)) { last = performance.now(); raf = requestAnimationFrame(tick); } };
  new IntersectionObserver(([e]) => { seen = !!e?.isIntersecting; wake(); }, { rootMargin: "40% 0px" }).observe(track);
  new ResizeObserver(wake).observe(track);
  document.addEventListener("visibilitychange", wake);
  return { wake, /** 滚到演到 k 的那个位置。 */ go: (k: number, smooth = true) => { if (calm()) { rest = k; wake(); } else scrollTo({ top: track.getBoundingClientRect().top + scrollY + (track.offsetHeight - innerHeight) * k, behavior: smooth ? "smooth" : "instant" }); } };
}

/** 画布跟着元素变大变小，坐标按 css 像素写。 */
export function fitCanvas(canvas: HTMLCanvasElement, box: HTMLElement, changed: (w: number, h: number) => void) {
  const g = canvas.getContext("2d")!;
  const run = () => {
    const w = box.clientWidth, h = box.clientHeight, d = Math.min(2, devicePixelRatio || 1); if (!w || !h) return;
    canvas.width = Math.round(w * d); canvas.height = Math.round(h * d); g.setTransform(d, 0, 0, d, 0, 0); changed(w, h);
  };
  new ResizeObserver(run).observe(box);
  return g;
}
