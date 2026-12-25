import { t } from "../../product/i18n";
import "./confirm.css";

export interface DangerConfirmOptions {
  title: string;
  body: string;
  action: string;
  trigger?: HTMLElement;
}

/** 应用自己的小窗，不用系统弹窗。收不回来的动作统一先问一句；取消或 Esc 后把焦点还给发起的按钮。 */
export function confirmDanger(options: DangerConfirmOptions): Promise<boolean> {
  const triggerSelector = options.trigger
    ? Object.entries(options.trigger.dataset).map(([key, value]) => `[data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(value ?? "")}"]`).join("")
    : "";
  const dialog = document.createElement("dialog");
  dialog.className = "confirm-box";
  dialog.setAttribute("aria-labelledby", "confirm-title");
  dialog.innerHTML = `<h2 id="confirm-title"></h2><p></p><footer><button type="button" class="btn" data-confirm-cancel></button><button type="button" class="btn ink" data-confirm-do></button></footer>`;
  dialog.querySelector("h2")!.textContent = options.title;
  dialog.querySelector("p")!.textContent = options.body;
  dialog.querySelector<HTMLButtonElement>("[data-confirm-cancel]")!.textContent = t("取消");
  dialog.querySelector<HTMLButtonElement>("[data-confirm-do]")!.textContent = options.action;
  document.body.append(dialog);
  return new Promise((resolve) => {
    let done = false;
    let cleaned = false;
    const restore = () => {
      const trigger = options.trigger?.isConnected
        ? options.trigger
        : triggerSelector ? document.querySelector<HTMLElement>(triggerSelector) : null;
      trigger?.focus({ preventScroll: true });
    };
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      // 等 close 事件结束再移除，浏览器才会解除 modal 的 inert 状态，焦点可以回到页面按钮。
      dialog.remove();
      requestAnimationFrame(restore);
      setTimeout(restore, 0);
    };
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      dialog.close();
      if (!dialog.open) cleanup();
      resolve(ok);
    };
    dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(false); });
    dialog.addEventListener("close", () => { if (!done) finish(false); cleanup(); });
    dialog.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      if (target.closest("[data-confirm-cancel]")) finish(false);
      else if (target.closest("[data-confirm-do]")) finish(true);
    });
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>("[data-confirm-cancel]")!.focus({ preventScroll: true });
  });
}
