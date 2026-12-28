import { activity } from "../look/scene";
import { font } from "./settings";
import type { DeskTalk, DeskPush } from "../../../product/desk";
import { DemoClient, type ClientLike } from "../demo";
import { by, lang, t, tool, menu, button, close, toast, layer } from "./base";
import { pages } from "./pages";
import { chat, type Conversation } from "./chat";
import { sidebar } from "./sidebar";
import { computer } from "./computer";
import { shortcuts } from "./shortcuts";
import { call, desk, replace, can, offline, run } from "./api";
import { continueTransfer } from "./transfer";
import { clipPush, clipSync } from "./clip";
import { shelf, shelfDrop, shelfPush, shelfSync } from "./shelf";
import { notifications } from "./notify";
import { unlock } from "./power";
import type { Kept } from "./kept";
import { findJob, updateJobs, reconnectJobs, job, jobPush, talkMenu } from "./job";
import { effortFor } from "./model";
export function pocket(client: ClientLike, settings: () => void, change: (page: number) => void, last?: Kept) {
  const demo = client instanceof DemoClient, q = new URLSearchParams(demo ? location.search : ""), memo = new Map<string, Conversation>();
  shelfDrop();
  const layout = pages(change), { go } = layout;
  let active: ReturnType<typeof chat> | undefined, selected = last?.selected ?? q.get("talk") ?? (demo ? "week" : ""), previous = "", generation = 0, waiting = "", pendingJob = false, drawn = lang;
  let draft: DeskTalk | undefined, waitingThread: string | undefined;
  by("btn-progress").hidden = true;
  const deck = by("ask-bar");
  new ResizeObserver(() => by("app").style.setProperty("--cards", deck.offsetHeight + "px")).observe(deck);
  const talks = () => desk.talks.filter(s => !s.gone);
  function list() {
    activity(talks());
    font();
    sidebar(talks(), selected, select, create, settings, actions);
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
  function create() {
    // 一个项目都没有也打开：缺什么写在对话的位置
    if (desk.projects.length < 2)
      return select("");
    const d = menu(t("项目"), undefined, { box: () => by("sidebar").querySelector(".side-heading .tool")?.getBoundingClientRect() });
    for (const p of desk.projects)
      d.append(button(p.name, () => { close(); show("", undefined, p.id); go(0); }, "choice"));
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
  function show(id: string, item?: string, project?: string) {
    active?.dispose();
    let s = talks().find(x => x.id === id);
    if (!s) {
      const p = desk.projects.find(x => x.id === (project ?? draft?.project)) ?? desk.projects[0];
      const m = desk.members.find(x => x.id === p?.boss && x.ready) ?? desk.members.find(x => x.ready);
      draft = { id: "", project: p?.id ?? "", title: t("新对话"), boss: m?.name ?? "", face: m?.face ?? "", who: m?.id ?? "", model: m?.models[0]?.id, mode: m?.lead ? "split" : "solo", effort: effortFor(m?.models[0]), perm: "ask", state: "done", jobs: [], since: Date.now(), now: p?.name };
      s = draft;
    }
    selected = s.id;
    list();
    const key = s.id || "new:" + s.project;
    if (!memo.has(key))
      memo.set(key, { draft: { text: "", files: [] }, items: [], more: false, expanded: new Set() });
    // 刚看过的排到最后：存起来的时候只有最近几段带内容
    const c = memo.get(key)!;
    memo.delete(key);
    memo.set(key, c);
    const blank = memo.get("new:");
    // 建好第一个项目以后，之前写的那几句跟过来
    if (!s.id && s.project && blank) { memo.delete("new:"); if (!c.draft.text) c.draft.text = blank.draft.text; }
    if (s.unread && !offline())
      run(() => call("talk.set", { id: s.id, seen: true }));
    active = chat({ ...s, ...c.options }, c, go, id => {
      if (talks().some(x => x.id === id))
        select(id);
      else {
        waiting = id;
        open();
      }
    }, item, actions, () => show("", undefined, s.project));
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
      // 新对话开着的时候项目建好了、AI 装好了，马上就能发
      if (active && !selected && draft && (!draft.who || !draft.project) && desk.projects.length && desk.members.some(m => m.ready)) show("");
      else { list(); active?.refresh(); }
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
    if (p.t === "talk") updateJobs(p.talk);
  }
  client.push = push;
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
        const same = active && !waiting && !waitingThread ? data.talks.find(s => s.id === selected && !s.gone) : undefined;
        replace(data);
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
        else show(id === "empty" || (!id && draft) ? "" : talks().find(x => x.id === id)?.id ?? talks()[0]?.id ?? "");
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
    show(selected, undefined, !selected && key?.startsWith("new:") ? key.slice(4) : undefined);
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
    keep(): Pick<Kept, "desk" | "selected" | "talks"> | undefined {
      if (!desk || !active) return;
      active.mark();
      return { desk, selected, talks: [...memo].map(([id, c]) => [id, { ...c, expanded: [...c.expanded] }]) };
    }
  };
}
