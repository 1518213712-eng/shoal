import { type Talk } from "../data";
import { S, keep, project, type Page, talk } from "../state";
import { startingMode } from "./draft";
import { closeQuota, openQuota } from "../quota";
import { closePair, openPair } from "../pair";
import { closeTray, openTray } from "../tray";
import { closeSettings, openSettings, restoreRoute } from "../settings";
import { closeMemo, openMemo } from "../memo";
import { closeSkills, openSkills } from "../skills";
import { $ } from "../bits";
import { pool, resize } from "../water";
import { closePop } from "../pop";
import { go } from "./loop";
import { welcomeRoute, showWelcome } from "./welcome";
import { toast } from "./notice";
import { A } from "../live";
import { chatView } from "./chat";

/** 换着看对话时，下一句话默认就接着这段说：谁在做、怎么做跟着它走。 */
function enter(t: Talk) {
  S.draft = null;
  S.who = t.mode;
  if (t.mode === "solo") S.solo = t.boss;
  S.own = { talk: t.id, who: t.boss, pick: { model: t.model, effort: t.effort, fast: t.fast, ultracode: t.ultracode } };
  S.to = "same";
  S.project = t.project;
  S.mode = startingMode();
  keep();
}
let opener: HTMLElement | null = null;
function pageScroll(e: Event) {
  const root = e.currentTarget as HTMLElement, target = e.target as HTMLElement;
  if (target === root || target.matches(".sheet, .sk-scroll")) root.classList.toggle("has-scrolled", target.scrollTop > 0);
}
let page: Page = "",
  going: (() => void) | null = null;
const SHUT: Partial<Record<Page, () => void>> = {
  quota: closeQuota,
  pair: closePair,
  tray: closeTray,
  settings: closeSettings,
  memo: closeMemo,
  skills: closeSkills,
};
/** 旧的一页先淡出再收掉；还没淡完又点了别的，立刻收干净，不排队。 */
function fadeOut(k: Page) {
  const e = $(`#${k}`),
    end = () => {
      if (going !== end) return;
      going = null;
      clearTimeout(t);
      e.removeEventListener("animationend", gone);
      SHUT[k]!();
      e.innerHTML = "";
      e.hidden = true;
      e.classList.remove("out");
    },
    gone = (x: Event) => {
      if (x.target === e) end();
    },
    t = window.setTimeout(end, 400);
  going = end;
  e.addEventListener("animationend", gone);
  e.classList.add("out");
}
export function setPage(p: Page) {
  const was = page;
  if (SHUT[was]) {
    const old = $(`#${was}`);
    old.removeEventListener("scroll", pageScroll, true);
    old.classList.remove("has-scrolled");
  }
  if (p && !was) opener = document.activeElement?.closest<HTMLElement>(`[data-act=page][data-id="${p}"]`) ?? null;
  going?.();
  if (was === "settings") restoreRoute();
  if (SHUT[was]) {
    fadeOut(was);
    if (was === p) (going as (() => void) | null)?.();
  }
  if (SHUT[p]) {
    const root = $(`#${p}`);
    root.hidden = false;
    root.addEventListener("scroll", pageScroll, true);
  }
  page = S.page = p;
  document.body.classList.toggle("tabling", p === "table");
  document.body.classList.toggle("paged", !!p);
  if (p)
    for (const b of pool.bait)
      if (!b.gone) {
        b.gone = true;
        b.onEat?.();
      }
  closePop();
  resize();
  go();
  if (p === "quota") openQuota($("#quota"));
  if (p === "pair") openPair($("#pair"));
  if (p === "tray") openTray($("#tray"));
  if (p === "settings") {
    const at = welcomeRoute.settingsOpenAt;
    welcomeRoute.settingsOpenAt = "";
    openSettings($("#settings"), toast, at);
  }
  if (p === "memo") openMemo($("#memo"), toast);
  if (p === "skills") openSkills($("#skills"), toast);
  if (!p && welcomeRoute.welcomeSettingsReturn) {
    welcomeRoute.welcomeSettingsReturn = false;
    showWelcome();
  }
  // 键盘焦点跟着页走：打开落在「完成」上，关掉回到左边那个入口
  const to = p
    ? $(p === "table" ? "#tbar .btn" : `#${p} [data-act=page][data-id=""]`)
    : opener?.isConnected ? opener : $(`#side [data-act=page][data-id="${was}"]`);
  if (!p) opener = null;
  if (to && (document.body.classList.contains("by-key") || !p)) to.focus({ preventScroll: true });
}
export const leave = () => {
  if (S.page) setPage("");
};
export const see = (t: string, sub: string | null = null, focus = "") => {
  leave();
  const k = A.talks.find((x) => x.id === t);
  if (!k) return;
  document.body.classList.remove("new-view");
  S.project = k.project;
  S.talk = t;
  S.sub = sub;
  chatView.flash = focus;
  enter(talk()!);
  chatView.stick = true;
  go();
};

export function selectProject(id: string) {
  // 已经在这个项目的总览里，点它只是离开整页，没发出去的草稿的收件人和分工选择不动。
  // 从对话里点（面包屑、左栏的项目名、「已归档」）是回总览；syncDraft 会先按原来那段保存 route，回去时还在。
  document.body.classList.remove("new-view");
  const stay = id === project().id && !S.talk;
  leave();
  if (!stay) {
    S.project = id;
    S.draft = null;
    S.talk = null;
    S.sub = null;
    S.who = "split";
    S.to = "same";
  }
  keep();
  go();
  $("#chat").scrollTop = 0;
}
