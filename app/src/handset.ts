// 手机页右边那台手机。整机按 432×903 画（屏幕正好 402×874，和真机的点数一样），再用 zoom 缩到摆得下的大小。
import type { RemoteState } from "../../shared/remote";
import { lang, t } from "../../product/i18n";
import lock from "../handset/lock.webp";
import deskZh from "../handset/desk-zh.webp";
import deskEn from "../handset/desk-en.webp";
import { shell, svg } from "./shell-phone";

const still = matchMedia("(prefers-reduced-motion: reduce)");

/** 取景框里的二维码只是个样子：格子是乱的，别的手机扫不出东西，不会和左边那张真的搞混。 */
function sham(): string {
  const n = 25;
  let d = "", seed = 7;
  const eye = (r: number, c: number) => [[0, 0], [0, n - 7], [n - 7, 0]].some(([y, x]) => r >= y! - 1 && r <= y! + 7 && c >= x! - 1 && c <= x! + 7);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    if (!eye(r, c) && (seed >> 16) % 100 < 48) d += `M${c} ${r}h1v1h-1z`;
  }
  for (const [y, x] of [[0, 0], [0, n - 7], [n - 7, 0]]) d += `M${x} ${y}h7v7h-7zM${x! + 1} ${y! + 1}v5h5v-5zM${x! + 2} ${y! + 2}h3v3h-3z`;
  return `<svg viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges"><path fill="#fff" stroke="none" d="M-2-2h${n + 4}v${n + 4}h-${n + 4}z"/><path d="${d}" fill="#15191c" stroke="none"/></svg>`;
}
const SHAM = sham();

const clock = () => { const d = new Date(); return `${d.getHours()}:${two(d.getMinutes())}`; };
const two = (n: number) => String(n).padStart(2, "0");
function lockScreen(): string {
  const now = new Date();
  const date = now.toLocaleDateString(lang() === "en" ? "en-US" : "zh-CN", { month: "long", day: "numeric", weekday: "long" });
  return `<div class="hs-lock"><img src="${lock}" alt="" draggable="false">
    <div class="hs-date">${date}</div><div class="hs-clock">${clock()}</div>
    <div class="hs-quick"><i>${svg("0 0 24 24", '<path d="M8 3h8v3l-2 3.5V20a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V9.5L8 6ZM8 6h8M12 12.5v2" stroke-width="1.7"/>')}</i><i>${svg("0 0 24 24", '<path d="M4 8h3.4l1.5-2.5h6.2L16.6 8H20a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" stroke-width="1.7"/><circle cx="12" cy="13.2" r="3.5" stroke-width="1.7"/>')}</i></div></div>`;
}

function camera(): string {
  return `<div class="hs-cam"><div class="hs-view"><div class="hs-lap"><div class="hs-lap-screen"><div class="hs-lap-side"></div><div class="hs-code">${SHAM}</div></div><div class="hs-lap-deck"></div></div>
      <div class="hs-find"><i></i><i></i><i></i><i></i></div>
      <div class="hs-link">${svg("0 0 24 24", '<circle cx="12" cy="12" r="9" stroke-width="1.8"/><path d="m15.5 8.5-2 5-5 2 2-5Z" stroke-width="1.6"/>')}<span>${t("扫码打开网页")}</span></div></div>
    <div class="hs-modes"><span>${t("视频")}</span><b>${t("照片")}</b><span>${t("人像")}</span></div>
    <div class="hs-shoot"><i class="hs-roll" style="background-image:url(${lock})"></i><i class="hs-shutter"></i><i class="hs-flip">${svg("0 0 24 24", '<path d="M5 11a7 7 0 0 1 12-4.2L19 9M19 4.5V9h-4.5M19 13a7 7 0 0 1-12 4.2L5 15M5 19.5V15h4.5" stroke-width="1.8"/>')}</i></div></div>`;
}

const bar = (state: string, on: boolean) => `<div class="hs-bar"><b>${t("这台电脑")}</b><span${on ? ' class="on"' : ""}>${state}</span></div>`;
const tools = () => `<div class="hs-tools"><span>${svg("0 0 24 24", '<path d="M4 8h8M18 8h2M4 16h2M12 16h8" stroke-width="1.8"/><circle cx="15" cy="8" r="2.6" stroke-width="1.8"/><circle cx="9" cy="16" r="2.6" stroke-width="1.8"/>')}${t("清晰")}</span><span>${svg("0 0 24 24", '<path d="M4 6.5h16M4 12h16M4 17.5h16" stroke-width="1.8"/>')}${t("进度")}</span><span class="key">${svg("0 0 24 24", '<rect x="3" y="6" width="18" height="12" rx="2.5" stroke-width="1.7"/><path d="M7 10h.01M10.3 10h.01M13.6 10h.01M17 10h.01M8 14h8" stroke-width="1.9"/>')}${t("键盘")}</span></div>`;

/** 连上以后手机打开的那一页，照 phone/src 画：上面是电脑的画面，中间是等着点头的事，下面当触控板。 */
const page = () => `<div class="hs-page">${bar(t("已连接"), true)}
    <div class="hs-desk"><img src="${lang() === "en" ? deskEn : deskZh}" alt="" draggable="false"><svg class="hs-arrow" viewBox="0 0 14 20"><path d="M1 1v14.5l3.6-3.3 2.5 5.9 2.6-1.1-2.5-5.7H12Z" fill="#0b0e10" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg></div>
    <div class="hs-ask"><p><b>${t("待确认")}</b>Codex</p><code>npm install date-fns --save</code><div><i>${t("允许一次")}</i><i>${t("拒绝")}</i></div></div>
    <div class="hs-pad"><u></u></div>${tools()}</div>`;

const waiting = () => `<div class="hs-page">${bar(t("等待确认"), false)}<div class="hs-wait"><u></u><b>${t("请在电脑上点「允许」")}</b><span>${t("点了以后，这里会出现电脑的画面")}</span></div></div>`;

const HANDS: [string, string, string][] = [
  ["单指滑动", "移动指针", '<circle cx="8" cy="16" r="3.2"/><path d="M12.5 12.5 19 6M14.5 5.5H19.5V10.5"/>'],
  ["轻点", "单击", '<circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="7.5" stroke-dasharray="2.2 2.5"/>'],
  ["双指滑动", "滚动", '<circle cx="8.5" cy="17" r="2.7"/><circle cx="15.5" cy="17" r="2.7"/><path d="M12 11.5V4M9 6.8 12 4l3 2.8"/>'],
  ["双指轻点", "右键", '<circle cx="8.5" cy="12" r="2.7"/><circle cx="15.5" cy="12" r="2.7"/><path d="M4.5 7a9 9 0 0 1 15 0M4.5 17a9 9 0 0 0 15 0" stroke-dasharray="2.2 2.5"/>'],
];

export function handset(s: RemoteState): string {
  const scene = s.stage === "live" ? page() : s.stage === "asking" ? waiting() : s.stage === "ready" ? camera() : lockScreen();
  return `${shell(scene, s.stage, scene.startsWith('<div class="hs-lock') ? "" : clock())}
    <ul class="hs-hands">${HANDS.map(([how, what, d]) => `<li>${svg("0 0 24 24", d, 'stroke-width="1.5" aria-hidden="true"')}<span><b>${t(how)}</b>${t(what)}</span></li>`).join("")}</ul>`;
}

/** 指针靠近时整机微微转过去，玻璃上的反光跟着走。 */
export function tilt(host: HTMLElement, e?: PointerEvent) {
  const body = host.querySelector<HTMLElement>(".hs-body");
  if (!body || (e && still.matches)) return;
  const r = body.getBoundingClientRect();
  const near = (v: number) => Math.max(-1, Math.min(1, v));
  const x = e ? near((e.clientX - r.left - r.width / 2) / r.width) : 0, y = e ? near((e.clientY - r.top - r.height / 2) / r.height) : 0;
  body.style.setProperty("--rx", `${(y * -3).toFixed(2)}deg`);
  body.style.setProperty("--ry", `${(x * 4).toFixed(2)}deg`);
  body.style.setProperty("--gx", `${(x * 60).toFixed(1)}px`);
}
