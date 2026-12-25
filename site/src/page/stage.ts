// 台上的三块屏：每章一组站位，中间那一屏的滚动距离里走过去。停稳就换成整数像素的平面变换，字才不虚。
import { clamp, lerp, smooth } from "./school";

export interface Spot3 { x: number; y: number; s: number; dim?: number; gone?: number }
export interface Station { mac: Spot3; phone: Spot3; other: Spot3 }
type Name = keyof Station;
const SIZE = { mac: [1144, 744], other: [1144, 744], phone: [414, 868] } as const;
export const CHAPTERS = ["hero", "night", "phone", "app", "others", "nod"] as const;

/** 站位都按窗口宽高算。u 让 1180×820 和 1920×1080 看到同一个构图。 */
export function stations(w: number, h: number, m: number): Station[] {
  const u = Math.min(w / 1440, h / 900), mw = (px: number) => px * u / 1144, ph = (px: number) => px * u / 868;
  const top = 72 + .034 * h, k = Math.min(1.12, u);
  const heroTop = Math.max(h - 744 * mw(985) * .955, 318 * u + (1 - k) * 60);
  const hero: Station = {
    mac: { x: m, y: heroTop, s: mw(985) },
    phone: { x: w - m * .62 - 414 * ph(575), y: h - 575 * u - 14, s: ph(575) },
    other: { x: w * 1.05, y: h * .4, s: mw(560), gone: 1 }
  };
  const nw = mw(850), night: Station = {
    mac: { x: w - m * 1.5 - 850 * u, y: top + 10 * u, s: nw },
    phone: { x: w - m * .42 - 414 * ph(590), y: h - 590 * u - 96 * Math.min(1, u), s: ph(590) },
    other: { x: w * 1.05, y: h * .4, s: mw(560), gone: 1 }
  };
  const tall = Math.min(770 * u, h - 96), hand: Station = {
    mac: { x: w * .375, y: h * .15, s: mw(1000), dim: .22 },
    phone: { x: w * .835 - 414 * tall / 868 / 2, y: h - tall - (h - 80 - tall) / 2, s: tall / 868 },
    other: { x: w * 1.05, y: h * .3, s: mw(560), gone: 1 }
  };
  // App 那一章：锁着的 Mac 在后面，手机一部部从前面过
  const app: Station = {
    mac: { x: w * .47, y: h * .20, s: mw(980), dim: .12 },
    phone: { x: w * .9, y: h * 1.12, s: tall / 868, gone: 1 },
    other: { x: w * 1.05, y: h * .3, s: mw(560), gone: 1 }
  };
  const two: Station = {
    mac: { x: m * .8, y: h - 744 * mw(780) - 26 * u, s: mw(780) },
    phone: { x: w * .7, y: h * 1.12, s: ph(560), gone: 1 },
    other: { x: w - m * .7 - 600 * u, y: h * .3, s: mw(600) }
  };
  const nod: Station = {
    mac: { x: m + Math.min(.25 * w, 390 * Math.max(1, u)) + 22 * u, y: h - 744 * mw(1060) - 24 * u, s: mw(1060) },
    phone: { x: w - 16 * u - 414 * ph(496), y: h - 496 * u - 60 * u, s: ph(496) },
    other: { x: w * 1.1, y: h * .1, s: mw(600), gone: 1 }
  };
  return [hero, night, hand, app, two, nod];
}

export function createStage(root: HTMLElement) {
  const el = Object.fromEntries((["mac", "phone", "other"] as const).map((n) => [n, document.getElementById(n === "phone" ? "phone-dev" : n)!])) as Record<Name, HTMLElement>;
  const shade = {} as Record<Name, HTMLElement>, mirror = {} as Record<Name, HTMLImageElement>;
  for (const n of ["mac", "phone", "other"] as const) {
    const slab = el[n].querySelector(".slab")!;
    // 侧面：几层一样大的板往后叠，转身时看得见厚度
    for (let i = 1; i <= 6; i++) { const p = document.createElement("i"); p.style.transform = `translateZ(${-i * 4}px)`; slab.append(p); }
    shade[n] = document.createElement("div"); shade[n].className = "shade"; el[n].querySelector(".case")!.append(shade[n]);
    const box = document.createElement("div"); box.className = "mirror"; mirror[n] = new Image(); mirror[n].alt = ""; box.append(mirror[n]); el[n].append(box);
  }
  let all: Station[] = [], w = 0, h = 0, still = false, last = "";
  const at = {} as Record<Name, Spot3>;
  const lean = { x: 0, y: 0, to: [0, 0] as [number, number], when: -9e9 };
  const range = (p: number, a: number, b: number) => smooth((p - a) / (b - a));
  return {
    el, at, mirror,
    size(width: number, height: number, m: number) { w = width; h = height; all = stations(w, h, m); last = ""; },
    station: (i: number) => all[clamp(i, 0, all.length - 1)]!,
    /** 鼠标在水里动，两块屏跟着偏一点；碰到屏或停下来就摆正。 */
    nudge(x: number, y: number, over: boolean, now: number) { lean.to = over ? [0, 0] : [(y / h - .5) * -4, (x / w - .5) * 5]; if (!over) lean.when = now; },
    /** i 在哪一站，p 往下一站走了多少，lift 首屏那段跟着页面往上走。返回还在动没有。 */
    place(i: number, p: number, lift: number, enter: number, now: number): boolean {
      if (now - lean.when > 500) lean.to = [0, 0];
      lean.x += (lean.to[0] - lean.x) * .09; lean.y += (lean.to[1] - lean.y) * .09;
      if (Math.abs(lean.x) + Math.abs(lean.y) < .02 && !lean.to[0] && !lean.to[1]) lean.x = lean.y = 0;
      const a = all[i]!, b = all[Math.min(i + 1, all.length - 1)]!, leaning = !!(lean.x || lean.y), moving = (p > .0005 && p < .9995) || enter < 1 || leaning;
      const key = moving ? "" : `${i} ${p > .5} ${lift.toFixed(1)} ${w} ${h}`;
      if (key && key === last) return false;
      last = key;
      if (moving === still) { root.classList.toggle("moving", moving); still = !moving; }
      for (const n of ["mac", "phone", "other"] as const) {
        // 几块屏先后动身，不是一整块平移
        const q = n === "mac" ? range(p, 0, .88) : n === "phone" ? range(p, .1, 1) : range(p, .22, 1), A = a[n], B = b[n], e = 1 - (1 - enter) ** 4;
        const turn = Math.sin(Math.PI * q), away = Math.sign(B.x - A.x) || 1, s = lerp(A.s, B.s, q) * (1 - turn * (n === "mac" ? .10 : .02));
        const cx = lerp(A.x + SIZE[n][0] * A.s / 2, B.x + SIZE[n][0] * B.s / 2, q), cy = lerp(A.y + SIZE[n][1] * A.s / 2, B.y + SIZE[n][1] * B.s / 2, q) - turn * h * .03 - lift + (1 - e) * h * (n === "phone" ? .8 : .62);
        const x = cx - SIZE[n][0] * s / 2, y = cy - SIZE[n][1] * s / 2, dim = lerp(A.dim ?? 0, B.dim ?? 0, q), gone = lerp(A.gone ?? 0, B.gone ?? 0, q);
        at[n] = { x, y, s, dim, gone };
        const st = el[n].style, hide = gone > .985 || x > w + 40 || y > h + 40;
        st.visibility = hide ? "hidden" : "visible";
        if (hide) continue;
        if (moving) {
          const ry = turn * away * (n === "phone" ? -20 : -15) + lean.y * (n === "phone" ? .6 : .45) + (1 - e) * 10, rx = turn * 5 + lean.x * .5 + (1 - e) * 18;
          const c = [SIZE[n][0] / 2, SIZE[n][1] / 2];
          st.transform = `perspective(${Math.round(1500 / s)}px) translate3d(${x / 1}px,${y / 1}px,0) scale(${s}) translate(${c[0]}px,${c[1]}px) rotateX(${rx.toFixed(3)}deg) rotateY(${ry.toFixed(3)}deg) translate(${-c[0]!}px,${-c[1]!}px)`;
        } else st.transform = `translate(${Math.round(x)}px,${Math.round(y)}px) scale(${s})`;
        shade[n].style.opacity = dim ? dim.toFixed(3) : "0"; shade[n].style.visibility = dim > .01 ? "visible" : "hidden";
      }
      if (!root.classList.contains("set")) root.classList.add("set");
      return leaning || lean.to[0] !== 0 || lean.to[1] !== 0;
    },
    /** 屏框里的一点，按比例，换成页面坐标 */
    point: (n: Name, fx: number, fy: number): [number, number] => { const a = at[n] ?? { x: 0, y: 0, s: 1 }; return [a.x + SIZE[n][0] * a.s * fx, a.y + SIZE[n][1] * a.s * fy]; }
  };
}
export type Stage = ReturnType<typeof createStage>;
