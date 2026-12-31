import { returned as hasReturned } from "../flow/metrics";
import { appendPlain } from "../flow/append";
import "./chat.css";
import { checkSources } from "../references";
import { wireOutline, placeOutline, drawOutline, landOn } from "../outline";
import { visibleRows } from "../water-scroll";
import { geo, zones, colorOf } from "../water";
import { S, liveHere, talk, sub, project } from "../state";
import { $, patch, ic, type Piece } from "../bits";
import type { Item } from "../../../product/contract";
import { tick, whoName, jobsBefore, type Talk } from "../data";
import { seeTracks } from "../tracks";
import { drawHome, leaveHome } from "../home";
import { releaseFiles, watchPlayers } from "../files";
import { subPieces, talkPieces } from "../thread";
import { decorateWorkerRoom } from "./workers";
import { A, call, older, partial, releaseThreads, threads } from "../live";
import { clearLight, light } from "../rank";
import { editor } from "./composer";

import { t as tr } from "../../../product/i18n";
import { put } from "./chrome";
import { draftFiles } from "./draft";

// ---------- 中间：对话 ----------
export const chatView = { stick: true, flash: "", visibleItems: 120 };
wireOutline(id => {
  chatView.stick = false;
  if (id) jumpTo(id);
});
export function fitOutline() {
  // 成员栏占不下的窗口，以及工作中需要水道的时段，不占用池子。
  const y = Math.max(geo.TOP, ...zones.filter((z) => z.key !== "idle").map((z) => z.rect.y1)) + 18;
  const width = !S.page && S.talk && S.pool && !S.sub && !liveHere() ? geo.W - geo.PL : 0;
  placeOutline(y, width, geo.H - y - 108);
}
const positions = new Map<string,{id:string;offset:number;first?:string;last?:string}>();
let unread = false, latestKey = "", boundary = "", newTarget = "", returned = "";
let seen: number | undefined, completed = new Set<string>();
let readTimer = 0;
function readBoundary() {
  if (!boundary || readTimer) return;
  const line = document.querySelector<HTMLElement>("#talk .unread-line");
  if (!line) return;
  const y = line.getBoundingClientRect().top;
  if (y > $("#raft").getBoundingClientRect().top - 40 || y < $("#chat").getBoundingClientRect().top) return;
  readTimer = window.setTimeout(() => {
    readTimer = 0;
    if (!line.isConnected || !document.hasFocus()) return;
    const top = line.getBoundingClientRect().top;
    if (top > $("#raft").getBoundingClientRect().top - 40 || top < $("#chat").getBoundingClientRect().top) return;
    line.classList.add("read");
    boundary = "";
  }, 2400);
}
export function drawTalk() {
  const box = $("#talk"),
    t = talk(),
    u = sub(),
    p = project();
  const view=u ? "sub" : t ? "talk" : "home";
  const at = t && `${t.id}/${u?.sid ?? ""}`;
  if (at !== box.dataset.at) {
    if (box.dataset.at) {
      // 进另一段时入口已经为新段打开跟随。回总览时仍保留旧值，跟随中的对话无需量位置。
      const key = box.dataset.at;
      positions.delete(key);
      if ((t || !chatView.stick) && !atEnd()) {
        const bounds = $("#chat").getBoundingClientRect();
        const row = visibleRows(box, bounds).find(e => bodyKeys.has(e.dataset.k!));
        if (row) positions.set(key, { id: row.dataset.k!, offset: row.getBoundingClientRect().top - bounds.top, first: firstId, last: lastId });
      }
    }
    if (positions.size > 100) positions.delete(positions.keys().next().value!);
    disarm();
    closeFind(false);
    seen = !u ? t?.raw?.seen : undefined;
    unread=false; latestKey=boundary=newTarget=returned="";
    completed.clear();
    if (readTimer) { clearTimeout(readTimer); readTimer = 0; }
    settling=0;
    clearLight();
    releaseThreads(t?.id);
    releaseFiles(box, draftFiles());
  }
  if (document.body.dataset.view !== view) document.body.dataset.view = view;
  if (!t) {
    messageSize?.disconnect();
    measured.clear();
    previous = firstId = lastId = undefined;
    retained = false;
    pinned = [];
    rendered = [];
    seeTracks();
    clearFlows();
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
    // 回复密集时首屏先挂 30 条。向上接页、查找和选区仍用完整窗口。
    const dense = n>PAGE && l && l.slice(-PAGE/2).filter(x=>x.t==="end").length>=12;
    start = Math.max(0, n - (dense ? PAGE/4 : PAGE));
    end = n;
  } else if (l !== previous || n !== count) {
    // 取到的新一页插在前面。正在读历史时，末尾追加的消息不能把窗口往后推。
    if (start && l) start = Math.max(0, l.findIndex(x => x.id === firstId));
    const last = lastId && l ? l.findIndex(x => x.id === lastId) : -1;
    end = Math.min(last < 0 ? n : last + 1, start + MAX);
    if (end <= start) { end = n; start = Math.max(0, n - PAGE); }
  }
  const pos=fresh && !go && l && at ? positions.get(at) : undefined;
  if(pos && l) {
    const i=l.findIndex(x=>x.id===pos.id);
    if (i < 0 && partial(id) && at) {
      void older(id, items => items.some(x => x.id === pos.id)).then(() => {
        if (box.dataset.at !== at || !chatView.stick || !threads.get(id)?.some(x => x.id === pos.id)) return;
        filled = false;
        drawTalk();
      });
    }
    if(i>=0) {
      start=Math.max(0,l.findIndex(x=>x.id===pos.first));
      end=Math.max(i+1,pos.last ? l.findIndex(x=>x.id===pos.last)+1 : n);
      if(end-start>MAX) { start=Math.max(0,i-24); end=Math.min(n,start+PAGE); }
      chatView.stick=false;
    }
  }
  if (fresh && l && seen !== undefined && !go) {
    const firstNew = l.findIndex(i => i.at > seen! && (i.t === "say" || i.t === "team" || i.t === "cut" || i.t === "picked" || i.t === "memo" || i.t === "steps" && i.list.some(s => s.ok !== undefined)));
    if (firstNew >= 0) {
      boundary = newTarget = l[firstNew]!.id;
      unread = true;
      if (!pos) {
        start = Math.max(0, firstNew - 8);
        end = Math.min(n, start + PAGE);
        chatView.stick = false;
      }
    }
  }
  const tail=l?.at(-1);
  const key=tail ? tail.id + (tail.t==="say" ? tail.text.length : tail.t==="steps" ? tail.list.length : "") : "";
  if (!fresh && !chatView.stick && latestKey && latestKey!==key) {
    unread=true;
    if (!newTarget && tail) newTarget = tail.id;
  }
  if (!u && t.subs) for (const worker of t.subs) {
    if (completed.has(worker.id) || !hasReturned(worker.job)) continue;
    completed.add(worker.id);
    if (!fresh && !chatView.stick) {
      returned = worker.id;
      unread = true;
      newTarget = l?.find(i => i.t === "team" && i.jobs.includes(worker.id))?.id ?? newTarget;
    }
  }
  latestKey=key;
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
  if (box.dataset.at!==at) box.dataset.at = at;
  const pieces = u ? subPieces(t, u, chatView.visibleItems, until) : talkPieces(t, chatView.visibleItems, until);
  if (boundary) {
    const index = pieces.findIndex(x => x.k === boundary);
    if (index >= 0) pieces.splice(index,0,{k:"seen-"+boundary,h:`<p class="unread-line">${tr("上次看到这里")}</p>`});
  }
  const body = new Set(l?.slice(from, until).map(x => x.id));
  let firstRow = pieces.findIndex(x => body.has(x.k));
  const first = pieces[firstRow]?.k ?? "";
  filled = !!l;
  const shifting = !fresh && !go && !chatView.stick && first !== top;
  const folding = !fresh && !chatView.stick && pieces.some((piece,i) =>
    piece.h.includes("team-summary") && rendered[i]?.h !== piece.h);
  const hold = shifting || folding ? anchor(box) : undefined;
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
  const writing = !fresh && !shifting && tail?.t==="say" && tail.live && pieces.length===rendered.length &&
    pieces.every((x,i)=>x.k===rendered[i]?.k && (x.k===tail.id || x.k==="now" || x.h===rendered[i]!.h));
  const plain = writing && !selection && pieces.every((p,i)=>p.k===tail.id || rendered[i].h===p.h) && pieces.find(p=>p.k===tail.id);
  if (!plain || !appendPlain(box,plain)) patch(box, pieces, fresh);
  if (writing && !go && !boundary && !pinned.length && !selection) {
    rendered=pieces;
    if (chatView.stick) toEnd();
    updateJump();
    return;
  }
  if (p?.id && pieces.some(piece => piece.h.includes("data-source="))) checkSources(box,p.id,call);
  if (box.ownerDocument) watchMessages(box);
  rendered = pieces;
  for (const row of pinned) row.hidden = true;
  if (shifting) for (const row of box.children) row.classList.add("kept");
  hold?.();
  if (pos && !chatView.stick) {
    const row = box.querySelector<HTMLElement>(`[data-k="${CSS.escape(pos.id)}"]`);
    if(row) {
      const c=$("#chat");
      const token = ++restoring;
      function restorePosition(frames: number) {
        if (token !== restoring || !row?.isConnected || !pos || chatView.stick) return;
        const delta = row.getBoundingClientRect().top - c.getBoundingClientRect().top - pos.offset;
        if (Math.abs(delta) > .5) c.scrollTop += delta;
        if (frames) requestAnimationFrame(() => restorePosition(frames - 1));
      }
      restorePosition(8);
    }
  }
  if (t.boss && box.style.getPropertyValue("--speaker")!==colorOf(t.boss)) {
    box.style.setProperty("--speaker", colorOf(t.boss));
    box.setAttribute("aria-label", tr("对话正文"));
  }
  if (boundary) {
    const line = box.querySelector<HTMLElement>(".unread-line");
    if (fresh && !pos && line) landOn(line,.14);
    requestAnimationFrame(readBoundary);
  }
  if (shifting && $("#chat").scrollTop <= $("#chat").clientHeight) {
    // 一页可能只有一条，连续滚到顶后，即使没有新的滚动事件也要补足一屏。
    requestAnimationFrame(() => {
      const chat = $("#chat");
      if (box.dataset.at === at && !chatView.stick && chat.scrollTop <= chat.clientHeight) earlier(false);
    });
  }
  seeTracks(u ? undefined : t,jumpTo);
  if (l) flows(box,t,l,from,until); // 可视化：只处理已经加载的记录。
  if (u) {
    decorateWorkerRoom(u);
    if (u.job) {
      const time = box.querySelector("time[data-room-clock]");
      const value = tick(Date.now()-u.job.from);
      if (time && time.textContent !== value) time.textContent = value;
    }
  }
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
    if (glow.length) {
      for (const button of to.querySelectorAll<HTMLButtonElement>('[data-lines][aria-expanded="false"]')) {
        if (glow.some(word => button.closest(".code-wrap")?.querySelector("code")?.textContent?.toLowerCase().includes(word))) {
          button.setAttribute("aria-expanded","true");
          button.textContent = tr("收起");
        }
      }
    }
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
const PAGE = 120, MAX = 240, MAX_SELECTED = 480;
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
  updateCopy();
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
let settling = 0, lastTop = 0, restoring = 0;
for (const type of ["wheel","pointerdown","touchmove","keydown"]) {
  document.defaultView?.addEventListener(type, () => { restoring++; }, {capture:true, passive:true});
}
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
  return !lastId && c.scrollHeight - c.scrollTop - c.clientHeight < 48;
};
$("#chat").addEventListener(
  "wheel",
  (e) => {
    settling=0;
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
  b.hidden = !S.talk || chatView.stick || atEnd() || editor.expandedDraft;
  if (!b.hidden) {
    const ask = talk()?.raw && A.asks.find(a => a.talk === S.talk);
    const worker = returned && talk()?.subs.find(u => u.id === returned);
    const tail = previous?.at(-1);
    const label = ask ? ask.kind === "choice" ? tr("等你回答") : tr("等你确认")
      : unread && worker && hasReturned(worker.job) ? tr("{name} 交回了",{name:whoName(worker.who)})
      : unread && tail?.t === "say" && tail.live ? tr("还在输出") : unread ? tr("有新内容") : tr("回到最新");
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
    if (boundary) readBoundary();
    if (chatView.stick) { unread=false; newTarget=returned=""; }
    if (S.talk && !chatView.stick && !chatView.flash) {
      if (chat.scrollTop <= chat.clientHeight && chat.scrollTop < lastTop) earlier(false);
      else if (lastId && chat.scrollTop > lastTop && chat.scrollHeight - chat.scrollTop <= 2 * chat.clientHeight) later();
    }
    lastTop = chat.scrollTop;
    updateJump();
  },
  { passive: true },
);

document.addEventListener("click", e => {
  const block = (e.target as Element).closest<HTMLElement>("[data-lines]")?.closest<HTMLElement>(".code-wrap");
  if (block) {
    chatView.stick = false;
    const y = block.getBoundingClientRect().top;
    queueMicrotask(() => { $("#chat").scrollTop += block.getBoundingClientRect().top - y; });
    return;
  }
  if (!(e.target as Element).closest("#jumpLatest")) return;
  const ask = document.querySelector<HTMLElement>("#ask:not([hidden]) button:not([disabled])");
  if (ask && A.asks.some(a => a.talk === S.talk)) {
    e.stopImmediatePropagation();
    ask.focus();
    return;
  }
  if (!unread || !newTarget) return;
  e.stopImmediatePropagation();
  chatView.flash = `[data-k="${CSS.escape(newTarget)}"]`;
  newTarget = returned = "";
  unread = false;
  drawTalk();
},true);
// ---------- ⌘K 指挥台 ----------
/** 从搜索跳过来的：到了那一句，把搜的字标亮。 */
export function markSearch(words: string[]) {
  glow = words;
}
let glow: string[] = [];
function jumpTo(id: string) {
  restoring++;
  chatView.flash = `[data-k="${CSS.escape(id)}"]`;
  chatView.stick = false;
  drawTalk();
}
let searchLoad: AbortController | undefined;
let finder: HTMLElement | undefined, restore: HTMLElement | null;
function closeFind(focus = true) {
  if (!finder) return;
  searchLoad?.abort();
  searchLoad = undefined;
  finder.remove();
  finder = undefined;
  clearLight();
  if (focus && restore?.isConnected) restore.focus({preventScroll:true});
  restore = null;
}
function openFind(id: string) {
  if (finder) return finder.querySelector("input")!.select();
  restore = document.activeElement as HTMLElement;
  const bar = finder = document.createElement("div");
  bar.className = "chat-find";
  bar.setAttribute("role","search");
  bar.innerHTML = `<input type="search" placeholder="${tr("在对话里查找")}" aria-label="${tr("在对话里查找")}"><output></output><button aria-label="${tr("上一项")}">↑</button><button aria-label="${tr("下一项")}">↓</button><button aria-label="${tr("关闭")}">×</button>`;
  const input = bar.querySelector("input")!, buttons = bar.querySelectorAll("button");
  let index = 0, hits: Item[] = [];
  function find(step = 0) {
    const word = input.value.trim().toLowerCase();
    if (!step) {
      hits = word ? (threads.get(id) ?? []).filter(i => (i.t === "say" || (i.t === "me" && !i.wait)) && i.text.toLowerCase().includes(word)) : [];
      index = 0;
    } else index = (index + hits.length + step) % (hits.length || 1);
    bar.querySelector("output")!.value = (hits.length ? index+1 : 0) + " / " + hits.length;
    buttons[0]!.disabled = buttons[1]!.disabled = !hits.length;
    clearLight();
    const hit = hits[index];
    if (hit) {
      if (hit.t === "me" || hit.t === "say" && hit.by && S.sub) S.open.add(hit.id);
      markSearch([word]);
      jumpTo(hit.id);
    }
  }
  function query() {
    find();
    if (!input.value.trim()) {
      searchLoad?.abort();
      searchLoad = undefined;
    } else if (!searchLoad && partial(id)) {
      const load = searchLoad = new AbortController();
      void older(id, () => false, false, load.signal).then(() => {
        if (searchLoad !== load) return;
        searchLoad = undefined;
        if (finder === bar) find();
      });
    }
  }
  input.oninput = e => { if (!(e as InputEvent).isComposing) query(); };
  input.addEventListener("compositionend", query);
  input.onkeydown = e => {
    if (!e.isComposing && e.key === "Enter") { e.preventDefault(); find(e.shiftKey ? -1 : 1); }
  };
  buttons[0]!.onclick = () => find(-1);
  buttons[1]!.onclick = () => find(1);
  buttons[2]!.onclick = () => closeFind();
  find();
  $("#work").append(bar);
  input.focus({preventScroll:true});
}
document.addEventListener("keydown", e => {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || !S.talk || S.page ||
      document.querySelector("dialog[open],#pop:not([hidden])") || !previous) return;
  if (finder && e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); closeFind(); return; }
  const el = e.target as HTMLElement;
  if (el.closest("textarea,input,[contenteditable=true],select,[role=textbox]")) return;
  const mod = (e.metaKey || e.ctrlKey) && !e.altKey, plain = !mod && !e.altKey && !e.ctrlKey && !e.metaKey;
  const id = sub()?.sid ?? S.talk;
  if (mod && !e.shiftKey && e.key.toLowerCase() === "f") {
    e.preventDefault(); openFind(id); return;
  }
  if (document.getSelection()?.isCollapsed === false || el.closest("button,a,summary,#ask,#side,#raft") || e.shiftKey && e.key !== " ") return;
  const chat = $("#chat"), up = e.key === "ArrowUp", down = e.key === "ArrowDown";
  if (mod && (up || down)) {
    e.preventDefault();
    if (down) { chatView.stick = true; drawTalk(); }
    else {
      const first = () => threads.get(id)?.find(i => i.t !== "end" && !(i.t === "me" && i.wait));
      const go = () => { if ((sub()?.sid ?? S.talk) === id && first()) jumpTo(first()!.id); };
      if (partial(id)) void older(id, () => false).then(go); else go();
    }
  } else if (plain && e.key === " ") {
    e.preventDefault();
    chat.scrollTop += (e.shiftKey ? -1 : 1) * Math.max(80,chat.clientHeight - $("#raft").offsetHeight - 64);
  } else if (!S.sub && ((plain && ["j","k"].includes(e.key)) || (e.altKey && !e.ctrlKey && !e.metaKey && (up || down)))) {
    e.preventDefault();
    const forward = down || e.key === "j";
    const top = chat.getBoundingClientRect().top + chat.clientHeight * .3;
    const prompts = previous.filter(i => i.t === "me" && !i.wait);
    const anchor = [...chat.querySelectorAll<HTMLElement>("#talk > .me")].findLast(row => row.getBoundingClientRect().top <= top + 3);
    const index = anchor ? prompts.findIndex(i => i.id === anchor.dataset.k) : -1;
    const next = prompts[index + (forward ? 1 : -1)];
    if (next) jumpTo(next.id);
    else if (!forward && partial(id)) earlier();
  }
});

$("#chat").addEventListener("focusin", e => {
  if ((e.target as HTMLElement).matches(":focus-visible") && !atEnd()) chatView.stick = false;
});
let messageSize: ResizeObserver | undefined;
const measured = new Set<HTMLElement>();
function watchMessages(box: HTMLElement) {
  for (const el of measured) if (!el.isConnected) {
    messageSize?.unobserve(el);
    measured.delete(el);
  }
  for (const text of box.querySelectorAll<HTMLElement>(".short-message")) {
    if (measured.has(text)) continue;
    messageSize ??= new ResizeObserver(entries => {
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const button = el.nextElementSibling;
        if (button instanceof HTMLButtonElement) button.hidden = el.scrollHeight <= el.clientHeight + 1;
      }
    });
    measured.add(text);
    messageSize.observe(text);
  }
}
function jobHover(e: Event) {
  const row = (e.target as Element).closest<HTMLElement>("#talk .jrow[data-job], #side [data-job]");
  if (!row || row.contains((e as MouseEvent).relatedTarget as Node | null)) return;
  const job = e.type.endsWith("out") ? "" : row.dataset.job;
  window.dispatchEvent(new CustomEvent("shoal:job-hover", { detail: { job } }));
}
for (const type of ["pointerover","pointerout","focusin","focusout"]) document.addEventListener(type, jobHover);
document.defaultView?.addEventListener("shoal:job-hover", e => {
  const job = (e as CustomEvent<{job:string}>).detail?.job;
  for (const row of document.querySelectorAll<HTMLElement>("#talk .jrow, #side [data-job]"))
    row.classList.toggle("is-linked", !!job && row.dataset.job === job);
  for (const track of document.querySelectorAll<HTMLElement>("#talk .fl-person .trk[data-group]"))
    track.parentElement!.classList.toggle("is-linked", !!job && JSON.parse(track.dataset.group!).includes(job));
});

// 第一次只说明影响，第二次才交给原有的任务停止入口。
let armed: HTMLButtonElement | undefined;
function disarm() {
  if (!armed) return;
  armed.textContent = tr("停止这项任务");
  armed.classList.remove("armed");
  armed = undefined;
}
document.addEventListener("click", event => {
  const button = (event.target as Element).closest<HTMLButtonElement>('#only [data-act="halt"]');
  if (!button || button === armed) return disarm();
  event.stopImmediatePropagation();
  disarm();
  armed = button;
  button.classList.add("armed");
  button.textContent = tr("已做的改动会保留，再点停止这项任务");
  button.focus({preventScroll:true});
  button.addEventListener("blur",disarm,{once:true});
},true);
document.addEventListener("keydown", e => {
  if (armed && e.key === "Escape") { e.stopImmediatePropagation(); e.preventDefault(); disarm(); }
},true);

let selectionCopy: HTMLButtonElement | undefined;
function updateCopy() {
  const quote = $("#quoteDraft");
  selectionCopy?.remove();
  selectionCopy = undefined;
  const text = document.getSelection()?.toString();
  if (!text?.trim() || !document.defaultView) return;
  requestAnimationFrame(() => {
    if (quote.hidden || selectionCopy || document.getSelection()?.toString() !== text) return;
    const button = selectionCopy = document.createElement("button");
    button.type = "button";
    button.id = "copySelection";
    button.textContent = tr("复制");
    button.setAttribute("aria-label",tr("复制"));
    quote.after(button);
    const r = quote.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, innerWidth - r.width - button.offsetWidth - 12));
    quote.style.left = left + "px";
    button.style.left = left + r.width + 4 + "px";
    button.style.top = r.top + "px";
    button.onpointerdown = e => e.preventDefault();
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        button.innerHTML = ic("check");
        window.setTimeout(() => { button.textContent = tr("复制"); },1200);
      } catch { button.textContent = tr("无法复制"); }
    };
  });
}

// 可视化：对话节点复用后只观察新增项。
import { flows, clearFlows } from "../flow";
