import { threads } from "../live";
import { S } from "../state";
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
  if (!q) {
    if (!S.talk || S.sub || S.files.length || !draftId.endsWith("/"+S.talk)) return false;
    const last = threads.get(S.talk)?.findLast(i => i.t === "me" && !i.wait && !!i.text);
    if (last?.t !== "me") return false;
    // 让浏览器把找回当作一次可撤销编辑。发送清空仍走 value，截断已发送的历史。
    if (!document.execCommand("insertText", false, last.text)) restoreDraft(draftId, last.text);
    return true;
  }
  requeue(q.id);
  return true;
}
let previousTalk: string | null = null;
export function drawQueue() {
  // 排着的话：送过去之前能改、能撤。能插进这一轮的，它下一步动手时送；插不进的，这一轮说完再发
  const l = queue();
  const box = $("#queue");
  const same = previousTalk === S.talk;
  previousTalk = S.talk;
  // 只在同一对话、确实出现同编号气泡时接续，撤回不播放。
  const leaving = same && box.childElementCount > l.length
    ? [...box.querySelectorAll<HTMLElement>("[data-queued]")].filter(row => !l.some(i => i.id === row.dataset.queued))
    : [];
  const origin = leaving[0]?.getBoundingClientRect().top;
  const changed = put(
    box,
    l
      .map(
        (q) =>
          `<p data-queued="${esc(q.id)}">${q.files?.length ? sentFilesHtml(q.files) : ""}<small>${q.later ? tr("下一步时插入，新设置下轮生效") : q.soon ? tr("下一步时插入") : tr("本轮结束后发送")}` +
          `</small><span class="queue-copy" title="${esc(q.text)}">${esc(q.text)}</span>` +
          (`<button type="button" data-act="requeue" data-id="${q.id}" title="${tr("放回输入框修改")}">` +
            `${tr("编辑")}</button><button type="button" data-act="unqueue" data-id="${q.id}">` +
            `${tr("撤回")}</button></p>`),
      )
      .join(""),
  );
  if (!changed || origin === undefined || origin < 0 || !S.talk) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  for (const row of leaving) {
    const bubble = $<HTMLElement>(`#talk .me[data-k="${CSS.escape(row.dataset.queued!)}"]`);
    if (!bubble) continue;
    const distance = origin - bubble.getBoundingClientRect().top;
    if (distance < 0 || distance > 360) continue;
    bubble.animate([reduce ? { opacity: 0 } : { translate: `0 ${Math.round(distance)}px`, opacity: 0 }, { opacity: 1 }],
      { duration: reduce ? 120 : 180, easing: getComputedStyle(bubble).getPropertyValue("--silk").trim() || "ease-out", fill: "backwards" });
  }
}
