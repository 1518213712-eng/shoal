import type { DeskCalls, DeskItem, DeskTalk, DeskPush } from "../../../product/desk";
import { by, button, menu, close, option, holdMenu, toast, el, face, group, icon, row, small, t, tool } from "./base";
import { composer } from "./composer";
import { restoreUnsent, type Draft } from "./send-draft";
import { jobs, watchJobs, file, changes } from "./job";
import { steps, type Steps } from "./steps";
import { call, can, offline, present, run, problem } from "./api";
import { activeSteps, blocks, clean, countOf, faceOf, moment, nameOf, pausedAt, shown, since, stand, tally, whyText } from "./facts";
import { broken, piece } from "./pieces";
import { seeker } from "./seek";
import { reply, type Reply } from "./prose";
import { diff } from "./file";
import { historyWindow } from "./history";
import { clock, kin } from "../look/marks";
import { fadeFish, ripple } from "../look/scene";
import { colorOf } from "../fish";
import { gather } from "../look/motion";
export interface Conversation {
  draft: Draft;
  items: DeskItem[];
  more: boolean;
  anchor?: {
    id: string;
    offset: number;
  };
  expanded: Set<string>;
  options?: Partial<DeskTalk>;
  /** 上次问到的改过的文件和全部的活：没接上时先照着画，页面长短才和离开前一样。 */
  files?: DeskCalls["desk.files"][1];
  jobs?: DeskTalk["jobs"];
}
/** 把取来的一页合进手里的。同一条只留一份，位置照取来的那页。 */
export function merge(items: DeskItem[], page: DeskItem[], before = false) {
  const got = new Set(page.map(i => i.id)), overlap = before ? items.length : items.findIndex(i => i.id === page[0]?.id);
  const rest = items.slice(0, Math.max(0, overlap)).filter(i => !got.has(i.id));
  return before ? [...page, ...rest] : [...rest, ...page];
}
/** 收一条推送，就地改。回 false 是中间缺了字，要重新取。 */
export function patch(items: DeskItem[], p: DeskPush) {
  if (p.t !== "item" && p.t !== "item-gone" && p.t !== "add" && p.t !== "step") return true;
  const id = p.t === "item" ? p.item.id : p.id, index = items.findIndex(i => i.id === id), item = items[index];
  if (p.t === "item") {
    // 正在写的那条留着原来的对象，页面上才认得出是同一条
    if (p.item.t === "say" && item?.t === "say" && p.item.by === item.by) {
      const { text, live, at, cut } = p.item;
      Object.assign(item, { text, live, at, cut });
    }
    else if (item) items[index] = p.item;
    // 更早的那页还没翻到，等翻到时自然是新的
    else if (!p.old) items.push(p.item);
  }
  else if (p.t === "item-gone") {
    if (item) items.splice(index, 1);
  }
  else if (p.t === "add" && item?.t === "say" && !item.cut) {
    if (item.text.length < p.from) return false;
    item.text += p.text.slice(item.text.length - p.from);
    if (p.cut) item.cut = true;
  }
  else if (p.t === "step" && item?.t === "steps") {
    const j = item.list.findIndex(x => x.id === p.step.id);
    if (j < 0) item.list.push(p.step);
    else item.list[j] = p.step;
    if (p.cut) item.cut = true;
  }
  return true;
}
export function chat(s: DeskTalk, c: Conversation, go: (page: number) => void, select: (id: string) => void, target: string|undefined, actions:(s:DeskTalk)=>void, fresh:()=>void) {
  const root = by("chat"), scroll = el("section", "messages"), latest = tool("到最新", "down", bottom), title = el("h1", "", s.title), note = small(s.now ?? ""), preview = el("canvas");
  scroll.dataset.scroll = "";
  scroll.setAttribute("aria-label", t("对话"));
  latest.classList.add("latest");
  latest.hidden = true;
  preview.width = 168;
  preview.height = 108;
  function thumbnail() {
    const source = document.querySelector<HTMLCanvasElement | HTMLVideoElement>("#surface canvas[data-wall],#hold-canvas:not([hidden]),#relay-canvas:not([hidden]),#surface video:not([hidden])");
    if (source && (source instanceof HTMLVideoElement ? source.readyState >= 2 : source.width))
      preview.getContext("2d")?.drawImage(source, 0, 0, 168, 108);
  }
  document.addEventListener("preview", thumbnail);
  thumbnail();
  function subhead() {
    // 名字可能很长，只让它一个人收缩，后面的身份和计时一直看得见
    const from = since(s);
    note.replaceChildren(...(s.boss ? [el("span", "boss-name", s.boss), el("span", "", "\u2009· " + t("总控"))] : []));
    if (from !== undefined) note.append(el("span", "", "\u2009· "), clock(from));
    if (s.jobs.length) {
      const blocks = kin(s.jobs);
      blocks.setAttribute("role", "img");
      blocks.setAttribute("aria-label", tally(countOf(s)));
      note.append(blocks);
    }
  }
  subhead();
  const side = tool("左边栏","side",()=>go(1));
  side.classList.add("pane");
  latest.classList.add("pane");
  const subject = button(s.title,()=>{ if (s.id) actions(s); },"subject grow pane",title,note);
  // 窄屏只给标题一行，按钮仍保留完整的可访问名称。
  function fitTitle() {
    const width=title.clientWidth;
    if (!width) return;
    const style=getComputedStyle(title);
    const measure=document.createElement("canvas").getContext("2d")!;
    measure.font=style.fontWeight+" "+style.fontSize+" "+style.fontFamily;
    const text=Array.from(s.title);
    let a=0,b=text.length;
    if(measure.measureText(s.title).width<=width) a=b;
    while(a<b) {
      const mid=Math.ceil((a+b)/2);
      if(measure.measureText(text.slice(0,mid).join("")+"…").width<=width-1) a=mid;
      else b=mid-1;
    }
    title.textContent=a===text.length?s.title:text.slice(0,a).join("")+"…";
  }
  const titleSize=new ResizeObserver(fitTitle);
  titleSize.observe(title);
  const head = el("header","chat-head",side,subject,button(t("电脑屏幕"),()=>go(-1),"preview pane",preview,el("i","online")));
  head.dataset.scroll = "";
  head.addEventListener("click",e=>{
    const mark=by("ask-bar").querySelector<HTMLElement>(".ask-card[data-front=true]");
    if (!mark || by("ask-bar").hidden || !e.detail) return;
    const r=head.getBoundingClientRect();
    if(Math.abs(e.clientX-r.left-53)>12) return;
    e.stopImmediatePropagation();
    document.dispatchEvent(new Event("show-ask"));
  },true);
  const dock = composer(s, c.draft, id => id === s.id ? bottom() : select(id), fresh);
  root.replaceChildren(head, scroll, latest, dock.box);
  const older = button(t("读取更早的内容"), () => load(true), "fold"), tail = el("div");
  older.hidden = true;
  scroll.append(older);
  let disposed = false, loading = false, seq = 0, stick = true;
  const seek = seeker(target, root, () => window.setTimeout(() => load(true))), look = present(s.project);
  const list = historyWindow(scroll, () => shown(c.items, pausedAt(s, c.items)), render, () => { if (c.more && !loading && scroll.scrollHeight > scroll.clientHeight)
    load(true); });
  scroll.append(tail);
  function bottom() { stick = true; scroll.scrollTop = scroll.scrollHeight; list.draw(); scroll.scrollTop = scroll.scrollHeight; }
  fadeFish(false);
  scroll.onscroll = () => { fadeFish(scroll.scrollTop>4); settleStick(); };
  // 滚出去的那条连同它的排版一起放掉
  const replies = new WeakMap<HTMLElement, Reply & { stamp(): void }>();
  const flows = new WeakMap<HTMLElement, Steps>();
  const active = () => activeSteps(c.items, s.state === "work" ? since(s) : undefined);
  let busy: string | undefined;
  const settleStick = () => { stick = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 28; latest.hidden = stick; };
  /** 就地更新一组步骤，不在页面上就回 false。 */
  function flow(id?: string) {
    const item = c.items.find(i => i.id === id), node = item && list.node(item.id), now = node && flows.get(node);
    if (item?.t !== "steps" || !now) return false;
    const top = scroll.getBoundingClientRect().top, was = node.getBoundingClientRect();
    now.update(item.list, id === active());
    const grew = node.getBoundingClientRect().height - was.height;
    // 收成一行时有半截在视口上面，就连着往回滚；整个在上面的由 list.draw 补
    if (grew < 0 && was.top < top && was.bottom >= top) scroll.scrollTop += grew;
    return true;
  }
  /** 换了一组在做，或者做完了：只动前后这两组。 */
  function settle() {
    const next = active();
    if (next === busy) return;
    flow(busy);
    flow(next);
    busy = next;
    list.draw();
  }
  function render(i: DeskItem) {
    const n = el("article");
    switch (i.t) {
      case "me": {
        const bubble = el("p","mine",i.text);
        if (i.mid) n.append(el("small","sub mid",t("执行中插入")));
        if (i.text) n.append(bubble);
        if (c.draft.sending && i.text === c.draft.text.trim()) {
          requestAnimationFrame(()=>{
            const field = dock.box.querySelector("textarea")!;
            if (bubble.isConnected && field.clientWidth) gather(field,bubble,colorOf(s.face),()=>ripple(bubble,colorOf(s.face)),i.text);
          });
        }
        for (const path of i.files ?? [])
          n.append(file(s, path));
        if (i.wait)
          n.append(row(small(t("已排队")), button(t("撤回"), () => run(async () => {
            const original = await call("talk.unsay", { talk: s.id, item: i.id });
            restoreUnsent(c.draft, original);
            document.dispatchEvent(new Event("draft"));
          }))));
        break;
      }
      case "say": {
        const said = reply(i.text, i.live, files?.files.map(f=>f.path) ?? [], (path, edit) => diff(s.id,path,edit), () => {
          if (disposed) return;
          list.draw();
          if (stick) bottom();
        }, look), answer = said.node;
        const name = i.by ? nameOf(i.by) : s.boss, when = el("span", "when");
        // 正在写的写这一回合过了多久，写完就换成发出的时间
        const stamp = () => { const from = i.live ? since(s) : undefined; when.replaceChildren(from === undefined ? el("time", "", moment(i.at)) : clock(from)); };
        stamp();
        replies.set(n, Object.assign(said, { stamp }));
        const copy = () => run(async()=>{ close(); await navigator.clipboard.writeText(i.text); toast(t("已复制")); });
        const author = row(face(i.by ? faceOf(i.by) : s.face),el("span","from",name),when,tool("复制","copy",copy));
        author.className="author";
        n.append(answer,author);
        holdMenu(answer,()=>{
          const d=menu(name);
          d.append(option("复制","copy",copy),option("选字","edit",()=>{
            close();
            const range=document.createRange(); range.selectNodeContents(answer);
            const sel=getSelection();sel?.removeAllRanges();sel?.addRange(range);
          }),option("引用到输入框","quote",()=>{
            close();
            delete c.draft.retry;
            c.draft.text += (c.draft.text?"\n":"")+i.text.split("\n").map(l=>"> "+l).join("\n")+"\n";
            dock.restore();dock.box.querySelector("textarea")?.focus();
          }));
        });
        break;
      }
      case "steps": {
        const now = steps(i.id, i.list, i.id === active(), c.expanded, asked => { list.draw(); if (asked) settleStick(); else if (stick) bottom(); });
        flows.set(n, now);
        n.append(now.node);
        break;
      }
      case "team": {
        const open = i.id + ":all", all = c.expanded.has(open);
        n.append(jobs(s, s.jobs, i.jobs, all, () => { c.expanded.add(open); list.refresh(i.id); }));
        break;
      }
      default: {
        const node = piece(i, c.items, s.state !== "done" && s.state !== "cut");
        if (node) n.append(node);
      }
    }
    if (i.cut)
      n.append(small(t("已截短，请到电脑上查看全文")));
    return n;
  }
  if (offline() && c.jobs) { s.jobs = c.jobs; s.more = 0; }
  let files = c.files, refreshTimer = 0, inventory = 0;
  async function details() {
    const version = ++inventory;
    const edited = can("files") ? await call("desk.files", { talk: s.id }).catch(() => undefined) : undefined;
    if (disposed || version !== inventory) return;
    if (edited?.files) {
      files = c.files = edited;
      const list = edited.files.map(f=>f.path);
      for (const n of scroll.querySelectorAll<HTMLElement>("[data-item]")) replies.get(n)?.files(list);
    }
    footer();
    if (stick) bottom();
  }
  function scheduleDetails() {
    inventory++;
    clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(details, 450);
  }
  function footer() {
    tail.replaceChildren();
    const ids = new Set(c.items.flatMap(i => i.t === "team" ? i.jobs : [])), extra = s.jobs.filter(x => !ids.has(x.id));
    if (extra.length)
      tail.append(jobs(s, extra, extra.map(x => x.id)));
    const paths = files ? files.files.map(f => {
      const b = file(s, f.path, true);
      const stats = [f.gone ? t("已删除") : "", f.add != null ? "+" + f.add : "", f.del != null ? "−" + f.del : ""].filter(Boolean);
      if (stats.length) b.lastChild!.before(small(stats.join(" ")));
      return b;
    }) : can("files") ? changes(s, c.items) : [];
    if (paths.length)
      tail.append(group("改过的文件"), ...paths);
    if (files?.more) tail.append(small(t("仅显示最近改过的 500 个文件")));
    if (s.state === "cut" || s.state === "hold") {
      const hold = s.state === "hold", until = s.wait?.until, last = pausedAt(s, c.items), why = whyText(s.why ?? last?.why);
      const actions = row(button(t(hold ? "现在接着做" : "接着做"), () => run(() => call("talk.resume", { talk: s.id })), "primary"));
      if (hold)
        actions.append(button(t("不等了"), () => run(() => call("talk.stop", { talk: s.id, waitOnly: true }))));
      const text = clean(last?.text) || (why ? "" : clean(s.now ?? s.end));
      const box = hold
        ? el("div", "", row(icon("clock"), el("b", "", t("等待额度恢复"))), el("p", "", until ? t("预计 {at} 恢复，届时自动接着做", { at: moment(until) }) : t("恢复时间未知，每半小时重试一次")))
        : broken(why || t("断点"), last?.at, text === why ? "" : text);
      box.classList.add("breakpoint");
      box.dataset.stand = hold ? "held" : "lost";
      box.append(actions);
      tail.append(box);
    }
    const gaps = blocks(s);
    for (const { title, hint } of gaps)
      tail.append(el("div", "empty lack", el("h2", "heading", title), ...(hint ? [el("p", "", hint)] : [])));
    if (!gaps.length && !c.items.length && !tail.childElementCount) {
      tail.append(el("div","empty",el("h2","heading",t("下一步想做什么？"))));
    }
  }
  // 缺口接上前，旧列表仍供阅读。新页从到达起就和屏幕上的列表一样接收推送。
  let catchingUp: DeskItem[] | undefined;
  /** again 是断线接回来：内容没变就一个像素都不动。 */
  async function load(before = false, reset = false, again = false) {
    if (disposed || !s.id || before && loading || offline())
      return;
    const version = ++seq;
    catchingUp = undefined;
    loading = true;
    older.disabled = true;
    try {
      if (!before) void details();
      let page = await call("desk.thread", { id: s.id, before: before ? c.items[0]?.id : undefined });
      if (disposed || version !== seq || offline()) return;
      if (again && c.items.length) {
        const known = new Set(c.items.map(i => i.id));
        // 只用刚取到的页判断是否接上，推送挪到末尾的旧编号不能用作分界。
        let incoming = page;
        while (incoming.more && incoming.items.length && !incoming.items.some(item => known.has(item.id))) {
          catchingUp = page.items;
          const cursor = incoming.items[0].id;
          incoming = await call("desk.thread", { id: s.id, before: cursor });
          if (disposed || version !== seq || offline()) return;
          if (incoming.items[0]?.id === cursor) break;
          page = { items: merge(page.items, incoming.items, true), more: incoming.more };
        }
        catchingUp = undefined;
      }
      const anchor = before || !stick ? list.anchor() ?? c.anchor : c.anchor;
      c.anchor = undefined;
      if (again && !page.more) reset = true;
      const overlap = reset ? -1 : c.items.findIndex(x => x.id === page.items[0]?.id);
      const was = c.items;
      c.items = reset ? page.items : merge(c.items, page.items, before);
      if (before || overlap <= 0)
        c.more = page.more;
      older.hidden = !c.more;
      if (again && JSON.stringify(was) === JSON.stringify(c.items)) {
        c.items = was;
        return;
      }
      list.refresh();
      busy = active();
      footer();
      if (seek.on)
        seek.next(c.items, c.more, id => {
          stick = false;
          list.restore({ id, offset: 14 });
          latest.hidden = false;
          return list.node(id);
        });
      else if (anchor)
        list.restore(anchor);
      else if (again)
        bottom();
      else if (!before) {
        if (c.items.length < 10 && (scroll.scrollHeight - scroll.clientHeight < 180 || c.items[0]?.t==="me" && c.items.some(i=>i.t==="team"))) {
          scroll.scrollTop = 0;
          stick = scroll.scrollHeight <= scroll.clientHeight + 20;
          latest.hidden = true;
        }
        else
          bottom();
      }
    }
    catch (e) {
      if (!disposed && version === seq && !offline()) {
        seek.stop();
        problem(e);
        if (!c.items.length)
          tail.replaceChildren(el("div", "empty", small(t("对话暂时打不开")), button(t("重试"), () => load())));
      }
    }
    finally {
      if (version === seq) {
        catchingUp = undefined;
        loading = false;
        older.disabled = false;
      }
    }
  }
  function push(p: DeskPush) {
    if (p.t === "talk" && p.talk.id === s.id) {
      scheduleDetails();
      for (const j of p.talk.jobs)
        if (stand(j)==="back" && s.jobs.some(old=>old.id===j.id && old.state==="work")) ripple(scroll,colorOf(j.face));
      const { perm } = s, had = s.jobs;
      // 可有可无的几样这次没带，就是没有了，不能留着上一次的
      for (const k of ["from", "why", "wait", "now", "count", "more", "end"] as const) delete s[k];
      Object.assign(s, p.talk, { perm });
      settle();
      // 推来的只有四件，别的先照旧留着，免得卡片缩一下又长回来
      s.jobs = [...had.map(j => p.talk.jobs.find(x => x.id === j.id) ?? j), ...p.talk.jobs.filter(j => !had.some(x => x.id === j.id))];
      s.more = Math.max(0, p.talk.jobs.length + (p.talk.more ?? 0) - s.jobs.length) || undefined;
      fitTitle();
      subject.setAttribute("aria-label",s.title);
      subhead();
      dock.update();
      for (const i of c.items)
        if (i.t === "team")
          list.refresh(i.id);
      footer();
      if (stick)
        bottom();
      return;
    }
    if (!("thread" in p) || p.thread !== s.id)
      return;
    if (p.t === "step" || p.t === "item" && ["team", "steps"].includes(p.item.t)) scheduleDetails();
    if (p.t === "thread-reset")
      return void load(false, true);
    const id = p.t === "item" ? p.item.id : p.id, index = c.items.findIndex(i => i.id === id), item = c.items[index], cut = item?.cut;
    // 新消息先留在缺口另一侧。再断线时，它不能被当成已接上的旧消息。
    if (catchingUp && (p.t === "item" && !p.old || catchingUp.some(i => i.id === id))) {
      if (!patch(catchingUp, p)) void load(false, false, true);
      return;
    }
    if (!patch(c.items, p))
      return void load();
    // 正在写的那条就地接着排，整条换掉的话选中的字和滚到的地方就丢了
    if ((p.t === "item" || p.t === "add") && item?.t === "say" && c.items[index] === item && item.cut === cut) {
      const node = list.node(item.id), now = node && replies.get(node);
      if (now) { now.update(item.text, item.live); now.stamp(); return; }
    }
    settle();
    // 步骤一步一步来：只动变了的那一行，别的行、点开的输出和滚到的地方都不碰
    if (item?.t === "steps" && c.items[index]?.cut === cut && flow(id)) {
      list.draw();
      if (stick) bottom();
      return;
    }
    list.refresh(id);
    footer();
    if (stick)
      bottom();
  }
  const size = new ResizeObserver(() => { root.style.setProperty("--dock", dock.box.offsetHeight + "px"); by("app").style.setProperty("--compose", dock.box.offsetHeight + "px"); if (stick)
    bottom(); });
  size.observe(dock.box);
  const pulse=()=>{
    if (document.hidden) return;
    const scope=by("pocket-layer").hidden ? document : by("pocket-layer");
    for(const n of scope.querySelectorAll("time,.jobs")) n.dispatchEvent(new Event("beat"));
  };
  const timer = window.setInterval(pulse,1000);
  window.addEventListener("resize",pulse);
  if (!s.id || c.items.length) {
    list.draw();
    footer();
    if (c.anchor) {
      stick = false;
      list.restore(c.anchor);
    }
    // 还没接上，不会马上有新内容来定位置
    else if (offline())
      bottom();
  }
  const stopJobs = s.id && watchJobs(s.id, (all, pushed) => {
    s.jobs = c.jobs = all;
    // 推送已经在 push 里重画过。
    if (pushed) return;
    s.more = 0;
    subhead();
    for (const i of c.items) if (i.t === "team") list.refresh(i.id);
    footer();
    if (stick) bottom();
  });
  if (s.id)
    void load();
  // 页面被系统回收时不会走 dispose，新对话也要随草稿记住选好的收件人。
  function rememberRecipient() {
    c.options = s.id ? { perm: s.perm } : { model: s.model, effort: s.effort, perm: s.perm, boss: s.boss, face: s.face, who: s.who, mode: s.mode };
  }
  document.addEventListener("draft", dock.restore);
  return { push, reload: () => load(), /** 断了又接上。 */ resync(talk: DeskTalk) {
      push({ t: "talk", talk });
      void load(false, false, true);
    }, /** 记下眼下读到哪。 */ mark() { rememberRecipient(); c.anchor = stick ? undefined : list.anchor(); }, /** 电脑上的项目、AI 有变化。 */ refresh() { dock.update(); subhead(); footer(); }, dispose() {
      disposed = true;
      if (stopJobs) stopJobs();
      seek.stop();
      clearInterval(timer); window.removeEventListener("resize",pulse);
      clearTimeout(refreshTimer);
      titleSize.disconnect();
      size.disconnect();
      list.dispose();
      document.removeEventListener("draft", dock.restore);
      document.removeEventListener("preview", thumbnail);
      c.anchor = stick ? undefined : list.anchor();
      rememberRecipient();
    } };
}
