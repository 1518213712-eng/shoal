import type { Item } from "../../../product/contract";
import { t } from "../../../product/i18n";
import { ai, span, type Talk } from "../data";
import { colorOf } from "../water";
import { project } from "../state";
import { threads } from "../live";
import { changes, lineCount, summary } from "./metrics";
import { describe, el, fold } from "./ui";

function elapsed(ms:number) {
  const seconds=Math.round(ms/1000);
  if (seconds && seconds%3600===0) return t("{n} 小时",{n:seconds/3600});
  if (seconds && seconds%60===0 && seconds<3600) return t("{n} 分钟",{n:seconds/60});
  return span(ms);
}

export function round(row: HTMLElement,k: Talk,item: Item,list: Item[]) {
  if (row.querySelector(".fl-round")) return;
  const r=k.raw.rounds.findLast(x=>x.from<=item.at && x.to && x.to>=item.at);
  if (!r || list.some(x=>x.t==="say" && x.at>item.at && x.at<=r.to!)) return;
  const rootPath = project().raw?.path ?? "";
  const data=summary(r,k.raw.jobs,rootPath);
  if (!data) return;
  const steps = (items: Item[]) => items.flatMap(i=>i.t==="steps" ? i.list : []);
  const edits = changes(steps(list),r.from,r.to!,rootPath);
  for (const job of k.raw.jobs) {
    const items = threads.get(job.ses);
    if (!items || job.from < r.from || job.from >= r.to!) continue;
    const until = Math.min(job.to ?? r.to!, r.to!);
    for (const [path,diff] of changes(steps(items),job.from,until,job.dir || rootPath)) edits.set(path,diff);
  }
  const end = list[list.indexOf(item)+1];
  const known = new Set([...data.files,...edits.keys()]);
  const count = end?.t === "end" ? end.files : known.size;
  // 总数由后台确认。步骤不完整或冲突时只列后台明确给出的路径。
  if (known.size <= count) data.files = [...known].sort();
  else if (data.files.length > count) data.files = [];
  if (!data.longest && !count) return;
  const {ms,spans,busy,longest,files}=data;
  const root=el("section","fl-round"), head=el("div","fl-head"), details=el("div","fl-details");
  const caption=t("耗时 {t}",{t:elapsed(ms)});
  const stats=row.querySelector(".result-stats");
  const wrap=el("span","fl-inline");
  wrap.append(el("span","",caption));
  if (stats) stats.replaceWith(wrap);
  else row.querySelector(".actions")?.before(wrap);
  row.querySelector(".reply-files")?.remove();
  const toggle=fold(root,"round:"+k.id+":"+item.id,"",hidden=>root.hidden=hidden,r!==k.raw.rounds.at(-1));
  toggle.classList.add("fl-mini");
  toggle.title=t("查看本轮用时和文件");
  toggle.setAttribute("aria-label",toggle.title);
  wrap.append(toggle);
  if (longest) {
    const label=t("最久的是 {name} {task}，{time}",{name:ai(longest.who).name,task:longest.title,time:elapsed(longest.to!-longest.from)});
    const who=el("span","fl-long",label);
    who.title=label;
    head.append(who);
    const timeline=el("div","fl-time");
    const total=t("成员用时（并行不重复）{time}",{time:elapsed(busy)});
    describe(timeline,[caption,total,label].join(" · "));
    timeline.title=total;
    const add=(from:number,to:number,color:string)=>{
      const block=el("i","");
      block.style.left=(from-r.from)*100/ms+"%";
      block.style.width=(to-from)*100/ms+"%";
      block.style.color=color;
      timeline.append(block);
    };
    for (const [from,to] of spans) {
      if (from<longest.from) add(from,Math.min(to,longest.from),"var(--soft)");
      if (to>longest.to!) add(Math.max(from,longest.to!),to,"var(--soft)");
    }
    const color=colorOf(longest.who);
    who.style.setProperty("--lane",color);
    add(longest.from,longest.to!,color);
    details.append(timeline);
    toggle.append(timeline.cloneNode(true));
  }
  if (!longest) toggle.textContent=t("看改动");
  if (count) {
    const line=el("div","fl-files"), patch=el("pre","fl-diff");
    patch.hidden=true;
    const counts=files.map(f=>lineCount(edits.get(f)??""));
    const max=counts.length && counts.every(n=>n!==undefined)?Math.max(...counts):0;
    line.append(el("span","",t("本轮文件 · {n} 个文件",{n:count})));
    const names=files.length<=6;
    if (names) line.classList.add("fl-names");
    let folder="";
    for (const path of files) {
      const parent=path.slice(0,path.lastIndexOf("/")+1);
      if (!names && parent!==folder) {
        folder=parent;
        const dir=el("span","fl-folder",parent.split("/").at(-2)+"/");
        dir.title=parent;
        line.append(dir);
      }
      const b=el("button","fl-btn",names ? path.slice(parent.length) : "");
      const diff=edits.get(path);
      if (diff) {
        b.setAttribute("aria-expanded","false");
        b.onclick=()=>{
          const hide=b.getAttribute("aria-expanded")==="true";
          for (const button of line.querySelectorAll("[aria-expanded]")) button.setAttribute("aria-expanded","false");
          b.setAttribute("aria-expanded",String(!hide));
          patch.hidden=hide;
          patch.textContent=hide?"":path+"\n"+diff;
        };
      } else {
        b.dataset.file=path;
        b.dataset.how="look";
      }
      if (max) b.style.setProperty("--size",Math.round(8+12*Math.sqrt(lineCount(diff!)!/max))+"px");
      b.title=path;
      b.setAttribute("aria-label",path);
      line.append(b);
    }
    details.append(line,patch);
  }
  root.append(head,details);
  row.append(root);
}
