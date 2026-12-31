import type { Job } from "../../../product/contract";
import { t } from "../../../product/i18n";
import { el } from "./ui";
import { missingResult, returned } from "./metrics";
import { threads } from "../live";
import type { Talk } from "../data";

const played=new Map<string,string>();
// 连接线挂在总控轴上，不占行高，也不截住整行点击。
export function connector(axis:HTMLElement, canvas:HTMLCanvasElement, k:Talk, j:Job, jumpTo?: (id:string)=>void) {
  const link=el("span","fl-link");
  const start=el("i","fl-start"),finish=el("i","fl-finish");
  const ok=returned(j), open=j.state!=="done";
  if (ok) link.classList.add("back");
  else if (open) link.classList.add("active");
  if (j.hold || j.state==="wait" || j.cut) finish.classList.add("fl-amber");
  link.style.color="var(--who)";
  const row=canvas.closest<HTMLElement>(".jrow,.fl-person")!;
  link.style.setProperty("--who",row.style.getPropertyValue("--who"));
  const highlight=()=>link.classList.toggle("fl-on",row.matches(":hover,:focus-within"));
  row.onmouseenter=row.onmouseleave=row.onfocus=row.onblur=highlight;
  const key=k.id+":"+j.id, state=ok?"back":open?"active":"cut";
  if (played.get(key)!==state && (ok||open) && Math.abs(Date.now()-(ok?j.to!:j.from))<1500)
    (ok?finish:start).classList.add("fl-travel");
  played.set(key,state);
  if(played.size>1024) played.delete(played.keys().next().value!);
  let refresh=()=>{};
  if (ok) {
    const jump=el("button","fl-jump");
    const title=t("查看交回后的回复 · {task}",{task:j.title});
    jump.title=title;
    jump.setAttribute("aria-label",title);
    const until=k.raw.rounds.find(r=>r.from<=j.from && (!r.to || r.to>=j.from))?.to ?? Infinity;
    let answer:string|undefined;
    refresh=()=>{
      const next=threads.get(k.id)?.find(x=>x.t==="say" && !x.by && x.at>=j.to! && x.at<=until)?.id;
      if (next!==answer || jump.hidden!==!next) { answer=next; jump.hidden=!answer; }
    };
    refresh();
    jump.onclick=()=>{if (answer) jumpTo?.(answer);};
    finish.append(jump);
  }
  link.append(start);
  if (!missingResult(j)) link.append(finish);
  axis.append(link);
  let last="";
  const position=(x:number,y:number,h:number)=>{
    const stamp=x+","+y+","+h;
    if (stamp===last) return;
    last=stamp;
    link.style.left=x+"px";
    link.style.width=Math.max(0,y-x)+"px";
    link.style.height=h+"px";
  };
  return {position,refresh};
}
