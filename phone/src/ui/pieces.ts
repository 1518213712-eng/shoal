// 正文里不是「你说的」「它说的」的那几种：旁注、问答、中断、回合小结、记忆。对话页和过程页画的是同一套。
import type { DeskItem } from "../../../product/desk";
import { remote } from "../gen";
import { modern } from "./api";
import { el, face, icon, lang, row, small, t } from "./base";
import { clean, endText, faceOf, leadBefore, moment, nameOf, noteIcon, noteText, ruled, whyText } from "./facts";

/** 断在哪儿：为什么、几点、它留下的话。 */
export function broken(why: string, at?: number, text = "") {
  const box = el("div", "broken", row(icon("close"), el("b", "", why), ...(at ? [el("time", "", moment(at))] : [])));
  if (text) box.append(el("p", "", text));
  return box;
}
export function piece(i: DeskItem, all: DeskItem[], busy: boolean, sub = false): Node | undefined {
  switch (i.t) {
    case "note": {
      const text = noteText(i.note, leadBefore(all, i));
      if (ruled(i.note)) return el("p", "aside ruled", el("span", "", text));
      return el("p", "aside", icon(noteIcon(i.note, sub)), el("span", "", text));
    }
    case "memo": {
      const text = clean(i.text);
      return el("p", "aside", icon("book"), el("span", "", !modern() ? text : i.on ? t("已记入共同记忆：") + text : t("未记入共同记忆")));
    }
    case "picked": return el("dl", "picked", el("dt", "", face(faceOf(i.who)), el("span", "", el("b", "", t("{name} 询问", { name: nameOf(i.who) })), " ", clean(i.ask))),
      el("dd", "", small(t("你的回复")), el("b", "", clean(i.text))));
    case "end": return el("p", "aside", el("span", "", endText(i)));
    case "cut": {
      // 自己停下又接着说了的，一行带过
      const after = busy || all.slice(all.indexOf(i) + 1).some(x => !(x.t === "me" && x.wait));
      if (i.why === "you" && after) return el("p", "aside ruled", el("span", "", remote[lang].stateCutFallback));
      return broken(whyText(i.why) || t("断点"), i.at, clean(i.text));
    }
  }
}
