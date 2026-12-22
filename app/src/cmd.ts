// 对话里的终端命令：一张小卡，点一下就在「终端」里运行，不用自己贴过去。
import { t } from "../../shared/i18n";
import { say } from "./data";
import { shell } from "./live";
import { project } from "./state";
import "./cmd.css";

let warn = (_: string) => {};
export const onCmd = (toast: (s: string) => void) => { warn = toast; };
const told = (b: HTMLElement, s: string) => { const was = b.textContent; b.textContent = s; b.toggleAttribute("disabled", true); setTimeout(() => { b.textContent = was; b.removeAttribute("disabled"); }, 2000); };
addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest?.<HTMLElement>("[data-cmd]"), text = b?.closest(".cmd")?.querySelector("code")?.textContent;
  if (!b || !text) return;
  if (b.dataset.cmd === "copy") return void navigator.clipboard.writeText(text).then(() => told(b, t("已复制")), say);
  const at = project().raw?.path; if (!at || !shell?.run) return;
  // 先按住按钮：连点两下不该跑两遍
  told(b, t("已在终端中打开"));
  void shell.run(text, at).then((r) => { if (r === "bad") warn(t("命令含有不可见字符或过长，未运行")); else if (r === "gone") warn(t("未找到项目文件夹")); else if (r === "fail") warn(t("无法打开终端")); }, say);
});
