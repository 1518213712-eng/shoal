import path from "node:path";
import { t } from "../../../product/i18n";
import { singleJob } from "../../../product/asks";
import { keysOf, nth } from "../../../product/names";
import type { Ask, Member, Talk } from "../../../product/contract";
import type { MobileReview } from "../../../product/phone";

const summary = (s:string, n:number) => s.length<=n ? s : s.slice(0,n).replace(/[\uD800-\uDBFF]$/, "")+"…";
type Origin = Pick<MobileReview, "face"|"by"|"task">;
/** 谁来问的、谁派的、哪件活。只认 ask 自己的 job 和 by：同一家接着几件活时，按人名找会把卡挂到别的活上。 */
export function origin(a:Ask, members:Member[], talk?:Talk):Origin & {who:string} {
  const id = singleJob(a);
  const job = id ? talk?.jobs.find(j => j.id === id) : undefined;
  const card=(id:string)=>{
    const m=members.find(x=>x.id===id), base=m?.agent ? members.find(x=>x.id===m.agent!.of) : m;
    return {name:m?.name ?? id, face:base?.base ?? ""};
  };
  const {name, face}=card(job?.who ?? a.who), who=name+(job && talk ? nth(keysOf(talk)(job)) : "");
  return {who, ...(face ? {face} : {}), ...(a.job && a.by ? {by:card(a.by)} : {}), ...(job ? {task:job.title} : {})};
}
type Folder = {id:string; name:string; path:string};
function areaName(area:Folder, projects:Folder[]) {
  const others=projects.filter(x=>x.id!==area.id && x.name===area.name);
  if (!others.length) return area.name;
  const suffix=(file:string)=>path.join(path.basename(path.dirname(file)),path.basename(file));
  const label=suffix(area.path);
  const tag=others.some(x=>suffix(x.path)===label) ? area.id : label;
  return t("{name}（{folder}）",{name:area.name,folder:tag});
}
export function mobileReview(a:Ask & { rawBytes?:number }, who:string, project?:string, {face, by, task}:Origin={}, projects:Folder[]=[]):MobileReview {
  const detail=[a.detail,a.extra].filter(Boolean).join("\n");
  const question=a.kind==="choice" ? {question:true, desktopOnly:true} as const : {};
  const options=a.options?.map(o=>({title:o.title, ...(o.why ? {why:o.why} : {}), ...(o.best ? {best:true} as const : {})}));
  // 回答只带选项原文，同名或超出网关校验范围的题不能在手机上无歧义地回答。
  const titles = options?.map(o => o.title.normalize("NFC").trim().replace(/\s+/g, " "));
  const usable = titles?.length && (!a.multi || titles.length <= 32) &&
    new Set(titles).size === titles.length && titles.every(Boolean) && options?.every(o => o.title.length <= 4096);
  const full={...(a.area && !question.question ? {area:areaName(a.area,projects)} : {}),id:a.id, talk:a.talk, who, title:a.title, ...(project ? {project} : {}),
    ...(face ? {face} : {}), ...(by ? {by} : {}), ...(task ? {task} : {}),
    ...(detail ? {detail} : {}), ...(a.why ? {why:a.why} : {}), ...question,
    ...(question.question && usable && options ? {options, ...(a.multi ? {multi:true} as const : {})} : {})};
  // 手机端最多同时接收二十条。超长命令不把截短版本伪装成完整内容。
  const busy = a.saving ? {busy:true} as const : {};
  if (!a.cut && (a.rawBytes ?? 0) <= 24*1024 && Buffer.byteLength(JSON.stringify(full)) <= 24*1024) return { ...full, ...busy };
  return { ...busy, id:a.id, talk:a.talk, who:summary(who,100), title:summary(a.title,220),
    ...(project ? {project:summary(project,100)} : {}),
    ...(face ? {face} : {}), ...(by ? {by:{name:summary(by.name,100), face:by.face}} : {}), ...(task ? {task:summary(task,60)} : {}),
    ...question, desktopOnly:true };
}
/**
 * 手机回来的这一下作不作数。选择题只认这道题自己的选项；
 * 旧网页的「拒绝」对选择题不算：有的题「没选」等于停下那件活，不能让人在没看到选项时按出来。
 */
export function accepts(a:MobileReview, ok:boolean, picks?:string[],keep?:"talk"|"always"):boolean {
  if (a.busy) return false;
  if (keep !== undefined && (!ok || picks !== undefined || !a.area || a.question || (keep!=="talk" && keep!=="always"))) return false;
  if (!a.question) return !picks && (!ok || !a.desktopOnly);
  if (!ok) return !picks && !!a.options && !!a.multi;
  return !!picks?.length && (!!a.multi || picks.length===1) && new Set(picks).size===picks.length
    && picks.every(p=>!!a.options?.some(o=>o.title===p));
}
