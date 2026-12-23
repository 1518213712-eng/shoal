import { grow, drawBox } from "./composer";
import { queue, unsay } from "../act";
import { draftId, restoreDraft } from "./draft";
import { put } from "./chrome";
import { $, esc } from "../bits";
import { sentFilesHtml } from "../files";
import { t as tr } from "../../../product/i18n";

export function requeue(id: string) {
  const owner = draftId;
  void unsay(id).then((s) => {
    if (s) restoreDraft(owner, s.text, s.files);
  });
}
/** 撤下来的话放回输入框：框里已经有字的，接在前面，不盖掉。 */
export function putBack(t: HTMLTextAreaElement, s: string) {
  const now = t.value;
  t.value = [s, now].filter(Boolean).join("\n");
  grow(t);
  drawBox();
  t.focus();
  t.setSelectionRange(s.length, s.length);
}
/** 框是空的时候按 ↑：把最后一句排着的话拿回来改。 */
export function editLast(): boolean {
  const q = queue().at(-1);
  if (!q) return false;
  requeue(q.id);
  return true;
}
export function drawQueue() {
  // 排着的话：送过去之前能改、能撤。能插进这一轮的，它下一步动手时送；插不进的，这一轮说完再发
  const l = queue();
  put(
    $("#queue"),
    l
      .map(
        (q) =>
          `<p>${q.files?.length ? sentFilesHtml(q.files) : ""}<small>${q.soon ? tr("下一步时插入") : tr("本轮结束后发送")}` +
          `</small><span>${esc(q.text)}</span>` +
          (`<button type="button" data-act="requeue" data-id="${q.id}" title="${tr("放回输入框修改")}">` +
            `${tr("编辑")}</button><button type="button" data-act="unqueue" data-id="${q.id}">` +
            `${tr("撤回")}</button></p>`),
      )
      .join(""),
  );
}
