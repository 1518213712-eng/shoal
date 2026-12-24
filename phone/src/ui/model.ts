import type { DeskTalk } from "../../../product/desk";
import type { Effort, Mode } from "../../../product/contract";
import { menu, button, t, icon, face, small, type Word } from "./base";
import { call, desk, run } from "./api";
import { effortName, effortsOf } from "./facts";
/** 换到这个模型时用哪一档：原来那档它也有就不动。 */
export const effortFor = (m?: { efforts?: Effort[] }, now?: Effort) => { const list = effortsOf(m?.efforts); return now && list.includes(now) ? now : list[0] ?? "medium"; };
const permission: Record<Exclude<Mode, "bypass">, Word> = { plan: "只做计划", ask: "每次询问", edits: "自动改文件" };
export function model(s:DeskTalk, refresh:()=>void, page:"模型"|"推理强度"|"权限"|"总控"|"分工模式"="模型") {
  const members=desk.members.filter(m=>m.ready), member=members.find(m=>m.id===s.who), models=member?.models??[];
  const active=models.find(m=>m.id===s.model);
  const back=()=>model(s,refresh);
  const d=menu([s.boss,t(page)].join(" · "),page==="模型"?undefined:back);
  const redraw=()=>{refresh(); if(d.isConnected)back();};
  function choice(name:string,on:boolean,fn:()=>void,logo=s.face) {
    const b=button(name,fn,"choice",face(logo),name);
    b.setAttribute("aria-pressed",String(on)); d.append(b);
  }
  const plan=(patch:Pick<DeskTalk,"model"|"effort">)=>run(async()=>{
    if(s.id) await call("talk.plan",{talk:s.id,...patch});
    Object.assign(s,patch);redraw();
  });
  if (page==="总控" && !s.id) {
    for(const m of members) choice(m.name,m.id===s.who,()=>{
      Object.assign(s,{boss:m.name,who:m.id,face:m.face,model:m.models[0]?.id,effort:effortFor(m.models[0]),mode:m.lead?"split":"solo"});
      redraw();
    },m.face);
  } else if(page==="分工模式" && !s.id && member?.lead) {
    for(const mode of ["split","solo"] as const) choice(t(mode==="split"?"分工":"单独做"),mode===s.mode,()=>{s.mode=mode;redraw();});
  } else if(page==="权限") {
    const modes=(["plan","ask","edits"] as const).slice(0,s.id?["plan","ask","edits","bypass"].indexOf(desk.talks.find(x=>x.id===s.id)?.perm??s.perm)+1:3);
    for(const m of modes) choice(t(permission[m]),m===s.perm,()=>{s.perm=m;redraw();});
  } else if(page==="推理强度") {
    for(const e of effortsOf(active?.efforts)) choice(effortName(e),e===s.effort,()=>plan({effort:e}));
  } else {
    for(const m of models) choice(m.name,m===active,()=>plan({model:m.id,effort:effortFor(m,s.effort)}));
    if(effortsOf(active?.efforts).length) d.append(button(t("推理强度"),()=>model(s,refresh,"推理强度"),"choice deeper",icon("bars"),t("推理强度"),small(effortName(s.effort)),icon("right")));
  }
}
