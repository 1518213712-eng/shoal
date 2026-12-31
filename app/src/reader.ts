import { documentKind, type DocumentResult } from "../../hub/src/documents";
import { ext, plain } from "../../shared/files";
import { t } from "../../product/i18n";
import { call, shell } from "./live";
import { esc, link, md } from "./md";
import { say } from "./data";
import "./reader.css";
import { layoutPage } from "./layout-preview";

export function grid(src: string, sep: string) {
  const rows: string[][] = [];
  let field = "", row: string[] = [], quote = false, limited = false;
  for (let i = 0; i <= src.length; i++) {
    const ch = src[i];
    if (ch === '"' && (quote || !field)) {
      if (quote && src[i+1] === '"') { field += ch; i++; } else quote = !quote;
    } else if (ch === undefined || (!quote && (ch === sep || ch === "\n" || ch === "\r"))) {
      if (row.length < 40) row.push(field); else limited = true;
      field = "";
      if (ch !== sep) {
        if (row.length > 1 || row[0]) rows.push(row);
        if (ch === "\r" && src[i+1] === "\n") i++;
        row = [];
        if (rows.length >= 200 && i + 1 < src.length) { limited = true; break; }
      }
    } else field += ch;
  }
  const html = rows.map((r,i) => {
    const tag = i ? "td" : "th";
    return `<tr>${r.map(c => `<${tag}>${esc(c)}</${tag}>`).join("")}</tr>`;
  }).join("");
  return (limited ? `<p>${t("仅显示前 200 行、40 列，可切到原文。")}</p>` : "") + `<div class="tbl"><table>${html}</table></div>`;
}

// 模板中的节点不挂到页面。只按标签白名单重新排版，舍弃样式、脚本、事件属性与外部资源。
function article(text: string) {
  const template = document.createElement("template");
  template.innerHTML = text;
  let count = 0;
  function render(n: Node, depth: number): string {
    if (++count > 12000 || depth > 48) throw Error("limit");
    if (n.nodeType === 3) return esc(n.textContent || "");
    if (!(n instanceof HTMLElement)) return "";
    const tag = n.localName;
    if (/^(script|style|title|template|object|embed|noscript|iframe|form|video|audio)$/.test(tag)) return "";
    if (tag === "a") {
      const href = esc(n.getAttribute("href") ?? "");
      return link(href, esc(n.textContent || "") || href);
    }
    if (tag === "br" || tag === "hr") return `<${tag}>`;
    const body = Array.from(n.childNodes, x => render(x, depth + 1)).join("");
    return /^(p|h[1-6]|ul|ol|li|strong|em|s|b|i|code|pre|blockquote|div|section|table|thead|tbody|tr|th|td|details|summary)$/.test(tag) ? `<${tag}>${body}</${tag}>` : body;
  }
  return Array.from(template.content.childNodes, n => render(n, 0)).join("");
}
function prettyJson(text: string) {
  // 只用解析器验语法。按原文分词，避免数字舍入、键重排和同名键丢失。
  JSON.parse(text);
  let depth = 0, previous = "", out = "";
  const newline = () => "\n" + "  ".repeat(depth);
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\],:]|[^\s{}\[\],:"]+/g)) {
    const closing = token === "}" || token === "]";
    if (closing) depth--;
    if (previous === "{" || previous === "[") {
      if (!closing) out += newline();
    } else if (closing || previous === ",") out += newline();
    else if (previous === ":") out += " ";
    out += token;
    if (token === "{" || token === "[") {
      // 深层嵌套的缩进会把小文件放大到数百 MB，改看原文。
      if (++depth > 64) return text;
    }
    previous = token;
  }
  return out;
}
function format(file: string, text: string) {
  switch (documentKind(file)) {
    case "html": return article(text);
    case "md": if (text.length <= 96000 && text.split("\n").every(l=>l.length < 4096)) return md(text,true); break;
    case "json": return `<pre>${esc(prettyJson(text))}</pre>`;
    case "tsv": return grid(text,"\t");
    case "csv": return grid(text,",");
    case "text": {
      // 代码只作为转义后的文本排版，绝不交给浏览器执行。保留源码切换，窄窗下可横向滚动。
      if (/^(css|scss|js|jsx|ts|tsx|mjs|cjs|vue|svelte|yaml|yml|toml|xml|sql|sh)$/.test(ext(file))) {
        return `<pre class="code-preview">${text.split("\n").map((line, i) => `<span class="code-line"><i>${i + 1}</i>${esc(line) || " "}</span>`).join("")}</pre>`;
      }
      return "";
    }
  }
  return "";
}
async function copy(b: HTMLButtonElement, value: string) {
  const label = b.innerText;
  b.disabled = true;
  try { await navigator.clipboard.writeText(value); b.textContent = t("已复制"); }
  catch { b.textContent = t("无法复制"); }
  setTimeout(() => { b.textContent = label; b.disabled = false; }, 1300);
}
const button = (type: string, name: string) => `<button type="button" data-read="${type}">${name}</button>`;
const browserButton = () => shell?.openBrowser ? button("browser", t("在浏览器打开")) : "";
type ReaderScope = string | { id: string; root?: string; path?: string };
export function reader(project: string, target: string, line?: number, root?: string) {
  if (document.querySelector("dialog.reader[open]")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "reader";
  dialog.setAttribute("aria-label",t("预览"));
  const stack: {path:string; y:number; raw:boolean}[] = [];
  let seq = 0;
  document.body.append(dialog);
  dialog.onclose = () => { seq++; dialog.remove(); };
  dialog.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key==="Escape") { e.preventDefault(); e.stopPropagation(); dialog.close(); }
  };
  dialog.addEventListener("click",e => { if (e.target === dialog && (e.clientX < dialog.getBoundingClientRect().left || e.clientX > dialog.getBoundingClientRect().right || e.clientY < dialog.getBoundingClientRect().top || e.clientY > dialog.getBoundingClientRect().bottom)) dialog.close(); });
  async function open(path: string, y = 0, raw = false, at?: number) {
    const current = ++seq;
    const name = path.split("/").at(-1)!;
    const split = Math.max(0, Array.from(name).length - 16);
    const title = split ? `<span>${esc(Array.from(name).slice(0, split).join(""))}</span>${esc(Array.from(name).slice(split).join(""))}` : esc(name);
    dialog.innerHTML = `<header>${stack.length ? button("back",t("返回")) : ""}<strong title="${esc(path)}">${title}</strong><small>${ext(path).toUpperCase()}</small>${button("close",t("关闭"))}</header><section tabindex="0" autofocus class="say"><span class="reader-wait" aria-busy="true">${t("正在读取…")}</span></section><footer></footer>`;
    const area = dialog.querySelector("section")!, bar = dialog.querySelector("footer")!;
    let doc: DocumentResult | undefined, html = "", layout:HTMLElement|undefined, imageSrc = "";
    // 默认使用应用自身的静态排版。HTML 原页面的样式只在用户明确点“查看排版”后进入隔离的 shadow root，避免白底页面抢走阅读器视觉。
    let reading = true;
    const paint = () => {
      if (!doc || !("text" in doc)) return;
      const source = !imageSrc && (raw || (!html && !layout));
      const showLayout = !!layout && !source && !reading;
      area.classList.toggle("page-view",showLayout);
      if (imageSrc) area.innerHTML = `<figure class="asset-preview"><img src="${esc(imageSrc)}" alt="${esc(path.split("/").at(-1) ?? path)}"></figure>`;
      else if (showLayout && layout) area.replaceChildren(layout);
      else area.innerHTML = source ? `<pre class="source">${esc(doc.text)}</pre>` : html;
      for (const a of area.querySelectorAll<HTMLElement>("[data-file], [data-preview]")) {
        const key = a.dataset.file ? "file" : "preview";
        const rel = a.dataset[key]!;
        if (!/^(\/|~\/|file:)/.test(rel)) a.dataset[key] = encodeURI(doc.path.slice(0,doc.path.lastIndexOf("/")+1)) + rel;
      }
      bar.innerHTML = (layout && html && !source ? button("layout",reading ? t("查看排版") : t("静态阅读")) : "") +
        (html || layout ? button("raw",raw ? t("预览") : t("查看原文")) : "") +
        button("copy",t("复制内容")) + button("path",t("复制路径")) +
        (shell?.file ? button("show",t("在访达中显示")) : "") + browserButton();
      if (!source && documentKind(path) === "html") bar.insertAdjacentHTML("afterbegin",`<small>${showLayout ? t("仅展示本地排版") : t("静态阅读")}</small>`);
      // 设置 scrollTop 会立即排版，定位到行时交给下方的一次滚动。
      if (y || !at) area.scrollTop = y;
      if (at && at > 0 && !source && !imageSrc) {
        const row = area.querySelector(".code-preview")?.children[at - 1];
        if (row instanceof HTMLElement) {
          row.classList.add("target-line");
          row.scrollIntoView({ block: "center", inline: "nearest" });
        }
      }
      if (source && at && at <= 100000) {
        const pre = area.querySelector("pre")!;
        pre.classList.add("at-line");
        const height = parseFloat(getComputedStyle(pre).lineHeight);
        pre.style.setProperty("--target-y", (at - 1) * height + "px");
        area.scrollTop = Math.max(0, (at - 3) * height);
      }
    };
    dialog.onclick = e => {
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-read],[data-preview]");
      if (!el) return;
      if (el.dataset.preview) {
        e.stopPropagation();
        if (!doc || !("text" in doc) || stack.length >= 32) return;
        stack.push({path:doc.path, y:area.scrollTop, raw});
        void open(plain(el.dataset.preview),0,false,lineNo(el.dataset.preview));
        return;
      }
      switch (el.dataset.read) {
        case "close": dialog.close(); break;
        case "back": { const prev = stack.pop(); if (prev) void open(prev.path,prev.y,prev.raw); break; }
        case "retry": void open(path,y,raw,at); break;
        case "raw": raw = !raw; y = 0; paint(); bar.querySelector<HTMLButtonElement>('[data-read="raw"]')?.focus(); break;
        case "layout": reading=!reading; y=0; paint(); bar.querySelector<HTMLButtonElement>('[data-read="layout"]')?.focus(); break;
        case "copy": if (doc && "text" in doc) void copy(el as HTMLButtonElement,doc.text); break;
        case "path": void copy(el as HTMLButtonElement, doc && "path" in doc ? doc.path : path); break;
        case "show":
        case "browser": {
          const show = el.dataset.read === "show";
          const openFile = async () => {
            // file.look 也能返回项目外文件的元信息，不能据此绕过预览拒绝。
            if (show && (!doc || ("problem" in doc && doc.problem === "outside")))
              throw new Error(t("仅可预览当前项目内的普通文档。"));
            const file = doc && "path" in doc ? doc.path
              : (await call("file.look", { project, paths: [path] })).list[0]?.path;
            if (current !== seq || !dialog.open) return;
            if (!file) throw new Error(t("未找到该文件，可能已移动或删除"));
            const result = show ? await shell?.file?.(file, "show") : await shell?.openBrowser?.(file, root);
            if (result === "gone") throw new Error(t("未找到该文件，可能已移动或删除"));
            if (result === "bad") throw new Error(t("请在桌面应用里打开"));
          };
          void openFile().catch(say);
          break;
        }
      }
    };
    if (!dialog.open) dialog.showModal();
    else area.focus({ preventScroll: true });
    doc = await call("file.preview",{project,path}).catch(() => undefined);
    if (current !== seq || !dialog.open) return;
    if (!doc || "problem" in doc || !doc.text) {
      // 图片由 file.look 提供带口令的本地媒体地址。其他二进制文件保持安全的无内容状态。
      const looked = await call("file.look", { project, paths: [path] }).catch(() => undefined);
      if (current !== seq || !dialog.open) return;
      const asset = looked?.list[0];
      if (asset?.kind === "image" && asset.src) {
        doc = { path: asset.path, text: "" };
        imageSrc = asset.src;
        paint();
        return;
      }
      area.textContent = !doc ? t("后台服务未连接") : !("problem" in doc) ? t("空文件") : {
        outside: t("仅可预览当前项目内的普通文档。"),
        missing: t("未找到该文件，可能已移动或删除"),
        large: t("文件超过 256 KB，请在本机查看。"),
        binary: t("仅支持 UTF-8 文本。"),
      }[doc.problem];
      bar.innerHTML = button("path",t("复制路径")) + browserButton() + (shell?.file ? button("show",t("在访达中显示")) : "") + button("retry",t("重新读取"));
      return;
    }
    try { html = format(doc.path,doc.text); } catch { html = ""; }
    if (at && !html.startsWith('<pre class="code-preview"')) raw = true;
    if (documentKind(doc.path)==="html") {
      try { layout=layoutPage(doc.text); } catch { /* 复杂网页仍能阅读正文与源文件。 */ }
    }
    paint();
  }
  void open(target,0,false,line);
}
const lineNo = (s:string) => Number(/(?:#L|:)(\d+)(?::\d+)?$/.exec(s)?.[1]) || undefined;
export function bindReader(project: (path:string) => ReaderScope) {
  addEventListener("click", e => {
    const b = (e.target as HTMLElement).closest?.<HTMLButtonElement>("[data-preview],[data-copy-link]");
    if (b?.dataset.copyLink) void copy(b,b.dataset.copyLink);
    if (b?.dataset.preview) {
      const path = plain(b.dataset.preview), scope = project(path);
      if (typeof scope === "string") reader(scope,path,lineNo(b.dataset.preview));
      else reader(scope.id,scope.path ?? path,lineNo(b.dataset.preview),scope.root);
    }
  });
  addEventListener("keydown",e => {
    if (e.key === "Enter" && !e.isComposing && (e.target as HTMLElement).matches?.("a[data-preview]")) {
      e.preventDefault(); (e.target as HTMLElement).click();
    }
  });
}
