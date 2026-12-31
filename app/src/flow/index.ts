import { body } from "./body";
import { round } from "./round";
import { steps } from "./steps";
import "./flow.css";
import type { Item } from "../../../product/contract";
import type { Talk } from "../data";


const watched = new Set<HTMLElement>();
const draws = new WeakMap<HTMLElement,()=>void>();
let observer: IntersectionObserver | undefined;
export function clearFlows() {
  observer?.disconnect();
  watched.clear();
}
const createObserver = () => new IntersectionObserver(entries=>{
  const chat = document.getElementById("chat")!;
  const bottom = chat.scrollHeight-chat.clientHeight-chat.scrollTop<3;
  const top=chat.getBoundingClientRect().top;
  const anchor = !bottom && [...chat.querySelectorAll<HTMLElement>("#talk > [data-k]")].find(x=>x.getBoundingClientRect().bottom>top);
  const y = anchor && anchor.getBoundingClientRect().top;
  for (const e of entries) {
    const row = e.target as HTMLElement;
    if (!watched.has(row)) continue;
    if (e.isIntersecting) {
      observer?.unobserve(row);
      draws.get(row)?.();
      draws.delete(row);
    }

  }
  if (bottom) chat.scrollTop = chat.scrollHeight;
  else if (anchor && typeof y==="number") chat.scrollTop+=anchor.getBoundingClientRect().top-y;
});

export function flows(box: HTMLElement,k: Talk,list: Item[],from:number,end:number) {
  if (typeof IntersectionObserver==="undefined") return;
  observer ??= createObserver();
  for (const node of watched) if(!node.isConnected) {
    observer.unobserve(node);
    watched.delete(node);

  }
  // 只检查当前分页，纯文字对话不逐行查 DOM。
  const items = new Map<string,Item>();
  const files = k.raw.jobs.length || list.slice(from,end).some(i=>i.t==="steps" && i.list.some(s=>s.verb==="edit"));
  for(let i=from;i<end;i++){
    const item=list[i];
    if (item.t==="say"){
      if (files) items.set(item.id+"-receipt",item);
      if (!/[|→]|mermaid/i.test(item.text) || item.live && k.state==="work") continue;
    } else if (item.t!=="steps") continue;
    items.set(item.id,item);
  }
  if (!items.size) return;
  for (const row of box.children as HTMLCollectionOf<HTMLElement>) {
    if (watched.has(row)) continue;
    const item = items.get(row.dataset.k!);
    if (!item || row.classList.contains("stepflow") || row.classList.contains("streaming")) continue;
    draws.set(row,()=>{
      if (item.t==="say") {
        if (row.classList.contains("receipt")) round(row,k,item,list);
        else body(row,k.id+":"+item.id);
      }
      if (item.t==="steps") steps(row,item.list);
    });
    watched.add(row);
    observer.observe(row);
  }
}
