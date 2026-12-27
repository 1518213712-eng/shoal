import "./chat.css";
import { wireOutline, placeOutline, drawOutline, landOn } from "../outline";
import { visibleRows } from "../water-scroll";
import { geo, zones } from "../water";
import { S, liveHere, talk, sub, project } from "../state";
import { $, patch, ic, type Piece } from "../bits";
import type { Item } from "../../../product/contract";
import { jobsBefore, type Talk } from "../data";
import { seeTracks } from "../tracks";
import { drawHome, leaveHome } from "../home";
import { releaseFiles, watchPlayers } from "../files";
import { subPieces, talkPieces } from "../thread";
import { decorateWorkerRoom } from "./workers";
import { older, partial, releaseThreads, threads } from "../live";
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
    previous = firstId = lastId = undefined;
    retained = false;
    pinned = [];
    rendered = [];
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
  const id = u ? u.sid : t.id;
  // 正文到了的那一次也算刚打开：整屏直接摆好，不一条条浮出来
  const fresh = box.dataset.at !== at || (!filled && threads.has(id));
  const l = threads.get(id), n = l?.length ?? 0, go = chatView.flash && spot(t, chatView.flash);
  const target = go && l ? go(l) : -1, returning = !!lastId && chatView.stick;
  if (fresh || chatView.stick) {
    start = Math.max(0, n - PAGE);
    end = n;
  } else if (l !== previous || n !== count) {
    // 取到的新一页插在前面。正在读历史时，末尾追加的消息不能把窗口往后推。
    if (start && l) start = Math.max(0, l.findIndex(x => x.id === firstId));
    const last = lastId && l ? l.findIndex(x => x.id === lastId) : -1;
    end = Math.min(last < 0 ? n : last + 1, start + MAX);
    if (end <= start) { end = n; start = Math.max(0, n - PAGE); }
  }
  if (target >= 0) {
    start = Math.max(0, target - 24);
    end = Math.min(n, start + PAGE);
  }
  count = n;
  previous = l;
  firstId = l?.[start]?.id;
  lastId = end < n ? l?.[end-1]?.id : undefined;
  const selection = !fresh && l && selectedRows(box, l);
  let from = start, until = end;
  if (selection) {
    const lo = Math.min(start, selection.first.index), hi = Math.max(end, selection.last.index + 1);
    if (hi - lo <= MAX_SELECTED) { from = lo; until = hi; }
  }
  shownStart = from;
  shownEnd = until;
  chatView.visibleItems = n - from;
  box.dataset.at = at;
  const pieces = u ? subPieces(t, u, chatView.visibleItems, until) : talkPieces(t, chatView.visibleItems, until);
  const body = new Set(l?.slice(from, until).map(x => x.id));
  let firstRow = pieces.findIndex(x => body.has(x.k));
  const first = pieces[firstRow]?.k ?? "";
  filled = !!l;
  const shifting = !fresh && !go && !chatView.stick && first !== top;
  const hold = shifting ? anchor(box) : undefined;
  top = first;
  bodyKeys = body;
  for (const row of pinned) row.hidden = false;
  pinned = [];
  // 超长选区只留下两个原生端点。拖选时浏览器仍能沿原来的锚点往两边延伸。
  if (selection) {
    for (const point of [selection.first, selection.last]) {
      if ((point.index >= from && point.index < until) || pinned.includes(point.row)) continue;
      const piece = rendered.find(x => x.k === point.row.dataset.k);
      if (!piece) continue;
      if (point.index < from && firstRow >= 0) pieces.splice(firstRow++, 0, piece);
      else pieces.push(piece);
      pinned.push(point.row);
    }
  }
  retained = from !== start || until !== end || !!pinned.length;
  patch(box, pieces, fresh);
  rendered = pieces;
  for (const row of pinned) row.hidden = true;
  if (shifting) for (const row of box.children) row.classList.add("kept");
  hold?.();
  if (shifting && $("#chat").scrollTop <= $("#chat").clientHeight) {
    // 一页可能只有一条，连续滚到顶后，即使没有新的滚动事件也要补足一屏。
    requestAnimationFrame(() => {
      const chat = $("#chat");
      if (box.dataset.at === at && !chatView.stick && chat.scrollTop <= chat.clientHeight) earlier(false);
    });
  }
  seeTracks(u ? undefined : t);
  if (u) decorateWorkerRoom(u);
  watchPlayers(box);
  drawOutline(box, !u && !liveHere() && S.pool && geo.W - geo.PL >= 184);
  fitOutline();
  const to = chatView.flash && l ? box.querySelector<HTMLElement>(chatView.flash) : null;
  if (go && l && !to && partial(id)) void older(id, list => go(list) >= 0);
  if (go && l && !to && !partial(id)) {
    chatView.flash = "";
    glow = [];
  }
  if (to) {
    chatView.flash = "";
    chatView.stick = false;
    to.classList.remove("kept");
    to.classList.add("flash");
    landOn(to, 0.3);
    light(to, glow);
    glow = [];
    updateJump();
    return;
  }
  if (chatView.stick) {
    toEnd();
    if (fresh || returning) settle(box.dataset.at!);
  }
  updateJump();
}
/** 正文画出来过没有，和画着的第一条。 */
let filled = false,
  top = "";
// 只保留相邻两页。前后各留一页重叠，换页时复用眼前的节点。
const PAGE = 120, MAX = PAGE * 2, MAX_SELECTED = PAGE * 4;
let bodyKeys = new Set<string>();
let retained = false, pinned: HTMLElement[] = [], rendered: Piece[] = [];
function selectedRows(box: HTMLElement, list: Item[]) {
  const sel = document.getSelection();
  if (!sel?.rangeCount || sel.isCollapsed) return;
  const range = sel.getRangeAt(0);
  function point(node: Node, offset: number, end: boolean) {
    if (node === box) node = box.childNodes[offset - Number(end)];
    if (!node || !box.contains(node)) return;
    while (node.parentElement && node.parentElement !== box) node = node.parentElement;
    const row = node as HTMLElement;
    const key = row.dataset.k;
    const index = list.findIndex(x => x.id === key);
    if (index >= 0) return { row, index };
  }
  const first = point(range.startContainer, range.startOffset, false);
  const last = point(range.endContainer, range.endOffset, true);
  if (first && last) return { range, first, last };
}
document.addEventListener("selectionchange", () => {
  if (retained && previous && !selectedRows($("#talk"), previous)) drawTalk();
});
document.addEventListener("copy", (event) => {
  if (!pinned.length || !previous || !event.clipboardData) return;
  const selected = selectedRows($("#talk"), previous), t = talk(), u = sub();
  if (!selected || !t || (!pinned.includes(selected.first.row) && !pinned.includes(selected.last.row))) return;
  const { first, last, range } = selected;
  // 端点沿用原生字符位置，中间按消息编号分批排版，保留段落和换行。
  const tmp = document.createElement("div"), lines: string[] = [];
  tmp.style.cssText = "position:fixed;left:-200vw;top:0;pointer-events:none";
  document.body.append(tmp);
  try {
    const head = range.cloneRange(), tail = range.cloneRange();
    if (first.row !== last.row) head.setEnd(first.row, first.row.childNodes.length);
    tmp.append(head.cloneContents());
    lines.push(tmp.innerText);
    if (first.row !== last.row) {
      for (let i = first.index + 1; i < last.index; i += PAGE) {
        const limit = previous.length - i, stop = Math.min(last.index, i + PAGE);
        const rows = u ? subPieces(t, u, limit, stop) : talkPieces(t, limit, stop);
        const ids = new Set(previous.slice(i, stop).map(x => x.id));
        tmp.innerHTML = rows.filter(x => ids.has(x.k)).map(x => x.h).join("");
        if (tmp.innerText) lines.push(tmp.innerText);
      }
      tail.setStart(last.row, 0);
      tmp.replaceChildren(tail.cloneContents());
      lines.push(tmp.innerText);
    }
    event.clipboardData.setData("text/plain", lines.join("\n"));
    event.preventDefault();
  } finally { tmp.remove(); }
});
let start = 0, end = 0, count = 0;
// 反向滚动时从实际显示的边界接页，避免又接到选区已保留的那页。
let shownStart = 0, shownEnd = 0;
let firstId: string | undefined, lastId: string | undefined, previous: Item[] | undefined;
export function earlier(retry = true) {
  const id = sub()?.sid ?? talk()?.id;
  if (!id || chatView.flash) return;
  chatView.stick = false;
  if (shownStart) {
    start = Math.max(0, shownStart - PAGE);
    end = Math.min(end, start + MAX);
    drawTalk();
  } else if (partial(id)) void older(id, () => true, retry);
}
function later() {
  end = Math.min(count, shownEnd + PAGE);
  start = Math.max(start, end - MAX);
  drawTalk();
}
/** 要跳去的那一条排在第几，没取到是 -1。标记和派活按正文生成节点时的条件定位。 */
function spot(t: Talk, flash: string): (l: Item[]) => number {
  const [, kind, raw] = flash.match(/^\[data-(k|m|job)="(.*)"\]$/) ?? [],
    mark = kind === "m" ? t.marks[Number(raw)] : undefined;
  if (mark) return l => l.findIndex(x => Math.abs(x.at - mark.ms) < 1500 &&
    (mark.kind === "say" ? x.t === "me" && !x.wait : mark.kind === "ask" ? x.t === "picked" && x.ask.slice(0,80) === mark.text : x.t === "cut"));
  if (kind === "job") {
    const sub = t.subs.find(x => x.id === raw);
    const jobs = t.subs.filter(x => x.sid === sub?.sid);
    return l => {
      let n = partial(sub?.sid ?? "") ? jobsBefore(jobs,l) : 0;
      return l.findIndex(x => x.t === "say" && x.by && jobs[n++]?.id === raw);
    };
  }
  return (l) => l.findIndex((x) => CSS.escape(x.id) === raw);
}
/** 记住眼前最上面那一条的位置，重画以后放回原处。 */
function anchor(box: HTMLElement) {
  const chat = $("#chat"),
    seen = visibleRows(box, chat.getBoundingClientRect()).filter(e => bodyKeys.has(e.dataset.k!)),
    was = seen.map((e) => e.getBoundingClientRect().top);
  return () => {
    const i = seen.findIndex((e) => e.isConnected);
    if (i < 0) return;
    const d = seen[i]!.getBoundingClientRect().top - was[i]!;
    if (Math.abs(d) > 0.5) chat.scrollTop += d;
  };
}
// 屏外的消息先按估的高度排，滚到底以后才量出真的，浏览器还会自己挪一下位置。
// 这几帧里的滚动不是用户滚的，不能因此不再跟随末尾；滚轮往上会另外关掉跟随。
let settling = 0, lastTop = 0;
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
  return !lastId && c.scrollHeight - c.scrollTop - c.clientHeight < 60;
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
  if (lastId && chatView.stick && S.talk && !chatView.flash) return drawTalk();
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
    const chat = $("#chat");
    if (!settling) chatView.stick = atEnd();
    if (S.talk && !chatView.stick && !chatView.flash) {
      if (chat.scrollTop <= chat.clientHeight && chat.scrollTop < lastTop) earlier(false);
      else if (lastId && chat.scrollTop > lastTop && chat.scrollHeight - chat.scrollTop <= 2 * chat.clientHeight) later();
    }
    lastTop = chat.scrollTop;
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
