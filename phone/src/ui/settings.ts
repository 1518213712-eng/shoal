import { webVersion, versionHint } from "../version";
import {client, desk, toggle} from "./api";
import {examples} from "./examples";
import { hueOf, isWater, tintOf, WATER_NAMES, WATERS } from "../../../shared/waters";
import { isDemoMode } from "../demo";
import { buzz } from "../feel";
import { button, el, group, icon, panel, row, small, t, type Word } from "./base";
const storage = "shoal.pocket." + (isDemoMode() ? "demo" : "phone");
export const prefs = { font:"", lang: "", water: "", scheme: "", speed: 1, reverse: false, haptics: true, /** 看电脑画面的清晰度，空着是自动。 */ quality: "" };
try {
  const saved = window.shoalFar ? { quality: window.shoalFar.quality } : JSON.parse(localStorage.getItem(storage) ?? "{}");
  for (const key of Object.keys(prefs) as (keyof typeof prefs)[])
    if (typeof saved[key] === typeof prefs[key])
      Object.assign(prefs, { [key]: saved[key] });
}
catch { }
export function save() { if(window.shoalFar)return;try {
  localStorage.setItem(storage, JSON.stringify(prefs));
}
catch { } }
import { theme, paintTheme } from "../theme";
import { flood } from "../look/motion";
export function font() { document.body.dataset.font = prefs.font || desk?.font || "serif"; }
function spread(apply:()=>void) {
  const rect=document.activeElement?.getBoundingClientRect();
  flood(rect?rect.left+rect.width/2:innerWidth/2,rect?rect.top+rect.height/2:0,apply);
}
export function scheme(draw:()=>void) {
  spread(()=>{
    prefs.scheme=theme.night?"light":"dark";
    save(); paintTheme(undefined,prefs.scheme); draw();
  });
}
/** 一格 0.1。原生滑块看不见，只留给键盘和读屏软件；手指在格子上拖，由外面这层算。 */
function speed() {
  const input=el("input"), cells=el("div","squares"), value=el("time"), box=el("div","notches",cells,input);
  const most=20, least=5;
  input.type="range";input.min=String(least/10);input.max=String(most/10);input.step="0.1";
  input.setAttribute("aria-label",t("指针速度"));
  for(let i=least;i<=most;i++) cells.append(el("i"));
  function show() {
    const at=Math.round(prefs.speed*10);
    [...cells.children].forEach((cell,i)=>{ cell.className=i+least<at?"on":i+least===at?"on head":""; });
    input.value=String(at/10);
    value.textContent=(at/10).toFixed(1)+"×";
    input.setAttribute("aria-valuetext",value.textContent);
  }
  function set(next:number) {
    if(Math.round(prefs.speed*10)===Math.round(next*10)) return;
    prefs.speed=next;
    show();save();buzz(6);
  }
  input.oninput=()=>set(Number(input.value));
  // 竖着划是翻页，浏览器会收走这根手指，所以横着动了或者抬手才算数
  let from=0, moving=false;
  const pick=(x:number)=>{
    const r=cells.getBoundingClientRect(), count=most-least+1;
    set((least+Math.max(0,Math.min(count-1,Math.floor((x-r.left)/r.width*count))))/10);
  };
  box.onpointerdown=e=>{ if(!e.isPrimary)return; from=e.clientX;moving=false;box.setPointerCapture(e.pointerId); };
  box.onpointermove=e=>{
    if(!box.hasPointerCapture(e.pointerId)) return;
    moving||=Math.abs(e.clientX-from)>3;
    if(moving) pick(e.clientX);
  };
  box.onpointerup=e=>{ if(box.hasPointerCapture(e.pointerId)) pick(e.clientX); };
  show();
  return el("div","setting speed",el("span","",t("指针速度")),box,value);
}
export function settings(refresh: () => void, mac: string) {
  const d = panel(t("设置"));d.classList.add("settings");
  function change(patch: Partial<typeof prefs>) {
    const pos = d.scrollTop;
    const apply=()=>{
      Object.assign(prefs,patch); save(); font(); refresh();
      settings(refresh, mac);
      document.querySelector(".panel-content")!.scrollTop = pos;
    };
    if ("scheme" in patch || "water" in patch) spread(apply); else apply();
  }
  function segment(label:Word,key:"lang"|"scheme"|"font",values:string[],names:Word[]) {
    const rail=el("div","segments");
    values.forEach((v,i)=>{
      const b=button(t(names[i]),()=>change({[key]:v}),"pick",el("span","",t(names[i])));
      b.setAttribute("aria-pressed",String(prefs[key]===v));rail.append(b);
    });
    return el("div","setting",el("span","",t(label)),rail);
  }
  const hues=el("div","hues",...["",...WATERS].map(k=>{
    const name=!isWater(k)?t("跟随电脑"):t(WATER_NAMES[k] as Word);
    const tones=k==="tide"?["dawn","reef","ember","abyss"] as const:[hueOf(isWater(k)?k:client.snapshot().water)];
    const chip=el("i","water-chip",...tones.map(hue=>{
      const tone=tintOf(hue,theme.night), bar=el("i");
      for(const key of ["lit","mid","deep"] as const) bar.style.setProperty("--"+key,tone[key]);
      return bar;
    }));
    const b=button(name,()=>change({water:k}),"pick",el("span","swatch",chip,...(k?[]:[icon("mac")])),name);
    b.setAttribute("aria-pressed",String(prefs.water===k));return b;
  }));
  const type=segment("字体","font",["","serif","sans","system"],["跟随电脑","衬线正文","无衬线","系统"]);
  type.append(el("p","answer",t("阅读长段回复")));
  d.append(group("外观与语言"),segment("主题","scheme",["dark","light",""],["深色","浅色","跟随系统"]),
    el("div","setting",t("水色"),hues),
    type,
    segment("语言","lang",["","zh","en"],["跟随电脑","中文","English"]),
    group("操控"),speed(),
    toggle("自然滚动",!prefs.reverse,async natural=>change({reverse:!natural})),
    toggle("触感",prefs.haptics,async haptics=>change({haptics})),
    ...(mac?[group("记住的电脑"),row(icon("mac"),mac)]:[]),
    group("关于"),row(t("网页版"),small(webVersion)));
  const snap = client.snapshot();
  if (snap.phase === "live" && snap.macVersion) {
    d.append(row(t("电脑版"), small(snap.macVersion)));
    const hint = versionHint(webVersion, snap.macVersion);
    if (hint) d.append(small(t(hint)));
  }
  if(isDemoMode()) d.append(small(t("演示数据")));
  if(isDemoMode()) d.append(button(t("查看演示"),()=>examples(()=>settings(refresh,mac)),"choice",t("查看演示"),icon("right")));
}
