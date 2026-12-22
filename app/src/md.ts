// 把各家回的 Markdown 画出来。先整段转义再认记号，所以它写什么都成不了真的标签。
import { t } from "../../product/i18n";
import { bareLocal } from "./references";
import { kindOf, plain } from "../../shared/files";
import { shell } from "./live";
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
import { documentKind } from "../../hub/src/documents";

// 终端输出可能混着颜色、光标和标题控制序列。消息和步骤都先走这里，避免这些序列在界面里变成半截的英文日志。
const ANSI_CSI = /(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/g;
const ANSI_OSC = /(?:\u001b\]|\u009d)[\s\S]*?(?:\u0007|\u001b\\|\u009c|$)/g;
const ANSI_DCS = /\u001b(?:P|X|\^|_)[\s\S]*?(?:\u001b\\|$)/g;
const ANSI_ESC = /\u001b(?:[@-_])/g;
const ANSI_RESIDUAL = /\[(?:\??\d{1,4}(?:;\d{0,4})*)[ABCDEFGHJKSTfhilmnsu]|\[(?:m|\?[0-9;]*[A-Za-z])/g;
const TERMINAL_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
export function cleanTerminalText(s: string): string {
  return s
    .replace(ANSI_OSC, "")
    .replace(ANSI_DCS, "")
    .replace(ANSI_CSI, "")
    .replace(ANSI_ESC, "")
    // 后台旧记录可能已经去掉 ESC，只剩下类似「[31m」的 SGR 片段。
    .replace(ANSI_RESIDUAL, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2028\u2029]/g, "\n")
    .replace(TERMINAL_CONTROLS, "");
}

export function link(url: string, text: string) {
  if (url.includes("\u0001")) return text;
  const anchor = (attr: string, body: string, title = url) => `<a ${attr}="${url}" role="link" tabindex="0" title="${title}">${body}</a>`;
  if (/^https?:\/\//i.test(url)) {
    try {
      const u = new URL(url.replace(/&amp;/g, "&"));
      if (u.username || u.password || !u.hostname) return text;
      const host = esc(u.host);
      return anchor("data-href", text + (url === text || text === host ? "" : `<small class="link-host">${host}</small>`)) +
        `<button type="button" data-copy-link="${url}" title="${t("复制链接")}" aria-label="${t("复制链接")} · ${host}">⧉</button>`;
    } catch { return text; }
  }
  if (/^(?!file:\/\/\/)[a-z][a-z0-9+.-]*:|^\/\//i.test(url)) return text;
  const local = plain(url);
  if (documentKind(local)) return anchor("data-preview", text, esc(t("预览")) + " · " + url);
  return kindOf(local) ? anchor("data-file", text) : text;
}
export function inline(s: string): string {
  const held: string[] = [], put = (h: string) => `\u0001${held.push(h) - 1}\u0001`;
  return esc(cleanTerminalText(s).replace(/\u0001/g,""))
    .replace(/(`+)(.+?)\1(?!`)/g, (_, _t, c: string) => put(/^(?:[./~]|[\w\u4e00-\u9fff-]+[./])[^\n|;*?=]*$/.test(c) && !/^\w+\s+-/.test(c) ? link(c, `<code>${c.trim()}</code>`) : `<code>${c.trim()}</code>`))
    .replace(/!?\[([^\]]*)\]\(&lt;((?:(?!&gt;).)+)&gt;\)/g, (_, a: string, u: string) => put(link(u, a || u)))
    .replace(/!?\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+&quot;.*?&quot;)?\)/g, (_, a: string, u: string) => put(link(u, a || u)))
    .replace(/!?\[([^\]]*)\]\(([^()\n]{1,1500}\.[\w]{1,10}(?:#L\d+)?)\)/g,(_,a:string,u:string)=>put(link(u,a||u)))
    .replace(/&lt;(https?:\/\/[^\s]+?)&gt;/gi, (_, u: string) => put(link(u, u)))
    .replace(/\bhttps?:\/\/(?:(?!&(?:gt|lt|quot);)[^\s<>\u0001，。；、）】」』！？“”‘’"'])+/gi, raw => {
      // 句末标点不属于地址。维基式的成对括号保留，括号包裹整条链接时只去掉外面那层。
      let end = raw.length, balance = 0;
      for (const c of raw) if (c === "(") balance++; else if (c === ")") balance--;
      while (end > 0) {
        const c = raw[end-1]!;
        if (c === ")" && balance < 0) balance++;
        else if (!".,;:!?".includes(c) || (c === ";" && raw.slice(end-5,end) === "&amp;")) break;
        end--;
      }
      const url = raw.slice(0,end);
      return put(link(url,url)) + raw.slice(end);
    })
    .replace(bareLocal,(_,prefix:string,u:string)=>prefix+put(link(u,u)))
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<b>$1</b>").replace(/(^|[\s(（])__(?=\S)(.+?)(?<=\S)__/g, "$1<b>$2</b>")
    .replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![*\w])/g, "$1<em>$2</em>").replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(/\u0001(\d+)\u0001/g, (_, i: string) => held[Number(i)]!).replace(/\u0001(\d+)\u0001/g, (_, i: string) => held[Number(i)]!);
}
const LI = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/;
const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => inline(c.trim().replace(/\\\|/g, "|")));
/** 能整段拿去运行的才给按钮：每行都带提示符的去掉提示符，命令和输出混在一起的只当代码显示。 */
function command(lang: string, body: string[]): string | undefined {
  if (!/^(sh|bash|zsh|shell|console|terminal|shellsession)$/i.test(lang)) return;
  const l = body.filter((x) => x.trim()), marked = l.filter((x) => /^\s*[$%] /.test(x)).length;
  if (!l.length || (marked && marked < l.length) || (!marked && /^(console|shellsession)$/i.test(lang))) return;
  return (marked ? body.map((x) => x.replace(/^\s*[$%] /, "")) : body).join("\n").trim();
}
/** 带横线的参数整个换行：从横线断开的话，「--」和后面的字会分在两行。 */
const cmdBox = (c: string) => `<div class="cmd"><pre><code>${c.split(/(\s+)/).map((w) => (w.includes("-") ? `<span>${esc(w)}</span>` : esc(w))).join("")}</code></pre><div><button type="button" data-cmd="copy">${t("复制")}</button>${shell?.run ? `<button type="button" class="run" data-cmd="run">${t("在终端中运行")}</button>` : ""}</div></div>`;
export function md(src: string, readOnly = false, level = 0): string {
  if (level > 16) return `<pre>${esc(cleanTerminalText(src))}</pre>`;
  const L = cleanTerminalText(src).replace(/\u0001/g, "").split("\n"), out: string[] = [];
  let i = 0;
  const list = (depth: number, nested = 0): string => {
    const tag = /\d/.test(LI.exec(L[i]!)![2]!) ? "ol" : "ul", first = LI.exec(L[i]!)![2]!; let h = "";
    while (i < L.length) {
      const m = LI.exec(L[i]!);
      if (!m) { if (L[i]!.trim() && /^\s{2,}/.test(L[i]!) && h) { h = h.replace(/<\/li>$/, `<br>${inline(L[i++]!.trim())}</li>`); continue; } if (!L[i]!.trim() && LI.test(L[i + 1] ?? "") && LI.exec(L[i + 1]!)![1]!.length >= depth) { i++; continue; } break; }
      const n = m[1]!.length;
      if (n < depth) break;
      if (n > depth + 1 && h && nested < 20) { h = h.replace(/<\/li>$/, `${list(n, nested + 1)}</li>`); continue; }
      if (/\d/.test(m[2]!) !== (tag === "ol")) break;
      const box = /^\[([ xX])\]\s+(.*)$/.exec(m[3]!);
      h += `<li>${box ? `<i class="tick${box[1] === " " ? "" : " y"}"></i>${inline(box[2]!)}` : inline(m[3]!)}</li>`; i++;
    }
    return tag === "ol" ? `<ol start="${parseInt(first, 10) || 1}">${h}</ol>` : `<ul>${h}</ul>`;
  };
  while (i < L.length) {
    const l = L[i]!, fence = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)/.exec(l), head = /^(#{1,6})\s+(.+?)\s*#*$/.exec(l);
    if (!l.trim()) { i++; continue; }
    if (fence) { const body: string[] = []; i++; while (i < L.length && !L[i]!.trim().startsWith(fence[1]!)) body.push(L[i++]!); const whole = i < L.length, c = whole && !readOnly ? command(fence[2]!, body) : undefined; i++; out.push(c ? cmdBox(c) : `<pre${fence[2] ? ` data-lang="${esc(fence[2])}"` : ""}><code>${esc(body.join("\n"))}</code></pre>`); continue; }
    if (head) { out.push(`<h${Math.min(5, head[1]!.length + 2)}>${inline(head[2]!)}</h${Math.min(5, head[1]!.length + 2)}>`); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push("<hr>"); i++; continue; }
    if (/^\s*>/.test(l)) { const q: string[] = []; while (i < L.length && /^\s*>/.test(L[i]!)) q.push(L[i++]!.replace(/^\s*>\s?/, "")); out.push(`<blockquote>${md(q.join("\n"), readOnly, level + 1)}</blockquote>`); continue; }
    if (LI.test(l)) { out.push(list(LI.exec(l)![1]!.length)); continue; }
    if (l.includes("|") && /^\s*\|?\s*:?-{2,}.*\|?/.test(L[i + 1] ?? "") && (L[i + 1] ?? "").includes("-")) {
      const h = cells(l); i += 2; const rows: string[][] = []; while (i < L.length && L[i]!.includes("|") && L[i]!.trim()) rows.push(cells(L[i++]!));
      out.push(`<div class="tbl"><table><thead><tr>${h.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${h.map((_, k) => `<td>${r[k] ?? ""}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`); continue;
    }
    const p: string[] = [];
    while (i < L.length && L[i]!.trim() && !/^\s*(`{3,}|~{3,}|>|#{1,6}\s)/.test(L[i]!) && !(p.length && LI.test(L[i]!))) p.push(L[i++]!);
    if (!p.length) p.push(L[i++]!);
    out.push(`<p>${p.map(inline).join("<br>")}</p>`);
  }
  return out.join("");
}
const open = (e: Event) => { const a = (e.target as HTMLElement).closest?.<HTMLElement>("[data-href]"); if (a && (e.type === "click" || (e as KeyboardEvent).key === "Enter")) { const u = a.dataset.href!; shell ? shell.open(u) : window.open(u, "_blank", "noopener"); } };
document.addEventListener("click", open); document.addEventListener("keydown", open);
