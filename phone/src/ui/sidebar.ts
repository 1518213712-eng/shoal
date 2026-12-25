import { by, button, el, face, group, icon, row, small, t, tool, fin, holdMenu, type Word, type Glyph } from "./base";
import { computer } from "./computer";
import { search } from "./search";
import type { DeskJob, DeskTalk as Story } from "../../../product/desk";
import { can, connection, desk, run } from "./api";
import { dye } from "../fish";
import { allJobs, job } from "./job";
import { countJobs, countOf, effortName, holdText, modelOf, quotaOf, since, stand, tally, whyText } from "./facts";
import { kin, clock } from "../look/marks";
import { label, shelf } from "./shelf";
import { notifications } from "./notify";
import { scheme } from "./settings";
import { theme } from "../theme";

let project = "", all = false, full = false, expanded = "";
/** 展开过的那段的全部的活。推送只带四件，新的状态盖在这份上面。 */
let whole: DeskJob[] = [], counted = "", redraw = () => {};
/** 要一份全的。一有推送左边栏就整块重画，回来时手里那块多半已经换掉，所以只认还展开着没有。 */
const fetchAll = (id: string) => run(async () => {
  const got = await allJobs(id, () => expanded === id);
  if (got && expanded === id) { whole = got; redraw(); }
});
export function sidebar(list: Story[], current: string, open: (id: string, item?: string, sub?: string) => void, create: () => void, settings: () => void, actions:(s:Story)=>void) {
  const root = by("sidebar"), area = el("div","talks");
  const old = root.querySelector(".talks")?.scrollTop ?? 0;
  const previous=root.querySelector<HTMLElement>(".side-item[aria-current]");
  area.dataset.scroll = "";
  const draw = redraw = () => sidebar(list,current,open,create,settings,actions);
  const mac = button(t("电脑面板"), computer, "machine", icon("mac"), el("div","grow",desk.mac.name,small(connection())));
  const top = row(mac,tool("主题",theme.night?"sun":"moon",()=>scheme(draw)),tool("搜索","search",()=>search(open)));
  top.className="side-top";
  const projects = [...desk.projects].sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||(b.at??0)-(a.at??0));
  if (!projects.some(p=>p.id===project)) project="";
  area.append(group("项目"));
  for (const p of [{id:"",name:t("全部"),boss:""},...projects.slice(0,all?undefined:4)]) {
    const b=button(p.name,()=>{project=p.id; draw();},"project",p.id?face(desk.members.find(m=>m.id===p.boss)?.face??""):icon("all"),p.name);
    b.setAttribute("aria-pressed",String(project===p.id));
    area.append(b);
  }
  if (projects.length>4) area.append(button(all?t("收起"):t("还有 {n} 个").replace("{n}",String(projects.length-4)),()=>{all=!all;draw();},"fold"));
  const rank = (s:Story)=>s.state==="ask"?0:s.state==="work"?1:2;
  const entries=list.filter(s=>!project||s.project===project).sort((a,b)=>rank(a)-rank(b)||b.since-a.since);
  const title=row(group("对话"),small(t("{n} 段").replace("{n}",String(entries.length))),tool("新对话","plus",create));
  title.classList.add("side-heading");
  area.append(title);
  // 正开着的那段排在后面也照样露出来，不然看不出人在哪
  const shown=full?entries:entries.filter((s,i)=>i<6||s.id===current);
  for (const s of shown) {
    const busy=s.state==="work"||s.state==="ask", from=since(s);
    // 停在哪儿说清楚：等额度的不用管，断了的要人来看
    const halt=s.state==="hold"?t("等待额度恢复"):s.state==="cut"?whyText(s.why)||s.now||t("断点"):"";
    const b=button([s.title,s.now].filter(Boolean).join(", "),()=>open(s.id),"side-item",s.state==="ask"?fin():face(s.face),
      el("div","grow",el("b","",s.title),small([s.boss,t("总控")].filter(Boolean).join(" · "))),busy?el("em","work"):"");
    if(halt) b.querySelector("small")!.append(" · ",el("span",s.state==="cut"?"lost":"",halt));
    if(busy&&from!==undefined) b.querySelector("small")!.append(" · ",clock(from));
    holdMenu(b,()=>actions(s),true);
    area.append(b);
    if(s.id!==current) continue;
    b.setAttribute("aria-current","true");
    if(!s.jobs.length) continue;
    const summary=el("div","tally",kin(s.jobs),small(tally(countOf(s))));
    const children=el("div","children",summary), total=s.jobs.length+(s.more??0), spread=expanded===s.id;
    // 电脑把正忙的排在前面，展开后接着这个先后往下列
    const rows=spread?[...s.jobs,...whole.filter(j=>!s.jobs.some(x=>x.id===j.id))]:s.jobs.slice(0,4);
    // 没推过来的那几件状态会旧：和总数对不上就重新要一份，同一个总数只要一次
    const now=JSON.stringify(s.count);
    if(spread&&whole.length&&s.count&&now!==counted&&now!==JSON.stringify(countJobs(rows))) {
      counted=now;
      fetchAll(s.id);
    }
    for(const j of rows){
      const kind=stand(j), model=modelOf(j.who,j.model), state=kind==="lost"?whyText(j.why)||t("未做完"):kind==="held"?holdText(j.hold!.until):kind==="ask"?t("待确认"):"";
      const line=small([j.name,model!==j.name&&model,effortName(j.effort)].filter(Boolean).join(" · "));
      if(state) line.append(" · ",el("span",kind==="lost"?"lost":"",state));
      const b=button([j.title,state||(kind==="back"?t("已交回"):kind==="work"?t("在做"):"")].filter(Boolean).join(", "),()=>job(s,j),"child",face(j.face),el("div","grow",j.title,line),
        kind==="work"?el("em","work"):kind==="ask"?fin():kind?icon(kind==="back"?"check":kind==="held"?"clock":"close"):"");
      if(kind) b.dataset.stand=kind;
      children.append(b);
    }
    if(total>4) children.append(button(spread?t("收起"):t("还有 {n} 件",{n:total-4}),()=>{
      expanded=spread?"":s.id; whole=[]; counted="";
      draw();
      if(!spread&&s.more) fetchAll(s.id);
    },"fold"));
    area.append(children);
  }
  if(entries.length>6) area.append(button(full?t("收起"):t("还有 {n} 段").replace("{n}",String(entries.length-shown.length)),()=>{full=!full;draw();},"fold"));
  const bars=el("div","quota",el("span","sub",t("额度")));
  for(const m of desk.members) {
    const value=quotaOf(m);
    if(value===undefined) continue;
    const meter=dye(el("i","meter"),m.face);
    meter.style.setProperty("--value",value+"%");
    const unit=row(face(m.face),meter);
    unit.setAttribute("aria-label",m.name+" "+t("额度")+" "+value+"%");
    bars.append(unit);
  }
  const foot=el("div","side-foot");
  const link=(name:Word,key:Glyph,action:()=>void)=>foot.append(button(t(name),action,"tool",icon(key),t(name)));
  if(can("power")) link("电脑","display",computer);
  if(can("tray")) {
    link("中转站","tray",shelf);
    const mark=el("em","shelf-badge");
    foot.lastElementChild!.append(mark);
    label(mark);
  }
  if(can("notify")&&!window.shoalFar) link("提醒","bell",notifications);
  link("设置","gear",settings);
  const from=previous?.offsetTop;
  bars.hidden=bars.childElementCount<2;
  root.replaceChildren(top,area,bars,foot);
  area.scrollTop=old;
  const next=area.querySelector<HTMLElement>(".side-item[aria-current]");
  if(next && from!=null && !matchMedia("(prefers-reduced-motion: reduce)").matches && from!==next.offsetTop){
    const glide=el("i","selection");
    next.append(glide);
    const move=glide.animate({transform:["translateY("+(from-next.offsetTop)+"px)","none"]},{duration:260,easing:"cubic-bezier(.22,1,.36,1)"});
    move.onfinish=()=>glide.remove();
  }
}
