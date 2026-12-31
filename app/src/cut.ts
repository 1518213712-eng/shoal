// 一轮说到一半停下来时，对话里显示什么：断了，或者在等登录、网络恢复。
import { t } from "../../product/i18n";
import { esc, ic, type Piece } from "./bits";
import { ai, moment, type Talk } from "./data";
import { cleanTerminalText } from "./md";

export const cutMid = (k: string, m = ""): Piece => ({ k, h: `<p class="cut-mid"${m}>${ic("close")}<span>${t("已中断")}</span></p>` });
export const cutBox = (k: string, why: string, at: number, text: string, open: boolean, m = ""): Piece => {
  const detail = [cleanTerminalText(text),open ? t("这轮已停，点「从此处继续」接着做") : ""].filter(Boolean).join("\n");
  return { k, h: `<div class="cut${open ? " open" : ""}"${m}><p><i class="brk"></i><b>${why}</b><time>${moment(at)}</time></p>${detail || open ? `<div>${detail ? `<span>${esc(detail)}</span>` : "<span></span>"}${open ? `<button type="button" class="btn" data-act="resume">${t("从此处继续")}</button>` : ""}</div>` : ""}</div>` };
};

/** 在等恢复的这一轮，画在对话末尾。 */
export function pausePiece(k: Talk): Piece | undefined {
  const first = k.raw.pause;
  if (!first) return;
  const h = [first, ...(first.more ?? [])].sort((a, b) => Number(!!b.ask) - Number(!!a.ask)).map(p => {
    const title = k.raw.jobs.find(j => j.id === p.job)?.title;
    const what = p.ask ? t("登录已过期，重新登录后会自动继续")
      : p.api ? p.api.max ? t("服务繁忙，正在重试 {n}/{max}", { n: p.tries, max: p.api.max }) : t("服务繁忙，正在重试")
      : p.why === "checking" ? t("正在检查账号，稍后自动继续")
      : p.why === "crowded" ? t("这台电脑的进程名额用完了，稍后自动继续")
      : p.why === "silent" ? t("暂时没有回应，正在接回原会话")
      : t("连接断了，正在重连");
    const buttons = p.ask ? `<div><button type="button" class="btn" data-act="relogin" data-id="${esc(p.source ?? p.who)}">${t("重新登录")}</button><button type="button" class="btn" data-act="recheck" data-id="${esc(k.id)}">${t("我已登录，接着做")}</button></div>` : "";
    return `<div class="cut open"><p><b>${esc(title ?? ai(p.who).name)} · ${esc(what)}</b><time>${moment(p.since)}</time></p>${buttons}</div>`;
  }).join("");
  return { k: "pause-" + k.id, h: `<div class="pauses">${h}</div>` };
}
