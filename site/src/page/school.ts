// 鱼怎么游。位置都用屏幕像素说，画之前再换成引擎的三维坐标。
import type { Fish, Vec } from "../ocean";
import { VENDORS } from "../vendors";

export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const smooth = (x: number) => { const v = clamp(x); return v * v * (3 - 2 * v); };
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export type Pt = [number, number];
/** x、y 是鱼身中点，len 是鱼长，都是 CSS 像素；dir 朝哪游（屏幕方向，向下为正），z 朝镜头来的分量。 */
export interface Pose { x: number; y: number; len: number; dir: Pt; z?: number; roll?: number; near?: boolean; deep?: number; off?: number; bright?: number; swing?: number }
export interface View { w: number; h: number; day: boolean }

const TAN = Math.tan(Math.PI / 10);
export const CAMERA = { position: [0, 0, 0] as Vec, target: [0, 0, -1] as Vec, fov: 36 };
export const who = (id: string) => VENDORS.find((v) => v.id === id) ?? VENDORS[0]!;

export function fish(id: string, p: Pose, v: View, time: number): Fish {
  const d = p.deep ?? 2.3, high = 2 * d * TAN, u = high / v.h, look = who(id), n = Math.hypot(...p.dir) || 1;
  const seed = VENDORS.indexOf(look) * 2.3;
  return {
    kind: look.kind, color: v.day ? look.day : look.night, near: p.near ?? false, size: p.len * u,
    position: [(p.x - v.w / 2) * u, (v.h / 2 - p.y) * u, -d], direction: [p.dir[0] / n, -p.dir[1] / n, p.z ?? .28],
    roll: p.roll ?? .3, swing: p.swing ?? .075, phase: time * 2.9 + seed, brightness: p.bright ?? 1.12, off: p.off ?? 0
  };
}
export function between(a: Pose, b: Pose, k: number): Pose {
  if (k <= 0) return a; if (k >= 1) return b;
  const e = smooth(k), f = (m: "x" | "y" | "len") => lerp(a[m], b[m], e), g = (m: "z" | "roll" | "deep" | "off" | "bright" | "swing", d: number) => lerp(a[m] ?? d, b[m] ?? d, e);
  // 路上朝着要去的地方，两头各自摆回原来的姿势
  const go = Math.sin(Math.PI * clamp(k)), dx = b.x - a.x, dy = b.y - a.y, far = Math.hypot(dx, dy) || 1, w = go * clamp(far / 260);
  const dir: Pt = [lerp(lerp(a.dir[0], b.dir[0], e), dx / far, w), lerp(lerp(a.dir[1], b.dir[1], e), dy / far * .7, w)];
  return { x: f("x"), y: f("y") - go * Math.min(70, far * .1), len: f("len"), dir, z: g("z", .28) + go * .25, roll: g("roll", .3), deep: g("deep", 2.3), off: g("off", 0), bright: g("bright", 1.12), swing: g("swing", .075) + go * .03, near: e < .5 ? a.near : b.near };
}

/** 一条路：每个点说什么时候到、在哪、多大。点可以是函数，屏在动时鱼也找得到。 */
export interface Key { t: number; at: Pt | (() => Pt | null); len: number; near?: boolean; z?: number }
export class Trip {
  start = -1; private last: Pt = [1, 0]; private held: Pt[] = [];
  constructor(readonly id: string, public keys: Key[], readonly end: "gone" | "hold", readonly then?: () => void) {}
  get long() { return this.keys[this.keys.length - 1]!.t; }
  private point(i: number): Pt { const k = this.keys[clamp(i, 0, this.keys.length - 1)]!; const p = typeof k.at === "function" ? k.at() : k.at; if (p) this.held[i] = p; return p ?? this.held[i] ?? [-999, -999]; }
  /** 返回 null：游完了 */
  pose(now: number): Pose | null {
    if (this.start < 0) this.start = now;
    const t = (now - this.start) / 1000, K = this.keys;
    if (t >= this.long && this.end === "gone") { this.then?.(); return null; }
    let i = 0; while (i < K.length - 2 && t >= K[i + 1]!.t) i++;
    const a = K[i]!, b = K[Math.min(i + 1, K.length - 1)]!, k = b.t > a.t ? clamp((t - a.t) / (b.t - a.t)) : 1;
    const p0 = this.point(i - 1), p1 = this.point(i), p2 = this.point(i + 1), p3 = this.point(i + 2);
    const at = (u: number, c: 0 | 1) => .5 * (2 * p1[c] + (p2[c] - p0[c]) * u + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * u * u + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * u * u * u);
    const e = i === K.length - 2 && this.end === "hold" ? 1 - (1 - k) ** 2 : k;
    const x = at(e, 0), y = at(e, 1), u = Math.min(1, e + .04), dx = at(u, 0) - at(u - .04, 0), dy = at(u, 1) - at(u - .04, 1);
    if (Math.hypot(dx, dy) > .6) { const n = Math.hypot(dx, dy), m = .16; this.last = [lerp(this.last[0], dx / n, m), lerp(this.last[1], dy / n, m)]; }
    const rest = this.end === "hold" ? smooth((t - this.long) / .8) : 0;
    return { x, y: y + rest * Math.sin(now / 700) * 4, len: lerp(a.len, b.len, smooth(k)), dir: this.last, z: lerp(a.z ?? .25, b.z ?? .25, k), near: a.near ?? true, swing: lerp(.1, .05, rest), bright: 1.2 };
  }
}

// 结尾那条巨鲨：身体和鳍按横向切片排，长度以整条鲨鱼为一
const ROWS: [number, number, number][] = [
  [-.142, .545, .605], [-.118, .515, .615], [-.091, .462, .655], [-.064, .37, .81], [-.032, .205, .918], [0, .165, .983], [.032, .225, .949], [.064, .375, .863], [.089, .55, .70], [.112, .53, .625], [.133, .515, .59]
];
// 尾巴：尾柄叠三条，上下两片尾叶根上两股、到尖上收成一股。只排一条宽，缩小以后就像断开了
const TAIL: [number, number, number, number][] = [
  [.188, -.017, .085, .12], [.196, .017, .085, -.12], [.140, 0, .085, 0],
  [.118, -.036, .080, .95], [.084, -.074, .080, 1.05], [.053, -.113, .076, 1.15], [.027, -.150, .066, 1.25], [.099, -.034, .070, .9], [.067, -.072, .066, 1.05], [.040, -.110, .056, 1.15],
  [.122, .033, .076, -.9], [.092, .068, .072, -1], [.066, .101, .060, -1.1], [.103, .029, .062, -.85], [.076, .063, .054, -1]
];
/** k 0 散在四面，1 排成。top 是巨鲨中线在画面里的高度。 */
export function giant(v: View, k: number, top: number, wide: number, time: number, small: boolean): Fish[] {
  const out: Fish[] = [], put = (x: number, y: number, long: number, tilt: number) => {
    const i = out.length, a = i * 2.4, late = clamp((k - (i % 7) * .035) / .79), far = (1 - smooth(late)) * 1.1;
    // 手机上横着游来：从上下来的会压过标题和图标
    const ax = small ? Math.sign(Math.cos(a)) * (.75 + .3 * Math.abs(Math.sin(a))) : Math.cos(a) * .8, ay = small ? 0 : Math.sin(a) * .8;
    const px = v.w / 2 + (x - .5) * wide + far * ax * v.w, py = top + y * .94 * wide + far * ay * v.h;
    const f = fish(VENDORS[(i * 5) % 9]!.id, { x: px + Math.sin(time * .8 + i) * 2, y: py + Math.cos(time * .7 + i * 1.7) * 1.6, len: long * wide, dir: [1, tilt], z: 0, roll: .03, deep: 2 + (i % 6) * .18, near: true, bright: .82 }, v, time);
    f.phase = time * 2 + i; out.push(f);
  };
  for (const [x, y, len, tilt] of TAIL) put(x, y, len * 1.55, tilt);
  for (const [y, left, right] of ROWS) {
    const count = Math.max(1, Math.round((right - left) / (small ? .127 : .087))), len = (right - left) / count;
    for (let j = 0; j < count; j++) put(left + len * (j + .5), y, len * 1.47, -.09 * Math.sin(out.length));
  }
  return out;
}
