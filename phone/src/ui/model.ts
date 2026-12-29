import type { DeskMember, DeskTalk } from "../../../product/desk";
import type { Effort, Mode } from "../../../product/contract";
import { menu, button, t, icon, face, small, type Word } from "./base";
import { desk } from "./api";
import { effortName, effortsOf, EFFORTS } from "./facts";
import { save } from "./pending";
const special = (e: Effort) => e === "ultra" || e === "persistent";
/** 换模型时强度跟着走：支持原来那档就不动，不支持取不高于它的最近一档，再没有才取第一档。Ultra 和 Persistent 只能人自己选，不会自动落到它们上。 */
export function fit(want: Effort, list?: Effort[]): Effort {
  const has = effortsOf(list), plain = EFFORTS.filter(e => has.includes(e) && !special(e));
  // 没给清单的只有几档普通的，那两档它一定没有
  if (has.length ? has.includes(want) : !special(want)) return want;
  return plain.filter(e => EFFORTS.indexOf(e) < EFFORTS.indexOf(want)).at(-1) ?? plain[0] ?? "medium";
}
/** 新对话从哪一档起，和桌面一样：Claude 高，别家中。 */
export const begin = (m?: Pick<DeskMember, "face" | "models">) => fit(m?.face === "claude" ? "high" : "medium", m?.models[0]?.efforts);
const permission: Record<Exclude<Mode, "bypass">, Word> = { plan: "只做计划", ask: "每次询问", edits: "自动改文件" };
/** fresh 是换总控用的：新开一段，写好的字带过去。 */
export function model(s:DeskTalk, refresh:()=>void, page:"模型"|"推理强度"|"权限"|"总控"|"分工模式"="模型", fresh?:()=>void) {
  const members=desk.members.filter(m=>m.ready), member=members.find(m=>m.id===s.who), models=member?.models??[];
  const active=models.find(m=>m.id===s.model);
  const back=()=>model(s,refresh);
  const d=menu([s.boss,t(page)].join(" · "),page==="模型"?undefined:back);
  const redraw=()=>{refresh(); if(d.isConnected)back();};
  function choice(name:string,on:boolean,fn:()=>void,logo=s.face) {
    const b=button(name,fn,"choice",face(logo),name);
    b.setAttribute("aria-pressed",String(on)); d.append(b);
  }
  function plan(patch:Pick<DeskTalk,"model"|"effort">) {
    // 快速是跟着模型的，换了就从头挑，和电脑一样
    const slow="model" in patch&&patch.model!==s.model&&!!s.fast;
    Object.assign(s,patch);
    if(slow) delete s.fast;
    if(s.id) save(s.id,{...patch,...(slow?{fast:false}:{})});
    redraw();
  }
  if (page==="总控" && s.id) {
    d.append(small(t("总控定下来就不换了。新开一段可以换，写好的字会带过去。")),button(t("新开一段"),()=>fresh?.(),"choice",icon("plus"),t("新开一段")));
  } else if (page==="总控") {
    for(const m of members) choice(m.name,m.id===s.who,()=>{
      Object.assign(s,{boss:m.name,who:m.id,face:m.face,model:m.models[0]?.id,effort:fit(s.effort??"medium",m.models[0]?.efforts),mode:!m.lead?"solo":member?.lead?s.mode:"split",fast:undefined});
      redraw();
    },m.face);
  } else if(page==="分工模式" && !s.id && member?.lead) {
    for(const mode of ["split","solo"] as const) choice(t(mode==="split"?"分工":"单独"),mode===s.mode,()=>{s.mode=mode;redraw();});
  } else if(page==="权限") {
    const modes=(["plan","ask","edits"] as const).slice(0,s.id?["plan","ask","edits","bypass"].indexOf(desk.talks.find(x=>x.id===s.id)?.perm??s.perm)+1:3);
    for(const m of modes) choice(t(permission[m]),m===s.perm,()=>{s.perm=m;redraw();});
  } else if(page==="推理强度") {
    for(const e of effortsOf(active?.efforts)) choice(effortName(e),e===s.effort,()=>plan({effort:e}));
  } else {
    for(const m of models) choice(m.name,m===active,()=>plan({model:m.id,effort:fit(s.effort??"medium",m.efforts)}));
    if(effortsOf(active?.efforts).length) d.append(button(t("推理强度"),()=>model(s,refresh,"推理强度"),"choice deeper",icon("bars"),t("推理强度"),small(effortName(s.effort)),icon("right")));
    if(s.state==="work"||s.state==="ask") d.append(small(t("现在这一轮照旧，下一句话开始用新的。")));
  }
}
