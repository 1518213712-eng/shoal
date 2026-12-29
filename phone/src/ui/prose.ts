import { look } from "../gen";
import { latin, prose, type Block, type Span } from "../../../product/prose";
import { button, close, el, holdMenu, icon, menu, option, t, toast } from "./base";
import { run } from "./api";

type Item = Extract<Block, { t: "li" }>;
/** 挨着的列表项合成一个列表，读屏才报得出「列表，几项」。 */
type Piece = Exclude<Block, Item> | { t: "list"; x: Item[] };

// 尺寸只有 look.prose 一处。都换成 rem，跟着系统字号一起放大；比例和列数不带单位。
for (const [key, value] of Object.entries(look.prose).filter(([key]) => key !== "columns"))
  [value].flat().forEach((v, i) => document.documentElement.style.setProperty("--p-" + key + (Array.isArray(value) ? i + 1 : ""), key === "inline" ? String(v) : v / 16 + "rem"));

/** 回复里的路径是不是这段对话改过的：一样，或者一个以「/」加另一个结尾。 */
export const changed = (files: string[], path: string) => path ? files.find(f => f === path) ?? files.find(f => f && (f.endsWith("/" + path) || path.endsWith("/" + f))) : undefined;

/** 正在写的最后一行，没收尾的记号先当它收尾了画，省得露出来又跳掉。写完以后按原文画。 */
export function settle(text: string): string {
  const at = text.lastIndexOf("\n") + 1, head = text.slice(0, at);
  let line = text.slice(at), open = "";
  for (const l of head.split("\n")) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(l)?.[1];
    if (open ? l.trim().startsWith(open) : mark) open = open ? "" : mark!;
  }
  if (open) return /^\s*[`~]{1,2}$/.test(line) ? head : text;
  // 只有表头还看不出是表格，等到分隔那行再画
  const rows = /(?:^|\n)((?:[ \t]*\|[^\n]*(?:\n|$))+)$/.exec(text)?.[1], ruled = (s: string) => /\n[ \t]*\|?\s*:?-{2,}/.test(s);
  if (rows && !ruled(rows)) return text.slice(0, text.length - rows.length);
  if (rows && !ruled(rows.slice(0, rows.length - line.length))) return text;
  if (/^\s*(?:[-+•>#_|`~*\s]+|\d{1,3}[.)]?|[-*+•]\s+\[[ xX]?\]?)\s*$/.test(line)) return head;
  const bare = () => line.replace(/(`+).+?\1(?!`)/g, m => " ".repeat(m.length)), odd = (mark: string) => bare().split(mark).length % 2 === 0;
  const shut = (mark: string) => line = line.endsWith(mark) ? line.slice(0, -mark.length) : line.trimEnd() + mark;
  const tick = /(`+)[^`]*$/.exec(bare())?.[1];
  if (tick) shut(tick);
  else line = line.replace(/!?\[([^[\]\n]*)(?:\]\([^()\s]*|\]?)$/, "$1").replace(/(^|[^*])\*$/, "$1").replace(/(^|[^~])~$/, "$1");
  if (odd("~~")) shut("~~");
  if (odd("**")) shut("**");
  else if (/(^|[^*\w])\*(?=[^\s*])[^*]*$/.test(bare())) shut("*");
  return head + line;
}

function parse(text: string): Block[] {
  // Safari 16.4 以前不认 prose() 里往回看的正则，那里原样放字，不让整页打不开
  try { return prose(text); } catch { return [{ t: "p", x: [{ s: text }] }]; }
}
const put = async (text: string) => { await navigator.clipboard.writeText(text); toast(t("已复制")); };
const copy = (text: string) => run(async () => { close(); await put(text); });

function piece(x: Span): Node {
  let node: Node = document.createTextNode(x.s);
  if (x.h) return el("small", "host", node);
  if (x.c) node = el("code", "", node);
  if (x.d) node = el("s", "", node);
  if (x.i) node = el("em", "", node);
  return x.b ? el("b", "", node) : node;
}
function words(x: Span[]): Node[] {
  const out: Node[] = [];
  for (let i = 0; i < x.length;) {
    const { u, f } = x[i]!, from = i++;
    // 同一条链接里粗细不同的几截和主机名放在一个标签里，点、读、长按都算一条
    if (u || f) while (i < x.length && x[i]!.u === u && x[i]!.f === f && !x[i - 1]!.h) i++;
    const group = x.slice(from, i), kids = group.map(piece);
    if (u) {
      const a = el("a", "", ...kids);
      a.href = u;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.draggable = false;
      a.setAttribute("aria-label", group.map(v => (v.h ? " " : "") + v.s).join(""));
      holdMenu(a, () => { menu(u).append(option("复制", "copy", () => copy(u))); });
      // 整条回复自己也有长按菜单，按在链接上只开链接这一份
      for (const type of ["pointerdown", "contextmenu"]) a.addEventListener(type, e => e.stopPropagation());
      out.push(a);
    } else if (f) {
      const n = el("span", "", ...kids);
      n.dataset.path = f;
      out.push(n);
    } else out.push(...kids);
  }
  return out;
}

function item(x: Item): HTMLElement {
  const n = el("li", "", el("p", "", ...words(x.x)));
  n.style.setProperty("--deep", String(x.deep));
  n.setAttribute("aria-level", String(x.deep + 1));
  if (x.tick !== undefined) {
    const box = el("i", "tick");
    box.setAttribute("role", "checkbox");
    box.setAttribute("aria-checked", String(x.tick));
    box.setAttribute("aria-disabled", "true");
    box.setAttribute("aria-label", x.x.map(v => v.s).join(""));
    n.prepend(box);
  } else if (x.n !== undefined) n.dataset.n = x.n + ".";
  return n;
}
function table(b: Extract<Block, { t: "table" }>): HTMLElement {
  const grid = el("table", b.head.length > look.prose.columns ? "groups" : "");
  grid.style.setProperty("--columns", String(b.head.length));
  // 换了 display 以后 Safari 不再当它是表格，结构写明
  const role = <T extends HTMLElement>(n: T, name: string) => { n.setAttribute("role", name); return n; };
  const names = b.head.map(c => c.map(v => v.s).join(""));
  const line = (cells: HTMLElement[]) => role(el("tr", "", ...cells), "row");
  grid.append(role(el("thead", "", line(b.head.map(c => role(el("th", "", ...words(c)), "columnheader")))), "rowgroup"),
    role(el("tbody", "", ...b.rows.map(r => line(r.map((c, i) => {
      const cell = role(el("td", "", ...words(c)), "cell");
      if (i && names[i]) cell.dataset.head = names[i] + "　";
      return cell;
    })))), "rowgroup"));
  return el("div", "tbl", role(grid, "table"));
}
function build(b: Piece): HTMLElement {
  switch (b.t) {
    case "p": return el("p", "", ...words(b.x));
    case "h": return el(["h3", "h4", "h5"][b.n - 1] as "h3", "", ...words(b.x));
    case "list": { const n = el("ul"); n.setAttribute("role", "list"); fill(n, b.x, item); return n; }
    case "quote": { const n = el("blockquote"); blocks(n, b.x); return n; }
    case "hr": return el("hr");
    case "table": return table(b);
    case "code": {
      const body = el("code", "", b.s), copier: HTMLButtonElement = button(t("复制"), () => run(async () => {
        await put(body.textContent ?? "");
        copier.replaceChildren(icon("check"));
        setTimeout(() => copier.replaceChildren(icon("copy")), 1200);
      }), "tool", icon("copy")), top = el("div", "code-top", copier);
      if (b.lang) top.dataset.lang = b.lang;
      return el("div", "code", top, el("pre", "", body));
    }
  }
}
/** 能就地改的就地改，返回 false 才重建。列表和引用一层层往里比，代码往后接。 */
function patch(n: HTMLElement, was: Piece, b: Piece): boolean {
  if (b.t === "list" && was.t === "list") fill(n, b.x, item);
  else if (b.t === "quote" && was.t === "quote") blocks(n, b.x);
  else if (b.t === "code" && was.t === "code" && b.lang === was.lang && was.s && b.s.startsWith(was.s))
    (n.querySelector("pre code")!.firstChild as Text).appendData(b.s.slice(was.s.length));
  else return false;
  return true;
}
const drawn = new WeakMap<HTMLElement, { key: string; from: unknown; node: HTMLElement }[]>();
function fill<T>(host: HTMLElement, list: T[], make: (b: T) => HTMLElement, change?: (n: HTMLElement, was: T, b: T) => boolean) {
  const old = drawn.get(host) ?? [];
  const next = list.map((b, i) => {
    const key = JSON.stringify(b), was = old[i];
    if (was && (was.key === key || change?.(was.node, was.from as T, b))) return { key, from: b, node: was.node };
    const node = make(b);
    if (was) was.node.replaceWith(node);
    else host.append(node);
    return { key, from: b, node };
  });
  for (const x of old.slice(list.length)) x.node.remove();
  drawn.set(host, next);
}
function blocks(host: HTMLElement, list: Block[]) {
  const out: Piece[] = [];
  for (const b of list) {
    const last = out.at(-1);
    if (b.t !== "li") out.push(b);
    else if (last?.t === "list") last.x.push(b);
    else out.push({ t: "list", x: [b] });
  }
  fill(host, out, build, patch);
}

export interface Reply { node: HTMLElement; /** live：还在往外写，每 100 毫秒最多排一次。 */ update(text: string, live?: boolean): void; files(list: string[]): void }
/**
 * AI 的一条回复。files 是改过的文件，不用问就能点；其余的写完以后用 look 一次问完，在的才能点。
 * open 的 edit 是说改过、有改动可看；done 在每次重排以后叫，好接着量高度、跟到底。
 */
export function reply(text: string, live: boolean | undefined, files: string[], open: (path: string, edit: boolean) => void, done?: () => void, look?: (paths: string[]) => Promise<string[]>): Reply {
  const node = el("div", "answer"), there = new Set<string>();
  let shown: string | undefined, next = "", at = 0, timer = 0, busy = !!live, asked = "";
  function link() {
    const all = [...node.querySelectorAll<HTMLElement>("[data-path]")], paths = [...new Set(all.map(n => n.dataset.path!))].filter(p => changed(files, p) === undefined), key = paths.join("\n");
    if (look && !busy && key && key !== asked) {
      asked = key;
      void look(paths).then(list => { if (list.length) { list.forEach(p => there.add(p)); link(); } });
    }
    for (const n of all) {
      const on = changed(files, n.dataset.path!) !== undefined || there.has(n.dataset.path!);
      n.classList.toggle("link", on);
      if (on) { n.setAttribute("role", "link"); n.tabIndex = 0; }
      else { n.removeAttribute("role"); n.removeAttribute("tabindex"); }
    }
  }
  function draw() {
    timer = 0;
    at = performance.now();
    if (next === shown) return link();
    shown = next;
    node.classList.toggle("lat", latin(next));
    blocks(node, parse(next));
    link();
  }
  const go = (e: Event) => {
    const path = (e.target as Element).closest<HTMLElement>("[data-path]")?.dataset.path, file = path && changed(files, path);
    if (file) open(file, true);
    else if (path && there.has(path)) open(path, false);
  };
  node.addEventListener("click", go);
  node.addEventListener("keydown", e => { if (e.key === "Enter") go(e); });
  next = live ? settle(text) : text;
  draw();
  return {
    node,
    update(text, live) {
      busy = !!live;
      next = live ? settle(text) : text;
      // 画放在下一帧里：滚动事件先到，才知道人是不是已经往上翻了，不会又被拽回最底下
      timer ||= window.setTimeout(() => requestAnimationFrame(() => { draw(); done?.(); }), live ? Math.max(0, at + 100 - performance.now()) : 0);
    },
    files(list) { files = list; link(); },
  };
}
