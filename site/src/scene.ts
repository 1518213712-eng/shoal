/**
 * 一幅用字符印出来的海：月亮（白底时是墨色的太阳）、绕着它游的鱼群、海面和倒影。
 * 整幅画只有一种材料，和软件里鲨鱼身上的格子是同一种：一格一块色，上面压一个字。
 * 先把每一格该多亮算进一张表，再一次印出来，所以鱼游到月亮前面会变成剪影，不用另画。
 * 画面只由尺寸、秒数和选项决定：网页和短片用同一个函数，逐帧渲染也对得上。
 */
export interface SceneOptions {
  theme?: "black" | "white";
  /** 水面的高度，像素。 */
  waterline?: number;
  moonX?: number; moonY?: number; moonSize?: number;
  /** 几条鱼。 */
  school?: number;
  /** 0 散在四处，1 绕成一圈。 */
  gather?: number;
  /** 一格多大，像素。 */
  cell?: number;
  /** 鱼的颜色，按顺序给前几条；不给就是墨色。 */
  hues?: string[];
  /** 整幅画的浓淡，0 到 1。 */
  fade?: number;
}

export const TONES = 12;
const TAU = Math.PI * 2, GLYPHS = "·:-=+*xo#%&@";
const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const ease = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const hash = (x: number, y: number) => { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const noise = (x: number, y: number) => {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  return (hash(i, j) * (1 - a) + hash(i + 1, j) * a) * (1 - b) + (hash(i, j + 1) * (1 - a) + hash(i + 1, j + 1) * a) * b;
};
const cloud = (x: number, y: number) => noise(x, y) * 0.55 + noise(x * 2.1 + 7, y * 2.1 + 3) * 0.3 + noise(x * 4.3 + 1, y * 4.3 + 9) * 0.15;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((n) => n / 16 - 0.47);
type RGB = [number, number, number];
const rgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;

// ---------- 字模：一种颜色一条，横着是由暗到亮的十二档，竖着换四个字，免得同一档看着是平的 ----------
const plates = new Map<string, HTMLCanvasElement>();
export function plate(ink: string, paper: string, size: number) {
  const id = `${ink}${paper}${size}`, had = plates.get(id); if (had) return had;
  if (plates.size > 40) plates.clear();
  const c = document.createElement("canvas"), g = c.getContext("2d")!, a = rgb(ink), b = rgb(paper), gap = size > 9 ? 1 : 0.6;
  c.width = size * TONES; c.height = size * 4;
  g.textAlign = "center"; g.textBaseline = "middle"; g.font = `700 ${size * 0.92}px "SF Mono", ui-monospace, Menlo, monospace`;
  const mix = (k: number) => `rgb(${a.map((v, i) => Math.round(b[i]! + (v - b[i]!) * k)).join()})`;
  for (let n = 0; n < TONES; n++) for (let v = 0; v < 4; v++) {
    const k = (n + 1) / TONES, x = n * size, y = v * size;
    if (n > 1) { g.fillStyle = mix(k * k * 0.9); g.fillRect(x, y, size - gap, size - gap); }
    // 暗处字比底亮，亮处字刻进底里，像阴刻和阳刻
    g.fillStyle = k < 0.55 ? mix(Math.min(1, k * 1.15 + 0.08)) : mix(k * k * 0.9 - 0.3);
    g.fillText(GLYPHS[Math.min(GLYPHS.length - 1, Math.max(0, n + ((v * 5) % 4) - 1))]!, x + (size - gap) / 2, y + size * 0.52);
  }
  plates.set(id, c); return c;
}

/** 从头到尾这一处身子多宽（占身长的比例），俯视：胸鳍往后掠，尾巴收细再张开。 */
function girth(s: number) {
  const body = 0.125 * Math.pow(Math.sin(Math.PI * clamp(s * 0.93 + 0.05)), 0.75) * (1.12 - s * 0.72);
  const fin = s > 0.27 && s < 0.47 ? 0.25 * ease(0.27, 0.42, s) * (1 - ease(0.43, 0.47, s)) : 0;
  const back = s > 0.62 && s < 0.71 ? 0.085 * ease(0.62, 0.69, s) : 0;
  return Math.max(body, fin, back, s > 0.84 ? 0.17 * ease(0.84, 1, s) : 0);
}

let light = new Float32Array(0), dye = new Uint8Array(0);
export function drawScene(ctx: CanvasRenderingContext2D, width: number, height: number, seconds: number, o: SceneOptions = {}) {
  const dark = (o.theme ?? "black") === "black", ink = dark ? "#f0f3f6" : "#0d1014", paper = dark ? "#08090b" : "#f8fafc";
  const cell = o.cell ?? Math.max(6, Math.round(Math.min(width, height) / 124)), line = o.waterline ?? height * 0.74;
  const mr = o.moonSize ?? Math.min(height * 0.36, width * 0.34), mx = o.moonX ?? width * (width < 720 ? 0.6 : 0.71), my = o.moonY ?? line - mr * 0.62, t = seconds;
  const W = Math.ceil(width / cell), H = Math.ceil(height / cell), fade = o.fade ?? 1;
  if (light.length < W * H) { light = new Float32Array(W * H); dye = new Uint8Array(W * H); }
  light.fill(0, 0, W * H); dye.fill(0, 0, W * H);
  const row = Math.round(line / cell);

  // 月亮：几块大的明暗（月海），边上一道一道的刻痕
  for (let j = Math.max(0, Math.floor((my - mr) / cell)); j < Math.min(row, (my + mr) / cell); j++) for (let i = Math.max(0, Math.floor((mx - mr) / cell)); i < Math.min(W, (mx + mr) / cell + 1); i++) {
    const x = ((i + 0.5) * cell - mx) / mr, y = ((j + 0.5) * cell - my) / mr, d = Math.hypot(x, y); if (d > 1) continue;
    const z = Math.sqrt(1 - d * d), u = x / (0.55 + z * 0.45), v = y / (0.55 + z * 0.45); // 越靠边越挤，才像个球
    const sea = ease(0.5, 0.64, cloud(u * 2.3 + 11.3, v * 2.5 + 2.7)), grit = cloud(u * 9 + 31, v * 9 + 17) - 0.5, rim = ease(0.8, 1, d);
    const cut = rim * (Math.sin((x * 0.35 + y) * mr / cell * 1.05) > 0.1 ? 0.3 : 0), shade = ease(-0.5, 1.15, x * 0.62 + y * 0.42);
    light[j * W + i] = clamp(1.04 - sea * 0.27 - cut * 0.6 - shade * 0.24 + grit * 0.42);
  }

  // 海：越近浪越长。月光在水上铺成一条路，被浪一截一截切断
  for (let j = row; j < H; j++) {
    const deep = (j - row) / Math.max(1, H - row), far = 1 / (deep * 5 + 0.22), y = j - row;
    const road = mr * (0.5 + deep * 0.85), sway = Math.sin(y * 0.7 + t * 0.9) * cell * (1 + deep * 5);
    for (let i = 0; i < W; i++) {
      const x = (i + 0.5) * cell, n = noise(x * 0.011 * far + t * 0.16 + y * 3.7, y * 0.83 - t * 0.1), m = noise(x * 0.034 * far - t * 0.24, y * 1.9 + 40);
      const swell = Math.sin(y * 1.9 + x * 0.004 + Math.sin(x * 0.006 + t * 0.25) * 2.4 - t * 0.55), stroke = ease(0.44, 0.68, n * 0.62 + m * 0.26 + swell * 0.17);
      const off = Math.abs(x + sway - mx) / road, lit = Math.max(0, 1 - off * off);
      light[j * W + i] = clamp(stroke * (0.36 * (1 - deep * 0.5) + lit * 0.85 * (1 - deep * 0.3)) + lit * 0.1);
    }
  }

  // 鱼：身子顺着自己游的那条弧弯，游到亮处就压成剪影
  const count = o.school ?? 13, gather = o.gather ?? 1, hues = o.hues ?? [];
  for (let k = 0; k < count; k++) {
    const h1 = hash(k, 11), h2 = hash(k, 23), h3 = hash(k, 37), len = Math.max(mr * (k === 3 ? 0.95 : 0.42 + h1 * 0.42), cell * 18);
    // 只有一条从月亮前面过（两条以上就凑成眼睛嘴巴了），其余绕着月亮；一样快，怎么游都不会叠到一起
    const inner = k === 3, ring = Math.max(1, count > 3 ? count - 1 : count), at0 = k > 3 ? k - 1 : k;
    const wide = inner ? 0.5 : 1.24 + (at0 % 2) * 0.3 + h2 * 0.1 + (1 - gather) * (0.4 + h3 * 1.4);
    const R = mr * wide, a0 = inner ? 4.6 + t * 0.09 : (at0 / ring) * TAU + (h3 - 0.5) * 0.2 + 2.75 + t * 0.07, tilt = inner ? 0.8 : 0.84;
    const N = 22, px: number[] = [], py: number[] = [];
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let n = 0; n <= N; n++) {
      const s = n / N, a = a0 - (s * len) / R, wag = Math.sin(s * 5.2 - t * (2 + h1) + k) * len * 0.055 * s * s, r = R + wag;
      const x = mx + Math.cos(a) * r, y = my + Math.sin(a) * r * tilt; px.push(x); py.push(y);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const pad = len * 0.28;
    for (let j = Math.max(0, Math.floor((y0 - pad) / cell)); j < Math.min(H, (y1 + pad) / cell); j++) for (let i = Math.max(0, Math.floor((x0 - pad) / cell)); i < Math.min(W, (x1 + pad) / cell); i++) {
      const x = (i + 0.5) * cell, y = (j + 0.5) * cell; let best = 1e9, at = 0;
      for (let n = 0; n <= N; n++) { const d = (px[n]! - x) ** 2 + (py[n]! - y) ** 2; if (d < best) { best = d; at = n; } }
      if (at === N && (x - px[N]!) * (px[N]! - px[N - 1]!) + (y - py[N]!) * (py[N]! - py[N - 1]!) > 0) continue; // 尾巴齐着断，不留圆头
      const s = at / N, side = Math.sqrt(best) / len, w = girth(s); if (side > w + (cell / len) * 0.18 || (s > 0.95 && side < 0.045)) continue;
      const p = j * W + i, wet = j >= row, over = light[p]!, spine = 1 - side / Math.max(w, 0.01);
      const own = k < hues.length && k < 8, front = !wet && over > 0.2 && dye[p] === 0;
      if (front) light[p] = spine > 0.55 ? 0.12 : 0.03; // 月亮前面
      else light[p] = ((own ? 0.64 : 0.46) + spine * 0.36 + (hash(i, j + k) - 0.5) * 0.16) * (wet ? 0.8 : 1);
      dye[p] = own && !front ? k + 1 : 255;
    }
  }

  // 印
  ctx.fillStyle = paper; ctx.fillRect(0, 0, width, height);
  const scale = Math.max(1, Math.min(3, ctx.getTransform().a || 1)), size = Math.max(4, Math.round(cell * scale));
  const base = plate(ink, paper, size), tints = hues.slice(0, 8).map((c) => plate(c, paper, size));
  ctx.globalAlpha = fade;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const p = j * W + i, v = light[p]!; if (v < 0.045) continue;
    const n = Math.floor(clamp(v + BAYER[(j & 3) * 4 + (i & 3)]! * 0.11) * TONES) - (dye[p] ? 0 : 1); if (n < 0) continue;
    const from = dye[p] && dye[p] !== 255 ? tints[dye[p]! - 1]! : base;
    ctx.drawImage(from, Math.min(TONES - 1, n) * size, ((i * 7 + j * 3) & 3) * size, size, size, i * cell, j * cell, cell, cell);
  }
  // 水面：和软件顶上那条线一样，一格一格的
  ctx.fillStyle = ink; ctx.globalAlpha = fade * 0.85;
  const dash = cell * 1.5; for (let x = 0; x < width; x += dash) ctx.fillRect(x, row * cell - 2 + Math.round((3 * Math.sin(x * 0.014 + t * 1.1) + 2 * Math.sin(x * 0.037 - t * 0.8)) / 2) * 2, dash - Math.max(1.5, cell * 0.2), Math.max(1.5, cell * 0.22));
  ctx.globalAlpha = 1;
}

/** 网页里的那一幅。离开视口、页面在后台就停；减少动态时只印一张。 */
export function initScene(canvas: HTMLCanvasElement, options: (w: number, h: number) => SceneOptions = () => ({})) {
  const ctx = canvas.getContext("2d", { alpha: false }); if (!ctx) return;
  const root = document.documentElement, calm = matchMedia("(prefers-reduced-motion: reduce)");
  let raf = 0, seen = true, last = 0, w = 0, h = 0;
  const still = () => calm.matches || root.classList.contains("static");
  const paint = (now: number) => { if (w && h) drawScene(ctx, w, h, still() ? 12 : now / 1000 + 12, options(w, h)); };
  // 三十帧就够：浪和鱼都慢，省下的留给滚动
  const frame = (now: number) => { raf = 0; if (now - last > 30) { last = now; paint(now); } wake(); };
  const wake = () => { if (!raf && seen && !document.hidden && !still()) raf = requestAnimationFrame(frame); };
  new ResizeObserver(() => { const r = canvas.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); w = r.width; h = r.height; canvas.width = Math.max(1, Math.round(w * d)); canvas.height = Math.max(1, Math.round(h * d)); ctx.setTransform(d, 0, 0, d, 0, 0); paint(performance.now()); wake(); }).observe(canvas);
  new IntersectionObserver(([e]) => { seen = !!e?.isIntersecting; wake(); }).observe(canvas);
  new MutationObserver(() => paint(performance.now())).observe(root, { attributes: true, attributeFilter: ["data-theme", "class"] });
  document.addEventListener("visibilitychange", wake); calm.addEventListener("change", () => { paint(performance.now()); wake(); });
}
