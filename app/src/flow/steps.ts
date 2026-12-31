import { t } from "../../../product/i18n";
import type { Step, Verb } from "../../../product/contract";
import { tick } from "../data";
import { timings } from "./metrics";
import { describe, el } from "./ui";

export function steps(row: HTMLElement, list: Step[]) {
  const sum = row.querySelector<HTMLButtonElement>(".sum-btn");
  if (!sum || list.length<2 || row.querySelector(".fl-steps") || sum.ariaExpanded==="true") return;
  const labels = {read:t("读"),edit:t("改"),run:t("跑"),search:t("搜"),web:t("上网"),think:t("想"),tool:t("工具")};
  const counts = new Map<Verb,number>();
  for (const s of list) counts.set(s.verb,(counts.get(s.verb)??0)+1);
  const caption = [...counts].map(([v,n])=>labels[v]+" "+n).join(" · ");
  const times = timings(list), bar = el("div","fl-steps");
  const bad = sum.querySelector("small");
  if (bad) bad.textContent=t("，{n} 次没过",{n:list.filter(s=>s.ok===false).length});
  const title = sum.querySelector<HTMLElement>(".sum-txt")!;
  title.title = title.textContent!;
  title.textContent = caption;
  describe(title,caption);
  list.forEach((s,i)=>{
    const b = el("button","fl-btn fl-"+s.verb+(s.ok===false?" fl-failed":""));
    const duration = times[i];
    b.title = [labels[s.verb],s.what,duration===undefined?"":tick(duration),s.ok===false?t("此步骤失败"):""].filter(Boolean).join(" · ");
    b.setAttribute("aria-label",b.title);
    b.style.flexGrow=String(duration??0);
    b.onclick = () => {
      sum.click();
      const target = document.querySelectorAll<HTMLElement>('#talk > [data-k="'+CSS.escape(row.dataset.k!)+'"] ol > li')[i];
      if (!target) return;
      target.tabIndex=-1;
      target.focus({preventScroll:true});
      target.scrollIntoView({block:"nearest"});
      target.classList.add("fl-target");
    };
    bar.append(b);
  });
  row.prepend(bar);
}
