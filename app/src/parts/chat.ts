import "./chat.css";
import { wireOutline, placeOutline, drawOutline, landOn } from "../outline";
import { geo, zones } from "../water";
import { S, liveHere, talk, sub, project } from "../state";
import { $, patch, ic } from "../bits";
import { seeTracks } from "../tracks";
import { drawHome, leaveHome } from "../home";
import { releaseFiles, watchPlayers } from "../files";
import { subPieces, talkPieces } from "../thread";
import { decorateWorkerRoom } from "./workers";
import { releaseThreads, threads } from "../live";
import { clearLight, light } from "../rank";
import { editor } from "./composer";
import { asking } from "../act";
import { t as tr } from "../../../product/i18n";
import { put } from "./chrome";
import { draftFiles } from "./draft";

// ---------- 中间：对话 ----------
export const chatView = { stick: true, flash: "", visibleItems: 120 };
wireOutline(() => {
  chatView.stick = false;
});
export function fitOutline() {
  // 成员栏占不下的窗口，以及工作中需要水道的时段，不占用池子。
  const y = Math.max(geo.TOP, ...zones.filter((z) => z.key !== "idle").map((z) => z.rect.y1)) + 18;
  const width = !S.page && S.talk && S.pool && !S.sub && !liveHere() ? geo.W - geo.PL : 0;
  placeOutline(y, width, geo.H - y - 108);
}
export function drawTalk() {
  const box = $("#talk"),
    t = talk(),
    u = sub(),
    p = project();
  document.body.dataset.view = u ? "sub" : t ? "talk" : "home";
  const at = t && `${t.id}/${u?.sid ?? ""}`;
  if (at !== box.dataset.at) {
    clearLight();
    releaseThreads(t?.id);
    releaseFiles(box, draftFiles());
  }
  if (!t) {
    seeTracks();
    drawOutline(box, false);
    $("#jumpLatest").hidden = true;
    if ($("#talk .rename")) return;
    delete box.dataset.at;
    drawHome(box, p);
    watchPlayers(box);
    return;
  }
  leaveHome();
  const fresh = box.dataset.at !== at;
  if (fresh) chatView.visibleItems = 120;
  if (chatView.flash) chatView.visibleItems = Infinity;
  box.dataset.at = at;
  patch(box, u ? subPieces(t, u, chatView.visibleItems) : talkPieces(t, chatView.visibleItems), fresh);
  seeTracks(u ? undefined : t);
  if (u) decorateWorkerRoom(u);
  watchPlayers(box);
  drawOutline(box, !u && !liveHere() && S.pool && geo.W - geo.PL >= 184);
  fitOutline();
  const ready = threads.has(u ? u.sid : t.id),
    to = chatView.flash && ready ? box.querySelector<HTMLElement>(chatView.flash) : null;
  if (to) {
    chatView.flash = "";
    chatView.stick = false;
    to.classList.remove("kept");
    to.classList.add("flash");
    landOn(to, 0.3);
    light(to, glow);
    glow = [];
    return;
  }
  if (chatView.stick) {
    toEnd();
    if (fresh) settle(box.dataset.at!);
  }
  updateJump();
}
// 屏外的消息先按估的高度排，滚到底以后才量出真的，浏览器还会自己挪一下位置。
// 这几帧里的滚动不是用户滚的，不能因此不再跟随末尾；滚轮往上会另外关掉跟随。
let settling = 0;
const toEnd = () => {
  $("#chat").scrollTop = $("#chat").scrollHeight;
};
function settle(at: string) {
  const run = ++settling;
  const step = (left: number) =>
    requestAnimationFrame(() => {
      if (run !== settling) return;
      if (!left || !chatView.stick || $("#talk").dataset.at !== at) {
        settling = 0;
        return;
      }
      toEnd();
      step(left - 1);
    });
  step(8);
}
const atEnd = () => {
  const c = $("#chat");
  return c.scrollHeight - c.scrollTop - c.clientHeight < 60;
};
$("#chat").addEventListener(
  "wheel",
  (e) => {
    chatView.stick = e.deltaY < 0 ? false : atEnd();
  },
  { passive: true },
);
$("#chat").addEventListener(
  "touchmove",
  () => {
    chatView.stick = atEnd();
  },
  { passive: true },
);
export function updateJump() {
  const b = $("#jumpLatest");
  b.hidden = !S.talk || chatView.stick || atEnd() || editor.expandedDraft || !!asking();
  if (!b.hidden) {
    const label = tr("回到最新");
    put(b, ic("down") + label);
    b.title = label;
    b.setAttribute("aria-label", label);
  }
}
$("#chat").addEventListener(
  "scroll",
  () => {
    if (!settling) chatView.stick = atEnd();
    updateJump();
  },
  { passive: true },
);

// ---------- ⌘K 指挥台 ----------
/** 从搜索跳过来的：到了那一句，把搜的字标亮。 */
export function markSearch(words: string[]) {
  glow = words;
}
let glow: string[] = [];
