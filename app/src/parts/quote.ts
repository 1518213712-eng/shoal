import { $ } from "../bits";
import { S } from "../state";
import { boxAsk } from "./draft";
import { t as tr } from "../../../product/i18n";
import { drawTalk } from "./chat";

// 引用就是一段可改的文字，不需要再维护一份暗中附送的上下文。
const quoteButton = $("#quoteDraft");
function selectedReply() {
  const sel = document.getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed || S.sub || S.page || !S.talk || boxAsk()) return;
  const range = sel.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const el = node instanceof Element ? node : node.parentElement;
  if (!el?.closest("#talk .say") || el.closest(".me, .cmd")) return;
  const text = sel.toString().trim();
  if (!text) return;
  return { text, rect: range.getBoundingClientRect() };
}
function hideQuote() {
  quoteButton.hidden = true;
}
document.addEventListener("selectionchange", () => {
  const value = selectedReply();
  if (!value || value.rect.bottom < 72 || value.rect.top > $("#raft").getBoundingClientRect().top) return hideQuote();
  quoteButton.textContent = "“  " + tr("引用到输入框");
  quoteButton.hidden = false;
  const r = value.rect;
  quoteButton.style.left =
    Math.max(8, Math.min(innerWidth - quoteButton.offsetWidth - 8, r.left + r.width / 2 - quoteButton.offsetWidth / 2)) +
    "px";
  quoteButton.style.top = Math.max(6, r.top - quoteButton.offsetHeight - 8) + "px";
});
$("#chat").addEventListener("scroll", hideQuote, { passive: true });
addEventListener("resize", hideQuote);
// 空项目的首页按剩下的高度放画像，窗口高矮变了要重排，不然清单会掉到输入框下面。
let refit = 0;
addEventListener("resize", () => {
  clearTimeout(refit);
  refit = window.setTimeout(() => {
    if (!S.page && document.querySelector("#talk .empty")) drawTalk();
  }, 120);
});
quoteButton.addEventListener("pointerdown", (e) => e.preventDefault());
quoteButton.addEventListener("click", () => {
  const value = selectedReply();
  hideQuote();
  if (value) insertQuote(value.text);
});
export function insertQuote(text: string) {
  if (!text) return;
  const field = $<HTMLTextAreaElement>("#text");
  const block = text
    .split("\n")
    .map((line) => "> " + line)
    .join("\n");
  const pos = field.selectionEnd;
  field.setRangeText((pos && field.value[pos - 1] !== "\n" ? "\n\n" : "") + block + "\n\n", pos, pos, "end");
  field.focus({ preventScroll: true });
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.scrollTop = field.scrollHeight;
}
