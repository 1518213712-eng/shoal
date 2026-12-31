import type { Piece } from "../bits";

// 只在 Markdown 仍然渲染成同一个纯文本段落时原位追加，出现标签或实体就交回完整补丁。
let clear = 0;
export function appendPlain(box:HTMLElement, piece:Piece) {
  const match=/^<div class="say streaming( lat)?"><p>([^<&]+)<\/p><\/div>$/.exec(piece.h);
  if (!match) return false;
  const row=box.querySelector<HTMLElement>(".say.streaming");
  const text=row?.firstElementChild?.firstChild;
  if (!row || row.dataset.k!==piece.k || row.classList.contains("lat")!==!!match[1] ||
    row.children.length!==1 || row.firstElementChild?.tagName!=="P" || !(text instanceof Text) ||
    text.nextSibling) return false;
  if (!match[2].startsWith(text.data)) {
    text.data=match[2];
    return true;
  }
  const from=text.length;
  if (from===match[2].length) return true;
  text.appendData(match[2].slice(from));
  row.classList.remove("paused");
  const key="flow-in";
  if (!matchMedia("(prefers-reduced-motion:reduce)").matches) {
    const range=new StaticRange({startContainer:text,endContainer:text,startOffset:from,endOffset:text.length});
    CSS.highlights.set(key,new Highlight(range));
  }
  clearTimeout(clear);
  clear=window.setTimeout(()=>{
    CSS.highlights.delete(key);
    if (row.isConnected && row.classList.contains("streaming") && text.isConnected) row.classList.add("paused");
  },600);
  return true;
}
