import { asking, answer } from "../act";
import { $ } from "../bits";
import { project, S, runs } from "../state";
import { holding, draftId, forgetDraft, restoreDraft } from "./draft";
import { A } from "../live";
import { ticked, askHtml, askLine, wireAsk, askerOf, tooSoon } from "../ask";
import { geo, splash, amber, layout, drawFin, colorOf } from "../water";
import { put, calm } from "./chrome";
import { chatView } from "./chat";
import { drawBox } from "./composer";
import { toast } from "./notice";
import { t as tr } from "../../../product/i18n";
import { ai, say } from "../data";

// ---------- 要你拿主意的 ----------
export const questionView = { asked: "" };
let askId = "";
export function drawAsk() {
  const a = asking(),
    el = $("#ask"),
    t = a && project().talks.find((x) => x.id === a.talk);
  const held = holding(),
    key = [
      a?.id,
      S.talk,
      S.sub,
      held,
      a ? A.asks.length : 0,
      [...ticked.set].join(),
      geo.finX.join(),
      A.settings.lang,
      S.night,
    ].join("/");
  if (key === questionView.asked) return;
  questionView.asked = key;
  el.dataset.question = a?.id ?? "";
  const on = !!a,
    html = !a ? "" : S.talk ? askHtml(a, t, held) : askLine(a, t),
    fresh = !!a && askId !== a.id + !!S.talk;
  if (html && put(el, html)) wireAsk(el, fresh);
  askId = a ? a.id + !!S.talk : "";
  // 问你的那条停到问题右边。输入框往上长要一会儿，位置按长完以后算
  const full = on && !!el.querySelector(".ask"),
    was = !!geo.ask,
    dock = $("#dock").getBoundingClientRect(),
    boxTop = dock.bottom - ($("#box").offsetHeight - ($("#recipient").hidden ? 0 : $("#recipient").offsetHeight)),
    q = el.querySelector<HTMLElement>(".q"),
    L = dock.width < 480 ? 92 : 176;
  document.documentElement.style.setProperty("--lift", `${on ? el.scrollHeight : 0}px`);
  geo.ask =
    full && q && a
      ? { who: askerOf(a, t), x: dock.right - 30 - L, y: boxTop - el.scrollHeight + Math.max(46, q.offsetHeight * 0.5), L }
      : null;
  if (fresh && full && !calm.matches) splash(dock.left + dock.width / 2, boxTop, amber(), 620);
  if (was !== !!geo.ask || full) layout();
  $("#askw").classList.toggle("on", on);
  $("#dock").classList.toggle("hot", on);
  (el as HTMLElement & { inert: boolean }).inert = !on;
  if ($("#fins").firstChild) $("#fins").replaceChildren();
  const up = runs().filter((r) => r.status === "wait" && r.id !== geo.ask?.who);
  geo.finX.forEach((x, i) => {
    const b = document.createElement("div");
    b.className = "fin";
    b.style.right = `${geo.W - x + 4}px`;
    const c = document.createElement("canvas");
    drawFin(c, colorOf(up[i]?.id ?? project().boss));
    b.append(c);
    $("#fins").append(b);
  });
  if (chatView.stick && S.talk) {
    const c = $("#chat");
    c.scrollTop = c.scrollHeight;
  }
}
// 只答屏幕上这一条。两台设备同时处理，或后台推来下一张卡时，不沿用上一次的点击。
export const answering = new Set<string>();
export function reply(
  r: { do: "yes" | "always" | "no" | "choose"; text?: string; picks?: string[] },
  typed = false,
): boolean {
  const a = asking();
  if (!a || a.id !== $("#ask").dataset.question || (!typed && tooSoon()) || answering.has(a.id)) return false;
  if (typed && draftId !== [a.project, a.talk, a.id].join("/")) return false;
  const owner = draftId;
  answering.add(a.id);
  drawBox();
  void answer({ id: a.id, ...r })
    .then(
      () => {
        if (typed) forgetDraft(owner);
        if (r.do === "always") toast(tr("{name} 在本项目中不再逐步询问，可在设置中收回", { name: ai(a.who).name }));
      },
      (error) => {
        if (r.text) {
          if (A.asks.some((x) => x.id === a.id)) restoreDraft(owner, r.text);
          else {
            toast(tr("提问已结束，刚才输入的内容未发送"), () => restoreDraft(a.project + "/" + a.talk, r.text!));
            return;
          }
        }
        say(error);
      },
    )
    .finally(() => {
      answering.delete(a.id);
      drawBox();
    });
  return true;
}
