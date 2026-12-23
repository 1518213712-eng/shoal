import { $, esc } from "../bits";
import { t as tr } from "../../../product/i18n";

let toastT = 0;
let undoing: (() => void) | undefined;
export function undoNotice() {
  const undo = undoing;
  undoing = undefined;
  $("#toast").hidden = true;
  undo?.();
}
export function toast(t: string, undo?: () => void, undoLabel?: string) {
  const e = $("#toast");
  undoing = undo;
  e.innerHTML = esc(t) + (undo ? `<button type="button" data-act="undo">${esc(undoLabel ?? tr("撤销"))}</button>` : "");
  e.hidden = false;
  clearTimeout(toastT);
  toastT = window.setTimeout(
    () => {
      undoing = undefined;
      e.hidden = true;
    },
    undo ? 6000 : Math.max(2600, t.length * 110),
  );
}
