import { atId, putRow, removeRow } from "../../product/positions";
// 和后台的连接。后台推什么就改什么，界面只读这里；要改东西一律 call()，改完的样子等后台推回来。
import { KEY_HEADER, type AppState, type Item, type Push, type Step } from "../../product/contract";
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
/** 取过的线。没取过的只记它最近一步，池子里要用。 */
export const threads = new Map<string, Item[]>();
export const latest = new Map<string, { step?: Step; say: number }>();
const loading = new Map<string, { late: Push[]; controller: AbortController; chars:number }>();
function cancelLoad(id:string) {
  const job = loading.get(id);
  loading.delete(id);
  job?.controller.abort();
}
function cancelLoads() { for (const id of loading.keys()) cancelLoad(id); }
const failed = new Set<string>();
export const loadFailed = (id:string) => failed.has(id);
export function retryThread(id:string) {
  if (failed.delete(id)) { need(id); hear.thread?.(id); }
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
  threads.delete(id); costs.delete(id); cancelLoad(id); latest.delete(id); failed.delete(id);
}
// 回到主对话还要读排队的消息，子对话只保留所属主线。
export function releaseThreads(parent?: string) {
  visible = parent ?? "";
  for (const id of new Set([...threads.keys(), ...loading.keys(), ...failed])) {
    if (id === parent) continue;
    cancelLoad(id);
    threads.delete(id);
    costs.delete(id);
    failed.delete(id);
  }
}
function purge(talk: AppState["talks"][number]) {
  dropThread(talk.id);
  for (const s of talk.ses) dropThread(s.id);
}
function trimThreads(keep: string) {
  let size = 0;
  for (const cost of costs.values()) size += cost;
  for (const id of threads.keys()) {
    if (threads.size <= 16 && size <= 16 * 1024 * 1024) break;
    if (id === keep) continue;
    size -= costs.get(id) ?? 0;
    threads.delete(id); costs.delete(id);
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
/** 要看哪条线就取哪条。取的时候推来的先攒着，取到以后按顺序补上。 */
export function need(id: string): Item[] | undefined {
  visible = id;
  const l = threads.get(id);
  if (l) { threads.delete(id); threads.set(id,l); return l; }
  if (loading.has(id) || failed.has(id) || !link.on) return;
  // 连续快速切换对话时保留最近几条请求，放弃更早的请求和等着回放的增量。
  while (loading.size >= 4) cancelLoad(loading.keys().next().value!);
  const job = { late: [] as Push[], controller:new AbortController(), chars:0 };
  loading.set(id, job);
  const signal = AbortSignal.any([job.controller.signal,AbortSignal.timeout(20000)]);
  void call("thread", { id }, signal).then((r) => {
    if (loading.get(id) !== job) return;
    loading.delete(id); threads.set(id, r.items);
    costs.set(id, r.items.reduce((bytes,it)=>bytes + itemChars(it) * 2,0));
    trimThreads(visible || id);
    for (const p of job.late) onto(p, true);
    rev.stream++; hear.thread?.(id);
  }, () => {
    if (loading.get(id) !== job) return;
    loading.delete(id); failed.add(id); hear.thread?.(id);
  });
  return undefined;
}
/** 一条推送落到线上。落不上（没取过）就算了。 */
function onto(p: Push, replay = false) {
  if (!("thread" in p)) return;
  const wait = loading.get(p.thread), l = threads.get(p.thread);
  if (p.t === "thread-reset") {
    const viewed = !!l || !!wait || failed.has(p.thread);
    dropThread(p.thread);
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
  if (wait) {
    wait.chars += p.t === "add" ? p.text.length : p.t === "item" ? itemChars(p.item) : p.t === "step" ? stepChars(p.step) : 64;
    if (wait.late.length >= 8192 || wait.chars > 4 * 1024 * 1024) {
      cancelLoad(p.thread);
      if (visible === p.thread) { failed.add(p.thread); hear.thread?.(p.thread); }
    } else wait.late.push(p);
    return;
  }
  if (!l) return;
  const grow = (n:number) => {
    costs.set(p.thread, Math.max(0,(costs.get(p.thread) ?? 0)+2*n));
    if (n > 0 && threads.size > 1) trimThreads(visible || p.thread);
  };
  if (p.t === "item") {
    const old=putRow(l,p.item,row=>row.at!==p.item.at);
    grow(itemChars(p.item)-(old ? itemChars(old) : 0));
  }
  if (p.t === "item-gone") {
    const old=removeRow(l,p.id);
    if (old) grow(-itemChars(old));
  }
  if (p.t === "add") {
    const it = atId(l,p.id); if (it?.t !== "say") return;
    if (p.from + p.text.length <= it.text.length) return; // 取回来的全文里已经有了
    if (p.from > it.text.length) { threads.delete(p.thread); costs.delete(p.thread); if (p.thread === visible) need(p.thread); return; } // 漏了一截，重取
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
const swap = <T extends { id: string }>(l: T[], v: T) => { const i = l.findIndex((x) => x.id === v.id), was = l[i]; if (i < 0) l.unshift(v); else l[i] = v; return was; };
export function take(p: Push) {
  // 正文增量只影响当前对话和工作状态，不重排所有项目和成员。
  if ("thread" in p) rev.stream++; else rev.n++;
  let before: unknown;
  switch (p.t) {
    case "hello": Object.assign(A, p.state); threads.clear(); costs.clear(); cancelLoads(); failed.clear(); latest.clear(); rev.members++; setLang(A.settings.lang); break;
    case "set": { const { t: _, ...v } = p; before = { ...A }; Object.assign(A, v); if (v.members) rev.members++; if (v.settings) setLang(v.settings.lang); break; }
    case "project": before = swap(A.projects, p.project); break;
    case "project-gone": for (const talk of A.talks) if (talk.project === p.id) purge(talk); A.projects = A.projects.filter((x) => x.id !== p.id); A.talks = A.talks.filter((x) => x.project !== p.id); break;
    case "talk": before = swap(A.talks, p.talk); break;
    case "talk-gone": for (const talk of A.talks) if (talk.id === p.id) purge(talk); A.talks = A.talks.filter((x) => x.id !== p.id); dropThread(p.id); break;
    case "oops": rev.oops++; break;
    default: onto(p);
  }
  (hear[p.t] as ((p: Push, b?: unknown) => void) | undefined)?.(p, before);
}
let tries = 0;
export function connect() {
  const ws = new WebSocket(`ws://${location.host}/ws`, ["shark", `key.${key}`]);
  // 收到状态快照才算连上，避免后端过载时反复立即重连。
  ws.onmessage = (e) => {
    try {
      const p = JSON.parse(String(e.data)) as Push;
      if (p.t === "hello") { tries = 0; link.on = link.ever = true; take(p); hear.link?.(); } else take(p);
    } catch {
      // 异常帧不能污染状态，关闭后由统一重连路径恢复快照。
      ws.close();
    }
  };
  ws.onclose = () => { cancelLoads(); if (link.on) { link.on = false; hear.link?.(); } setTimeout(connect, Math.min(5000, 400 * 2 ** tries++)); };
}
