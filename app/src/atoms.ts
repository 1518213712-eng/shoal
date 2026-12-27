// 发送的那一下：这句话在原来的位置碎成格子，游到接活的那条鲨鱼身上。
// 说明白两件事：发出去了，交给了谁。飞的时候什么都不挡，也不等它，话早就发了。
const MOST = 900, FLY = 620, HOLD = 130, SPREAD = 260;
interface Atom { x: number; y: number; wait: number; bow: number; far: number }
/** 短句子碎得细一点，碎开那一下还认得出是哪几个字；长的粗一点，免得一大片。 */
const gridOf = (text: string) => (text.length <= 60 ? 2 : 3);
export interface Spot { x: number; y: number }

/** 一把格子：每个从哪儿出发、晚多久、弯多少。从右往左走，右边（离鲨鱼近）的先动。 */
export function atomsOf(ink: Uint8ClampedArray, w: number, h: number, left: number, top: number, grid: number, rand = Math.random): Atom[] {
  const all: [number, number][] = [];
  let x1 = 0;
  // 蓄水池抽样让每个字都有同样的机会，长文本也只保留 MOST 个坐标。
  let count = 0;
  for (let y = 1; y < h; y += grid) for (let x = 1; x < w; x += grid) {
    if (ink[(y * w + x) * 4 + 3]! <= 96) continue;
    count++;
    const index = count <= MOST ? count - 1 : Math.floor(rand() * count);
    if (index < MOST) all[index] = [x, y];
    if (x > x1) x1 = x;
  }
  return all.map(([x, y]) => ({ x: left + x, y: top + y, wait: ((x1 - x) / Math.max(1, x1)) * SPREAD + rand() * 60, bow: rand() * 2 - 1, far: rand() }));
}

/** 输入框里看得见的字，照原样描一遍。换行交给浏览器排，自己算总会差一点。 */
function trace(field: HTMLTextAreaElement): { ink: Uint8ClampedArray; w: number; h: number; left: number; top: number } | null {
  const box = field.getBoundingClientRect(), css = getComputedStyle(field), text = field.value.slice(0, 1200);
  const w = Math.ceil(box.width), h = Math.ceil(box.height); if (!w || !h || !text.trim()) return null;
  const twin = document.createElement("div"), node = document.createTextNode(text);
  for (const k of ["font", "letterSpacing", "lineHeight", "padding", "textAutospace", "wordBreak"] as const) (twin.style as unknown as Record<string, string>)[k] = (css as unknown as Record<string, string>)[k] ?? "";
  Object.assign(twin.style, { position: "fixed", visibility: "hidden", left: `${box.left}px`, top: `${box.top - field.scrollTop}px`, width: `${field.clientWidth}px`, boxSizing: "border-box", whiteSpace: "pre-wrap", overflowWrap: "break-word" });
  twin.append(node); document.body.append(twin);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!; g.font = css.font; g.fillStyle = "#000";
  // 这个高度是整个字体的，量哪个字都一样
  const up = g.measureText("x").fontBoundingBoxAscent, range = document.createRange();
  let at = 0;
  for (const ch of text) {
    range.setStart(node, at); at += ch.length; range.setEnd(node, at);
    if (!ch.trim()) continue;
    const r = range.getBoundingClientRect();
    if (r.bottom <= box.top) continue; if (r.top >= box.bottom) break;
    g.fillText(ch, r.left - box.left, r.top - box.top + up);
  }
  twin.remove();
  return { ink: g.getImageData(0, 0, w, h).data, w, h, left: box.left, top: box.top };
}

let stage: HTMLCanvasElement | null = null, frame = 0;
/** 起飞。to 每帧问一次鲨鱼游到哪儿了；现在就没处可去的返回 false，由外面用别的方式说「发出去了」。 */
export function scatter(field: HTMLTextAreaElement, to: () => Spot | null, ink: string, color: string, landed: (at: Spot) => void): boolean {
  let aim = to(); if (!aim) return false;
  const seen = trace(field), grid = gridOf(field.value.trim()), atoms = seen && atomsOf(seen.ink, seen.w, seen.h, seen.left, seen.top, grid); if (!atoms?.length) return false;
  // 占位文字等格子走了再出来，不和它们叠在一起
  field.classList.add("sent"); setTimeout(() => field.classList.remove("sent"), HOLD + SPREAD);
  cancelAnimationFrame(frame); stage?.remove();
  const c = stage = document.createElement("canvas"), d = Math.min(2, devicePixelRatio || 1), g = c.getContext("2d")!;
  c.className = "atoms"; c.setAttribute("aria-hidden", "true"); c.width = innerWidth * d; c.height = innerHeight * d; document.body.append(c);
  const from = performance.now(), over = HOLD + SPREAD + 60 + FLY; let told = false;
  const draw = (now: number) => {
    const t = now - from; aim = to() ?? aim!;
    if (!told && t > HOLD + FLY * 0.96) { told = true; landed(aim); }
    if (t > over) { c.remove(); if (stage === c) stage = null; return; }
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, innerWidth, innerHeight);
    for (const a of atoms) {
      const k = Math.max(0, Math.min(1, (t - HOLD - a.wait) / FLY)); if (k >= 1) continue;
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2, dx = aim.x - a.x, dy = aim.y - a.y, L = Math.hypot(dx, dy) || 1;
      // 弧线往上拱：先浮起来，再冲下去；每粒弯得不一样，看着是一群，不是一束
      const arc = Math.sin(e * Math.PI) * (0.1 + 0.1 * a.far) * L, side = Math.sin(e * Math.PI) * a.bow * 26;
      const x = a.x + dx * e - (dy / L) * side, y = a.y + dy * e + (dx / L) * side - arc, s = k <= 0 ? grid * 0.8 : 2.8 - e;
      g.globalAlpha = k > 0.9 ? (1 - k) * 10 : 1; g.fillStyle = k <= 0.04 ? ink : color;
      g.fillRect(x, y, k > 0.05 && k < 0.9 ? s * 1.9 : s, s);
    }
    frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);
  return true;
}
