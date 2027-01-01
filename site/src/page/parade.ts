// iPhone App 那一章：几部手机一前一后悬在水里，镜头从中间穿过去。轮到哪部哪部停稳，停稳了是平的，字才不虚。
import { lang } from "../i18n";
import { asset } from "../prefs";
import { clamp, lerp, smooth } from "./school";

/** id 是哪张截图；at 排在第几个，带小数的只路过、不停；side 往旁边错开多少。 */
interface Shot { id: string; at: number; side: number; high: number; el: HTMLElement; img: HTMLImageElement; veil: HTMLElement }
const screenTone = () => document.documentElement.dataset.theme === "white" ? "-light" : "";
export const picture = (id: string) => asset(`img/app-${id}-${lang()}${id === "screen" ? screenTone() : ""}.webp`);

export function createParade(root: HTMLElement, beats: string[], have: Record<string, string>) {
  const glass = beats.indexOf("chat"), line: [string, number, number, number][] = beats.map((id, i) => [id, i, 0, 0]);
  if (have.shelf) line.push(["shelf", glass + .42, .235, -.10]);
  if (have.screen) line.push(["screen", glass + .62, -.02, .13]);
  const shots: Shot[] = line.map(([id, at, side, high]) => {
    const el = document.createElement("div"); el.className = "dev phone shot"; el.innerHTML = '<div class="case"><div class="scr"><img alt=""><div class="veil"></div></div></div>';
    root.append(el); return { id, at, side, high, el, img: el.querySelector("img")!, veil: el.querySelector(".veil")! };
  });
  let w = 0, h = 0, last = "", want = "";
  return {
    size(a: number, b: number) { w = a; h = b; last = ""; },
    /** 快到了才下图；换语言也走这里。 */
    load() { const k = lang() + screenTone(); if (k === want) return; want = k; for (const s of shots) { s.img.src = picture(s.id); void s.img.decode().catch(() => {}); } },
    /** q 走到第几部，seen 整队露出多少，rise 进出场时上下挪多少。 */
    place(q: number, seen: number, rise: number) {
      const key = seen <= .002 ? "off" : `${q.toFixed(4)} ${seen.toFixed(3)} ${rise.toFixed(3)} ${w} ${h}`; if (key === last) return; last = key;
      for (const s of shots) {
        // 只路过的那几部冲出去快三倍：下一部停稳时，前面不能还挡着一部
        const far = s.at - q, d = far < 0 && s.at % 1 ? far * 3 : far, st = s.el.style, gone = seen <= .002 || d < -.98 || d > 2.6;
        st.zIndex = String(50 - Math.round(d * 10)); st.visibility = gone ? "hidden" : "visible"; if (gone) continue;
        // 往后一个小一圈、偏右偏上；过了镜头的往右下角冲出去
        const tall = Math.min(h - 104, 800 * Math.min(w / 1440, h / 900)), near = d < 0 ? 1 + (-d) * 1.5 : 1 / (1 + d * .62), k = tall / 868 * near;
        const x = w * (.655 + s.side * near) + (d < 0 ? smooth(-d) * w * .62 : (1 - 1 / (1 + d)) * w * .50), y = h / 2 + 22 + h * s.high * near + (d < 0 ? smooth(-d) * h * .36 : -(1 - 1 / (1 + d)) * h * .16) + rise * h;
        const rest = Math.abs(d) < .0006 && !s.side && !rise, turn = clamp(d, -1, 1) * -26, X = x - 207 * k, Y = y - 434 * k;
        st.transform = rest ? `translate(${Math.round(X)}px,${Math.round(Y)}px) scale(${k})` : `perspective(${Math.round(1500 / k)}px) translate3d(${X}px,${Y}px,0) scale(${k}) translate(207px,434px) rotateY(${turn.toFixed(2)}deg) rotateX(${(clamp(d, -1, 1) * 5).toFixed(2)}deg) translate(-207px,-434px)`;
        st.opacity = String(Math.min(seen, d < -.55 ? 1 - smooth((-d - .55) / .4) : 1));
        s.veil.style.opacity = String(clamp(lerp(0, .5, Math.max(0, d) / 1.2), 0, .72));
      }
    },
    /** 停着的那部手机，左右边在哪：鱼从它后面钻出来。 */
    edge: (): [number, number] => { const k = Math.min(h - 104, 800 * Math.min(w / 1440, h / 900)) / 868; return [w * .655 - 207 * k, w * .655 + 207 * k]; }
  };
}
/** 停一段、走一段：滚到几成，停在第几部。 */
export const march = (u: number, n: number) => { if (n < 2) return 0; const v = clamp(u) * n, i = Math.min(n - 1, Math.floor(v)); return i >= n - 1 ? n - 1 : i + smooth((v - i - .5) / .5); };
