/** 短片的一帧：给第几秒，画出那一刻。画面只有两种材料：scene.ts 印的海，和 shoot.mjs 拍的真实界面。 */
import { drawScene, type SceneOptions } from "../../src/scene";
type Rect = [number, number, number, number]; type Mark = { name: string; at: number; x?: number; y?: number };
interface Take { w: number; h: number; dpr: number; log: Mark[]; trail: [number, number, number][]; frames: number[] }
declare const FILM: { tall: boolean; en: boolean; desk: Take; phone: Take };
const { tall, en, desk, phone } = FILM, W = tall ? 1080 : 1920, H = tall ? 1920 : 1080, BEAT = 0.8, CELL = tall ? 10 : 9;
const cv = document.querySelector("canvas")!, g = cv.getContext("2d", { alpha: false })!; cv.width = W; cv.height = H; g.imageSmoothingQuality = "high";
const lay = document.createElement("canvas"); lay.width = W; lay.height = H; const l = lay.getContext("2d")!;
const HUES = ["#e07a52", "#19b98a", "#4b8bff"], serif = "Serif", INK = { black: "#f0f3f6", white: "#0d1014" }, BG = { black: "#08090b", white: "#f8fafc" };
const clamp = (v: number) => Math.min(1, Math.max(0, v)), mix = (a: number, b: number, k: number) => a + (b - a) * k;
const ease = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2; };
const out = (a: number, b: number, x: number) => 1 - (1 - clamp((x - a) / (b - a))) ** 4;
const hash = (x: number, y: number) => { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** 折线：[[拍, 值], …]，段内缓动。 */
const path = (b: number, pts: [number, number][], soft = true) => { let i = 0; while (i < pts.length - 2 && b >= pts[i + 1]![0]) i++; const [p, q] = [pts[i]!, pts[i + 1]!]; return mix(p[1], q[1], soft ? ease(p[0], q[0], b) : clamp((b - p[0]) / (q[0] - p[0]))); };
const rects = (b: number, pts: [number, Rect][]): Rect => [0, 1, 2, 3].map((k) => path(b, pts.map(([t, r]) => [t, r[k]!]))) as Rect;
const at = (t: Take, name: string) => t.log.find((m) => m.name === name)?.at ?? 0;

// ---------- 素材 ----------
const cache = new Map<string, ImageBitmap>();
async function still(kind: "desk" | "phone", ms: number) {
  const list = (kind === "desk" ? desk : phone).frames; let a = 0, z = list.length - 1;
  while (a < z) { const m = (a + z + 1) >> 1; if (list[m]! <= ms) a = m; else z = m - 1; }
  const id = `${kind}/${list[a]}`; let im = cache.get(id);
  if (!im) { for (let n = 0; !im; n++) try { im = await createImageBitmap(await (await fetch(`/${id}`)).blob()); } catch (e) { if (n > 4) throw new Error(`读不了 ${id}：${e}`); await new Promise((r) => setTimeout(r, 200)); } // 同时开几个浏览器时偶尔解码失败，再试就好
    if (cache.size > 6) { const [k, v] = cache.entries().next().value!; v.close(); cache.delete(k); } cache.set(id, im); }
  return im;
}
/** 把界面的一块（css 像素）铺到画面的一块上，连同光标。 */
function lens(c: CanvasRenderingContext2D, im: ImageBitmap, r: Rect, d: Rect, ms = -1) {
  const k = desk.dpr, [x, y, w] = r, h = w * d[3] / d[2], yy = Math.min(y, desk.h - h), s = d[2] / w;
  c.drawImage(im, x * k, yy * k, w * k, h * k, d[0], d[1], d[2], d[3]);
  if (ms < 0 || !desk.trail.length) return;
  let i = desk.trail.findIndex((p) => p[0] > ms); if (i < 0) i = desk.trail.length; if (i === 0) return;
  const p = desk.trail[i - 1]!, q = desk.trail[Math.min(i, desk.trail.length - 1)]!, f = q[0] - p[0] > 0 && q[0] - p[0] < 200 ? clamp((ms - p[0]) / (q[0] - p[0])) : 0;
  const cx = d[0] + (mix(p[1], q[1], f) - x) * s, cy = d[1] + (mix(p[2], q[2], f) - yy) * s, z = Math.min(2.6, s * 1.25);
  c.save(); c.beginPath(); c.rect(...d); c.clip(); c.translate(cx, cy); c.scale(z, z); c.beginPath(); for (const [a, b] of [[0, 0], [0, 16.5], [4, 12.8], [6.6, 18.8], [9.2, 17.7], [6.6, 11.8], [12, 11.8]] as const) c.lineTo(a, b); c.closePath(); c.fillStyle = "#0b0d10"; c.strokeStyle = "#fff"; c.lineWidth = 1.3; c.fill(); c.stroke(); c.restore();
}
const step = (x: number, t: number) => Math.round((3 * Math.sin(x * 0.014 + t * 1.1) + 2 * Math.sin(x * 0.037 - t * 0.8)) / 2) * 3;
/** 把 lay 里的画面放到水面以下；水面升降就是转场。 */
function below(level: number, t: number, theme: "black" | "white" = "black", alpha = 1) {
  const dash = CELL * 1.5; g.save(); g.beginPath();
  for (let x = 0; x < W; x += dash) { const y = level + step(x, t); g.rect(x, y, dash + 1, H - y); }
  g.clip(); g.globalAlpha = alpha; g.drawImage(lay, 0, 0); g.restore();
  if (level > -20 && level < H) { g.fillStyle = INK[theme]; g.globalAlpha = 0.9; for (let x = 0; x < W; x += dash) g.fillRect(x, level + step(x, t) - 2, dash - 2.5, 2.6); g.globalAlpha = 1; }
}
/** 字符涟漪：一圈一圈往外走的格子。 */
function ring(x: number, y: number, p: number, color: string, reach: number) {
  if (p <= 0 || p >= 1) return; const R = reach * (1 - (1 - p) ** 2.2), c = CELL * 1.25, a = (1 - p) ** 1.3;
  g.font = `700 ${c}px Mono`; g.textAlign = "center"; g.textBaseline = "middle";
  for (const [k, off] of [[1, 0], [0.55, 0.2], [0.28, 0.38]] as const) { const r = R * (1 - off); if (r < c) continue;
    for (let j = Math.floor((y - r) / c); j <= (y + r) / c; j++) for (let i = Math.floor((x - r) / c); i <= (x + r) / c; i++) { const d = Math.abs(Math.hypot((i + 0.5) * c - x, ((j + 0.5) * c - y) * 1.5) - r); if (d > c * 0.75) continue; const h = hash(i, j); g.globalAlpha = a * k * (0.45 + h * 0.55); g.fillStyle = color; if (h > 0.45) g.fillRect(i * c, j * c, c - 1.5, c - 1.5); else g.fillText("+*x=#%"[Math.floor(h * 13)]!, (i + 0.5) * c, (j + 0.5) * c); } }
  g.globalAlpha = 1;
}
/** 字幕：衬线大字，一个一个浮上来，走的时候一起沉下去。 */
function say(lines: string[], b: number, from: number, to: number, x: number, y: number, size: number, color: string) {
  if (b < from || b > to) return; const gone = ease(to - 0.6, to, b); let n = 0; g.textAlign = "left"; g.textBaseline = "alphabetic"; g.fillStyle = color; g.font = `400 ${size}px ${serif}`;
  lines.forEach((line, row) => { let cx = x; for (const ch of line) { const p = out(from + n * (en ? 0.035 : 0.085), from + n * (en ? 0.035 : 0.085) + 1, b); g.globalAlpha = p * (1 - gone); g.fillText(ch, cx, y + row * size * 1.34 + (1 - p) * size * 0.35 + gone * 14); cx += g.measureText(ch).width * (en ? 1 : 0.99); n++; } }); g.globalAlpha = 1;
}
const sea = (c: CanvasRenderingContext2D, t: number, o: SceneOptions) => drawScene(c, W, H, t + 9, { cell: CELL, school: 11, ...o });
const round = (c: CanvasRenderingContext2D, r: Rect, k: number) => { c.beginPath(); c.roundRect(...r, k); };

// ---------- 分镜，单位是拍（0.8 秒）----------
const T = (zh: string[], e: string[]) => (en ? e : zh), SZ = tall ? (en ? 66 : 74) : (en ? 62 : 70), CX = tall ? 84 : 120;
const MOON = tall ? { x: 0.56 * W, r: 0.45 * W, line: 0.73 * H } : { x: 0.715 * W, r: 0.42 * H, line: 0.76 * H };
/** 竖版里界面在水面以下这块地方，上面留给天和字幕。 */
const TOP = 560, POOL: Rect = [0, TOP - 10, W, 1330], WIDE: Rect = [0, TOP - 10, W, 1105];
function pool(t: number, theme: "black" | "white" = "black") { // 竖版界面镜头的底：半个月亮浮在水面上
  sea(g, t, { theme, waterline: TOP, moonX: W * 0.76, moonY: TOP + 110, moonSize: 215, school: 0, fade: 0.9 });
}
function melt(theme: "black" | "white", box = POOL) { const y = box[1] + box[3], f = l.createLinearGradient(0, y - 130, 0, y); f.addColorStop(0, BG[theme] + "00"); f.addColorStop(1, BG[theme]); l.fillStyle = f; l.fillRect(0, y - 130, W, 132); l.fillStyle = BG[theme]; l.fillRect(0, y, W, H - y); }

export async function frame(t: number) {
  const b = t / BEAT, full: Rect = tall ? POOL : [0, 0, W, H]; l.clearRect(0, 0, W, H); g.globalAlpha = 1;
  const S = at(desk, "send"), A = at(desk, "ask"), Y = at(desk, "allow"), TH = at(desk, "theme");
  if (b < 14) {
    // 一、夜里，月亮升起；水面涨上来，水下就是输入框
    const up = out(0.2, 7.5, b), lv = path(b, [[6.4, MOON.line], [8.6, tall ? TOP : -40]]);
    if (b < 8.6) sea(g, t, { moonX: MOON.x, moonSize: MOON.r * mix(0.8, 1, up), moonY: MOON.line + MOON.r * mix(1.05, -0.5, up), waterline: lv, fade: ease(0, 1.4, b) }); else if (tall) pool(t);
    if (tall && b >= 6.4) { const k = ease(6.4, 8.6, b); if (k < 1) { g.globalAlpha = k; } }
    g.globalAlpha = 1;
    if (b > 6.4) {
      const ms = path(b, [[6.4, 0], [8, 500], [12.2, at(desk, "typed") + 100], [13, S], [14, S + 420]], false), im = await still("desk", ms);
      const r = tall ? rects(b, [[7, [350, 300, 420, 0]], [11.6, [358, 320, 390, 0]], [13, [728, 320, 390, 0]]]) : rects(b, [[6.4, [340, 480, 580, 0]], [11.4, [346, 546, 470, 0]], [13, [330, 390, 800, 0]]]);
      lens(l, im, r, full, ms); if (tall) melt("black"); below(lv, t, "black", ease(6.6, 7.8, b));
      const px = full[0] + (1077 - r[0]) * full[2] / r[2], hh = r[2] * full[3] / full[2], py = full[1] + (765 - Math.min(r[1], 810 - hh)) * full[2] / r[2];
      ring(px, py, (b - 13) / 2.2, INK.black, W * 0.9);
    }
    say(T(["夜里，", "你说了一句话。"], ["One night,", "you said", "one sentence."]), b, 2, 7, CX, tall ? 330 : 400, SZ, INK.black);
  } else if (b < 22) {
    // 二、水面落下去，鱼群散开，三条带着颜色的各走各的
    const lv = path(b, [[14, tall ? TOP : -40], [16, MOON.line]]), go = ease(16, 21.6, b), dive = ease(20.4, 22, b);
    sea(g, t, { moonX: mix(MOON.x, tall ? W * 0.5 : W * 0.6, go), moonSize: MOON.r * mix(1, 0.62, go), moonY: MOON.line - MOON.r * mix(0.5, 0.34, go), waterline: b < 16 ? lv : mix(MOON.line, tall ? TOP : -40, dive), gather: 1 - go * 0.75, hues: HUES, fade: 1 });
    if (b < 16) { const ms = S + 420 + (b - 14) * 500; lens(l, await still("desk", ms), tall ? [728, 320, 390, 0] : [330, 390, 800, 0], full, ms); if (tall) melt("black"); below(lv, t, "black", 1 - ease(14.4, 15.8, b)); const s = tall ? W / 390 : W / 800, hh = (tall ? 390 : 800) * full[3] / full[2]; ring(full[0] + (1077 - (tall ? 728 : 330)) * s, full[1] + (765 - Math.min(tall ? 320 : 390, 810 - hh)) * s, (b - 13) / 2.2, INK.black, W * 0.9); }
    if (dive > 0) { await busy(b, t); below(mix(MOON.line, tall ? TOP : -40, dive), t, "black", ease(20.6, 21.6, b)); }
    say(T(["它们分头去做。"], ["They split up."]), b, 16, 20.8, CX, tall ? 330 : 300, SZ, INK.black);
  } else if (b < 30) { // 三、真实的派活：先看一行一行派出去，再看几家同时在忙
    if (tall) pool(t); await busy(b, t); below(tall ? TOP : -40, t);
  } else if (b < 38.6) { // 四、音乐收住，它停下来等你
    const ms = path(b, [[30, A], [33, Y - 1250], [36, Y], [38.6, Y + 1700]], false), im = await still("desk", ms), k = ease(30, 31.4, b), lift = ease(37.6, 38.6, b);
    if (tall) { pool(t); lens(l, im, rects(b, [[30, [272, 100, 780, 0]], [35, [272, 330, 560, 0]], [37, [272, 330, 560, 0]], [38.6, [272, 60, 780, 0]]]), WIDE, ms); melt("black", WIDE); below(TOP, t); }
    else {
      sea(g, t, { waterline: H * 0.86, moonX: W * 0.2, moonY: H * 1.1, moonSize: H * 0.3, school: 0, fade: 0.55 });
      const d: Rect = [mix(0, 640, k), mix(0, 175, k), mix(W, 1220, k), mix(H, 700, k)], r = rects(b, [[30, [250, 60, 1190, 0]], [31.4, [276, 380, 760, 0]], [35.6, [276, 420, 700, 0]], [37, [276, 380, 760, 0]], [38.6, [276, 200, 760, 0]]]);
      g.save(); round(g, d, 22 * k); g.clip(); lens(g, im, r, d, ms); g.restore(); g.strokeStyle = "rgba(240,243,246,.2)"; g.lineWidth = 1.5; round(g, d, 22 * k); if (k > 0.5) g.stroke();
      if (b > 36) { const s = d[2] / r[2], m = desk.log.find((x) => x.name === "allow")!, hh = r[2] * d[3] / d[2]; ring(d[0] + (m.x! - r[0]) * s, d[1] + (m.y! - Math.min(r[1], 810 - hh)) * s, (b - 36) / 1.8, "#ffc24b", 520); }
    }
    if (tall && b > 36) { const m = desk.log.find((x) => x.name === "allow")!, s = W / 560; ring((m.x! - 272) * s, WIDE[1] + (m.y! - Math.min(330, 810 - 560 * WIDE[3] / W)) * s, (b - 36) / 1.8, "#ffc24b", 560); }
    say(tall ? T(["要动手的时候，", "它停下来，等你点头。"], ["Before it acts,", "it waits for your nod."]) : T(["要动手的时候，", "它停下来，", "等你点头。"], ["Before it acts,", "it stops", "and waits", "for your nod."]), b, 31.2, 38.4, CX, tall ? 270 : en ? 400 : 450, SZ, INK.black); void lift;
  } else if (b < 44) { // 五、手机从水里浮起来
    const up = out(38.6, 41, b) - ease(43, 44, b) * 1.1, lv = tall ? 1520 : H * 0.84, ph = tall ? 1290 : 1000, pw = ph * phone.w / phone.h, px = tall ? (W - pw) / 2 : 1130, py = mix(H + 40, tall ? 500 : 130, up);
    sea(g, t, { waterline: lv, moonX: tall ? W * 0.5 : px + pw / 2, moonY: lv - (tall ? 380 : 300), moonSize: tall ? 500 : 440, school: 7, fade: 0.8 });
    const im = await still("phone", path(b, [[38.6, 0], [42, at(phone, "tap")], [44, at(phone, "tap") + 1600]], false)), d: Rect = [px, py, pw, ph];
    const mask = lv + CELL * 4; g.save(); g.beginPath(); for (let x = 0; x < W; x += CELL * 1.5) g.rect(x, 0, CELL * 1.5 + 1, mask + step(x, t) * 2); g.clip();
    round(g, [px - 12, py - 12, pw + 24, ph + 24], 58); g.fillStyle = "#050607"; g.fill(); g.strokeStyle = "rgba(240,243,246,.5)"; g.lineWidth = 2; g.stroke(); round(g, d, 46); g.clip(); g.drawImage(im, ...d); g.restore();
    const box = (phone.log.find((m) => m.name === "tap") as { box?: Rect })?.box; if (box) ring(px + (box[0] + box[2] / 2) * pw / phone.w, py + (box[1] + box[3] / 2) * ph / phone.h, (b - 42) / 1.7, "#ffc24b", 460);
    say(T(["你不在电脑前，", "也行。"], ["Even when", "you are away."]), b, 39.4, 43.6, CX, tall ? 270 : 470, SZ, INK.black);
  } else if (b < 49.4) { // 六、都回来了；天一格一格亮起来
    const near = ease(43.6, 47, b), lv0 = MOON.line, dive = ease(48, 49.4, b), lv = mix(lv0, tall ? TOP : -40, dive);
    const o: SceneOptions = { moonX: MOON.x, moonSize: MOON.r, moonY: MOON.line - MOON.r * 0.5, waterline: lv, gather: mix(0.2, 1, near), hues: HUES };
    const day = ease(45.6, 48.2, b);
    if (day < 1) sea(g, t, { ...o, theme: "black" });
    if (day > 0) {
      sea(l, t, { ...o, theme: "white" }); const c = CELL * 4, far = Math.hypot(W, H) * 0.9;
      if (day >= 1) g.drawImage(lay, 0, 0); else { g.save(); g.beginPath(); for (let j = 0; j * c < H; j++) for (let i = 0; i * c < W; i++) if (Math.hypot(i * c - MOON.x, j * c - o.moonY!) / far + (hash(i, j) - 0.5) * 0.22 < day * 1.25 - 0.12) g.rect(i * c, j * c, c, c); g.clip(); g.drawImage(lay, 0, 0); g.restore(); }
    }
    if (dive > 0) { l.clearRect(0, 0, W, H); await back(b, TH); below(lv, t, "white", ease(48.1, 49, b)); }
    say(T(["天亮时，", "它们都回来了。"], ["By dawn,", "they were", "all back."]), b, 44.2, 48.4, CX, tall ? 330 : 400, SZ, day > 0.55 ? INK.white : INK.black);
  } else {
    // 七、结果；水面落下，剩一片海和名字
    const lv = path(b, [[51.6, tall ? TOP : -40], [53.2, MOON.line]]);
    if (b < 51.6 && tall) pool(t, "white"); else sea(g, t, { theme: "white", moonX: tall ? MOON.x : W * 0.74, moonSize: MOON.r * 0.82, moonY: MOON.line - MOON.r * 0.4, waterline: lv, hues: HUES });
    if (b < 53.2) { await back(b, TH); below(lv, t, "white", 1 - ease(52, 53, b)); }
    const p = out(52.6, 54.4, b); g.fillStyle = INK.white; g.globalAlpha = p; g.textAlign = "left"; g.textBaseline = "alphabetic"; g.font = `600 ${tall ? 250 : 230}px ${serif}`; g.fillText(en ? "Shoal" : "群游", CX - 12, (tall ? 430 : 470) + (1 - p) * 40); g.globalAlpha = 1;
    say(T(["一句话，大家分头做。"], ["One sentence, many hands."]), b, 53.6, 99, CX, tall ? 560 : 590, tall ? 62 : 54, INK.white);
  }
}
/** 派活那一段：一行一行派出去，然后几家同时在忙。 */
async function busy(b: number, _t: number) {
  const full: Rect = tall ? POOL : [0, 0, W, H], A = at(desk, "ask"), Y = at(desk, "allow");
  if (b < 25) lens(l, await still("desk", path(b, [[20.4, A - 3600], [25, A - 60]], false)), tall ? rects(b, [[20.4, [280, 60, 640, 0]], [25, [290, 80, 560, 0]]]) : rects(b, [[20.4, [280, 60, 860, 0]], [25, [285, 100, 740, 0]]]), full);
  else lens(l, await still("desk", path(b, [[25, Y + 1500], [30, Y + 7200]], false)), tall ? rects(b, [[25, [1034, 40, 406, 0]], [29.6, [1034, 230, 406, 0]]]) : rects(b, [[25, [880, 40, 560, 0]], [27, [880, 110, 560, 0]], [29.4, [0, 0, 1440, 0]]]), full);
  if (tall) melt("black");
}
async function back(b: number, theme: number) {
  lens(l, await still("desk", theme + 1500 + (b - 48) * 200), tall ? rects(b, [[48, [288, 200, en ? 788 : 700, 0]], [52, [292, 230, en ? 764 : 640, 0]]]) : rects(b, [[48, [270, 300, 880, 0]], [52, [286, 340, en ? 800 : 700, 0]]]), tall ? WIDE : [0, 0, W, H]); if (tall) melt("white", WIDE);
}
export const SECONDS = 57 * BEAT + 0.8;
