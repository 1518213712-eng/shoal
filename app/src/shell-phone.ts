// 一台手机的外壳：钛边、按键、灵动岛、状态栏。屏幕里放什么由用的人给，桌面端的配对页和官网共用。
import "./handset.css";

export const svg = (box: string, body: string, more = "") => `<svg viewBox="${box}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" ${more}>${body}</svg>`;
const SIGNALS = svg("0 0 78 14", `<g fill="currentColor" stroke="none"><rect x="0" y="8.6" width="3.2" height="4.4" rx="1"/><rect x="5" y="6" width="3.2" height="7" rx="1"/><rect x="10" y="3.2" width="3.2" height="9.8" rx="1"/><rect x="15" y=".4" width="3.2" height="12.6" rx="1"/><path d="M34 1.2c3 0 5.7 1.2 7.7 3.1.2.2.2.4 0 .6l-1.2 1.2c-.2.2-.4.2-.6 0a8.5 8.5 0 0 0-11.8 0c-.2.2-.4.2-.6 0l-1.2-1.2c-.2-.2-.2-.4 0-.6A11 11 0 0 1 34 1.2Zm0 4.2c1.8 0 3.5.7 4.7 1.8.2.2.2.4 0 .6l-1.2 1.2c-.2.2-.4.2-.6 0a4.3 4.3 0 0 0-5.8 0c-.2.2-.4.2-.6 0l-1.2-1.2c-.2-.2-.2-.4 0-.6A6.8 6.8 0 0 1 34 5.4Zm0 4.2c.7 0 1.3.2 1.8.6.2.2.2.4 0 .6l-1.5 1.6c-.2.2-.4.2-.6 0l-1.5-1.6c-.2-.2-.2-.4 0-.6.5-.4 1.1-.6 1.8-.6Z"/><rect x="51.5" y="2.5" width="17" height="8.5" rx="2.2"/><path d="M74.6 4.7c1 .4 1.6 1.2 1.6 2.1s-.6 1.7-1.6 2.1Z" opacity=".5"/></g><rect x="49.5" y=".6" width="23.5" height="12.3" rx="3.9" stroke-width="1" opacity=".45"/>`);

export function shell(scene: string, stage: string, time: string): string {
  return `<div class="hs" data-stage="${stage}" aria-hidden="true"><div class="hs-body">
      <i class="hs-key" style="--y:176px;--h:35px"></i><i class="hs-key" style="--y:246px;--h:66px"></i><i class="hs-key" style="--y:326px;--h:66px"></i><i class="hs-key r" style="--y:282px;--h:106px"></i>
      <div class="hs-metal"></div><i class="hs-band" style="--y:98px"></i><i class="hs-band" style="--y:800px"></i><i class="hs-band r" style="--y:98px"></i><i class="hs-band r" style="--y:800px"></i><i class="hs-touch"></i>
      <div class="hs-bezel"><i class="hs-ear"></i></div>
      <div class="hs-screen">${scene}<div class="hs-status">${time ? `<b>${time}</b>` : ""}${SIGNALS}</div><div class="hs-isle"><i></i></div><div class="hs-home"></div></div>
      <div class="hs-glass"></div></div><div class="hs-floor"></div></div>`;
}
