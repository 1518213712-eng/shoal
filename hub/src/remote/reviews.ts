import type { Ask } from "../../../shared/contract";
import type { MobileReview } from "../../../product/phone";

const summary = (s:string, n:number) => s.length<=n ? s : s.slice(0,n).replace(/[\uD800-\uDBFF]$/, "")+"…";
export function mobileReview(a:Ask, who:string, project?:string):MobileReview {
  const detail=[a.detail,a.extra].filter(Boolean).join("\n");
  const question=a.kind==="choice" ? {question:true, desktopOnly:true} as const : {};
  const options=a.options?.map(o=>({title:o.title, ...(o.why ? {why:o.why} : {}), ...(o.best ? {best:true} as const : {})}));
  // 回答只带选项原文，同名或超出网关校验范围的题不能在手机上无歧义地回答。
  const titles = options?.map(o => o.title.trim().replace(/\s+/g, " "));
  const usable = titles?.length && (!a.multi || titles.length <= 32) &&
    new Set(titles).size === titles.length && titles.every(Boolean) && options?.every(o => o.title.length <= 4096);
  const full={id:a.id, talk:a.talk, who, title:a.title, ...(project ? {project} : {}),
    ...(detail ? {detail} : {}), ...(a.why ? {why:a.why} : {}), ...question,
    ...(question.question && usable && options ? {options, ...(a.multi ? {multi:true} as const : {})} : {})};
  // 手机端最多同时接收二十条。超长命令不把截短版本伪装成完整内容。
  if (Buffer.byteLength(JSON.stringify(full)) <= 24*1024) return full;
  return { id:a.id, talk:a.talk, who:summary(who,100), title:summary(a.title,220),
    ...(project ? {project:summary(project,100)} : {}), ...question, desktopOnly:true };
}
/**
 * 手机回来的这一下作不作数。选择题只认这道题自己的选项；
 * 旧网页的「拒绝」对选择题不算：有的题「没选」等于停下那件活，不能让人在没看到选项时按出来。
 */
export function accepts(a:MobileReview, ok:boolean, picks?:string[]):boolean {
  if (!a.question) return !picks && (!ok || !a.desktopOnly);
  if (!ok) return !picks && !!a.options && !!a.multi;
  return !!picks?.length && (!!a.multi || picks.length===1) && new Set(picks).size===picks.length
    && picks.every(p=>!!a.options?.some(o=>o.title===p));
}
