// 一组步骤：做完收成一行，正在做的露最后四步。照桌面 app/src/thread.ts 的 summarizeSteps、line、runningStep，对话页和过程页共用。
import type { Step } from "../../../product/contract";
import { button, el, icon, t, type Glyph, type Word } from "./base";
import { clean, pair, stepsOf, verbName } from "./facts";

type Verb = Step["verb"];
const GLYPH: Record<Verb, Glyph> = { read: "file", edit: "edit", run: "terminal", search: "search", web: "web", think: "more", tool: "gear" };
const COUNT: [Verb, Word][] = [["think", "思考"], ["read", "读 {n} 个文件"], ["edit", "改 {n} 个文件"], ["run", "运行 {n} 条命令"], ["search", "搜索 {n} 次"], ["web", "查网页 {n} 次"], ["tool", "调用 {n} 个工具"]];
/** 一样多的时候谁的图标在前：思考最后，有别的就不用它。 */
const TOP: Verb[] = ["read", "edit", "run", "search", "web", "tool", "think"];
export function summarize(list: Step[]) {
  const n = (v: Verb) => list.filter(s => s.verb === v).length;
  return {
    text: COUNT.filter(([v]) => n(v)).map(([v, word]) => t(word, { n: n(v) })).join(" · "),
    icon: GLYPH[TOP.reduce((a, b) => n(b) > n(a) ? b : a)],
    bad: list.filter(s => s.ok === false).length,
  };
}

const TAIL = 4, /** 收着的思考只放这么多字，六行足够。 */ GLANCE = 2000;
const stateText = (s: Step) => t(s.ok === undefined ? "在做" : s.ok ? "已完成" : "此步骤失败");
const label = (s: Step) => pair(verbName(s.verb), clean(s.what));
const same = (a: Step, b: Step) => a.verb === b.verb && a.what === b.what && a.ok === b.ok && a.out === b.out;
const named = (n: HTMLElement, text: string) => { n.setAttribute("role", "img"); n.setAttribute("aria-label", text); return n; };

export interface Steps { node: HTMLElement; update(list: Step[], live: boolean): void }
/**
 * open 记着人点开、收起过哪些，节点滚出去重建也不丢；默认开着的那几步被收起来时记成「-」加编号。
 * moved 在高度变了以后叫：asked 是人点的，不是就由外面决定要不要跟到底。
 */
export function steps(id: string, first: Step[], busy: boolean, open: Set<string>, moved: (asked: boolean) => void): Steps {
  const isOpen = (key: string, usual = false) => open.has(key) || usual && !open.has("-" + key);
  const flip = (key: string, usual = false) => {
    const on = !isOpen(key, usual);
    open.delete(on ? "-" + key : key);
    open.add(on ? key : "-" + key);
  };
  const fold = button("", () => { flip(id); draw(); moved(true); }, "sum"), rows = el("ol"), box = el("div", "steps", fold, rows);
  const drawn = new Map<string, { node: HTMLElement; step: Step; set(s: Step): void }>();
  let list: Step[] = [], head = "", started = false;

  /** 正在做的一行。想到哪儿了会一直推，转着的记号不能跟着重来。 */
  function working(node: HTMLElement) {
    const what = el("span", "what"), text = document.createTextNode(""), tail = el("small", "tail"), line = el("p", "step");
    const dots = el("i", "thinking", el("b", "", "."), el("b", "", "."), el("b", "", "."));
    what.append(text, dots);
    node.append(line, tail);
    let last: Step | undefined;
    return (s: Step) => {
      const thinking = s.verb === "think" && s.ok === undefined;
      if (!last || last.verb !== s.verb || last.ok !== s.ok)
        line.replaceChildren(icon(GLYPH[s.verb]), what, named(s.ok === undefined ? el("i", "spin") : icon(s.ok ? "check" : "close"), stateText(s)));
      node.className = s.ok === false ? "failed" : "";
      text.data = thinking ? t("思考中") : label(s);
      dots.hidden = !thinking;
      const said = thinking ? clean(s.out).trimEnd().split("\n").slice(-2).join("\n") : "";
      if (tail.textContent !== said) tail.textContent = said;
      tail.hidden = !said;
      last = s;
    };
  }
  function thought(node: HTMLElement, key: string, text: string) {
    const quote = el("blockquote"), more = button("", () => { flip(key); show(); moved(true); }, "more");
    const long = () => text.length > GLANCE || quote.scrollHeight > quote.clientHeight + 1;
    function show() {
      const on = isOpen(key);
      quote.className = on ? "" : "clamp";
      quote.textContent = on ? text : text.slice(0, GLANCE);
      more.textContent = t(on ? "收起" : "展开全文");
      more.setAttribute("aria-label", more.textContent);
      more.setAttribute("aria-expanded", String(on));
    }
    show();
    // 一行放几个字要看屏幕宽窄和字号，先按换行数猜，排出来再量
    more.hidden = !isOpen(key) && text.length <= GLANCE && text.split("\n").length <= 6;
    new ResizeObserver(() => {
      if (!quote.clientHeight || isOpen(key) || more.hidden === !long()) return;
      more.hidden = !more.hidden;
      moved(false);
    }).observe(quote);
    node.append(quote, more);
  }
  function settled(node: HTMLElement, s: Step) {
    const key = id + "/" + s.id, failed = s.ok === false, has = !!s.out?.trim();
    node.replaceChildren();
    node.className = failed ? "failed" : "";
    if (s.verb === "think" && has) return thought(node, key, clean(s.out).trim());
    const mark = el("i", s.ok === undefined ? "spin" : "dot"), kids = [mark, el("span", "what", s.verb === "think" ? verbName("think") : label(s)), ...(failed ? [el("small", "bad", t("此步骤失败"))] : [])];
    if (!has) {
      if (!failed) named(mark, stateText(s));
      return node.append(el("p", "step", ...kids));
    }
    const line = button([label(s), stateText(s)].join(", "), () => { flip(key, failed); show(); moved(true); }, "step", ...kids);
    let out: HTMLElement | undefined;
    // 输出可能有几万字，点开才放进页面
    function show() {
      const on = isOpen(key, failed);
      line.setAttribute("aria-expanded", String(on));
      out?.remove();
      out = on ? el("pre", "output", clean(s.out)) : undefined;
      if (!out) return;
      out.dataset.scroll = "";
      node.append(out);
    }
    node.append(line);
    show();
  }
  function draw() {
    const on = isOpen(id), sum = summarize(list), more = list.length - TAIL;
    const bad = !busy && sum.bad ? t("{n} 步失败", { n: sum.bad }) : "", text = !busy ? sum.text : on ? t("收起") : t("前面还有 {n} 步", { n: more });
    fold.hidden = busy && more <= 0;
    fold.setAttribute("aria-expanded", String(on));
    if (head !== (head = [busy, sum.icon, text, bad].join())) {
      const turn = icon("right");
      turn.classList.add("turn");
      fold.replaceChildren(...(busy ? [] : [icon(sum.icon)]), el("span", "what", text), ...(bad ? [el("small", "bad", bad)] : []), turn);
      fold.setAttribute("aria-label", [text, bad].filter(Boolean).join(", "));
    }
    const now = busy && !on ? list.slice(-TAIL) : busy || on ? list : [], keep = new Set(now.map(s => s.id));
    for (const [key, row] of drawn) if (!keep.has(key)) { row.node.remove(); drawn.delete(key); }
    now.forEach((s, i) => {
      let row = drawn.get(s.id);
      if (!row) {
        const node = el("li");
        row = { node, step: s, set: busy ? working(node) : s => settled(node, s) };
        row.set(s);
        if (busy && started) node.classList.add("in");
        drawn.set(s.id, row);
      }
      else if (!same(row.step, s)) row.set(s);
      row.step = s;
      if (rows.childNodes[i] !== row.node) rows.insertBefore(row.node, rows.childNodes[i] ?? null);
    });
    rows.hidden = !now.length;
    started = true;
  }
  function update(next: Step[], live: boolean) {
    list = stepsOf(next);
    if (busy !== live) {
      busy = live;
      drawn.clear();
      rows.replaceChildren();
      started = false;
      box.classList.toggle("settled", !live);
    }
    box.classList.toggle("live", live);
    draw();
  }
  update(first, busy);
  return { node: box, update };
}
