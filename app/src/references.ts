import { kindOf, plain } from "../../shared/files";
import { documentKind } from "../../hub/src/documents";

// 裸路径允许空格，但不跨中文句读、引号、下一条路径或 Markdown 边界。
export const bareLocal = /(^|[\s（「，。、；："'“(])((?:file:\/\/\/|~\/|\/(?!\/)|\.\.?\/)(?:(?!&(?:lt|gt|quot);| +(?:~?\/|\.\.?\/))[^\n\r\u0001，。：；、）】」"“”<>\x60|]){1,1500}?\.[a-z\d]{1,12}(?:#L\d+|:\d+(?::\d+)?)?)(?=$|&(?:gt|quot);|[\s，。；、）】」),;!"”<>])/gim;
const worthy = (file:string) => {
  const kind = documentKind(file);
  return !!kindOf(file) || !!kind && kind !== "text";
};

export function replyPaths(text:string):string[] {
  const found: [number,string][]=[];
  const add = (i:number, raw:string) => {
    if (!raw || raw.length>2000 || /^(?!file:\/\/\/)[a-z][a-z0-9+.-]*:|^\/\//i.test(raw)) return;
    const file=plain(raw);
    if (!file.includes("\0") && worthy(file)) found.push([i,file]);
  };
  const src=text.replace(/^[ \t]*(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[ \t]*$|(?![\s\S]))/gm,"");
  // 只屏蔽已识别的区间，原始下标不变，让卡片顺序和正文一致。
  const masked=src.replace(/!?\[[^\]\n]*\]\((?:<([^>\n]+)>|((?:[^()\n]|\([^()\n]*\))+))\)|\x60([^\x60\n]{1,1500})\x60/g,
    (part:string, angle:string, dest:string, code:string,i:number)=>{
      const raw=angle ?? (dest ? dest.replace(/\s+"[^"]*"$/,"") : code);
      if (!code || !/[*{}|]|^\S+ -/.test(code)) add(i,raw.trim());
      return "\x01".repeat(part.length);
    });
  for (const m of masked.matchAll(bareLocal)) add(m.index,m[2]!);
  return [...new Set(found.sort((a,b)=>a[0]-b[0]).map(x=>x[1]))].slice(0,40);
}

import type { call as request } from "./live";
// 未经项目核验，正文仍是普通文本。只处理本次挂载的节点。
const inspected = new WeakSet<HTMLElement>();
export function checkSources(box: HTMLElement, project: string, call: typeof request) {
  const groups = new Map<string,HTMLElement[]>();
  for (const span of box.querySelectorAll<HTMLElement>(".say:not(.streaming) [data-source]")) {
    const path = plain(span.dataset.source!);
    if (inspected.has(span) || path.split("/").includes("..") || !documentKind(path)) continue;
    inspected.add(span);
    if (!groups.has(path)) groups.set(path, []);
    groups.get(path)!.push(span);
  }
  const all = [...groups.keys()];
  for (let i = 0; i < all.length; i += 100) {
    const paths = all.slice(i, i+100);
    void call("file.look", {project, paths}).then(({list}) => {
      paths.forEach((path, j) => {
        if (list[j]?.kind !== "file") return;
        for (const span of groups.get(path)!) {
          if (!box.contains(span)) continue;
          const a = document.createElement("a");
          a.dataset.preview = a.title = span.dataset.source!;
          a.setAttribute("role", "link");
          a.tabIndex = 0;
          a.append(...span.childNodes);
          span.replaceWith(a);
        }
      });
    }).catch(() => groups.forEach(nodes => nodes.forEach(node => inspected.delete(node))));
  }
}
