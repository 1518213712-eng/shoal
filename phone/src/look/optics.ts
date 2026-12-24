// 用 wave 和 bend 取桌面坐标；上传一行位移表给着色器，避免每个像素反复算折射。
import { look } from './source';
const { wave: w, refract: r } = look;
export const wave = (x: number, t: number) => Math.round((w.base + w.high.reduce((s, h, i) => s + h * Math.sin(x * w.long[i] + t * w.fast[i]), 0)) / w.snap) * w.snap;
export function bend(u: number) {
  const t = 1 - u;
  if (t <= 0)
    return 0;
  if (t >= 1)
    return r.depth;
  const a = Math.atan(r.slope * t * t / (1 - t ** 3) ** (2 / 3));
  return r.depth * Math.tan(a - Math.asin(Math.sin(a) / r.ior)) / Math.sqrt(r.ior ** 2 - 1);
}
