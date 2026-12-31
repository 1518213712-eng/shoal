import { nav } from "../home";
import { type Talk, type Sub, type Mark, PROJECTS } from "../data";
import { see, setPage } from "./pages";
import { fitRecipients, closePop, still, popOpen } from "../pop";
import { $, $$, flip } from "../bits";
import { openPop, opts, openPanel } from "./panels";
import { MENUS, retitle } from "./menus";
import { renameProject } from "./header";
import { project, talk, S } from "../state";
import { closeSideDrawer, sideFocusables } from "./sidebar";
import { ACT } from "./actions";
import { flipAsk } from "./questions";
import { askKey, tooSoon } from "../ask";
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
  if (e.isComposing || e.keyCode === 229) return;
  const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
  const open = !S.page && !popOpen() && !$("#ask").dataset.saving && t.closest("#ask .ask") &&
    !t.closest("input,textarea,select,[contenteditable]") && !$("#ask .answer-box");
  if (open && plain) {
    if (/^(ArrowLeft|ArrowRight)$/.test(e.key) && $("#ask .ask-pages") && !t.closest(".rows")) {
      e.preventDefault();
      if (!e.repeat) flipAsk(e.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    if (/^[1-9]$/.test(e.key) || e.key === "Enter" || e.key === " ") {
      if (tooSoon() || e.repeat) return e.preventDefault();
    }
    if (/^Arrow(Up|Down)$/.test(e.key) && askKey(e.key)) return e.preventDefault();
  }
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
  if (open && plain && /^[1-9]$/.test(e.key)) {
    const b = $$("#ask .rows button")[Number(e.key) - 1];
    if (b) {
      e.preventDefault();
      b.click();
    }
  }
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

// 组合输入早于弹层、翻页和发送处理。部分输入法在提交字符的一次按键里只标记 229。
window.addEventListener("keydown", (e) => {
  if (!(e.isComposing || e.keyCode === 229)) return;
  if (!(e.target instanceof HTMLTextAreaElement && e.target.closest("#dock"))) return;
  if (e.key === "Tab") e.preventDefault();
  e.stopImmediatePropagation();
}, true);

// 输入区的提示浮在裁切边界外，不改变原按钮尺寸。
const hint = document.createElement("div");
hint.className = "composer-tip";
hint.setAttribute("role", "tooltip");
hint.hidden = true;
document.body.append(hint);
let timer = 0;
function clearHint() {
  window.clearTimeout(timer);
  hint.hidden = true;
}
$("#box").addEventListener("pointerover", e => {
  const b = (e.target as Element).closest<HTMLButtonElement>("button");
  if (!b || (e.relatedTarget instanceof Node && b.contains(e.relatedTarget))) return;
  const label = () => b.title || b.getAttribute("aria-label");
  if (!label()) return;
  clearHint();
  const original = b.title;
  b.removeAttribute("title");
  b.addEventListener("pointerleave", () => {
    if (!b.title && original) b.title = original;
    clearHint();
  }, { once: true });
  timer = window.setTimeout(() => {
    if (!b.matches(":hover") || popOpen()) return;
    hint.textContent = b.title || original || label();
    hint.hidden = false;
    const r = b.getBoundingClientRect();
    hint.style.left = Math.round(Math.max(8, Math.min(innerWidth - hint.offsetWidth - 8, r.left + (r.width - hint.offsetWidth) / 2))) + "px";
    hint.style.top = Math.round(r.top > hint.offsetHeight + 12 ? r.top - hint.offsetHeight - 8 : r.bottom + 8) + "px";
  }, 400);
});
for (const event of ["blur", "resize", "pointerdown", "keydown"]) window.addEventListener(event, clearHint);

// 只在行首识别 @，邮件地址照常输入。搜索只筛现有收件人和模式，不自动应用分工表。
const message = $<HTMLTextAreaElement>("#text");
let mentionStart = -1;
let mentionTalk = "";
const mentionOwner = () => JSON.stringify([S.project, S.talk, S.to]);
function recipients() {
  return $$<HTMLButtonElement>("#pop button:is([data-act=solo],[data-act=split],[data-act=lead])");
}
function endMention() {
  mentionStart = -1;
  for (const b of recipients()) {
    b.hidden = false;
    delete b.dataset.noMatch;
    b.classList.remove("mention-hit");
  }
}
message.addEventListener("input", event => {
  if ((event as InputEvent).isComposing) return;
  const end = message.selectionStart;
  if (mentionStart >= 0 && (!popOpen($("#who")) || mentionTalk !== mentionOwner())) endMention();
  if (mentionStart < 0) {
    if ((event as InputEvent).data !== "@" || (end > 1 && message.value[end - 2] !== "\n")) return;
    mentionTalk = mentionOwner();
    mentionStart = end - 1;
    closePop();
    openPanel($("#who"), "who", true);
  }
  const search = message.value.slice(mentionStart, end);
  if (!/^@[^\s@]*$/.test(search)) {
    endMention();
    closePop();
    return;
  }
  const term = search.slice(1).toLowerCase();
  let hit = false;
  for (const b of recipients()) {
    const matches = b.textContent?.toLowerCase().includes(term) || b.dataset.id?.toLowerCase().includes(term);
    // 模式切换条有自己的滑块，不隐藏其中的单个按钮。
    b.hidden = !matches && !!b.closest(".roll, .leads");
    b.toggleAttribute("data-no-match", !matches);
    const found = !hit && matches && !b.disabled;
    b.classList.toggle("mention-hit", found);
    if (found) hit = true;
  }
  fitRecipients();
});
message.addEventListener("keydown", e => {
  if (mentionStart < 0 || mentionTalk !== mentionOwner() || !popOpen($("#who")) || e.isComposing || e.keyCode === 229) return;
  if (e.key === "Escape" || e.key === "Tab" || e.key === "ArrowLeft" || e.key === "ArrowRight") {
    endMention();
    closePop();
    if (e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
    }
    return;
  }
  if (!["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
  e.preventDefault();
  e.stopPropagation();
  const options = recipients().filter(b => !b.hasAttribute("data-no-match") && !b.disabled);
  const i = options.findIndex(b => b.classList.contains("mention-hit"));
  if (i < 0) return;
  if (e.key === "Enter") {
    if (!e.repeat) options[i]!.click();
    return;
  }
  options[i]!.classList.remove("mention-hit");
  const b = options[(i + options.length + (e.key === "ArrowDown" ? 1 : -1)) % options.length]!;
  b.classList.add("mention-hit");
  b.scrollIntoView({ block: "nearest" });
});
$("#pop").addEventListener("click", e => {
  if (mentionStart < 0 || !popOpen($("#who"))) return;
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
  if (b && mentionTalk === mentionOwner() && recipients().includes(b)) {
    const end = message.selectionStart;
    if (/^@[^\s@]*$/.test(message.value.slice(mentionStart, end))) {
      message.setRangeText("", mentionStart, end, "end");
      endMention();
      message.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  endMention();
}, true);

// 外框接线。主干的动作仍负责保存草稿、离开页面和切换会话。
import { drawSide } from "./sidebar";
ACT.branch = id => {
  const key = "branch:" + id;
  if (S.open.has(key)) S.open.delete(key);
  else S.open.add(key);
  drawSide();
};
const startChat = ACT.new!, backToProject = ACT.project!;
ACT.new = (id, el) => {
  document.body.classList.add("new-view");
  startChat(id, el);
};
ACT.project = (id, el) => {
  document.body.classList.remove("new-view");
  backToProject(id, el);
};

$("#head").addEventListener("click", e => {
  const button = (e.target as Element).closest<HTMLElement>("#name");
  if (!button || !talk()) return;
  e.stopPropagation();
  retitle(talk()!, button);
});
// 带子任务的行在操作按钮前还隔着一个分支按钮，按行找回标题。
$("#side").addEventListener("contextmenu", e => {
  const row = (e.target as Element).closest("[data-row]");
  if (!row) return;
  if (row.matches('[data-row="new"]')) { e.stopImmediatePropagation(); return; }
  const trigger = (e.target as Element).closest<HTMLElement>(".row-menu,.branch");
  if (!trigger) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  closePop();
  openPop(trigger, MENUS.row!(trigger));
}, true);

import { keyAction } from "./keytips";
document.addEventListener("keydown", e => {
  if (document.querySelector("dialog[open]")) return;
  if (e.isComposing || e.defaultPrevented) {
    e.stopPropagation();
    return;
  }
  if (e.key === "Escape" && !popOpen() && !editor.expandedDraft && e.target === $("#text") &&
      !S.page && !document.body.classList.contains("sided")) {
    e.stopPropagation();
    e.preventDefault();
    $("#text").blur();
    return;
  }
  if (popOpen() && (e.metaKey || e.ctrlKey) && e.key === "k") closePop(true);
  const shortcut = keyAction(e);
  if (!shortcut) return;
  e.preventDefault();
  e.stopPropagation();
  if (shortcut !== "handled" && !e.repeat) ACT[shortcut]!("", e.target as HTMLElement);
});
