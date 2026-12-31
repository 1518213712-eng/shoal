import { $, esc, ic } from "../bits";
import { t } from "../../../product/i18n";

type Action = () => void;
type Stage = "busy" | "done" | "error";
type Notice = {
  row: HTMLElement;
  id?: string;
  text: string;
  stage: Stage;
  count: number;
  undo?: Action;
  label?: string;
  timer?: number;
  left: number;
  since: number;
};
const stack: Notice[] = [];
function pause(n: Notice) {
  if (n.timer === undefined) return;
  clearTimeout(n.timer);
  n.timer = undefined;
  n.left = Math.max(0, n.left - (performance.now() - n.since));
}
function start(n: Notice) {
  if (n.stage !== "done" || n.row.hidden || n.timer !== undefined || n.row.matches(":hover,:focus-within")) return;
  n.since = performance.now();
  n.timer = window.setTimeout(() => remove(n), n.left);
}
function layout() {
  $("#toast").hidden = !stack.length;
  stack.forEach((n, i) => {
    n.row.hidden = i >= 3;
    if (n.row.hidden) pause(n);
    else start(n);
  });
}
function remove(n: Notice) {
  const i = stack.indexOf(n);
  if (i < 0) return;
  pause(n);
  stack.splice(i, 1);
  n.row.remove();
  layout();
}
export function undoNotice() {
  const n = stack.find(n => !n.row.hidden && n.undo);
  if (!n) return;
  remove(n);
  n.undo?.();
}
function create(): Notice {
  const row = document.createElement("div");
  const n: Notice = { row, text:"", stage:"done", left:0, since:0, count:0 };
  row.className = "notice";
  row.onpointerenter = () => pause(n);
  row.addEventListener("focusin", () => pause(n));
  row.onpointerleave = () => start(n);
  row.addEventListener("focusout", () => queueMicrotask(() => start(n)));
  row.onclick = e => {
    const b = (e.target as Element).closest("button");
    if (!b) return;
    const undo = b.hasAttribute("data-revert") && n.undo;
    remove(n);
    if (undo) undo();
  };
  $("#toast").prepend(row);
  stack.unshift(n);
  return n;
}
function display(text: string, stage: Stage, id?: string, undo?: Action, label?: string) {
  // 两条相同的撤销也可能属于不同对象，不能用后一次的回调覆盖前一次。
  const match = id ? stack.find(n => n.id === id) : !undo && stack.find(n =>
    !n.id && !n.undo && n.stage === stage && n.text === text);
  const n = match || create();
  pause(n);
  n.count = id ? 1 : n.count + 1;
  Object.assign(n, { id, text, stage, undo, label });
  n.left = undo ? 6000 : Math.max(2600, text.length * 110);
  n.row.dataset.stage = stage;
  n.row.setAttribute("role", stage === "error" ? "alert" : "status");
  n.row.innerHTML = `<span>${esc(text)}${n.count > 1 ? ` ×${n.count}` : ""}</span>` +
    (undo ? `<button type="button" data-revert>${esc(label ?? t("撤销"))}</button>` : "") +
    `<button type="button" class="ib" aria-label="${t("关闭提示")}">${ic("close")}</button>`;
  layout();
}
export function toast(text: string, undo?: Action, label?: string) {
  const failed = text === t("未能删除对话，请重试") || text === t("未能归档对话，请重试");
  display(text, failed ? "error" : "done", undefined, undo, label);
}
export function notice(text: string, stage: Stage, id?: string) {
  display(text, stage, id);
}
export function clearNotice(id: string) {
  const n = stack.find(n => n.id === id);
  if (n) remove(n);
}
