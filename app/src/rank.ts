// ⌘K 里怎么算搜到了、谁排前面，和命中的字怎么标亮。
import { esc } from "./md";

export const words = (q: string) => [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 6);
/** 每个词都得在。名字开头就是的最前，名字里某个词开头的其次，名字中间有的再次，只在旁边那句话里有的最后；0 是没搜到。 */
export function score(ws: string[], name: string, more = ""): number {
  const a = name.toLowerCase(), b = more.toLowerCase(); let n = 0;
  for (const w of ws) {
    const i = a.indexOf(w);
    if (i === 0) n += 4; else if (i > 0) n += /[\s/·「（(_-]/.test(a[i - 1]!) ? 3.5 : 3; else if (b.includes(w)) n += 1; else return 0;
  }
  return n / Math.max(1, ws.length);
}
/** 命中的字包上 mark，其余照常转义。重叠的只标一次。 */
export function lit(text: string, ws: string[]): string {
  const low = text.toLowerCase(), hits: [number, number][] = [];
  for (const w of ws) for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + w.length)) hits.push([i, i + w.length]);
  let out = "", at = 0;
  for (const [a, b] of hits.sort((x, y) => x[0] - y[0])) {
    if (b <= at) continue;
    const s = Math.max(a, at); out += `${esc(text.slice(at, s))}<mark>${esc(text.slice(s, b))}</mark>`; at = b;
  }
  return out + esc(text.slice(at));
}
/** 一行里放不下整段：从命中的地方往前留几个字开始，英文不从词中间切。 */
export function snip(text: string, ws: string[], lead = 10): string {
  const i = Math.min(...ws.map((w) => text.toLowerCase().indexOf(w)).filter((n) => n >= 0));
  if (!Number.isFinite(i) || i <= lead) return text;
  let from = i - lead; while (from > 0 && i - from < lead + 16 && /[\w-]/.test(text[from - 1]!) && /[\w-]/.test(text[from]!)) from--;
  return from ? `…${text.slice(from).replace(/^[…\s]+/, "")}` : text;
}
/** 列在一行里的话不需要排版记号。 */
export const plain = (text: string) => text.replace(/[`*#>|]+/g, "").replace(/\s+/g, " ").trim();
/** 在画好的内容里标亮，不动节点：对话还在往下写，插标签会和重画打架。几秒后自己消。 */
let fading = 0;
// 高亮范围会持有原来的文字节点，切走时不必等六秒。
export function clearLight() {
  if (!fading) return;
  clearTimeout(fading);
  fading = 0;
  CSS.highlights.delete("found");
}
export function light(box: HTMLElement, ws: string[]) {
  if (!ws.length || !("highlights" in CSS)) return;
  const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT), hits: Range[] = [];
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const low = n.nodeValue!.toLowerCase();
    for (const w of ws) for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + w.length)) { const r = new Range(); r.setStart(n, i); r.setEnd(n, i + w.length); hits.push(r); }
  }
  CSS.highlights.set("found", new Highlight(...hits)); clearTimeout(fading);
  fading = window.setTimeout(clearLight, 6000);
}
