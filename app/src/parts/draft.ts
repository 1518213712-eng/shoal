import { S, project } from "../state";
import { type DraftValue, draftPrefix, makeDraftStorage } from "../drafts";
import { modeOf } from "../mode";
import { target, asking, ui } from "../act";
import { who, editor, grow, drawBox } from "./composer";
import { newSendId, type Mode } from "../../../product/contract";
import { $ } from "../bits";
import { REST, yields, slipped } from "../hands";
import { link, A } from "../live";
import { toast } from "./notice";
import { t as tr } from "../../../product/i18n";
import { forgetLocalImage } from "../files";
import { putBack } from "./queue";
import { stir } from "../home";
import { drawAsk } from "./questions";

// 未发出的内容按对话保存在本机，异步撤回、文件选择和发送失败也要回到原对话。
export const draftTarget = () => ({
  who: S.who,
  to: S.to,
  solo: S.solo,
  draft: S.draft,
  next: S.next,
  own: S.own,
  mode: S.mode,
});
type Draft = DraftValue & { route?: ReturnType<typeof draftTarget> };
export const routeState = { permissionScope: "", lastTarget: draftTarget() };
export const drafts = new Map<string, Draft>();
const draftStore = makeDraftStorage();
for (const [key, value] of draftStore.entries()) drafts.set(key, value as Draft);
export let draftId = "";
let active: Draft | undefined, activeVersion: symbol | undefined;
const pending = new Map<string, symbol>();
let retryTimer = 0;
let warning: HTMLElement | undefined;
let unsavedVersion: symbol | undefined;
function updateSaving() {
  const retry = draftStore.unsaved();
  if (!retry && retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = 0;
  }
  // 别窗改过时停止重试，但还留在输入框里的这一版并没有存下。
  const conflict = draftId && activeVersion && activeVersion === unsavedVersion &&
    !draftStore.unsaved(draftId) && draftStore.snapshot(draftId)?.version !== activeVersion;
  if (!retry && !conflict) {
    unsavedVersion = undefined;
    if (warning) warning.hidden = true;
    return;
  }
  if (!warning) {
    warning = document.createElement("p");
    warning.setAttribute("role", "status");
    warning.style.cssText = "font: 13px/1.55 var(--sans); color: var(--amber); padding: 9px 20px 0";
    $("#files").before(warning);
  }
  warning.hidden = false;
  warning.textContent = conflict ? tr("另一窗口改过这份草稿，当前内容未保存") : tr("有草稿还没保存到本机，将自动重试");
  // 重画和输入都很频繁，只在有未存草稿时共用一个低频定时器。
  if (retry && !retryTimer) retryTimer = window.setTimeout(retryDrafts, 30_000);
}
function retryDrafts() {
  if (!retryTimer) return;
  clearTimeout(retryTimer);
  retryTimer = 0;
  draftStore.retry();
  updateSaving();
}
updateSaving();
for (const event of ["blur", "focus", "pagehide", "beforeunload"]) addEventListener(event, retryDrafts);
function savedDraft(id: string) {
  const saved = draftStore.snapshot(id);
  if (!saved || pending.get(id) === saved.version) return;
  return saved as Draft & { version: symbol };
}
addEventListener("storage", (event) => {
  if (!event.key?.startsWith(draftPrefix)) return;
  const key = event.key.slice(draftPrefix.length);
  // 当前输入框继续用本窗口的版本，切回来时再取最新的。
  if (key === draftId) return;
  const value = savedDraft(key);
  if (value) drafts.set(key, value);
  else drafts.delete(key);
});
/** 等回执时暂时隐藏发出的版本，重启仍能读到。后续输入即使同文也有自己的版本。 */
export function beginSend(boss: string) {
  const id = draftId, { text, files } = inBox(), to = target(), projectId = project().id;
  // 续聊只认对话和总控。旧草稿在这两个字段间还存了当时的模式。
  const key = (mode: string) => JSON.stringify([projectId, to.of?.id, mode, boss]);
  const recipient = to.of ? JSON.stringify([projectId, to.of.id, boss]) : key(S.who);
  const old = active?.retry;
  const same = old && (old.recipient === recipient ||
    (to.of && (old.recipient === key("split") || old.recipient === key("solo"))));
  const retry = { sid: same && active && sameContent(active, text, files) ? old.sid : newSendId(), recipient };
  // 先把编号和原稿存好，断线或退出后可以原样再发。另一窗口写的新稿不能覆盖。
  let version = activeVersion;
  if (draftStore.snapshot(id)?.version === version)
    version = draftStore.set(id, { text, files: [...files], route: draftTarget(), retry });
  if (version !== undefined) pending.set(id, version);
  drafts.delete(id);
  active = { text: "", files: [], route: draftTarget() };
  activeVersion = undefined;
  updateSaving();
  function finish(ok: boolean) {
    if (pending.get(id) === version) pending.delete(id);
    if (version) draftStore.delete(id, version);
    updateSaving();
    // 另一窗口在等待期间写了下一句，恢复原文时也要一起保留。
    if (!ok && draftStore.snapshot(id) && id === draftId && !written(inBox())) openDraft(id);
  }
  return { retry, finish };
}
/** 各段对话里还没发出去的附件，包括框里正放着的。 */
export const draftFiles = () => new Set([...S.files, ...[...drafts.values()].flatMap((d) => d.files)]);
export function draftFor(id: string): Draft {
  return savedDraft(id) ?? { text: "", files: [] };
}
export function scopeKey() {
  const dest = target();
  return dest.kind === "same" ? "talk/" + dest.of!.id : [project().id, S.who, who()].join("/");
}
function sameContent(d: Draft, text: string, files: string[]) {
  return d.text === text && d.files.length === files.length && d.files.every((f, i) => f === files[i]);
}
export function saveDraft(id: string, text: string, files: string[], route = draftTarget(), retry?: Draft["retry"] | null) {
  if (!id) return;
  // 重画和离开对话都会走这里，未编辑时不能用旧内容覆盖别的窗口。
  if (id === draftId && active && sameContent(active, text, files) && retry === undefined) {
    if (JSON.stringify(active.route) === JSON.stringify(route)) return;
    retry = active.retry;
  }
  const value = { text, files: [...files], route, retry: retry ?? undefined };
  drafts.set(id, value);
  const version = draftStore.set(id, value);
  if (id === draftId) {
    active = value;
    activeVersion = version;
    unsavedVersion = draftStore.unsaved(id) ? version : undefined;
  }
  updateSaving();
}
export function forgetDraft(id: string) {
  drafts.delete(id);
  draftStore.delete(id);
  if (draftId === id) unsavedVersion = undefined;
  updateSaving();
}
export function forgetConversationDrafts(projectId: string, talkId: string) {
  const prefix = projectId + "/" + talkId;
  if (draftId === prefix || draftId.startsWith(prefix + "/")) draftId = "";
  for (const key of drafts.keys()) if (key === prefix || key.startsWith(prefix + "/")) drafts.delete(key);
  draftStore.removeConversation(projectId, talkId);
  updateSaving();
}
export function forgetProjectDrafts(projectId: string) {
  if (draftId.startsWith(projectId + "/")) draftId = "";
  for (const key of drafts.keys()) if (key === projectId || key.startsWith(projectId + "/")) drafts.delete(key);
  draftStore.removeProject(projectId);
  updateSaving();
}
export function startingMode(): Mode {
  const m = target().of?.perm;
  if (m === "bypass") return S.sure ? m : "ask";
  return m === "edits" || m === "plan" ? m : "ask";
}

// 有事等你点头时，输入框让不让给它，规则在 hands.ts
export const typing = { typedAt: -Infinity, handedAt: -Infinity };
let resting = 0;
export const written = (d?: { text: string; files: string[] }) => !!d && (!!d.text.trim() || !!d.files.length);
export const inBox = () => ({ text: $<HTMLTextAreaElement>("#text").value, files: S.files });
/** 等在这段对话里的那一条，和框里是谁没关系。 */
export const waiting = () => (S.talk && !S.sub ? asking() : undefined);
/** 输入框正在答的那一条。你写着别的、还没让出去的时候没有。 */
export const boxAsk = () => {
  const a = waiting();
  return a && draftId === [a.project, a.talk, a.id].join("/") ? a : undefined;
};
/** 有事在等，但框里写着别的，没让。 */
export const holding = () => !!waiting() && !boxAsk() && written(inBox());
/** 只差手停下来：到时候再看一次。 */
const whenStill = () => {
  clearTimeout(resting);
  resting = window.setTimeout(
    () => {
      ui.dirty = "all";
    },
    Math.max(0, typing.typedAt + REST - performance.now()) + 20,
  );
};
// 旧草稿里的收件模式可能已经在另一端切过。续聊以后台为准，新稿只认自己的项目和入口。
function syncRoute() {
  const k = target().of;
  if (k && S.to === "same") {
    S.who = modeOf(k);
    S.solo = k.boss;
    S.draft = null;
  } else if (S.draft && S.draft.key !== [project().id, S.talk].join("/")) S.draft = null;
}

export function syncDraft() {
  // 后台数据尚未载入时不要用空项目覆盖本机已经保存的草稿。
  if (!project().id || !link.on) return;
  // 从旧对话里另起话题时，已输入的文字、附件和收件人作为同一份草稿移动。
  const task = project().id + "/" + (S.talk ?? ""),
    a = waiting(),
    own = a ? task + "/" + a.id : "",
    now = performance.now();
  const here = draftId === task || draftId.startsWith(task + "/"),
    draft = written(draftId === task ? inBox() : drafts.get(task));
  const give = !!own && yields({ here, mine: draftId === own, draft, typed: typing.typedAt, now }),
    next = give ? own : task;
  if (own && !give && !draft) whenStill();
  if (next === draftId) {
    syncRoute();
    saveDraft(draftId, inBox().text, S.files, routeState.lastTarget);
    routeState.lastTarget = draftTarget();
    return;
  }
  typing.handedAt = give && here ? now : -Infinity;
  openDraft(next);
}
/** 手没停，是界面自己换了去处：框里的字跟过去接着写，不留在原处。 */
export function carry(to: string) {
  const { text, files } = inBox(),
    route = drafts.get(to)?.route;
  forgetDraft(draftId);
  draftId = "";
  saveDraft(to, text, files, route);
  openDraft(to);
}
export function openDraft(next: string) {
  const field = $<HTMLTextAreaElement>("#text");
  editor.expandedDraft = false;
  // 即使输入框为空，也要保存收件人、模型、模式和推理强度。切到设置、技能或项目首页后回来时仍沿用这份选择。
  if (draftId) saveDraft(draftId, field.value, S.files, routeState.lastTarget);
  retryDrafts();
  const saved = savedDraft(next);
  drafts.delete(next);
  draftId = next;
  S.next = null;
  S.draft = null;
  if (saved?.route) Object.assign(S, saved.route);
  else S.mode = startingMode();
  syncRoute();
  routeState.permissionScope = scopeKey();
  routeState.lastTarget = draftTarget();
  // 一样的就不碰：输入法正拼着的字会被打断
  const text = saved?.text ?? "";
  if (field.value !== text) field.value = text;
  S.files = saved?.files ?? [];
  active = { text, files: [...S.files], route: routeState.lastTarget, retry: saved?.retry };
  activeVersion = saved?.version;
  unsavedVersion = draftStore.unsaved(next) ? activeVersion : undefined;
  updateSaving();
  grow(field);
  for (const [key, old] of drafts) {
    const [p, k, q] = key.split("/");
    if (q && !A.asks.some((a) => a.id === q)) {
      forgetDraft(key);
      if (old.text) toast(tr("提问已结束，刚才输入的内容未发送"), () => restoreDraft(p + "/" + k, old.text));
      continue;
    }
    if (A.projects.some((x) => x.id === p) && (!k || A.talks.some((x) => x.id === k))) continue;
    forgetDraft(key);
    for (const file of old.files) if (!S.files.includes(file)) forgetLocalImage(file);
  }
}
export function restoreDraft(id: string, text: string, files: string[] = [], route?: Draft["route"], retry?: Draft["retry"]) {
  if (id === draftId) {
    const keepRoute = written(inBox());
    S.files = [...new Set([...files, ...S.files])];
    const field = $<HTMLTextAreaElement>("#text");
    putBack(field, text);
    saveDraft(id, field.value, S.files, keepRoute ? routeState.lastTarget : route ?? routeState.lastTarget, keepRoute ? null : retry ?? null);
    return;
  }
  const d = draftFor(id);
  if (written(d)) retry = undefined;
  if (route) d.route ??= route;
  d.text = [text, d.text].filter(Boolean).join("\n");
  d.files = [...new Set([...files, ...d.files])];
  saveDraft(id, d.text, d.files, d.route ?? draftTarget(), retry);
}
$("#text").addEventListener("focus", () => {
  if ($<HTMLTextAreaElement>("#text").value) grow($("#text"));
});
$("#expandDraft").addEventListener("mousedown", (e) => e.preventDefault());
document.addEventListener("input", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id !== "text") return;
  stir();
  typing.typedAt = performance.now();
  // 刚让出去就敲进来的几个字，还给正写着的那句
  if (boxAsk() && slipped(typing.handedAt, typing.typedAt)) carry(draftId.split("/").slice(0, 2).join("/"));
  grow(t);
  saveDraft(draftId, t.value, S.files, routeState.lastTarget);
  drawBox();
  // 框里有没有字，决定卡片上要不要多一行；删空了等手停下来再让
  if (waiting()) {
    drawAsk();
    if (!boxAsk() && !holding()) whenStill();
  }
});
