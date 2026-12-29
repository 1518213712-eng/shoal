import type { DeskCalls, DeskItem, DeskJob, DeskTalk, DeskPush } from "../../../product/desk";
import { dye } from "../fish";
import { button, close, el, face, icon, menu, option, panel, row, small, t, toast } from "./base";
import { call, run, can, fetching, present, offline } from "./api";
import { diff } from "./file";
import { reply, type Reply } from "./prose";
import { clock, tick, timeline } from "../look/marks";
import { activeSteps, countJobs, faceOf, jobNow, jobText, modelOf, moment, nameOf, pathName, shown, stand, stoppable, tally } from "./facts";
import { piece } from "./pieces";
import { seeker } from "./seek";
import { steps, type Steps } from "./steps";
export function file(s: DeskTalk, path: string, edit = false, back?: () => void) {
  const name = pathName(path);
  return button(name, () => diff(s.id, path, edit, back), "choice file", icon("file"), el("span", "grow", name), icon("right"));
}
export function changes(s: DeskTalk, items: DeskItem[], back?: () => void) {
  const paths = new Set(items.flatMap(i => i.t === "steps" ? i.list.filter(x => x.verb === "edit").map(x => x.what) : []));
  return [...paths].map(p => file(s, p, true, back));
}
/** 正开着的过程页：它自己的正文，和这件活做到哪儿了，都从推送里接着更新。 */
export function jobPush(p: DeskPush) {
  const node = document.querySelector<HTMLElement>("[data-job]");
  if (node && "thread" in p && node.dataset.job === p.thread)
    node.dispatchEvent(new CustomEvent("job-update", { detail: p }));
}
/** 正在改派的那几件。过程页会跟着推送重画、也能关了再开，记在外面才拦得住第二次。 */
const moving = new Set<string>();
/** 只有真在等额度、电脑也认得这个调用时才有。 */
export function moveButton(s: DeskTalk, task: DeskJob) {
  if (stand(task) !== "held" || !can("desk")) return;
  const b = button(t("不等了，改派给其他成员"), () => run(async () => {
    if (moving.has(task.id)) return;
    moving.add(task.id);
    b.disabled = true;
    try { await call("talk.move", { talk: s.id, job: task.id }); }
    finally { moving.delete(task.id); b.disabled = false; }
  }));
  b.disabled = moving.has(task.id);
  return b;
}
/** target 是搜到的那一条：往前翻到它，亮一下。from 是从哪一页点进来的，返回时回那儿。 */
export function job(s: DeskTalk, task: DeskJob, target?: string, from?: () => void) {
  const d = panel(t("过程"), from), id = task.thread;
  d.dataset.job = id ?? "";
  d.dataset.talk = s.id;
  const head = row(), now = small("");
  d.append(head, el("h2", "heading", task.title), now);
  function top() {
    const kind = stand(task), model = modelOf(task.who, task.model);
    head.replaceChildren(face(task.face, kind === "work"), task.name, ...(model ? [small(model)] : []), mark(task));
    if (kind === "work" || kind === "ask" || kind === "held")
      head.append(button(t("停止「{title}」", { title: task.title }), () => run(() => call("job.stop", { talk: s.id, job: task.id })), "action", t("停止")));
    const move = moveButton(s, task);
    if (move) head.append(move);
    now.textContent = id && kind !== "ask" ? "" : jobNow(task);
    now.hidden = !now.textContent;
  }
  top();
  const content = el("div", "flow"), older = button(t("读取更早的内容"), () => load(items[0]?.id)), items: DeskItem[] = [];
  const back = () => job(s, task, undefined, from), replies = new Map<string, Reply>(), flows = new Map<string, Steps>(), opened = new Set<string>(), look = present(s.project);
  let files: string[] = [], timer = 0, version = 0;
  /** 改过的不用问就能点，名单和对话页是同一份。 */
  const names = () => { if (can("files")) void call("desk.files", { talk: s.id }).then(got => { files = got.files.map(f => f.path); replies.forEach(r => r.files(files)); }).catch(() => undefined); };
  older.hidden = true;
  d.append(older, content);
  let pinned = false;
  const follow = () => { if (pinned) d.scrollTop = d.scrollHeight; };
  const measure = () => { pinned = d.scrollTop + d.clientHeight >= d.scrollHeight - 18; };
  const seek = seeker(target, d, () => load(items[0]?.id));
  function said(item: Extract<DeskItem, { t: "say" }>) {
    const now = replies.get(item.id);
    if (now) now.update(item.text, item.live);
    else replies.set(item.id, reply(item.text, item.live, files, (path, edit) => diff(s.id, path, edit, back), follow, look));
    return replies.get(item.id)!.node;
  }
  const active = () => ["work", "ask", "held"].includes(stand(task)!) ? activeSteps(items, task.from ?? 0) : undefined;
  let busy: string | undefined;
  function flow(item: Extract<DeskItem, { t: "steps" }>) {
    const now = flows.get(item.id), live = item.id === active();
    if (!now) flows.set(item.id, steps(item.id, item.list, live, opened, asked => { if (!asked) follow(); measure(); }));
    else {
      const top = d.getBoundingClientRect().top, was = now.node.getBoundingClientRect();
      now.update(item.list, live);
      const grew = now.node.getBoundingClientRect().height - was.height;
      // 收成一行时矮下去的那截在视口上面，就连着往回滚，正看着的字不动
      if (grew < 0 && was.height && was.top < top) d.scrollTop += grew;
    }
    return flows.get(item.id)!.node;
  }
  /** 换了一组在做，或者做完了：只动前后这两组。 */
  function settle() {
    const next = active();
    for (const item of items) if (item.t === "steps" && (item.id === busy || item.id === next) && flows.has(item.id)) flow(item);
    busy = next;
  }
  function paint(stay = false) {
    settle();
    const nodes: Node[] = [];
    let turn = "";
    for (const item of shown(items)) {
      // 这条线里总控写的每一句是派给它的一件活，其余都是它自己说的、做的
      const brief = item.t === "say" && !!item.by, who = brief ? item.by! : task.who;
      if (item.t !== "note" && (brief || turn !== who)) nodes.push(row(face(brief ? faceOf(who) : task.face), el("b", "", brief ? nameOf(who) : task.name), ...(brief ? [small(t("任务要求"))] : []), el("time", "", moment(item.at))));
      if (item.t !== "note") turn = brief ? "" : who;
      const box = item.t === "steps" ? flow(item) : item.t === "say" ? said(item) : item.t === "me" ? el("p", "mine", item.text) : item.t === "team" ? undefined : piece(item, items, stand(task) === "work", true);
      if (!box) continue;
      if (brief) (box as HTMLElement).classList.add("brief");
      (box as HTMLElement).dataset.item = item.id;
      nodes.push(box);
      if (item.cut)
        nodes.push(small(t("已截短，请到电脑上查看全文")));
    }
    if (can("files"))
      nodes.push(...changes(s, items, back));
    // 还在的不摘下来重挂，选中的字才留得住
    const keep = new Set(nodes);
    for (const n of [...content.childNodes]) if (!keep.has(n)) n.remove();
    nodes.forEach((n, i) => { if (content.childNodes[i] !== n) content.insertBefore(n, content.childNodes[i] ?? null); });
    if (!stay) follow();
    measure();
  }
  // 高度变了由 flow 补，浏览器自己再补一次就过头了
  d.style.setProperty("overflow-anchor", "none");
  d.addEventListener("scroll", measure, { passive: true });
  watchPanel(s.id, d, list => {
    const next = list.find(j => j.id === task.id);
    if (next && next !== task) { task = next; top(); settle(); follow(); }
  });
  d.addEventListener("job-update", e => {
    const p = (e as CustomEvent<DeskPush>).detail;
    if (!("thread" in p)) return;
    if (p.t === "thread-reset")
      return reload();
    const id = p.t === "item" ? p.item.id : p.id, index = items.findIndex(x => x.id === id), item = items[index];
    if (p.t === "item") {
      if (item)
        items[index] = p.item;
      else
        items.push(p.item);
    }
    else if (p.t === "item-gone" && item)
      items.splice(index, 1);
    else if (p.t === "step" && item?.t === "steps") {
      const cut = item.cut;
      const i = item.list.findIndex(x => x.id === p.step.id);
      if (i < 0)
        item.list.push(p.step);
      else
        item.list[i] = p.step;
      // 改了文件的，底下的名单要跟着变，走整页那条路；其余只动这一行
      if (p.step.verb !== "edit" && (cut || !p.cut) && flows.has(id)) {
        flow(item);
        follow();
        return measure();
      }
    }
    else if (p.t === "add" && item?.t === "say" && !item.cut) {
      // 中间漏了一截就从头要，不接在错的地方
      if (item.text.length < p.from) return reload();
      item.text += p.text.slice(item.text.length - p.from);
    }
    if ("cut" in p && p.cut && item)
      item.cut = true;
    if (p.t === "step" || p.t === "item" && p.item.t === "steps") {
      clearTimeout(timer);
      timer = window.setTimeout(() => { if (d.isConnected) names(); }, 450);
    }
    paint();
  });
  function reload() {
    items.length = 0;
    replies.clear();
    flows.clear();
    load();
  }
  function load(before?: string) {
    const work = async () => {
      const mine = ++version;
      older.disabled = true;
      try {
        const page = await call("desk.thread", { id: id!, before });
        if (!d.isConnected || mine !== version)
          return;
        older.hidden = !page.more;
        const known = new Set(page.items.map(i => i.id)), rest = items.filter(i => !known.has(i.id));
        items.splice(0, items.length, ...page.items, ...rest);
        const prev = d.scrollHeight;
        paint(true);
        if (before)
          d.scrollTop += d.scrollHeight - prev;
        seek.next(items, page.more, item => {
          const node = content.querySelector<HTMLElement>("[data-item=" + JSON.stringify(item) + "]");
          // 只滚这一块：整页也能被 scrollIntoView 顶上去
          if (node) d.scrollTop += node.getBoundingClientRect().top - d.getBoundingClientRect().top - d.clientHeight / 3;
          measure();
          return node;
        });
      }
      catch (e) { seek.stop(); throw e; }
      finally {
        older.disabled = false;
      }
    };
    // 头一页还没来：不留一片空白
    if (!items.length) content.replaceChildren(fetching(work));
    else run(work);
  }
  if (!id) return;
  names();
  load();
}


type Draw = (rows: DeskJob[], pushed: boolean) => void;
interface Inventory {
  rows?: DeskJob[];
  dirty: boolean;
  next: number;
  generation: number;
  pending?: Promise<DeskJob[] | undefined>;
  updates?: Map<string, DeskJob>;
  latest?: DeskTalk;
  views: Set<Draw>;
}
const inventories = new Map<string, Inventory>();
function inventory(id: string) {
  let entry = inventories.get(id);
  if (!entry) {
    entry = { dirty: true, next: 0, generation: 0, views: new Set() };
    inventories.set(id, entry);
  }
  return entry;
}
function mergeJobs(rows: DeskJob[], updates: Map<string, DeskJob>) {
  const merged = new Map(rows.map(j => [j.id,j]));
  for (const [id,j] of updates) {
    const trail = j.trail ?? merged.get(id)?.trail;
    merged.set(id, trail ? {...j, trail} : j);
  }
  return [...merged.values()];
}
function missing(rows: DeskJob[], s: DeskTalk) {
  if (rows.length !== s.jobs.length + (s.more ?? 0)) return true;
  // 最近四件以外只能靠各状态总数判断；旧电脑没有总数。
  const counts = countJobs(rows);
  return s.count ? (Object.keys(counts) as (keyof typeof counts)[]).some(k => counts[k] !== s.count![k])
    : !!s.more && rows.some(j => !s.jobs.some(x => x.id === j.id) && j.state === "work");
}
function refreshJobs(id: string, entry: Inventory) {
  if (entry.views.size && entry.dirty && !entry.pending && !document.hidden && !offline())
    void allJobs(id, () => entry.views.size > 0).catch(() => undefined);
}
export function updateJobs(s: DeskTalk) {
  const entry = inventories.get(s.id);
  if (!entry) return;
  entry.latest = s;
  const updates = new Map(s.jobs.map(j => [j.id,j]));
  for (const [id,j] of updates) entry.updates?.set(id,j);
  if (entry.rows) {
    entry.rows = mergeJobs(entry.rows, updates);
    entry.dirty ||= missing(entry.rows, s);
    for (const draw of entry.views) draw(entry.rows, true);
  }
  refreshJobs(s.id, entry);
}
export function reconnectJobs(talks: DeskTalk[]) {
  for (const [id,entry] of inventories) {
    entry.generation++;
    entry.dirty = true;
    entry.latest = undefined;
    const s = talks.find(t => t.id === id);
    if (s) updateJobs(s);
    else if (!entry.views.size) inventories.delete(id);
  }
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) for (const [id,entry] of inventories) refreshJobs(id,entry);
});
export function watchJobs(id: string, draw: Draw) {
  for (const [key, old] of inventories)
    if (!old.views.size && !old.pending && old.next <= Date.now()) inventories.delete(key);
  const entry = inventory(id);
  entry.views.add(draw);
  if (entry.rows) draw(entry.rows, false);
  refreshJobs(id,entry);
  return () => {
    entry.views.delete(draw);
    // 离开后可能漏掉窗口外的变动，保留上次取数时间，防止来回切换连发。
    if (!entry.views.size) {
      entry.dirty = true;
      if (entry.next <= Date.now() && !entry.pending) inventories.delete(id);
    }
  };
}
function watchPanel(id: string, view: HTMLElement, draw: Draw) {
  const stop = watchJobs(id, draw);
  const observer = new MutationObserver(() => {
    if (!view.isConnected) { stop(); observer.disconnect(); }
  });
  observer.observe(view.parentNode!, {childList:true});
}
export async function allJobs(id:string, alive:()=>boolean) {
  const entry = inventory(id);
  if (!entry.dirty || document.hidden || !alive()) return entry.rows;
  if (entry.pending) return entry.pending;
  let generation = entry.generation;
  let retry = false;
  async function fetchPages() {
    const wait = entry.next - Date.now();
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    generation = entry.generation;
    const jobs = new Map<string, DeskJob>();
    let before: string | undefined;
    entry.updates = new Map();
    do {
      if (document.hidden || offline() || generation !== entry.generation || (!alive() && !entry.views.size)) return;
      if (!before) entry.next = Date.now() + 10_000;
      const page = await call("desk.jobs", { talk:id, ...(before ? {before} : {}) });
      if (!page?.jobs || generation !== entry.generation) return;
      const size = jobs.size;
      for (const j of page.jobs) jobs.set(j.id,j);
      if (!page.more) break;
      if (size === jobs.size) return;
      before = page.jobs.at(-1)?.id;
    } while (before);
    // 翻页期间先到的推送不能被旧页盖回去。
    entry.rows = mergeJobs([...jobs.values()], entry.updates);
    entry.dirty = !!entry.latest && entry.updates.size > 0 && missing(entry.rows, entry.latest);
    retry = entry.dirty && !!entry.latest?.count;
    for (const draw of entry.views) draw(entry.rows, false);
    return entry.rows;
  }
  entry.pending = fetchPages().finally(() => {
    entry.pending = undefined;
    entry.updates = undefined;
    if (entry.generation !== generation || retry)
      refreshJobs(id,entry);
  });
  return entry.pending;
}
export async function findJob(s: DeskTalk, sub: string, alive: () => boolean) {
  const matches = (j: DeskJob) => j.id === sub;
  const known = s.jobs.find(matches) ?? inventories.get(s.id)?.rows?.find(matches);
  if (known) return known;
  // 提醒有时比页面回到前台更早到。
  if (document.hidden) await new Promise<void>(resolve => {
    const visible = () => {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", visible);
      resolve();
    };
    document.addEventListener("visibilitychange", visible);
  });
  if (alive()) return (await allJobs(s.id, alive))?.find(matches);
}
export function talkMenu(s:DeskTalk, archive:()=>void) {
  const d = menu(s.title);
  const back = () => talkMenu(s,archive);
  /** 点进一件再退回来，还停在刚才那一行。 */
  function all(top = 0) {
    const view = panel(t("全部的活"),back);
    let drawn = false;
    view.addEventListener("scroll", () => { if (view.isConnected) top = view.scrollTop; }, { passive: true });
    watchPanel(s.id, view, tasks => {
      const at = top;
      view.replaceChildren(tasks.length ? jobs({...s, jobs:tasks, more:0, count:countJobs(tasks)},tasks,undefined,true,undefined,()=>all(top)) : small(t("暂无任务")));
      drawn = true;
      view.scrollTop = at;
    });
    if (!drawn) view.append(fetching(async () => {
      if (!await allJobs(s.id, () => view.isConnected) && view.isConnected) throw Error(t("稍后再试"));
    }));
  }
  d.append(option("全部的活","bars",() => all()));
  function changed(kept?: DeskCalls["desk.files"][1], top = 0) {
    const view = panel(t("改过的文件"),back);
    function draw({files,more}: DeskCalls["desk.files"][1]) {
      if (!files.length) view.append(small(t("没有改过的文件")));
      for (const f of files) {
        const b = file(s,f.path,true,() => changed({files,more},top));
        b.addEventListener("click",()=>{ top=view.scrollTop; },true);
        b.lastChild!.before(small([f.gone?t("已删除"):"", f.add!=null?"+"+f.add:"",f.del!=null?"−"+f.del:""].filter(Boolean).join(" ")));
        view.append(b);
      }
      if (more) view.append(small(t("仅显示最近改过的 500 个文件")));
      view.scrollTop = top;
    }
    if (kept) return draw(kept);
    view.append(fetching(async () => {
      const got = await call("desk.files",{talk:s.id});
      if (view.isConnected) draw(got);
    }));
  }
  if (can("files")) d.append(option("改过的文件","file",() => changed()));
  d.append(option("改名","edit",() => {
    const view = panel(t("改名"),back), input=el("input");
    input.value=s.title;
    input.setAttribute("aria-label",t("对话"));
    const keep=()=>run(async()=>{
      if (!input.value.trim()) return toast(t("请输入名称"));
      await call("talk.set",{id:s.id,title:input.value.trim()});
      if(view.isConnected) close();
    });
    input.enterKeyHint="done";
    input.onkeydown=e=>{ if(e.key==="Enter"&&!e.isComposing) keep(); };
    view.append(input,button(t("保存"),keep,"primary"));
    input.focus();
    input.select();
  }),option("归档","archive",()=>{close();archive();}));
  if (stoppable(s)) d.append(option("停止","stop",()=>run(async()=>{await call("talk.stop",{talk:s.id});if(d.isConnected) close();})));
}
/** 一件活的状态：转圈和秒表、对勾和用时、琥珀色叉和原因、一个点、等到几点。只有真交回才打勾。 */
export function mark(task: DeskJob) {
  const kind = stand(task), text = jobText(task), box = el("div", "result");
  if (!kind) return box;
  box.dataset.stand = kind;
  if (kind !== "held") {
    const sign = kind === "work" ? el("i", "spin") : kind === "ask" ? el("i", "dot") : icon(kind === "lost" ? "close" : "check");
    if (kind !== "lost") { sign.setAttribute("role", "img"); sign.setAttribute("aria-label", text); }
    box.append(sign);
  }
  if ((kind === "work" || kind === "back" && task.to !== undefined) && task.from !== undefined) box.append(clock(task.from, task.to));
  else if (kind === "held" || kind === "lost") box.append(small(text));
  return box;
}
/**
 * 派出去的一批活。ids 是这一批派出去的顺序，拿它排，不拿电脑给的先后排；没给就是「全部的活」那一页，照给的来。
 * open 有值时只先露四件，点了 more 再全露。
 */
export function jobs(s: DeskTalk, tasks = s.jobs, ids?: string[], open = true, more?: () => void, from?: () => void) {
  const box = el("div", "jobs"), order = [...new Set(ids ?? tasks.map(j => j.id))];
  const all = order.map(id => tasks.find(j => j.id === id)).filter((j): j is DeskJob => !!j);
  const twins = (j: DeskJob) => j.pair ? all.filter(x => x.pair === j.pair) : [j];
  const list = open ? all : all.slice(0, 4);
  if (!all.length) return box;
  // 这一批就是全部的话用总数，和左边栏、顶栏同一个；刚打开时手里只有四件，凑不齐就先不写，免得拿一部分当全部
  const whole = order.length === s.jobs.length + (s.more ?? 0) ? s.count : undefined, full = all.length === order.length;
  const sum = full && all.every(j => stand(j) === "back") ? together(all) : whole ? tally(whole) : full ? tally(countJobs(all)) : "";
  box.append(el("div", "team-head", face(s.face), el("span", "", t("{boss} 派给 {n} 位", { boss: s.boss, n: order.length })), ...(sum ? [small(sum)] : [])));
  list.forEach((task, i) => {
    const kind = stand(task), many = twins(task).length > 1, model = modelOf(task.who, task.model), now = jobNow(task);
    if (many && list[i - 1]?.pair !== task.pair) box.append(el("h4", "twins", task.title, small(t("{n} 个并行处理", { n: twins(task).length }))));
    const b = button([task.name, task.title, jobText(task)].filter(Boolean).join(" "), () => job(s, task, undefined, from), many ? "job twin" : "job",
      row(face(task.face, kind === "work"), el("b", "", task.name), small(model && model !== task.name ? "· " + model : ""), mark(task)));
    if (!many) b.append(el("div", "task", task.title));
    if (now) b.append(small(now));
    if (task.from != null) b.append(el("canvas", "trail"));
    if (kind) b.dataset.stand = kind;
    dye(b, task.face);
    box.append(b);
  });
  timeline(box, list);
  if (all.length > list.length && more) box.append(button(t("还有 {n} 件", { n: all.length - list.length }), more, "fold"));
  const busy = all.filter(j => stand(j) === "work"), team = [...new Map(busy.map(j => [j.name, j])).values()];
  if (team.length) {
    const line = row(face(s.face), el("i", "dots"), ...team.map((j, i) => face(j.face, true, 800 - i * 350)), el("span", "grow", t("等 {names} 交回", { names: team.map(j => j.name).join(t("、")) })));
    line.classList.add("waiting");
    const from = s.from ?? Math.min(...busy.map(j => j.from ?? Infinity));
    if (Number.isFinite(from)) line.append(clock(from));
    box.append(line);
  }
  return box;
}
function together(all: DeskJob[]) {
  const from = Math.min(...all.map(j => j.from ?? Infinity)), to = Math.max(...all.map(j => j.to ?? -Infinity));
  return all.length > 1 && to > from && Number.isFinite(to - from) ? t("全部交回，共 {t}", { t: tick(to - from) }) : "";
}
