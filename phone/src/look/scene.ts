import { offlineFonts } from "./fonts";
import { mountWater } from "./water";
import { touch } from "./motion";
import { onTheme, theme } from "../theme";
import { colorOf, dye } from "../fish";
import { by, bindMenus, icon, type Glyph } from "../ui/base";
import type { DeskTalk } from "../../../product/desk";
import { look, type Hue } from "./source";

let sea: ReturnType<typeof mountWater> | undefined;
let crew: string[] = [];
export function activity(list: DeskTalk[]) {
  const active = list.filter(s => s.state === "work" || s.state === "ask");
  crew = active.flatMap(s => [...(s.state==="work"?[s.face]:[]), ...s.jobs.filter(j => j.state === "work").map(j => j.face)]);
  sync();
}
export function ripple(el: Element, color: string) {
  const r = el.getBoundingClientRect();
  sea?.ripple(r.x + r.width / 2, r.y + r.height / 2, color);
}
export function shift(x: number) { sea?.update({shift:x}); }
export function fadeFish(fade: boolean) {
  const fishAlpha = fade ? .16 : .82;
  if (sea && sea.scene.fishAlpha !== fishAlpha) sea.update({fishAlpha});
}
let frame = 0;
function sync() {
  if (frame || !sea) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const cover = document.body.dataset.cover;
    const page = by("app").dataset.page;
    const visible = cover === "menu" ? "#pocket-layer" :
      !by("menu-layer").hidden ? "#mac-menu" : !by("home-layer").hidden ? "#home-layer .pop-panel" :
      "#sidebar,#chat .pane,#screen .pane,.ask-card[data-front=true]";
    const panes = [...document.querySelectorAll<HTMLElement>(visible)].filter(p => p.offsetWidth > 0);
    if (cover==="page") panes.length=0;
    const front=panes.findIndex(p=>p.classList.contains("ask-card"));
    if (front>=0) panes.unshift(...panes.splice(front,1));
    const fish = cover==="page" || page !== "0" || !by("status-layer").hidden ? [] : crew.map(colorOf);
    const r = by("chat").getBoundingClientRect();
    const surface = parseFloat(getComputedStyle(by("app")).getPropertyValue("--top")) || 0;
    sea!.update({ hue:document.documentElement.dataset.hue as Hue, night:theme.night,
      surface: surface + 30, panes, quiet:[...document.querySelectorAll<HTMLElement>(".messages,.panel-content,.ask-body")],
      busy:crew.length ? .7 : 0, fish, fin: cover!=="page" && !by("ask-bar").hidden ? r.x+61 : -1,
      glows:fish.length ? [{x:r.x+24,y:innerHeight*.43,k:.22,r:40,color:fish[0]}] : [] });
  });
}
export function mountScene() {
  for (const node of document.querySelectorAll<HTMLElement>("[data-glyph]")) {
    const mark = icon(node.dataset.glyph as Glyph);
    mark.classList.add(node.dataset.glyph === "down" ? "chevron" : "icon");
    node.replaceWith(mark);
  }
  bindMenus(); offlineFonts();
  document.body.style.setProperty("--hush",String(look.hush.menu));
  document.body.style.setProperty("--hush-blur",look.hush.blur+"px");
  for (const id of ["sidebar","topbar","bottombar","keybar","mac-menu"]) by(id).classList.add("pane");
  document.querySelector("#home-layer .pop-panel")?.classList.add("pane");
  const host = document.body;
  sea = mountWater(host);
  by("app").classList.add("behind");
  touch(host, sea);
  onTheme(() => {
    for (const node of document.querySelectorAll<HTMLElement>("[data-dye]")) dye(node, node.dataset.dye!);
    for (const node of document.querySelectorAll(".jobs")) node.dispatchEvent(new Event("beat"));
    sync();
  });
  const observer = new MutationObserver(records=>{
    if (records.some(r=>r.type==="childList" || (r.target as Element).getAttribute(r.attributeName!)!==r.oldValue)) sync();
  });
  for (const id of ["app","status-layer","ask-bar","menu-layer","home-layer","pocket-layer","topbar","keybar","bottombar"])
    observer.observe(by(id), { attributes:true, attributeOldValue:true, attributeFilter:["hidden","data-layout","data-page","class"] });
  observer.observe(by("chat"), {childList:true});
  observer.observe(by("ask-bar"), {subtree:true,childList:true,attributes:true,attributeOldValue:true,attributeFilter:["data-front"]});
  new MutationObserver(sync).observe(by("chat"),{subtree:true,attributes:true,attributeFilter:["hidden"]});
  document.addEventListener("cover",sync);
  window.addEventListener("resize",sync);
  sync();
}
