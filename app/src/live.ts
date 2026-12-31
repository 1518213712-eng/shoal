import { decisions } from "./decisions";
import { atId, forgetRows, putRow, removeRow } from "../../product/positions";
// 和后台的连接。后台推什么就改什么，界面只读这里；要改东西一律 call()，改完的样子等后台推回来。
import { KEY_HEADER, type AppState, type Item, type Push, type Step, type ThreadPage } from "../../product/contract";
import type { AppCalls as Calls } from "../../hub/src/documents";
type Call = keyof Calls;
import { setLang, t } from "../../shared/i18n";

/** 外壳给的几样东西。浏览器里开发时没有，用到的地方要能缺着。 */
export interface Shell {
  /** 去连别的 Mac。老外壳和浏览器里没有。 */
  far?: import("../../product/far").FarShell;
  key: string;
  /** 系统的选文件夹窗口。 */
  pickFolder(o: { title: string; at?: string }): Promise<{ path: string; name: string; reads: string[] } | null>;
  pickFiles(o: { title: string; at?: string }): Promise<string[]>;
  /** 拖进来、贴进来的文件在哪儿。 */
  pathOf(f: File): string;
  /** 剪贴板里的图先存成文件，再当附件带上。 */
  keepImage(bytes: ArrayBuffer, type: string): Promise<string>;
  open(url: string): void;
  /** 把一个文件拖出去，拖到访达或别的应用里。老外壳没有。 */
  drag?: (path: string) => void;
  /** 弹系统的存储窗口，把中转站里的一个文件复制到用户选的地方。no 用户没存；gone 那份已经不在了。老外壳没有。 */
  saveAs?: (path: string, name: string) => Promise<"ok" | "no" | "gone" | "fail">;
  /** 用户明确点击后，用系统默认浏览器打开网页或本地文件。 */
  openBrowser?: (target: string, projectRoot?: string) => Promise<"ok" | "gone" | "bad">;
  /** 打开、快速查看、在访达中显示一个文件。gone 没这个文件；shown 没有应用能开，改成在访达里指出来；held 是可执行文件，不替人打开。 */
  file?: (path: string, how: "open" | "look" | "show") => Promise<"ok" | "gone" | "shown" | "held">;
  /** 在「终端」里运行一条命令，cwd 是项目文件夹。bad 命令不合规矩；gone 没有这个文件夹；fail 终端没打开。 */
  run?: (cmd: string, cwd: string) => Promise<"ok" | "bad" | "gone" | "fail">;
  /** 打开一个站点自己的登录窗口，读额度（见 shared/web.ts）；webOut 是退出那个站点的登录。 */
  web?: (site: string) => void;
  webOut?: (site: string) => void;
  /** 换窗口底色。auto 是跟随系统：外壳平时把颜色锁成深或浅，网页问到的系统颜色也跟着变，要它松开才问得到真的。 */
  theme(dark: boolean, auto: boolean): void;
  /** talk：点了通知打开哪段对话。 */
  notify(title: string, body: string, talk?: string): void;
  onGlance?(fn: () => void): void;
  takeGlance?(): import("../../product/shell").GlanceAction | null;
  onGo(fn: (talk: string) => void): void;
}
declare global { interface Window { shark?: Shell } }
export const shell = window.shark;
const hash = new URLSearchParams(location.hash.slice(1)).get("key");
if (hash) { sessionStorage.setItem("shark-key", hash); history.replaceState(null, "", location.pathname + location.search); }
const key = shell?.key ?? hash ?? sessionStorage.getItem("shark-key") ?? "";

export const A: AppState = {
  settings: { lang: "zh", theme: "dark", full: 85, lean: true }, members: [], vendors: [], lanes: [], projects: [], talks: [], asks: [], trusts: [], days: {}, setups: [], syncs: [], town: [], bench: [],
  remote: { stage: "off", via: "tunnel", perms: { screen: false, input: false }, tunnel: false, login: false, devices: [], always: true },
};
/** 每变一次加一：别处拿它当缓存的钥匙。 */
export const rev = { n: 0, stream: 0, members: 0, /** 后来才说没成的次数。 */ oops: 0 };
export const link = { on: false, ever: false };
/**
 * 取过的线。没取过的只记它最近一步，池子里要用。
 * 长的只取了末尾：列表里是连续的一截，最前面另垫着页外还在排队的话（ahead）。
 */
export const threads = new Map<string, Item[]>();
export const latest = new Map<string, { step?: Step; say: number }>();
interface Rest { ahead: Set<string>; steps?: { from: number; n: number } }
/** 前面还有没取的线。没有这一项就是整条都在。 */
const rest = new Map<string, Rest>();
/** 断过线、漏过推送的：先画着手里的，等和后台核对。 */
const stale = new Set<string>();
interface Job { removed?: Set<string>; late: Push[]; controller: AbortController; chars: number; /** 往前翻，不是取末尾。值是从什么时候开始的。 */ older?: number }
const loading = new Map<string, Job>();
function cancelLoad(id:string) {
  const job = loading.get(id);
  loading.delete(id);
  job?.controller.abort();
}
function cancelLoads() { for (const id of loading.keys()) cancelLoad(id); }
const failed = new Set<string>();
/** 没取到的隔一会儿自己再试，一次比一次等得久。 */
const retries = new Map<string, { n: number; timer: ReturnType<typeof setTimeout> | undefined }>();
/** 从什么时候开始等的。一闪就到的不说「正在加载」。 */
const waits = new Map<string, number>();
const SLOW = 400, PAGE = 120, WIDE = 1000;
function calm(id: string) { clearTimeout(retries.get(id)?.timer); retries.delete(id); waits.delete(id); failed.delete(id); }
function missed(id: string) {
  const n = (retries.get(id)?.n ?? 0) + 1;
  clearTimeout(retries.get(id)?.timer);
  retries.set(id, { n, timer: setTimeout(() => {
    const r = retries.get(id); if (r) r.timer = undefined;
    if (visible === id) need(id);
  }, Math.min(15000, 500 * 2 ** n)) });
  if (!threads.has(id)) failed.add(id);
  hear.thread?.(id);
}
export const loadFailed = (id:string) => failed.has(id);
export const loadSlow = (id: string) => performance.now() - (waits.get(id) ?? Infinity) >= SLOW - 20;
/** 手里只有末尾一截。 */
export const partial = (id: string) => rest.has(id);
export const loadingOlder = (id: string) => performance.now() - (loading.get(id)?.older ?? Infinity) >= SLOW - 20;
/** from 开始的这一轮，在手里这一截之前已经走了几步。 */
export const stepsBefore = (id: string, from: number) => { const s = rest.get(id)?.steps; return s?.from === from ? s.n : 0; };
export function retryThread(id:string) {
  if (!failed.has(id)) return;
  calm(id); need(id); hear.thread?.(id);
}
const costs = new Map<string, number>();
let visible = "";
// 预算按 UTF-16 字节加上结构估算。流式增量不反复序列化整段代码或命令输出。
const stepChars = (x:Step) => 64 + x.id.length + x.what.length + (x.out?.length ?? 0);
function itemChars(it:Item) {
  switch (it.t) {
    case "say": return 64 + it.id.length + it.text.length;
    case "me": return 64 + it.id.length + it.text.length + (it.files ?? []).reduce((n,f)=>n+f.length+8,0);
    case "steps": return it.list.reduce((n,s)=>n+stepChars(s),64+it.id.length);
    default: return JSON.stringify(it).length;
  }
}
function recent(id:string, value:{step?:Step; say:number}) {
  latest.delete(id); latest.set(id,value);
  if (latest.size > 256) latest.delete(latest.keys().next().value!);
}
function dropThread(id: string) {
  forget(id); cancelLoad(id); latest.delete(id); calm(id);
}
function forget(id: string) { threads.delete(id); costs.delete(id); rest.delete(id); stale.delete(id); }
// 走开的对话留着，推送照常落上去，切回来直接画。只留一点，翻得很长的和太久没看的放掉。
export function releaseThreads(parent?: string) {
  visible = parent ?? "";
  for (const id of [...loading.keys(), ...waits.keys(), ...retries.keys()]) {
    if (id === parent) continue;
    cancelLoad(id);
    calm(id);
  }
  // 短消息也会挂着索引、排版和文件识别结果。切走后最多留二十页，当前主线不计入。
  let room = 20 * PAGE;
  for (const [id, list] of [...threads].reverse()) {
    if (id === parent) continue;
    if (list.length > room) forget(id);
    else room -= list.length;
  }
  trimThreads(visible, 12, 6 * 1024 * 1024);
}
function purge(talk: AppState["talks"][number]) {
  dropThread(talk.id);
  for (const s of talk.ses) dropThread(s.id);
}
function trimThreads(keep: string, most = 16, room = 16 * 1024 * 1024) {
  let size = 0;
  for (const cost of costs.values()) size += cost;
  for (const id of threads.keys()) {
    if (threads.size <= most && size <= room) break;
    if (id === keep) continue;
    size -= costs.get(id) ?? 0;
    forget(id);
  }
}

type Hear = { [K in Push["t"]]?: (p: Extract<Push, { t: K }>, before?: unknown) => void } & { link?: () => void; thread?: (id: string) => void };
let hear: Hear = {};
export const listen = (h: Hear) => { hear = h; };

export async function call<K extends Call>(name: K, a: Calls[K][0], signal?: AbortSignal): Promise<Calls[K][1]> {
  // 大多数按钮调用没有自己的取消入口，给它们一个上限，避免后台失联时永久占住 busy 状态。
  const timeout = signal ? undefined : AbortSignal.timeout(30000), requestSignal = signal ?? timeout;
  const r = await fetch(`/api/${name}`, { method: "POST", signal: requestSignal, headers: { "content-type": "application/json", [KEY_HEADER]: key }, body: JSON.stringify(a) }).catch(() => undefined);
  const v = (await r?.json().catch(() => undefined)) as (Calls[K][1] & { error?: string }) | undefined;
  if (!r?.ok || !v) {
    if (timeout?.aborted) throw new Error(t("请求超时"));
    throw new Error(v?.error ?? "offline");
  }
  return v;
}
/** 要看哪条线就取哪条。手里有的先给出来，断过线的同时去核对；没有的取末尾一页。 */
export function need(id: string): Item[] | undefined {
  visible = id;
  const l = threads.get(id);
  if (l) { threads.delete(id); threads.set(id,l); }
  if (l && !stale.has(id)) return l;
  if (!l && !waits.has(id)) {
    waits.set(id, performance.now());
    setTimeout(() => { if (visible === id && !threads.has(id)) hear.thread?.(id); }, SLOW);
  }
  if (loading.has(id) && !loading.get(id)!.older || retries.get(id)?.timer !== undefined || !link.on) return l;
  cancelLoad(id);
  void fetchTail(id);
  return l;
}
function start(id: string, older = false): Job {
  // 连续快速切换对话时保留最近几条请求，放弃更早的请求和等着回放的增量。
  while (loading.size >= 4) cancelLoad(loading.keys().next().value!);
  const job: Job = { late: [], controller: new AbortController(), chars: 0, ...(older ? { older: performance.now() } : {}) };
  loading.set(id, job);
  if (older) setTimeout(() => { if (loading.get(id) === job) hear.thread?.(id); }, SLOW);
  return job;
}
const page = (id: string, job: Job, o: { before?: string; limit?: number } = {}): Promise<ThreadPage> =>
  call("thread", { id, ...o }, AbortSignal.any([job.controller.signal, AbortSignal.timeout(20000)]));
const sum = (l: Item[]) => l.reduce((n, it) => n + itemChars(it) * 2, 0);
/** 取末尾一页。原来已经翻到更早的，接着取到那里再一次换上：画面不会先缩短再变长。 */
async function fetchTail(id: string) {
  const job = start(id), had = threads.get(id), mark = had && edge(id), many = had ? had.length : 0;
  try {
    let p = await page(id, job);
    const { wait } = p, items = p.items;
    while (had && p.more && items.length < many && !items.some((x) => x.id === mark)) {
      p = await page(id, job, { before: items[0]!.id, limit: WIDE });
      if (p.lost) throw new Error("lost");
      items.unshift(...p.items);
    }
    if (loading.get(id) !== job) return;
    loading.delete(id); forget(id); calm(id);
    const seen = new Set(items.map((x) => x.id)), ahead = p.more ? (wait ?? []).filter((x) => !seen.has(x.id)) : [];
    threads.set(id, [...ahead, ...items]);
    if (p.more) rest.set(id, { ahead: new Set(ahead.map((x) => x.id)), ...(p.steps ? { steps: p.steps } : {}) });
    costs.set(id, sum(threads.get(id)!));
    trimThreads(visible || id);
    // 取的时候推来的先攒着，取到以后按顺序补上
    for (const x of job.late) onto(x, true);
    rev.stream++; hear.thread?.(id);
  } catch {
    if (loading.get(id) !== job) return;
    loading.delete(id); missed(id);
  }
}
/** 手里连续那一截最早的一条。 */
const edge = (id: string) => { const out = rest.get(id)?.ahead; return threads.get(id)?.find((x) => !out?.has(x.id))?.id; };
/** 往前翻，翻到 enough 说够了或者到头为止，一次接上。已经在翻、手里的还没核对过就不另起。 */
export async function older(id: string, enough: (l: Item[]) => boolean, retry = false, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  if (retry && retries.has(id) && !loading.has(id) && link.on) {
    calm(id);
    await fetchTail(id);
    if (visible !== id) return;
  }
  if (!rest.has(id) || stale.has(id) || loading.has(id) || !link.on || retries.get(id)?.timer !== undefined) return;
  const job = start(id, true), got: Item[] = [];
  // 只取消查找自己发起的分页，不影响翻页或重新连接后的请求。
  const cancel = () => { if (loading.get(id) === job) cancelLoad(id); };
  signal?.addEventListener("abort", cancel, { once:true });
  let before = edge(id), p: ThreadPage;
  try {
    do {
      p = await page(id, job, { ...(before ? { before } : {}), limit: got.length ? WIDE : PAGE });
      if (loading.get(id) !== job) return;
      if (p.lost && !got.length && before !== edge(id)) { before = edge(id); continue; }
      if (p.lost) throw new Error("lost");
      got.unshift(...p.items); before = got[0]?.id;
    } while (p.lost || p.more && p.items.length && !enough([...got, ...threads.get(id)!]));
  } catch {
    if (loading.get(id) !== job) return;
    // 接不上了：手里的先留着，从末尾重新核对
    loading.delete(id); stale.add(id); missed(id);
    return;
  } finally { signal?.removeEventListener("abort", cancel); }
  loading.delete(id); calm(id);
  const l = threads.get(id)!, r = rest.get(id)!, ahead = l.filter((x) => r.ahead.has(x.id)), now = new Map(ahead.map((x) => [x.id, x])), body = l.filter((x) => !r.ahead.has(x.id)), seen = new Set(body.map((x) => x.id));
  const more = got.filter((x) => !job.removed?.has(x.id) && !seen.has(x.id)).map((x) => now.get(x.id) ?? x);
  for (const x of more) r.ahead.delete(x.id);
  l.splice(0, l.length, ...ahead.filter((x) => p.more && r.ahead.has(x.id)), ...more, ...body);
  forgetRows(l);
  if (p.more) { if (p.steps) r.steps = p.steps; else delete r.steps; } else rest.delete(id);
  costs.set(id, sum(l)); trimThreads(visible || id);
  for (const x of job.late) onto(x, true);
  rev.stream++; hear.thread?.(id);
}
/** 一条推送落到线上。落不上（没取过）就算了。 */
function onto(p: Push, replay = false) {
  if (!("thread" in p)) return;
  const wait = loading.get(p.thread), l = threads.get(p.thread);
  if (p.t === "thread-reset") {
    const viewed = !!l || !!wait || failed.has(p.thread);
    cancelLoad(p.thread); calm(p.thread);
    if (l) stale.add(p.thread);
    if (viewed) hear.thread?.(p.thread);
    return;
  }
  if (!replay) {
    if (p.t === "step") {
      const { out: _out, ...step } = p.step;
      recent(p.thread,{say:latest.get(p.thread)?.say ?? 0,step});
    }
    if (p.t === "add" || (p.t === "item" && p.item.t === "say")) recent(p.thread, { say: performance.now() });
  }
  const id = p.t === "item" ? p.item.id : p.id, known = !!l && !!atId(l, id);
  // 没取到的那一截里的改动：正在往前翻就攒着，翻到了补上；没在翻的，以后翻到时后台给的就是改过的
  const beyond = !!l && !known && rest.has(p.thread) && (p.t !== "item" || !!p.old);
  // 页外排队的消息也可能在迟到的历史页里。同 id 后来重新发的仍由实时列表保留。
  if (wait?.older !== undefined && p.t === "item-gone") (wait.removed ??= new Set()).add(id);
  if (wait && (wait.older === undefined || beyond && p.t !== "item-gone")) {
    wait.chars += p.t === "add" ? p.text.length : p.t === "item" ? itemChars(p.item) : p.t === "step" ? stepChars(p.step) : 64;
    if (wait.late.length >= 8192 || wait.chars > 4 * 1024 * 1024) {
      cancelLoad(p.thread);
      if (l) stale.add(p.thread);
      if (visible === p.thread) missed(p.thread);
      return;
    }
    wait.late.push(p);
  }
  if (!l || beyond) return;
  const grow = (n:number) => {
    costs.set(p.thread, Math.max(0,(costs.get(p.thread) ?? 0)+2*n));
    if (n > 0 && threads.size > 1) trimThreads(visible || p.thread);
  };
  if (p.t === "item") {
    const old=putRow(l,p.item,row=>row.at!==p.item.at);
    if (old && old.at !== p.item.at) rest.get(p.thread)?.ahead.delete(p.item.id);
    grow(itemChars(p.item)-(old ? itemChars(old) : 0));
  }
  if (p.t === "item-gone") {
    const old=removeRow(l,p.id);
    rest.get(p.thread)?.ahead.delete(p.id);
    if (old) grow(-itemChars(old));
  }
  if (p.t === "add") {
    const it = atId(l,p.id); if (it?.t !== "say") return;
    if (p.from + p.text.length <= it.text.length) return; // 取回来的全文里已经有了
    if (p.from > it.text.length) { // 漏了一截：先画着手里的，重新核对
      if (stale.has(p.thread)) return;
      cancelLoad(p.thread); stale.add(p.thread);
      if (p.thread === visible) need(p.thread);
      return;
    }
    grow(p.from + p.text.length - it.text.length);
    it.text = p.from === it.text.length ? it.text + p.text : it.text.slice(0, p.from) + p.text;
  }
  if (p.t === "step") {
    const it=atId(l,p.id);
    if (it?.t !== "steps") return;
    const prev=putRow(it.list,p.step);
    grow(stepChars(p.step)-(prev ? stepChars(prev) : 0));
  }
}
/** 重新连上：手里的都先留着，等着核对；已经没有的对话放掉。 */
function relink() {
  cancelLoads();
  const ids = new Set(A.talks.flatMap((k) => [k.id, ...k.ses.map((s) => s.id)]));
  for (const id of new Set([...threads.keys(), ...failed, ...retries.keys(), ...waits.keys()])) {
    // 还空着手等的接着算时间，不从头再等一遍
    const from = waits.get(id);
    calm(id);
    if (!threads.has(id)) { if (from !== undefined && ids.has(id)) waits.set(id, from); continue; }
    if (ids.has(id)) stale.add(id); else forget(id);
  }
  latest.clear();
}
/** 只变了一部分：换成新的一份，别处拿它当缓存的钥匙。 */
function patchTalk(p: Extract<Push, { t: "talk-part" }>) {
  const was = A.talks.find((x) => x.id === p.id);
  if (!was) throw new Error("talk-part");
  const now = { ...was, ...p.set } as Record<string, unknown> & typeof was;
  for (const k of p.drop ?? []) delete now[k];
  if (p.jobs) {
    const jobs = new Map(p.jobs.map((j) => [j.id, j]));
    now.jobs = was.jobs.map((j) => { const x = jobs.get(j.id); jobs.delete(j.id); return x ?? j; });
    now.jobs.push(...jobs.values());
  }
  return now;
}
const swap = <T extends { id: string }>(l: T[], v: T) => { const i = l.findIndex((x) => x.id === v.id), was = l[i]; if (i < 0) l.unshift(v); else l[i] = v; return was; };
export function take(p: Push): void {
  if (p.t === "talk-part") return take({ t: "talk", talk: patchTalk(p) });
  // 正文增量只影响当前对话和工作状态，不重排所有项目和成员。
  if ("thread" in p) rev.stream++; else rev.n++;
  let before: unknown;
  switch (p.t) {
    case "hello": Object.assign(A, p.state); relink(); rev.members++; setLang(A.settings.lang); break;
    case "set": { const { t: _, ...v } = p; before = { ...A }; Object.assign(A, v); if (v.members) rev.members++; if (v.settings) setLang(v.settings.lang); break; }
    case "project": before = swap(A.projects, p.project); break;
    case "project-gone": for (const talk of A.talks) if (talk.project === p.id) purge(talk); A.projects = A.projects.filter((x) => x.id !== p.id); A.talks = A.talks.filter((x) => x.project !== p.id); break;
    case "talk": before = swap(A.talks, p.talk); if (p.talk.gone === "deleted") decisions.delete(p.talk.id); break;
    case "talk-gone": decisions.delete(p.id); for (const talk of A.talks) if (talk.id === p.id) purge(talk); A.talks = A.talks.filter((x) => x.id !== p.id); dropThread(p.id); break;
    case "oops": rev.oops++; break;
    default: onto(p);
  }
  if (p.t === "hello" || p.t === "project-gone" || (p.t === "set" && "talks" in p))
    decisions.retain(new Set(A.talks.filter(k => k.gone !== "deleted").map(k => k.id)));
  (hear[p.t] as ((p: Push, b?: unknown) => void) | undefined)?.(p, before);
}
let tries = 0;
export function connect(ready?: () => void) {
  const ws = new WebSocket(`ws://${location.host}/ws`, ["shark", `key.${key}`]);
  // 收到状态快照才算连上，避免后端过载时反复立即重连。
  ws.onmessage = (e) => {
    try {
      const p = JSON.parse(String(e.data)) as Push;
      if (p.t === "hello") { tries = 0; link.on = link.ever = true; take(p); hear.link?.(); if (ready) requestAnimationFrame(ready); } else take(p);
    } catch {
      // 异常帧不能污染状态，关闭后由统一重连路径恢复快照。
      ws.close();
    }
  };
  ws.onclose = () => { cancelLoads(); if (link.on) { link.on = false; hear.link?.(); } setTimeout(() => connect(ready), Math.min(5000, 400 * 2 ** tries++)); };
}
