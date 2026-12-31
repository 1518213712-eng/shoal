import { activity } from "../look/scene";
import { font } from "./settings";
import type { Desk, DeskTalk, DeskPush } from "../../../product/desk";
import { DemoClient, type ClientLike } from "../demo";
import { by, lang, t, tool, button, close, toast, layer } from "./base";
import { pages } from "./pages";
import { chat, type Around, type Conversation } from "./chat";
import { sidebar } from "./sidebar";
import { computer } from "./computer";
import { shortcuts } from "./shortcuts";
import { call, desk, replace, can, offline, run } from "./api";
import { continueTransfer, dropTransfer } from "./transfer";
import { clipPush, clipSync } from "./clip";
import { shelf, shelfDrop, shelfLeave, shelfPush, shelfSync } from "./shelf";
import { notifications } from "./notify";
import { unlock } from "./power";
import type { Kept } from "./kept";
import { findJob, updateJobs, reconnectJobs, job, jobPush, talkMenu } from "./job";
import { begin } from "./model";
import { changedEvent, pending } from "./pending";
import { moveDraft, request, type Outgoing } from "./send-draft";
/** 是不是同一台电脑：项目和对话的编号每台自己随机起，有一个对得上就是。 */
export function sameMac(a: Desk, b: Desk) {
  const ids = (d: Desk) => [...d.projects, ...d.talks].map(x => x.id), had = ids(a), has = ids(b);
  return had.length && has.length ? has.some(id => had.includes(id)) : a.mac.name === b.mac.name;
}
export function pocket(client: ClientLike, settings: () => void, change: (page: number) => void, last?: Kept) {
  const demo = client instanceof DemoClient, q = new URLSearchParams(demo ? location.search : "");
  let memo = new Map<string, Conversation>();
  /** 不刷新页面也能用配对码换一台电脑。没写完的留在各自那台名下。 */
  const left: { desk: Desk; memo: typeof memo }[] = [];
  shelfDrop();
  const layout = pages(change), { go } = layout;
  let active: ReturnType<typeof chat> | undefined, selected = last?.selected ?? q.get("talk") ?? (demo ? "week" : ""), previous = "", generation = 0, waiting = "", pendingJob = false, drawn = lang;
  let draft: DeskTalk | undefined, waitingThread: string | undefined;
  /** 停在总览上。opened 是眼前这一页的那份内容。 */
  let home = last?.home ?? q.get("page") === "overview", opened: Conversation | undefined, sentAt = 0, spent: Conversation | undefined;
  by("btn-progress").hidden = true;
  const deck = by("ask-bar");
  new ResizeObserver(() => by("app").style.setProperty("--cards", deck.offsetHeight + "px")).observe(deck);
  const talks = () => desk.talks.filter(s => !s.gone);
  function list() {
    activity(talks());
    font();
    sidebar(talks(), selected, home ? draft?.project ?? "" : "", { open: select, create, settings, actions, overview });
  }
  function actions(s: DeskTalk) {
    talkMenu(s, () => run(async () => {
      const id = s.id;
      await call("talk.set", { id, gone: "archived" });
      remove(id);
      toast(t("已归档"));
    }));
  }
  function remove(id: string) {
    desk.talks = desk.talks.filter(s => s.id !== id);
    memo.delete(id);
    if (selected === id)
      show(talks()[0]?.id ?? "");
    else
      list();
  }
  /** 眼前这一段在哪个项目。 */
  const here = () => talks().find(s => s.id === selected)?.project ?? draft?.project;
  /** 新开一段，留在当前项目；换项目在输入框上沿。一个项目都没有也打开：缺什么写在对话的位置。 */
  function create() {
    show("", undefined, here());
    go(0);
  }
  function overview(project: string) {
    show("", undefined, project, true);
    go(0);
  }
  /** 换个项目，挑好的和写好的都带着。 */
  function move(project: string) {
    active?.mark();
    const from = opened;
    show("", undefined, project, false, to => {
      if (!from) return;
      moveDraft(from.draft, to.draft);
      to.options = from.options;
      to.plan = from.plan;
      delete from.options;
      delete from.plan;
    });
    by("chat").querySelector("textarea")?.focus();
  }
  const blank = (): Conversation => ({ draft: { text: "", files: [] }, items: [], more: false, expanded: new Set() });
  const page = (key: string) => { let c = memo.get(key); if (!c) memo.set(key, c = blank()); return c; };
  function deliver(c: Conversation, one: Outgoing) {
    one.stage = "going";
    delete one.why;
    sentAt = Date.now();
    // 从总览发的，也到新对话那一页看着它发出去
    if (home && opened === c) show("", undefined, one.project);
    else if (opened === c) active?.leaving();
    const now = desk.talks.find(s => s.id === one.talk), queued = now?.state === "work" || now?.state === "ask";
    call("talk.send", request(one, desk, now && { ...now, ...pending(now.id) })).then(({ talk }) => {
      one.stage = "sent";
      sentAt = Date.now();
      if (queued) toast(t("已排队"));
      if (one.talk) { if (opened === c) active?.leaving(); }
      else {
        const to = page(talk), stay = opened === c && !home;
        one.talk = talk;
        to.outgoing = [...to.outgoing ?? [], one];
        c.outgoing = c.outgoing?.filter(o => o !== one);
        // 挑好的跟着这一句走了，下一段从头挑
        spent = c;
        // 还在这一页等着的才跟过去。等的时候又写的字，是接着跟它说的
        if (stay) {
          moveDraft(c.draft, to.draft);
          if (talks().some(s => s.id === talk)) select(talk);
          else { waiting = talk; open(); }
        }
        else if (opened === c) active?.leaving();
      }
      // 对话里一出现就收。电脑一直没推来的，也别一直摆着
      setTimeout(() => {
        for (const x of memo.values()) if (x.outgoing?.includes(one)) x.outgoing = x.outgoing.filter(o => o !== one);
        active?.leaving();
      }, 5000);
    }, e => {
      one.stage = "failed";
      one.why = e instanceof Error ? e.message : "";
      if (opened === c) active?.leaving();
      else toast(t("没发出"));
    });
  }
  /** 搜到的话在派出去的活里，就打开那件活，翻到那一条。 */
  function find(s: DeskTalk, sub: string, item?: string, reminder = false) {
    run(async () => {
      const task = await findJob(s, sub, () => selected === s.id);
      if (selected !== s.id) return;
      if (task) job(s, task, item);
      else if (!reminder) toast(t("没有找到对话"));
    });
  }
  /** at：停在这个项目的总览。carry 在画之前把上一页的东西搬过来。 */
  function show(id: string, item?: string, project?: string, at = false, carry?: (to: Conversation) => void) {
    active?.dispose();
    if (spent) { delete spent.options; delete spent.plan; spent = undefined; }
    if (id !== waiting) waiting = "";
    let s = talks().find(x => x.id === id);
    home = at && !s;
    if (!s) {
      const p = desk.projects.find(x => x.id === (project ?? draft?.project)) ?? desk.projects[0];
      const m = desk.members.find(x => x.id === p?.boss && x.ready) ?? desk.members.find(x => x.ready && x.lead) ?? desk.members.find(x => x.ready);
      draft = { id: "", project: p?.id ?? "", title: t("新对话"), boss: m?.name ?? "", face: m?.face ?? "", who: m?.id ?? "", model: m?.models[0]?.id, mode: m?.lead ? "split" : "solo", effort: begin(m), perm: "ask", state: "done", jobs: [], since: Date.now(), now: p?.name };
      s = draft;
    }
    selected = s.id;
    list();
    const key = s.id || "new:" + s.project;
    // 刚看过的排到最后：存起来的时候只有最近几段带内容
    const c = opened = page(key);
    memo.delete(key);
    memo.set(key, c);
    const early = memo.get("new:");
    // 建好第一个项目以后，之前写的那几句跟过来
    if (!s.id && s.project && early) { memo.delete("new:"); moveDraft(early.draft, c.draft); }
    carry?.(c);
    if (s.unread && !offline())
      run(() => call("talk.set", { id: s.id, seen: true }));
    const around: Around = { go, select, actions, deliver, move, sentAt: () => sentAt, home: () => overview(s.project),
      fresh: (carry = false) => { show("", undefined, s.project, false, to => { if (carry) moveDraft(c.draft, to.draft); }); if (carry) by("chat").querySelector("textarea")?.focus(); } };
    active = chat({ ...s, ...c.options, ...(s.id ? pending(s.id) : {}) }, c, around, item, home);
  }
  function select(id: string, item?: string, sub?: string) {
    show(id, sub ? undefined : item);
    go(0);
    const s = sub && talks().find(x => x.id === id);
    if (s) find(s, sub, item);
  }
  function controls() {
    for (const e of document.querySelectorAll(".extra"))
      e.remove();
    const b = tool("对话", "back", () => go(0));
    b.classList.add("extra");
    by("topbar").prepend(b);
    const add = (name: "快捷动作" | "对话" | "电脑面板", key: "bolt" | "back" | "power", fn: () => void) => {
      const b = tool(name, key, fn);
      b.className = "dock-btn extra";
      b.dataset.name = key;
      by("bottombar").append(b);
    };
    add("对话", "back", () => go(0));
    add("快捷动作", "bolt", shortcuts);
    if (can("power"))
      add("电脑面板", "power", computer);
  }
  function push(p: DeskPush) {
    if (p.t === "clip")
      return clipPush(p.clip);
    if (p.t === "tray" || p.t === "tray-gone")
      return shelfPush(p);
    if (!desk)
      return;
    if (p.t === "desk") {
      const { t: _, ...delta } = p;
      Object.assign(desk, delta);
      if (p.members || "quota" in p) by("pocket-layer").querySelector(".quota-page")?.dispatchEvent(new Event("quota-change"));
      // 新对话开着的时候项目建好了、AI 装好了，马上就能发
      if (active && !selected && draft && (!draft.who || !draft.project || !desk.projects.some(p => p.id === draft!.project)) && desk.projects.length && desk.members.some(m => m.ready)) show("", undefined, undefined, home);
      else { list(); active?.refresh(); }
      document.dispatchEvent(new Event(changedEvent));
    }
    if (p.t === "talk-gone")
      return remove(p.id);
    if (p.t === "talk") {
      if (p.talk.gone)
        return remove(p.talk.id);
      const i = desk.talks.findIndex(s => s.id === p.talk.id);
      if (i < 0)
        desk.talks.unshift(p.talk);
      else
        desk.talks[i] = p.talk;
      if (waiting === p.talk.id) {
        waiting = "";
        select(p.talk.id);
      }
      else
        list();
    }
    jobPush(p);
    active?.push(p);
    if (p.t === "talk") { updateJobs(p.talk); document.dispatchEvent(new Event(changedEvent)); }
  }
  client.push = push;
  function changeMac(next: Desk) {
    active?.dispose();
    active = opened = draft = spent = undefined;
    left.push({ desk, memo });
    const i = left.findIndex(x => sameMac(x.desk, next));
    memo = i < 0 ? new Map() : left.splice(i, 1)[0]!.memo;
    selected = "";
    home = false;
    const files = dropTransfer(), shelf = shelfLeave();
    if (files || shelf) toast(t("没传完"));
  }
  const checkJob = new MutationObserver(() => {
    const inJob = !!layer().querySelector("[data-job]");
    if (pendingJob && !inJob && layer().hidden)
      void active?.reload();
    pendingJob = inJob || pendingJob && !layer().hidden;
  });
  checkJob.observe(layer(), { childList: true });
  function open() {
    const version = ++generation;
    previous = client.locale = lang;
    layout.labels();
    controls();
    run(async () => {
      try {
        const data = await call("desk.open", { lang });
        if (version !== generation)
          return;
        // 换了语言：已经画出来的行里还是旧的字，得整段重画
        const spoken = drawn === lang;
        drawn = lang;
        if (!spoken && draft) draft.title = t("新对话");
        if (desk && !sameMac(desk, data)) changeMac(data);
        const same = active && !waiting && !waitingThread ? data.talks.find(s => s.id === selected && !s.gone) : undefined;
        replace(data);
        by("pocket-layer").querySelector(".quota-page")?.dispatchEvent(new Event("quota-change"));
        reconnectJobs(data.talks);
        document.dispatchEvent(new Event("desk-loaded"));
        const id = waiting || selected;
        waiting = "";
        // 断了又接上：还是眼前这一段，只把少收到的补进去，不重画
        if (active && spoken && (same || (!selected && draft && !id))) {
          list();
          if (same) active.resync(same);
          else active.refresh();
        }
        else show(id === "empty" || (!id && (draft || home)) ? "" : talks().find(x => x.id === id)?.id ?? talks()[0]?.id ?? "", undefined, undefined, home && !waitingThread);
        const opened = talks().find(x => x.id === id);
        if (opened && waitingThread) find(opened, waitingThread, undefined, true);
        waitingThread = undefined;
        if (window.shoalFar && can("power"))
          run(async () => window.shoalFar!.nets((await call("power.state", {})).nets));
        continueTransfer();
        void shelfSync();
        clipSync();
        if (demo && version===1) requestAnimationFrame(()=>{
          const page=q.get("page");
          if (page==="settings") settings();
          if (page==="computer") computer();
          if (page==="shelf") shelf();
          if (page==="notify") notifications();
          if (page==="unlock") unlock();
          if (page==="shortcuts") shortcuts();
          if (page==="menu" || page==="composer") by("chat").querySelector("textarea")?.focus();
          if (page==="menu") by("chat").querySelector<HTMLElement>(".config")?.click();
        });
      }
      catch (e) {
        // 又断了：接上还会再来一遍，眼前的内容别动
        if (version !== generation || offline())
          return;
        if (active) throw e;
        by("chat").replaceChildren(button(t("重试"), open));
        throw e;
      }
    });
  }
  if (q.get("page") === "screen")
    go(-1);
  if (q.get("page") === "sidebar")
    go(1);
  if (last) {
    for (const [id, c] of last.talks) memo.set(id, { ...c, expanded: new Set(c.expanded) });
    replace(last.desk);
    layout.labels();
    controls();
    // 新对话还没有对话编号，快照最后一项才是刚才在写的那个项目。
    const key = last.talks.at(-1)?.[0];
    show(selected, undefined, !selected && key?.startsWith("new:") ? key.slice(4) : undefined, home);
    if (last.page) go(last.page);
  }
  let answered = demo ? client.answered : undefined;
  return {
    refresh() {
      if (client.snapshot().phase !== "live") {
        if (previous) {
          previous = "";
          generation++;
        }
        return;
      }
      if (previous !== lang)
        open();
      if (demo && client.answered !== answered && desk) {
        answered = client.answered;
        const s = desk.talks.find(x => x.id === "refactor");
        if (s)
          push({ t: "talk", talk: { ...s, state: answered ? "work" : "cut", now: t(answered ? "已允许一次" : "已拒绝") } });
      }
    },
    route(id: string, thread?: string) {
      if (!desk || !previous) {
        waiting = id;
        waitingThread = thread;
        return;
      }
      const s = talks().find(x => x.id === id);
      if (s) {
        close();
        select(id);
        if (thread) find(s, thread, undefined, true);
      }
    }, go, hide: layout.hide,
    /** 走之前存一份要用的。 */
    keep(): Pick<Kept, "desk" | "selected" | "talks" | "home"> | undefined {
      if (!desk || !active) return;
      active.mark();
      return { desk, selected, home, talks: [...memo].map(([id, c]) => [id, { ...c, expanded: [...c.expanded] }]) };
    }
  };
}
