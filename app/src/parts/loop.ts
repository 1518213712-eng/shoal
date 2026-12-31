import { S, runs, project, sub, talk, liveHere, themeMode, systemNight } from "../state";
import { questionView, drawAsk } from "./questions";
import { rev, A, call, link } from "../live";
import { layout, resize, stepWater, render } from "../water";
import { refresh } from "../data";
import { forgetConversationDrafts, forgetDraft, draftId, syncDraft } from "./draft";
import { unread } from "../../../product/contract";
import { syncChrome, demoMode, drawSky, drawRail, calm } from "./chrome";
import { t as tr } from "../../../product/i18n";
import { welcomeRoute, welcomeApis, welcomeApiCount, showWelcome, welcomeVisible, drawWelcome } from "./welcome";
import { setPage } from "./pages";
import { stepWelcome } from "../welcome-view";
import { shouldShowWelcome } from "../welcome";
import { drawSide } from "./sidebar";
import { drawHead, drawCrew } from "./header";
import { drawTalk } from "./chat";
import { drawBox } from "./composer";
import { drawLanes } from "./pool";
import { drawQueue } from "./queue";
import { $$, $ } from "../bits";
import { ui, queue } from "../act";
import { again, beat, beating, due, sceneVersion, invalidateScene, setLowPower } from "../pace";
import { leaveHome, stepHome } from "../home";
import { redrawPage, paintTheme } from "./theme";
import { paintWater } from "../tint";
import { opening } from "../opening";
import { stepQuota } from "../quota";
import { stepPair } from "../pair";
import { stepShoal } from "../shoal";
import { stepTracks } from "../tracks";
import { redrawTray } from "../tray";
import { stepMotion } from "../motion";

// ---------- 动作 ----------
export function go() {
  invalidateScene();
  S.hover = "";
  questionView.asked = "?";
  sign = "";
  drawAll();
}
/** 池子里的位置只跟「谁在、什么状态」有关，变了才重新排。 */
let sign = "";
export function place() {
  const k = `${runs()
    .map((r) => `${r.id}:${r.status}:${!!r.called}`)
    .join()}|${project().id}|${project().boss}|${S.talk}|${S.page}|${S.pool}|${S.side}|${rev.members}`;
  if (k !== sign) {
    sign = k;
    layout();
  }
}
/** 看着的那段被删了、别处归档了，退回项目总览。 */
function settle() {
  refresh();
  if (S.talk && !A.talks.some((t) => t.id === S.talk)) {
    forgetConversationDrafts(S.project, S.talk);
    forgetDraft(draftId);
    S.draft = null;
    S.talk = null;
    S.sub = null;
  }
  if (S.sub && !sub()) S.sub = null;
  if (!S.talk) S.sub = null;
}
const seeing = new Set<string>();
function markSeen() {
  for (const id of seeing) if (!A.talks.some((k) => k.id === id && unread(k))) seeing.delete(id);
  const id = S.talk;
  if (!id || S.page || !document.hasFocus() || seeing.has(id) || !A.talks.some((k) => k.id === id && unread(k))) return;
  seeing.add(id);
  void call("talk.set", { id, seen: true }).catch(() => {
    seeing.delete(id);
  });
}
window.addEventListener("focus", markSeen);
/** 回到窗口时让各家对齐一次；节流，失败不提示（后台没连上时用户本来就看得到）。 */
let synced = 0;
/** 周期检查由后台负责，回到前面时只补到期的成员。 */
const soft = () => {
  if (document.visibilityState === "visible" && link.on) void call("member.check", { soft: true }).catch(() => {});
};
const resync = () => {
  soft();
  if (document.visibilityState === "hidden" || !link.on || Date.now() - synced < 30000) return;
  synced = Date.now();
  void call("sync.run", {}).catch(() => {});
};
window.addEventListener("focus", resync);
document.addEventListener("visibilitychange", resync);
export function drawAll() {
  settle();
  syncDraft();
  syncChrome();
  document.title = project().name ? `${project().name} · ${tr("群游")}` : tr("群游");
  if (welcomeRoute.welcomeSettingsReturn && welcomeApis().length > welcomeApiCount) {
    welcomeRoute.welcomeSettingsReturn = false;
    setPage("");
    showWelcome();
    return;
  }
  if (!demoMode && !welcomeVisible && link.on && !A.projects.length && shouldShowWelcome(A.projects.length)) showWelcome();
  if (welcomeVisible && !S.page) {
    drawWelcome();
    return;
  }
  drawSide();
  drawSky();
  place();
  markSeen();
  if (S.page) return;
  drawHead();
  drawTalk();
  drawAsk();
  drawBox();
  drawLanes();
}
function drawLive() {
  settle();
  place();
  if (S.page) return;
  drawRail();
  drawLanes();
  drawTalk();
  drawAsk();
  if (S.talk) {
    drawCrew(talk());
    drawQueue();
  }
}
// ---------- 开始 ----------
/** 写死在页面里的几处字，换语言时一起换。 */
export const fixed = () => {
  for (const e of $$("[data-t]")) e.textContent = tr(e.dataset.t!);
  for (const e of $$("[data-ta]")) e.setAttribute("aria-label", tr(e.dataset.ta!));
  for (const e of $$("[data-tp]")) e.setAttribute("placeholder", tr(e.dataset.tp!));
};

let last = 0,
  sec = 0,
  lang = "",
  drawn = 0,
  sceneAt = -1;
let powerAt = -Infinity;
function checkMode() {
  if (document.hidden || !link.on || demoMode || performance.now() - powerAt < 4000) return;
  powerAt = performance.now();
  void call("power.state", {}).then(data => {
    if ("lowPower" in data && typeof data.lowPower === "boolean") setLowPower(data.lowPower);
  }).catch(() => {});
}
calm.addEventListener("change", () => { sign = ""; ui.dirty = "all"; });
window.addEventListener("focus", checkMode);
document.addEventListener("visibilitychange", checkMode);

let wrong = "";
/** 一处画错不能让整个窗口停住：记下来，下一帧接着画。 */
export function loop(t: number) {
  // 有活时保持进度更新，只有交互和转场需要满帧。
  const busy =
    !!ui.dirty ||
    liveHere() ||
    S.motion ||
    queue().length > 0 ||
    (S.page === "pair" && A.remote.stage !== "off" && A.remote.stage !== "standby");
  // 逐字输出按有活时的帧率合并，不能让失焦窗口也一直按交互帧率画水面。
  if (due(t, busy || beating(), ui.dirty === "all" || S.motion))
    try {
      beat();
      frame(t);
    } catch (e) {
      const m = String((e as Error).stack ?? e);
      if (m !== wrong) {
        wrong = m;
        console.error(m);
      }
    }
  again(loop);
}
function frame(t: number) {
  const secondChanged = Math.floor(t / 1000) !== sec;
  const dt = Math.min(0.06, (t - last) / 1000 || 0);
  last = t;
  if (link.on) {
    if (lang !== A.settings.lang) {
      checkMode();
      lang = A.settings.lang;
      document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
      rev.n++;
      rev.members++;
      /* 名字、日子都按旧语言算好存着，一起作废 */ resize();
      fixed();
      for (const e of $$("[data-h]")) delete e.dataset.h;
      delete $("#talk").dataset.at;
      leaveHome();
      ui.dirty = "all";
      redrawPage();
    }
    if (themeMode() === "auto") {
      if (systemNight() !== S.night) paintTheme(systemNight());
    } else if ((A.settings.theme === "dark") !== S.night) paintTheme(A.settings.theme === "dark");
    // 字体：没设过就是「衬线正文」（界面无衬线、对话正文衬线）
    const font = A.settings.font ?? "serif";
    if (document.documentElement.dataset.font !== font) {
      document.documentElement.dataset.font = font;
      resize();
    }
  }
  // 换了水色，或者钟点走到了下一种水
  if (paintWater()) {
    go();
    redrawPage();
  }
  if (ui.dirty === "all") {
    ui.dirty = "";
    drawAll();
    redrawPage();
    drawn = t;
    if (link.on) opening.ready();
  } else if (ui.dirty && t - drawn > 60) {
    ui.dirty = "";
    drawLive();
    drawn = t;
  } else if (secondChanged) {
    sec = Math.floor(t / 1000);
    if (S.page === "tray" && sec % 60 === 0) redrawTray();
    if (liveHere() || queue().length) drawLive();
    else if (sec % 60 === 0) drawAll();
  } // 正在做的每秒走一格，闲着时一分钟看一次「几分钟前」
  if (document.hidden) return;
  if (welcomeVisible && !S.page) return stepWelcome(dt);
  // 整页管理界面看不到水面。保留数据更新、额度和配对页自己的画面。
  if (S.page && !S.table && !S.motion) {
    if (S.page === "quota") stepQuota(dt);
    else if (S.page === "pair") stepPair(dt);
    return;
  }
  // 静态模式只响应内容、尺寸与交互变化，仍然处理消息和输入。
  if (t === drawn) invalidateScene();
  if (calm.matches && sceneAt === sceneVersion() && !S.motion) {
    if (secondChanged && liveHere()) stepTracks(0, true);
    if (!S.page && !S.talk) stepHome(0, true);
    return;
  }
  sceneAt = sceneVersion();
  stepWater(calm.matches ? 0 : dt);
  stepShoal(dt, calm.matches);
  stepTracks(dt, calm.matches);
  if (S.motion) stepMotion(dt, calm.matches);
  else {
    render(calm.matches ? 0 : dt);
    if (S.page === "quota") stepQuota(dt);
    else if (S.page === "pair") stepPair(dt);
    else if (!S.page) stepHome(dt, calm.matches);
  }
}
