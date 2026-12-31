import { t } from "../../../product/i18n";
import { parse, type Diagram } from "./parse";
import { describe, el, fold } from "./ui";

export function diagram(pre: HTMLElement,key:string) {
  const data=parse(pre.querySelector("code")?.textContent??"");
  if (!data) return;
  const {sequence,nodes,edges}=data;
  const group=el("section","fl-diagram"), view=el("div",sequence?"fl-sequence":"fl-edges");
  const names=[...nodes.keys()];
  const desc=edges.map(e=>[nodes.get(e.a),"→",nodes.get(e.b),e.caption].join(" ")).join(" · ");
  describe(view,desc);
  const header=el("div","fl-head");
  const toggle=fold(group,key,sequence?t("时序图"):t("流程图"),hidden=>{
    view.hidden=hidden;
    pre.hidden=!hidden;
  });
  header.append(toggle);
  const switcher=el("button","fl-btn");
  const sync=()=>switcher.textContent=view.hidden?t("图"):t("代码");
  sync();
  toggle.addEventListener("click",sync);
  switcher.onclick=()=>toggle.click();
  header.append(switcher);
  if (sequence) {
    view.style.gridTemplateColumns="repeat("+names.length+",minmax(104px,1fr))";
    for (const name of nodes.values()) view.append(el("span","fl-node",name));
    names.forEach((_,i)=>{
      const guide=el("i","fl-guide");
      guide.style.gridArea="2 / "+(i+1)+" / "+(edges.length+2);
      view.append(guide);
    });
  }
  if (!sequence) flowchart(view,data);
  else edges.forEach(({a,b,caption,dashed},i)=>{
    const arrow=el("span","fl-arrow",caption);
      const x=names.indexOf(a),y=names.indexOf(b);
      arrow.style.gridArea=(i+2)+" / "+(Math.min(x,y)+1)+" / auto / "+(Math.max(x,y)+2);
      arrow.style.marginInline=50/(Math.abs(x-y)+1)+"%";
      arrow.classList.toggle("fl-left",x>y);
      arrow.classList.toggle("fl-dashed",dashed);
      view.append(arrow);

  });
  pre.before(group);
  group.append(header,view,pre);
}

function flowchart(view:HTMLElement,{levels,nodes,edges,decisions}:Diagram) {
  const board=el("div","fl-board");
  const ns="http://www.w3.org/2000/svg", svg=document.createElementNS(ns,"svg");
  const at=new Map<string,{x:number;y:number}>();
  const width=120, pitch=216, height=Math.max(...levels.map(l=>l.length))*64;
  const fullWidth=pitch*(levels.length-1)+width;
  board.style.width=fullWidth+"px";
  board.append(svg);
  levels.forEach((layer,col)=>layer.forEach((id,i)=>{
    const x=col*pitch,y=Math.round((i+.5)*height/layer.length);
    at.set(id,{x,y});
    const label=nodes.get(id)!;
    const node=el("span","fl-node"+(decisions.has(id)?" fl-decision":""),label);
    node.title=label;
    node.style.left=x+"px";
    node.style.top=(y-16)+"px";
    board.append(node);
  }));
  let bottom=height;
  edges.forEach(edge=>{
    const a=at.get(edge.a)!,b=at.get(edge.b)!;
    const x=a.x+width,mid=x+32;
    const wire=document.createElementNS(ns,"path");
    // 跨过整层的边绕到节点下方，避免穿过中间的名称。
    const skip=b.x-a.x>pitch;
    if (skip) bottom+=24;
    const last=skip?bottom:b.y;
    const bend=skip?" H"+(b.x-32)+" V"+b.y:"";
    wire.setAttribute("d","M"+x+" "+a.y+" H"+mid+" V"+last+bend+" H"+b.x);
    wire.setAttribute("stroke-dasharray","3 3");
    const arrow=document.createElementNS(ns,"path");
    arrow.setAttribute("d","M"+(b.x-6)+" "+(b.y-5)+" l5 5 -5 5");
    svg.append(wire,arrow);
    if (edge.caption) {
      const label=el("span","fl-caption",edge.caption);
      label.style.left=Math.round((mid+b.x)/2)+"px";
      label.style.top=(last-10)+"px";
      label.title=edge.caption;
      board.append(label);
    }
  });
  board.style.height=(bottom+12)+"px";
  view.append(board);
}
