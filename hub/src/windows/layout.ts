export interface Size { w: number; h: number }
export interface Rect extends Size { x: number; y: number }
export interface Display { id: string; frame: Rect; work: Rect; scale: number }

export const validSize = (s: Size) => !!s && [s.w, s.h].every(n => Number.isFinite(n) && n > 0 && n <= 100_000);
export const validRect = (r: Rect) => validSize(r) && [r.x, r.y].every(n => Number.isFinite(n) && Math.abs(n) <= 1e6);
export const equal = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

export function area(a: Rect, b: Rect) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return Math.max(0, w) * Math.max(0, h);
}

// AX 与 visibleFrame 已经是点。Retina 倍率只用于对齐物理像素，不能再把整块屏幕除以倍率。
export function portrait(current: Rect, screens: Display[], phone: Size, minWidth = 0): Rect {
  if (!validRect(current) || !validSize(phone) || !Number.isFinite(minWidth) || minWidth < 0 ||
      !screens.length || screens.some(d => !validRect(d.frame) || !validRect(d.work) ||
        !Number.isFinite(d.scale) || d.scale < 1 || d.scale > 16)) throw new TypeError("geometry");
  const display = screens.reduce((best, d) => area(current, d.frame) > area(current, best.frame) ? d : best);
  const { work, scale } = display;
  const raw = Math.min(work.w, work.h * phone.w / phone.h);
  const w = Math.min(work.w, Math.max(1, minWidth, Math.round(raw * scale) / scale));
  const inset = Math.floor((work.w - w) * scale / 2) / scale;
  return { x: work.x + inset, y: work.y, w, h: work.h };
}
