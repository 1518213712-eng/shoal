import type { Ask } from "../../../shared/contract";
import type { MobileReview } from "../../../product/phone";

const summary = (s:string, n:number) => s.length<=n ? s : s.slice(0,n).replace(/[\uD800-\uDBFF]$/, "")+"…";
export function mobileReview(a:Ask, who:string, project?:string):MobileReview {
  const detail=[a.detail,a.extra].filter(Boolean).join("\n");
  const full={id:a.id, talk:a.talk, who, title:a.title, ...(project ? {project} : {}),
    ...(detail ? {detail} : {}), ...(a.why ? {why:a.why} : {})};
  // 手机端最多同时接收二十条。超长命令不把截短版本伪装成完整内容。
  if (Buffer.byteLength(JSON.stringify(full)) <= 24*1024) return full;
  return { id:a.id, talk:a.talk, who:summary(who,100), title:summary(a.title,220),
    ...(project ? {project:summary(project,100)} : {}), desktopOnly:true };
}
