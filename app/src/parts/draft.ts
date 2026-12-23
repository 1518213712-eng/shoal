import { S, project } from "../state";
import { type DraftValue, makeDraftStorage } from "../drafts";
import { target, asking, ui } from "../act";
import { who, editor, grow, drawBox } from "./composer";
import { type Mode } from "../../../product/contract";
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
/** 各段对话里还没发出去的附件，包括框里正放着的。 */
export const draftFiles = () => new Set([...S.files, ...[...drafts.values()].flatMap((d) => d.files)]);
export function draftFor(id: string) {
  let value = drafts.get(id);
  if (!value) {
    value = { text: "", files: [] };
    drafts.set(id, value);
  }
  return value;
}
export function scopeKey() {
  const dest = target();
  return dest.kind === "same" ? "talk/" + dest.of!.id : [project().id, S.who, who()].join("/");
}
export function saveDraft(id: string, text: string, files: string[], route = draftTarget()) {
  if (!id) return;
  const value = { text, files: [...files], route };
  drafts.set(id, value);
  draftStore.set(id, value);
}
export function forgetDraft(id: string) {
  drafts.delete(id);
  draftStore.delete(id);
}
export function forgetConversationDrafts(projectId: string, talkId: string) {
  const prefix = projectId + "/" + talkId;
  for (const key of drafts.keys()) if (key === prefix || key.startsWith(prefix + "/")) drafts.delete(key);
  draftStore.removeConversation(projectId, talkId);
}
export function forgetProjectDrafts(projectId: string) {
  for (const key of drafts.keys()) if (key === projectId || key.startsWith(projectId + "/")) drafts.delete(key);
  draftStore.removeProject(projectId);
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
  const saved = drafts.get(next) ?? (draftStore.get(next) as Draft | undefined);
  drafts.delete(next);
  draftId = next;
  S.next = null;
  if (saved?.route) Object.assign(S, saved.route);
  else S.mode = startingMode();
  routeState.permissionScope = scopeKey();
  routeState.lastTarget = draftTarget();
  // 一样的就不碰：输入法正拼着的字会被打断
  const text = saved?.text ?? "";
  if (field.value !== text) field.value = text;
  S.files = saved?.files ?? [];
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
export function restoreDraft(id: string, text: string, files: string[] = [], route?: Draft["route"]) {
  if (id === draftId) {
    S.files = [...new Set([...files, ...S.files])];
    const field = $<HTMLTextAreaElement>("#text");
    putBack(field, text);
    saveDraft(id, field.value, S.files, route ?? routeState.lastTarget);
    return;
  }
  const d = draftFor(id);
  if (route) d.route ??= route;
  d.text = [text, d.text].filter(Boolean).join("\n");
  d.files = [...new Set([...files, ...d.files])];
  saveDraft(id, d.text, d.files, d.route ?? draftTarget());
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
