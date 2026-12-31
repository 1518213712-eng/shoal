import { asking, answer } from "../act";
import { closePop, popOpen } from "../pop";
import { $, esc } from "../bits";
import { project, S, runs } from "../state";
import { selectAsk, pageAsk, pendingHere, redraw } from "../act";
import { decisions } from "../decisions";
import { A, link } from "../live";
import { drafts, draftId, saveDraft, forgetDraft, restoreDraft } from "./draft";
import type { Ask, Reply } from "../../../product/contract";
import { ticked, askHtml, askLine, savingLabel, guardAsk, wireAsk, askerOf, tooSoon } from "../ask";
import { geo, splash, amber, layout, drawFin, colorOf } from "../water";
import { put, calm } from "./chrome";
import { chatView } from "./chat";
import { drawBox, editor } from "./composer";
import { toast } from "./notice";
import { see } from "./pages";
import { t as tr } from "../../../product/i18n";
import { ai, errorText, say } from "../data";

// ---------- 要你拿主意的 ----------
export const questionView = { asked: "" };
let askId = "", version = "";
const replyErrors = new Map<string, { message: string; conflict: boolean }>();
const folded = new Set<string>();
const accepted = new Set<string>();
const editing = new Set<string>();
const noteKey = (a: Ask) => [a.project, a.talk, a.id].join("/");
let recovery: HTMLElement | undefined;
function recoverAnswers() {
  const prefix = draftId + "/";
  const lost = S.talk && link.on ? [...drafts].filter(([key,d]) => {
    if (!d.text || !key.startsWith(prefix)) return false;
    const id = key.slice(prefix.length);
    return !answering.has(id) && !A.asks.some(a => a.id === id);
  }) : [];
  if (!lost.length) { recovery?.remove(); recovery = undefined; return; }
  if (!recovery) {
    recovery = document.createElement("div");
    recovery.className = "lost-answers";
  }
  const before = $(S.sub ? "#only" : "#text");
  if (recovery.nextElementSibling !== before) before.before(recovery);
  const html = lost.map(([key,d]) => `<div data-source="${esc(key)}"><span>${tr("已在别处处理，你写的内容还在")}<small>${esc(d.text)}</small></span><button type="button">${tr("复制")}</button><button type="button">${tr("放进输入框")}</button><button type="button">${tr("丢弃草稿")}</button></div>`).join("");
  if (!put(recovery, html)) return;
  lost.forEach(([key,d],i) => {
    const [copy, move, discard] = recovery!.children[i]!.querySelectorAll("button");
    copy!.onclick = () => void navigator.clipboard.writeText(d.text).then(() => toast(tr("已复制")), say);
    move!.onclick = () => {
      if (S.sub && S.talk) see(S.talk);
      restoreDraft(draftId, d.text);
      forgetDraft(key);
      recoverAnswers();
    };
    discard!.onclick = () => { forgetDraft(key); recoverAnswers(); };
  });
}
function fold(id: string, hide: boolean) {
  if (hide) folded.add(id);
  else folded.delete(id);
  drawAsk();
  if (hide) $("#ask .ask-resume")?.focus({ preventScroll: true });
  else $("#ask .answer-box textarea, #ask .permit-scroll, #ask .rows button")?.focus({ preventScroll: true });
}
document.addEventListener("keydown", e => {
  if (!["Escape", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const a = asking();
  if (!a || a.saving || !S.talk || S.page || popOpen() || document.querySelector("dialog[open]") ||
      e.isComposing || e.keyCode === 229 || e.defaultPrevented || e.repeat || folded.has(a.id)) return;
  const target = e.target as HTMLElement;
  if (target.closest("input,textarea,select,[contenteditable]")) return;
  if (e.key === "Escape" && !editor.expandedDraft && !S.motion &&
      target.closest("#ask")) {
    e.preventDefault();
    e.stopPropagation();
    fold(a.id, true);
    return;
  }
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !target.closest("#ask .rows button")) return;
  const rows = [...document.querySelectorAll<HTMLButtonElement>("#ask .rows button")];
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    e.preventDefault();
    e.stopPropagation();
    rows[(rows.indexOf(target as HTMLButtonElement) + (e.key === "ArrowRight" ? 1 : -1) + rows.length) % rows.length]?.focus();
  }
});

export function drawAsk() {
  const a = asking(),
    el = $("#ask"),
    t = a && project().talks.find((x) => x.id === a.talk);
  recoverAnswers();
  for (const id of [...folded, ...editing, ...accepted, ...replyErrors.keys()]) {
    if (!A.asks.some(x => x.id === id)) {
      replyErrors.delete(id);
      accepted.delete(id);
      folded.delete(id);
      editing.delete(id);
    }
  }
  const closed = !!a && !!S.talk && folded.has(a.id);
  const pages = pendingHere();
  const resumed = !!a && askId === a.id && !!el.dataset.saving && !a.saving;
  if (a && !a.saving && replyErrors.get(a.id)?.conflict) replyErrors.delete(a.id);
  const error = a && replyErrors.get(a.id)?.message;
  // 合并的问题即使编号和画面相同，涉及的活也可能已经变了。
  const revision = JSON.stringify([a?.id, !!S.talk, a?.kind, a?.area, a?.cut, a?.job, a?.jobs,
    a?.kind === "choice" ? [a.title, a.why, a.options, a.multi, a.batch, a.detail, a.extra] : null]);
  const key = JSON.stringify([revision, closed, a?.saving, error, S.talk, S.sub, pages.map(x=>x.id),
    a ? A.asks.length : 0, [...ticked.set], geo.finX, A.settings.lang, S.night]);
  if (key === questionView.asked) return;
  questionView.asked = key;
  el.dataset.question = a?.id ?? "";
  el.dataset.saving = a?.saving ?? "";
  const on = !!a,
    html = !a ? "" : closed
      ? `<button type="button" class="ask-resume" aria-expanded="false"><b>${savingLabel(a) || (a.kind === "choice" ? tr("等你回答") : tr("等你确认"))}</b><span title="${esc(a.title)}">${esc(a.title)}</span>${tr("查看")}</button>`
      : S.talk ? askHtml(a, t, error) : askLine(a, t),
    fresh = !!a && version !== revision;
  const buttonCount = el.querySelectorAll("button").length;
  const resuming = !!el.querySelector(".ask-resume");
  const active = document.activeElement;
  const hadFocus = active instanceof HTMLElement && el.contains(active);
  const action = hadFocus && active.dataset.act;
  const details = !fresh && el.querySelector("details[open]");
  const top = !a || fresh ? 0 : el.scrollTop;
  if (fresh) delete el.dataset.h;
  if (!html) put(el, "");
  else if (put(el, html)) {
    if (a && closed) $("#ask .ask-resume").onclick = () => fold(a.id, false);
    else {
      // 换页控件和答复区也会增减，不能只看请求编号。
      wireAsk(el, fresh || resuming || buttonCount !== el.querySelectorAll("button").length);
      if (a && (editing.has(a.id) || drafts.has(noteKey(a)))) editAnswer(false);
    }
  }
  // 保存标记单独更新，避免换掉正在组字的输入框或展开的命令。
  const status = el.querySelector<HTMLElement>(".ask-saving");
  if (a && status) {
    status.textContent = savingLabel(a);
    status.hidden = !a.saving;
    for (const button of el.querySelectorAll("button")) {
      if (a.saving && popOpen(button)) closePop();
      button.disabled = !!a.saving;
    }
    if (resumed) guardAsk(el);
  }
  if (details && el.querySelector("details")) el.querySelector("details")!.open = true;
  if (a) el.scrollTop = top;
  if (hadFocus && !active.isConnected) {
    // 分页和授权按钮会增减，原按钮消失时绝不能按位置选到另一项。
    let next: HTMLElement | null | undefined;
    if (a?.id === askId) {
      if (action) next = [...el.querySelectorAll("button")].find(b =>
        b.dataset.act === action && b.dataset.id === active.dataset.id);
      else if (!fresh) next = el.querySelector<HTMLElement>(".answer-box textarea") ??
        el.querySelector<HTMLElement>(".permit-scroll, .ask-resume");
    }
    (next ?? $("#text")).focus({ preventScroll: true });
  }
  askId = a?.id ?? "";
  version = revision;
  // 问你的那条停到问题右边。输入框往上长要一会儿，位置按长完以后算
  const full = on && !!el.querySelector(".ask"), was = !!geo.ask;
  const height = on ? el.scrollHeight : 0;
  document.documentElement.style.setProperty("--lift", `${height}px`);
  geo.ask = null;
  if (a && full) {
    const dock = $("#dock").getBoundingClientRect(),
      boxTop = dock.bottom - ($("#box").offsetHeight - ($("#recipient").hidden ? 0 : $("#recipient").offsetHeight)),
      q = el.querySelector<HTMLElement>(".q"),
      L = dock.width < 480 ? 92 : 176;
    if (q) geo.ask = { who: askerOf(a, t), x: dock.right - 30 - L, y: boxTop - height + Math.max(46, q.offsetHeight * 0.5), L };
    if (fresh && !calm.matches) splash(dock.left + dock.width / 2, boxTop, amber(), 620);
  }
  $("#work").classList.toggle("asking", on);
  if (was !== !!geo.ask || full) layout();
  $("#askw").classList.toggle("on", on);
  $("#dock").classList.toggle("hot", on);
  (el as HTMLElement & { inert: boolean }).inert = !on;
  if ($("#fins").firstChild) $("#fins").replaceChildren();
  const up = runs().filter((r) => r.status === "wait" && r.id !== geo.ask?.who);
  geo.finX.forEach((x, i) => {
    const b = document.createElement("div");
    b.className = "fin";
    b.style.right = `${geo.W - x + 4}px`;
    const c = document.createElement("canvas");
    drawFin(c, colorOf(up[i]?.id ?? project().boss));
    b.append(c);
    $("#fins").append(b);
  });
  if (chatView.stick && S.talk) {
    const c = $("#chat");
    c.scrollTop = c.scrollHeight;
  }
}
// 只答屏幕上这一条。两台设备同时处理，或后台推来下一张卡时，不沿用上一次的点击。
export const answering = new Set<string>();

export function revealAsk(id: string) {
  selectAsk(id);
  folded.delete(id);
}
export function flipAsk(d: number) {
  pageAsk(d);
  drawAsk();
  drawBox();
}
export function editAnswer(focus = true) {
  const a = asking(), el = $("#ask .ask");
  if (!a || !el || !el.querySelector(".rows") || (focus && (a.saving || tooSoon()))) return;
  const choice = a.kind === "choice";
  const box = document.createElement("div");
  box.className = "answer-box";
  const label = choice ? tr("写回答") : tr("拒绝原因（可不填）");
  box.innerHTML = `<textarea rows="2" aria-label="${label}" placeholder="${label}"></textarea><button type="button" data-act="cancelAnswer">${tr("取消")}</button><button type="button" data-act="sendAnswer">${choice ? tr("提交回答") : tr("确认拒绝")}</button>`;
  el.querySelector(".rows")?.replaceWith(box);
  const field = box.querySelector("textarea")!;
  const key = noteKey(a);
  field.value = drafts.get(key)?.text ?? "";
  editing.add(a.id);
  field.oninput = () => field.value ? saveDraft(key, field.value, []) : forgetDraft(key);
  if (focus) field.focus();
}
export function cancelAnswer() {
  const a = asking();
  if (!a || a.saving) return;
  editing.delete(a.id);
  forgetDraft(noteKey(a));
  questionView.asked = "";
  delete $("#ask").dataset.h;
  drawAsk();
  $("#ask [data-act=mine], #ask [data-act=no]")?.focus({preventScroll:true});
}
export function submitAnswer() {
  const a = asking();
  if (!a) return;
  const text = drafts.get(noteKey(a))?.text.trim();
  if (a.kind === "choice" && !text) return;
  reply({do:a.kind === "choice" ? "choose" : "no", text});
}
export function reply(r: Omit<Reply,"id">): boolean {
  const a = asking();
  if (!a || a.saving || a.id !== $("#ask").dataset.question || tooSoon() || answering.has(a.id) || accepted.has(a.id)) return false;
  const action = r.do, grant = action === "talk" || action === "always";
  if (grant && (!a.area || a.cut)) return false;
  // 同一条请求的拒绝草稿可能来自另一窗口，允许操作没有提交那段文字。
  const submitted = r.text !== undefined && drafts.get(noteKey(a));
  answering.add(a.id);
  drawBox();
  void answer({ id: a.id, ...r })
    .then(
      () => {
        replyErrors.delete(a.id);
        accepted.add(a.id);
        editing.delete(a.id);
        if (submitted && drafts.get(noteKey(a)) === submitted) forgetDraft(noteKey(a));
        // 后台只在收下本次动作后返回成功。冲突或过期时保留草稿，不留收据。
        if (a.kind !== "choice") {
          if (action === "yes" || action === "always" || action === "talk")
            window.dispatchEvent(new CustomEvent("shoal:approved", { detail: { id: a.id, who: a.who, talk: a.talk } }));
          if (A.talks.some(k => k.id === a.talk && k.gone !== "deleted")) {
            const title = [ai(a.who).name, a.area?.name, a.area?.path, a.title].filter(Boolean).join(" · ");
            decisions.set(a.id, {talk:a.talk, title, at:Date.now(), action});
          }
          redraw();
        }
        if (action === "always" || action === "talk") toast((action === "talk" ? tr("这段对话里都允许") : tr("本项目始终允许")) + " · " + a.area!.name + " · " + a.area!.path);
      },
      e => {
        const current = A.asks.find(x => x.id === a.id);
        if (current) {
          replyErrors.set(a.id, {message:errorText(e), conflict:!!current.saving && current.saving !== action});
          drawAsk();
        }
        say(e);
      },
    )
    .finally(() => {
      answering.delete(a.id);
      recoverAnswers();
      drawBox();
    });
  return true;
}
