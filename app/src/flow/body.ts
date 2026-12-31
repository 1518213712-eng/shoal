import { diagram } from "./diagram";
import { t } from "../../../product/i18n";
import { columns, comparison, ordered } from "./numbers";
import { describe, el, fold } from "./ui";

function dots(width:number,cls="") {
  const bar=el("i","fl-dots "+cls);
  bar.style.width=width+"%";
  return bar;
}
function table(box:HTMLElement,key:string) {
  const cells=[...box.querySelectorAll("tbody tr")].map(r=>[...r.querySelectorAll("td")]);
  const rows=cells.map(r=>r.map(c=>c.textContent!.trim()));
  const data=columns(rows);
  if (!data.length) return;
  const axis=rows.map(r=>r[0]), headings=[...box.querySelectorAll("th")].map(c=>c.textContent!);
  const group=el("section","fl-plot"), header=el("div","fl-head"), graph=el("div","fl-graph");
  const series=data.filter(d=>d.unit===data[0].unit);
  const trend=ordered(axis) && series.length<=3 && rows.length<=80;
  const max=Math.max(...series.map(d=>d.max));
  for (const {values,index,max} of data) values.forEach((n,i)=>{
    const cell=cells[i][index];
    const bar=dots(100*n/max);
    describe(bar,headings[index]+" · "+rows[i][index]);
    cell.append(bar);
  });
  box.before(group);
  group.append(header,graph,box);
  if (!trend) {
    header.append(fold(group,key,t("数值对比"),hidden=>group.classList.toggle("fl-plain",hidden)));
    graph.remove();
    return;
  }
  const tabs=el("div","fl-tabs"), showChart=el("button","fl-btn",t("图")), showTable=el("button","fl-btn",t("表"));
  const storage="flow:"+key;
  function select(asTable:boolean) {
    graph.hidden=asTable;
    box.hidden=!asTable;
    showChart.setAttribute("aria-pressed",String(!asTable));
    showTable.setAttribute("aria-pressed",String(asTable));
    try { localStorage.setItem(storage,asTable?"1":"0"); } catch {}
  }
  let tableFirst=false;
  try { tableFirst=localStorage.getItem(storage)==="1"; } catch {}
  select(tableFirst);
  showChart.onclick=()=>select(false);
  showTable.onclick=()=>select(true);
  tabs.append(showChart,showTable);
  header.append(el("span","",t("趋势图")),tabs);
  const chart=el("div","fl-lines"), legend=el("div","fl-legend");
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 600 88");
  svg.setAttribute("preserveAspectRatio","none");
  const hint=el("span","fl-tip");
  hint.hidden=true;
  chart.append(svg,hint);
  const names:string[]=[];
  series.forEach(({index,values},i)=>{
    const label=headings[index], color=["var(--ink)","var(--w-accent)","var(--amber)"][i];
    const path=document.createElementNS(svg.namespaceURI,"polyline");
    const points=values.map((n,j)=>{
      const x=j/(values.length-1), y=1-n/max;
      const dot=el("i","fl-point");
      dot.style.left=x*100+"%";
      dot.style.top=y*100+"%";
      dot.style.background=color;
      dot.title=axis[j]+" · "+label+" "+rows[j][index];
      dot.tabIndex=0;
      dot.setAttribute("aria-label",dot.title);
      dot.onmouseenter=dot.onfocus=()=>{
        hint.textContent=dot.getAttribute("aria-label")!;
        hint.style.left=(Math.min(.8,Math.max(.2,x))*100)+"%";
        hint.style.top=(y*100)+"%";
        hint.hidden=false;
      };
      dot.removeAttribute("title");
      dot.onmouseleave=dot.onblur=()=>hint.hidden=true;
      chart.append(dot);
      return Math.round(x*600)+","+Math.round(y*88);
    });
    path.setAttribute("points",points.join(" "));
    path.setAttribute("stroke",color);
    path.setAttribute("stroke-dasharray",i===0?"3 3":i===1?"7 3":"2 4");
    path.setAttribute("fill","none");
    path.setAttribute("vector-effect","non-scaling-stroke");
    svg.append(path);
    const cap=el("span","fl-long",label+"  "+rows[0][index]+" → "+rows.at(-1)![index]);
    cap.style.setProperty("--lane",color);
    cap.title=cap.textContent!;
    legend.append(cap);
    names.push(cap.textContent!);
  });
  svg.setAttribute("role","img");
  svg.setAttribute("aria-label",names.join(" · "));
  const ends=el("div","fl-head");
  ends.append(el("span","",axis[0]),el("span","",axis.at(-1)!));
  graph.append(legend,chart,ends);
}
function pairs(block: HTMLElement[]) {
  const entries=block.map(node=>comparison(node.textContent!));
  for (let i=0;i<entries.length;) {
    const start=i, first=entries[i++];
    if (!first) continue;
    while (entries[i]?.unit===first.unit && i<entries.length) i++;
    if (i-start<2) continue;
    const max=Math.max(...entries.slice(start,i).map(v=>Math.max(v!.before,v!.after)));

    for (let j=start;j<i;j++) {
      const {before,after}=entries[j]!;
      const node=block[j], barsHere=el("span","fl-two");
      describe(barsHere,node.textContent!);
      barsHere.append(dots(before*100/max),dots(after*100/max));
      node.append(barsHere);
      node.classList.add("fl-pair");
    }
  }
}
export function body(row:HTMLElement,key:string) {
  if (row.dataset.flow || row.classList.contains("streaming")) return;
  row.dataset.flow="1";
  row.querySelectorAll<HTMLElement>(".code-wrap[data-mermaid]").forEach((pre,i)=>diagram(pre,key+":m"+i));
  row.querySelectorAll<HTMLElement>(".tbl").forEach((box,i)=>table(box,key+":t"+i));

  for (const parent of [row,...row.querySelectorAll("ul,ol")]) {
    const items=[...parent.children] as HTMLElement[];
    pairs(items);
  }
}
