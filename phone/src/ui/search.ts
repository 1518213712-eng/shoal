import { button, close, el, face, panel, row, small, t, tool } from "./base";
import { faceOf, moment, nameOf } from "./facts";
import { call, desk } from "./api";
export function snippet(raw: string, query: string) {
  const plain = raw.replace(/^\s*(?:```|~~~).*$/gm," ").replace(/! ?\[([^\]]*)\]\([^)]*\)|\[([^\]]+)\]\([^)]*\)/g,"$1$2")
    .replace(/^\s*(?:#{1,6}|>|[-+*]|\d+\.)\s+/gm," ").replace(/:?-{3,}:?|[|`*~]|__/g," ").replace(/\s+/g," ").trim();
  const i = plain.toLowerCase().indexOf(query.toLowerCase());
  if (i < 0 || !query) return {plain,before:"",match:"",after:plain};
  const lead = Array.from(plain.slice(0,i));
  return {plain,before:(lead.length > 5 ? "…" : "") + lead.slice(-5).join(""),match:plain.slice(i,i+query.length),after:plain.slice(i+query.length)};
}
function excerpt(part: ReturnType<typeof snippet>) {
  const node = el("span","search-excerpt",part.before);
  if (part.match) node.append(el("mark","",part.match));
  node.append(part.after);
  return node;
}
export function search(open: (id: string, item?: string, sub?: string) => void) {
  const body = panel(t("搜索")), input = el("input"), results = el("div"), state = el("small", "sub finding");
  const wipe = tool("清除", "close", () => { input.value = ""; input.oninput!(new Event("input")); input.focus(); });
  input.type = "search";
  input.enterKeyHint = "search";
  input.placeholder = t("搜索说过的话");
  input.setAttribute("aria-label", input.placeholder);
  state.setAttribute("role", "status");
  wipe.hidden = true;
  let timer = 0, turn = 0;
  async function find(q: string, mine: number) {
    try {
      const { hits } = await call("talk.find", { q });
      if (mine !== turn) return;
      const found = hits.flatMap(h => {
        const s = desk.talks.find(x => x.id === h.talk), other = h.who && h.who !== "me" ? h.who : "";
        if (!s) return [];
        const title = snippet(s.jobs.find(j => j.id === h.sub)?.title ?? s.title,q), body = snippet(h.text,q);
        const copy = el("div","grow",excerpt(title));
        if (title.plain !== body.plain) copy.append(el("small","sub",excerpt(body)));
        copy.append(small([other ? nameOf(other) : "", h.at ? moment(h.at) : ""].filter(Boolean).join(" · ")));
        return [button(s.title, () => { close(); open(s.id,h.item,h.sub); }, "choice",face(other ? faceOf(other) : s.face),copy)];
      });
      state.textContent = "";
      results.replaceChildren(...found.length ? found : [el("div", "empty", t("没有找到对话"), small(t("换个词试试")))]);
    }
    catch (e) {
      if (mine !== turn) return;
      state.replaceChildren(e instanceof Error && e.message || t("稍后再试"), button(t("重试"), () => go(0)));
    }
  }
  /** 等的时候上一次的结果还在，不先清空，也就不会误报没有。 */
  function go(wait: number) {
    const q = input.value.trim(), mine = ++turn;
    clearTimeout(timer);
    wipe.hidden = !input.value;
    if (!q) { state.textContent = ""; return results.replaceChildren(); }
    if (state.textContent !== t("正在搜索")) state.textContent = t("正在搜索");
    timer = window.setTimeout(() => { if (body.isConnected) void find(q, mine); }, wait);
  }
  input.oninput = () => go(250);
  input.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) go(0); };
  const bar = row(input, wipe);
  bar.classList.add("finder");
  body.append(bar, state, results);
  input.focus();
}
