// 目录只引用当前对话已经渲染的内容。不再取历史、读取文件，切换对话时一并释放。
import { t } from "../../product/i18n";
import { $, esc } from "./bits";
import "./outline.css";

const pane = document.createElement("nav");
pane.id = "outline";
pane.hidden = true;
$("#water").append(pane);
let last = "";
const anchors = new Map<number, HTMLElement>();

export function placeOutline(top: number, width: number, room: number) {
  pane.style.top = Math.round(top) + "px";
  pane.style.width = Math.floor(width - 26) + "px";
  pane.style.height = Math.floor(room) + "px";
  pane.hidden = !last || room < 124 || width < 184;
}

export function drawOutline(box: HTMLElement, active: boolean) {
  const blocks = active ? box.querySelectorAll<HTMLElement>(":scope > .me:not(.left) > .say, :scope > .got .file") : [];
  anchors.clear();
  const recent = new Set<string>();
  const files: string[] = [], questions: string[] = [];
  for (let i = blocks.length-1; i >= 0 && (files.length < 16 || questions.length < 12); i--) {
    const node = blocks[i]!;
    if (node.matches(".file")) {
      const title = node.querySelector<HTMLElement>("[data-twice]")?.dataset.twice;
      if (!title || recent.has(title) || files.length >= 16) continue;
      recent.add(title);
      const name = title.split("/").at(-1)!;
      const suffix = name.match(/\.([a-z0-9]{1,4})$/i)?.[1]?.toUpperCase() ?? "·";
      const image = node.querySelector<HTMLImageElement>("button.picture img")?.getAttribute("src");
      const mark = image?.startsWith("/f/") ? `<img src="${esc(image)}" loading="lazy" decoding="async" alt="">` : esc(suffix);
      files.push(`<button type="button" data-jump="${i}" data-kind="${node.dataset.kind}" title="${esc(title)}"><i>${mark}</i><span>${esc(name)}</span></button>`);
    } else {
      const text = node.textContent?.trim().replace(/\s+/g," ").slice(0,120);
      if (!text || questions.length >= 12) continue;
      questions.push(`<button type="button" data-jump="${i}" title="${esc(text)}"><i></i><span>${esc(text)}</span></button>`);
    }
    anchors.set(i,node);
  }
  const parts = (label:string, list:string[], kind:string) => list.length ?
    `<section class="${kind}"><h4>${esc(label)}</h4>${list.join("")}</section>` : "";
  const html = parts(t("最近的文件"),files,"recent-files") + parts(t("我的消息"),questions,"recent-prompts");
  if (html === last) return;
  pane.setAttribute("aria-label",t("跳到消息或文件"));
  last = html;
  pane.innerHTML = html;
  if (!html) pane.hidden = true;
  else pane.scrollTop = 0;
}
// 屏外的消息没排过版，高度是估的：滚过去的路上它们才长成真高，落点会偏，到了再量几帧补上。
let landing = 0;
for (const k of ["wheel", "touchmove", "pointerdown", "keydown"]) addEventListener(k, () => { landing++; }, { capture: true, passive: true });
/** 把一条消息停在离对话区顶上 ratio 的地方。用户一动手就不再跟他抢。 */
export function landOn(el: HTMLElement, ratio: number, smooth = false) {
  const chat = $("#chat"), mine = ++landing;
  const off = () => el.getBoundingClientRect().top - chat.getBoundingClientRect().top - Math.max(18, chat.clientHeight * ratio);
  const settle = (n: number) => {
    if (mine !== landing || !el.isConnected || !n) return;
    const d = off();
    if (Math.abs(d) > 2) chat.scrollTop += d;
    requestAnimationFrame(() => settle(n - 1));
  };
  if (!smooth) return settle(8);
  const done = () => { clearTimeout(timer); chat.removeEventListener("scrollend", done); settle(8); }, timer = setTimeout(done, 900);
  chat.addEventListener("scrollend", done);
  chat.scrollBy({ top: off(), behavior: "smooth" });
}
export function wireOutline(beforeJump: () => void) {
  pane.addEventListener("click", e => {
    const target = (e.target as HTMLElement).closest<HTMLElement>("[data-jump]");
    if (!target) return;
    const anchor = anchors.get(Number(target.dataset.jump));
    if (!anchor?.isConnected) return;
    beforeJump();
    const calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
    const smooth = !calm && Math.abs(anchor.getBoundingClientRect().top - $("#chat").getBoundingClientRect().top) < 2400;
    landOn(anchor, .13, smooth);
    pane.querySelector("[aria-current]")?.removeAttribute("aria-current");
    target.setAttribute("aria-current","location");
    if (!calm) anchor.animate([{outline:"2px solid var(--lagoon)",outlineOffset:"3px"},{outline:"2px solid transparent",outlineOffset:"7px"}],{duration:1100,delay:smooth ? 250 : 0});
  });
}
