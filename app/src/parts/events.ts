import { nav } from "../home";
import { type Talk, type Sub, type Mark, PROJECTS } from "../data";
import { see, setPage } from "./pages";
import { closePop, still, popOpen } from "../pop";
import { $, $$, flip } from "../bits";
import { openPop, opts, openPanel } from "./panels";
import { MENUS, retitle } from "./menus";
import { renameProject } from "./header";
import { project, talk, S } from "../state";
import { closeSideDrawer, sideFocusables } from "./sidebar";
import { ACT } from "./actions";
import { boxAsk } from "./draft";
import { askKey } from "../ask";
import { editor, resizeEditor } from "./composer";
import { submit } from "./send";
import { editLast } from "./queue";
import { markSearch, earlier } from "./chat";
import { wireDeck, openDeck } from "../deck";

Object.assign(nav, {
  talk: (t: Talk) => see(t.id),
  sub: (t: Talk, u: Sub) => {
    closePop();
    see(t.id, u.id, `[data-job="${u.id}"]`);
  },
  mark: (t: Talk, m: Mark) => {
    closePop();
    see(t.id, null, `[data-m="${t.marks.indexOf(m)}"]`);
  },
});
// 第一下可能折起另一组，让原来的行挪位。第二下按第一次点中的身份找新按钮。
let sideName = "";
$("#side").addEventListener("contextmenu", (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>(".pname, .talk, .quickarc");
  if (!row) return;
  const b = row.matches(".quickarc") ? (row.previousElementSibling as HTMLElement) : row;
  e.preventDefault();
  closePop();
  openPop(b, MENUS[b.matches(".pname") ? "proj" : "row"]!(b));
});
document.addEventListener("click", (e) => {
  const t = e.target as HTMLElement;
  if (!t.isConnected) return;
  if (t.closest(".rename")) return;
  const first = sideName,
    row = t.closest<HTMLElement>("#side .pname, #side .talk");
  sideName = e.detail === 1 && row && (t === row || t.matches("span, small")) ? still(row) : "";
  if (e.detail === 2) {
    if (first) {
      const button = $(`#side ${first}`);
      if (!button) return;
      const id = button.dataset.id;
      if (button.dataset.act === "project") {
        const p = PROJECTS.find((x) => x.id === id);
        if (p) renameProject(p, button);
      } else {
        const k = project().talks.find((x) => x.id === id);
        if (k) retitle(k, button);
      }
      return;
    }
    if (t.matches("#head #name") && talk()) return retitle(talk()!, t);
    if (t.matches("#talk #name") && project().id) return renameProject(project(), t);
  }
  const o = t.closest<HTMLElement>("[data-opt]");
  if (o) {
    const f = opts[Number(o.dataset.opt)]!;
    if (!f.more && !f.back) closePop(e.detail === 0);
    f.do();
    return;
  }
  const m = t.closest<HTMLElement>("[data-pop],[data-panel]");
  if (m) {
    const same = popOpen(m);
    closePop();
    if (!same) m.dataset.panel ? openPanel(m, m.dataset.panel) : openPop(m, MENUS[m.dataset.pop!]!(m));
    return;
  }
  const inPop = !!t.closest("#pop");
  if (!inPop) closePop();
  const f = t.closest<HTMLElement>("[data-fold]");
  if (f) return flip(f.dataset.fold!);
  const a = t.closest<HTMLElement>("[data-act]");
  if (a) {
    if (a.dataset.act !== "side" && a.dataset.act !== "old" && a.dataset.act !== "jobs") closeSideDrawer();
    if (a.dataset.act === "olderItems") return earlier();
    ACT[a.dataset.act!]?.(a.dataset.id ?? "", a);
  } else if (!t.closest("#side")) closeSideDrawer();
});
addEventListener("keydown", (e) => {
  // 阅读层、确认框开着时，按键都归它们自己
  if (document.querySelector("dialog[open]")) return;
  const t = e.target as HTMLElement,
    text = $<HTMLTextAreaElement>("#text");
  if (e.key === "Escape" && !e.isComposing && popOpen()) {
    e.preventDefault();
    closePop(true);
    return;
  }
  if (innerWidth <= 800 && document.body.classList.contains("sided") && e.key === "Tab") {
    const focusable = sideFocusables();
    if (!focusable.length) return;
    const i = focusable.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey ? (i <= 0 ? focusable.length - 1 : i - 1) : i < 0 || i === focusable.length - 1 ? 0 : i + 1;
    e.preventDefault();
    focusable[next]!.focus({ preventScroll: true });
    return;
  }
  const open =
    $("#askw").classList.contains("on") &&
    !!$("#ask .ask") &&
    !popOpen() &&
    !S.page &&
    ($("#box").hidden || (!text.value && !!boxAsk()));
  if (
    open &&
    /^(Arrow(Up|Down)|Enter)$/.test(e.key) &&
    !e.isComposing &&
    !e.shiftKey &&
    (t === text || t === document.body) &&
    askKey(e.key)
  )
    return e.preventDefault();
  if (editor.expandedDraft && e.key === "Escape" && !e.isComposing && !popOpen()) {
    e.preventDefault();
    resizeEditor(false);
    return;
  }
  if (
    e.key === "Enter" &&
    !e.shiftKey &&
    !e.isComposing &&
    t === text &&
    (!editor.expandedDraft || e.metaKey || e.ctrlKey)
  ) {
    e.preventDefault();
    submit();
  }
  if (
    e.key === "ArrowUp" &&
    !e.isComposing &&
    !e.shiftKey &&
    !e.metaKey &&
    !e.altKey &&
    t === text &&
    !text.value &&
    !open &&
    editLast()
  )
    e.preventDefault();
  if (/^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.isComposing && open && t === document.body) {
    const b = $$("#ask .rows button")[Number(e.key) - 1];
    if (b) {
      e.preventDefault();
      b.click();
    }
  } // 没在打字时，按数字就是选
  if ((e.metaKey || e.ctrlKey) && e.key === "k") {
    e.preventDefault();
    openDeck();
  }
  if (e.metaKey && e.key === ",") {
    e.preventDefault();
    ACT.page!("settings", t);
  }
  if ((e.metaKey || e.ctrlKey) && e.key === "n") {
    e.preventDefault();
    ACT.new!("", t);
  }
  if (e.ctrlKey && e.metaKey && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === "s" || e.code === "KeyS")) {
    e.preventDefault();
    ACT.sidecol!("", t);
  }
  if (e.key === "Escape" && !e.isComposing) {
    if (S.motion) ACT.motion!("", t);
    else if (innerWidth <= 800 && document.body.classList.contains("sided")) closeSideDrawer();
    else if (S.page) setPage("");
    else if (S.sub) see(S.talk!);
  }
});

wireDeck({
  act: (name, id = "") => ACT[name]!(id, document.body),
  see: (t, u, item, ws = []) => {
    markSearch(item ? ws : []);
    see(t, u ?? null, item ? `[data-k="${CSS.escape(item)}"]` : "");
  },
  // 侧栏收着的时候，从它的开关那儿弹出来
  newProject: () => {
    const from = ['#side [data-panel="newp"]', ".side-btn"]
      .map((q) => document.querySelector<HTMLElement>(q))
      .find((x) => x?.checkVisibility());
    if (from) openPanel(from, "newp");
  },
});
