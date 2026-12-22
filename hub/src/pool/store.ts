// 所有数据都在 ~/.sharkpool 里，一段对话一个文件、一条线一个文件。改了先记着，攒半秒写一次；写是「先写临时文件再换名」，断电也不会剩半截。
import type { Cursor } from "../outside/history";
import fs from "node:fs";
import path from "node:path";
import { atId, putRow, removeRow, forgetRows } from "../../../product/positions";
import { randomBytes } from "node:crypto";
import { total, type Ask, type Slot, type Item, type Lane, type Project, type Push, type Settings, type Step, type Talk, type Tokens, type Trust } from "../../../product/contract";
import { plus, none } from "../engine/types";

/** 各家自己那边的会话。told：已经告诉过它的分工表、技能和共同记忆，变了才再说一遍。 */
export interface Native { required?: string; id?: string; who: string; model: string; told?: { lanes: string; memo: string[]; skills?: string; revision?:string; project?:string }; solo?: boolean }
/** 一段对话里不给界面看的部分。 */
export type Delivery = Pick<Talk, "model" | "perm" | "effort" | "fast">;
export interface Back {
  /** 按发送当时的选项排队。新消息换速度或权限，不能把旧消息一起改掉。 */
  deliveries?: Record<string, Delivery>;
  rich?: boolean;
  cursor?: Cursor;
  /** 本地回合会清空文字游标，保留用量基准，防止中断重启后误判为未补算。 */
  beforeTurn?: Cursor["usage"];
  desktop?: string; /** 是否在群游里说过话：刚从别处接进来还没在这里发过话的不交给桌面端。 */ here?: boolean; previous?: string[]; /** 别处派出去的活开出来的那段会话：活的 id → 那一家的会话号。 */ workers?: Record<string, string>; boss?: Native; ses: Record<string, Native>; /** 没送到总控手里的话（线上那条 me 的 id）。 */ queue: string[]; /** 做完了还没告诉总控的活。 */ inbox: string[]; /** 这一轮从什么时候开始。 */ round: number; /** 总控问过、等你答的。 */ open?: string; /** 你答了，还没送到它手里。 */ reply?: string; /** 你叫停的活：下次说话时顺带告诉总控，不为它单独叫醒。 */ quiet?: string[]; /** 这一轮送进去的话，听说它读到之前先记着。 */ sent?: string[]; /** 总控这一轮还没说完。 */ turning?: boolean; /** 总控问的那条原样留着，重新打开还能答。 */ asked?: Ask; /** 正在生成配音。 */ speaking?: boolean; /** 这一回合里应用中途退出了几次。 */ falls?: number; /** 没做完的活：活的 id → 怎么接着做。 */ held?: Record<string, Held> }
/** 没做完的活，重启后要接着做，得记得派给谁、还能换谁。asked：你已经选了等，再断不重复问。 */
export interface Held { perm?: Talk["perm"]; direct?: boolean; skillFiles?: string[]; slot: Slot; spare: Slot[]; look: boolean; writes: string[]; tried: string[]; asked?: boolean }
export interface Saved { talk: Talk; back: Back }
interface Base { /** 上次是人选了「停止并退出」：没做完的不自己接着做。 */ quit?: boolean; createdRules?: string[]; floors: Record<string, number>; pending: Record<string, string[]>; dropped?: string[]; seen?: string[]; settings: Settings; lanes?: Lane[]; projects: Project[]; trusts: Trust[]; days: Record<string, Record<string, Tokens>> }

export const newId = (p: string) => `${p}-${randomBytes(5).toString("hex")}`;
export const dayOf = (at = Date.now()) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const DAY = 86400000;
const read = <T>(file: string): T | undefined => {
  let raw: string;
  try { raw = fs.readFileSync(file, "utf8"); } catch { return undefined; }
  // 坏了就改名留着，不覆盖：里面是人的对话
  try { return JSON.parse(raw) as T; } catch { try { fs.renameSync(file, `${file}.broken-${Date.now()}`); } catch { /* 留在原处 */ } return undefined; }
};
const write = (file: string, v: unknown) => { const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(v), { mode: 0o600 }); fs.renameSync(tmp, file); };

export class Store {
  base: Base;
  readonly talks = new Map<string, Saved>();
  private readonly threads = new Map<string, Item[]>();
  private readonly costs = new Map<string, number>();
  private readonly dirty = new Map<string, () => unknown>();
  private timer?: NodeJS.Timeout;
  /** 删掉的。还在路上的写入到了也不算，免得又写回去。 */
  private readonly gone = new Set<string>();
  private frozen = false;
  constructor(readonly dir: string, readonly push: (p: Push) => void, private readonly log: (s: string) => void = () => undefined) {
    for (const d of ["", "talks", "threads"]) fs.mkdirSync(path.join(dir, d), { recursive: true, mode: 0o700 });
    const at = path.join(dir, "state.json"), bak = `${at}.bak`; const good = (f: string) => { const v = read<Partial<Base>>(f); return v && typeof v === "object" && !Array.isArray(v) ? v : undefined; }; let b = good(at);
    // 项目、分工表、设置都在这一个文件里。读得出就留一份备用的，读不出就用上一份
    if (b) try { write(bak, b); } catch (e) { this.log(`留不下备用的 state.json：${(e as Error).message}`); } else if ((b = good(bak))) this.log("state.json 读不出来，用了上一次打开时的那份"); else b = {};
    this.base = {
      ...(b.quit === true ? { quit: true } : {}),
      createdRules: Array.isArray(b.createdRules) ? b.createdRules : [],
      floors: b.floors ?? {},
      pending: b.pending ?? {},
      ...(Array.isArray(b.dropped) ? { dropped: b.dropped.filter((x): x is string => typeof x === "string") } : {}),
      ...(Array.isArray(b.seen) ? { seen: b.seen.filter((x): x is string => typeof x === "string").slice(-5000) } : {}),
      settings: { lang: process.env.SHARK_LANG === "en" ? "en" : "zh", theme: "dark", full: 85, lean: true, ...b.settings },
      ...(b.lanes ? { lanes: b.lanes } : {}),
      projects: b.projects ?? [],
      trusts: b.trusts ?? [],
      days: b.days ?? {},
    };
    const settings = this.base.settings;
    if (settings.handoff !== undefined) {
      if (settings.handoff === false) (settings.sync ??= {}).claude = "manual";
      delete settings.handoff;
      this.saveBase();
    }
    const old = dayOf(Date.now() - 31 * DAY);
    for (const k of Object.keys(this.base.days)) if (k < old) delete this.base.days[k];
    for (const f of fs.readdirSync(path.join(dir, "talks"))) {
      if (!f.endsWith(".json")) continue;
      const s = read<Saved>(path.join(dir, "talks", f));
      if (!s?.talk?.id || !this.base.projects.some((p) => p.id === s.talk.project)) continue;
      // 删掉的留七天，反悔还来得及
      if (s.talk.gone === "deleted" && Date.now() - s.talk.touched > 7 * DAY) { this.erase(s.talk); continue; }
      s.talk.rounds ??= [];
      this.talks.set(s.talk.id, s);
    }
  }
  private file = (kind: "talks" | "threads", id: string) => path.join(this.dir, kind, `${id}.json`);
  private erase(t: Talk) {
    for (const id of [t.id, ...t.ses.map(s => s.id)]) { this.threads.delete(id); this.costs.delete(id); }
    for (const f of [this.file("talks", t.id), this.file("threads", t.id), ...t.ses.map((s) => this.file("threads", s.id))]) { this.gone.add(f); this.dirty.delete(f); fs.rmSync(f, { force: true }); } }
  /** 存一次，之后的改动都不要了。 */
  freeze() { this.flush(); this.frozen = true; clearTimeout(this.timer); }
  private later(file: string, v: () => unknown) { if (this.frozen || this.gone.has(file)) return; this.dirty.set(file, v); this.timer ??= setTimeout(() => this.flush(), 500); }
  /** 需要先让界面看见的输入用同步写，避免确认后进程崩溃丢掉记录。 */
  private now(file: string, v: () => unknown) {
    if (this.frozen || this.gone.has(file)) return;
    try {
      write(file, v()); this.dirty.delete(file);
      if (path.basename(path.dirname(file)) === "threads") this.costs.set(path.basename(file, ".json"), fs.statSync(file).size);
    } catch (e) {
      // 磁盘满之类的不能让后台跟着倒：留在待写里，隔一会儿再试
      this.log(`写不进 ${path.basename(file)}：${(e as Error).message}`); this.later(file, v);
    }
  }
  flush() {
    clearTimeout(this.timer); this.timer = undefined;
    for (const [f, v] of [...this.dirty]) try {
      write(f, v()); this.dirty.delete(f);
      if (path.basename(path.dirname(f)) === "threads") this.costs.set(path.basename(f, ".json"), fs.statSync(f).size);
    } catch (e) { this.log(`写不进 ${path.basename(f)}：${(e as Error).message}`); }
    this.trim();
    if (this.dirty.size) this.timer = setTimeout(() => this.flush(), 3000);
  }
  saveBase() { this.later(path.join(this.dir, "state.json"), () => this.base); }

  project = (id: string) => this.base.projects.find((p) => p.id === id);
  saveProject(p: Project) { this.saveBase(); this.push({ t: "project", project: p }); }
  dropProject(id: string) {
    this.base.projects = this.base.projects.filter((p) => p.id !== id);
    this.base.trusts = this.base.trusts.filter((x) => x.project !== id);
    for (const s of [...this.talks.values()]) if (s.talk.project === id) { this.talks.delete(s.talk.id); this.erase(s.talk); }
    this.saveBase(); this.push({ t: "project-gone", id }); this.push({ t: "set", trusts: this.base.trusts });
  }
  /** 只去掉群游里的这条记录（比如误接进来的一段），那一家的会话不动。 */
  dropTalk(id: string) {
    const s = this.talks.get(id);
    if (!s) return;
    this.talks.delete(id); this.erase(s.talk); this.push({ t: "talk-gone", id });
  }
  saveTalk(s: Saved, quiet = false, durable = false) {
    if (this.gone.has(this.file("talks", s.talk.id))) return;
    this.talks.set(s.talk.id, s);
    const file = this.file("talks", s.talk.id);
    (durable ? this.now : this.later).call(this, file, () => s);
    if (!quiet) this.push({ t: "talk", talk: s.talk });
  }

  cachedThread(id: string) { return this.threads.get(id); }
  thread(id: string): Item[] {
    let v = this.threads.get(id);
    if (!v) {
      const file = this.file("threads", id);
      if (this.gone.has(file)) return [];
      v = read<Item[]>(file) ?? [];
      this.costs.set(id, fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0);
    } else this.threads.delete(id);
    this.threads.set(id, v);
    if (this.threads.size !== this.trimmed) this.trim(id);
    return v;
  }
  private trimmed = 0;
  /** 用持久化体积给冷记录设预算。正在写和正在跑的线不逐出。 */
  private trim(keep?: string) {
    let size = 0;
    for (const n of this.costs.values()) size += n;
    const over = () => this.threads.size > 48 || size > 24 * 1024 * 1024;
    if (over()) {
      const active = new Set<string>();
      for (const {talk} of this.talks.values()) if (talk.state !== "done") {
        active.add(talk.id);
        for (const job of talk.jobs) if (job.state !== "done") active.add(job.ses);
      }
      for (const id of this.threads.keys()) {
        if (!over()) break;
        if (id === keep || active.has(id) || this.dirty.has(this.file("threads", id))) continue;
        size -= this.costs.get(id) ?? 0;
        this.threads.delete(id); this.costs.delete(id);
      }
    }
    this.trimmed = this.threads.size;
  }
  private keep(id: string, durable = false) {
    const file = this.file("threads", id), save = () => this.thread(id);
    (durable ? this.now : this.later).call(this, file, save);
  }
  item(id: string, it: Item, durable = false) {
    putRow(this.thread(id), it, old => old.at !== it.at);
    this.keep(id, durable); this.push({ t: "item", thread: id, item: it });
  }
  replace(id: string, items: Item[]) {
    if (this.gone.has(this.file("threads", id))) return;
    forgetRows(items);
    this.threads.set(id, items);
    this.keep(id);
    // 只通知读者重新取这一条线，避免导入历史时广播两遍完整对话。
    this.push({ t: "thread-reset", thread:id });
  }
  unitem(id: string, item: string) { removeRow(this.thread(id),item); this.keep(id); this.push({ t: "item-gone", thread: id, id: item }); }
  add(id: string, item: string, text: string) { const it = atId(this.thread(id),item); if (it?.t !== "say") return; const from = it.text.length; it.text += text; this.keep(id); this.push({ t: "add", thread: id, id: item, from, text }); }
  step(id: string, item: string, step: Step) {
    const it = atId(this.thread(id),item); if (it?.t !== "steps") return;
    putRow(it.list,step);
    this.keep(id); this.push({ t: "step", thread: id, id: item, step });
  }
  /** 用掉的 token：记到这段对话、这个项目的这一天、这个成员的这一天。 */
  spend(s: Saved, who: string, d: Tokens, at = Date.now()) {
    if (!d.in && !d.read && !d.write && !d.out) return;
    s.talk.tokens[who] = plus(s.talk.tokens[who] ?? none(), d);
    const day = dayOf(at), old = dayOf(Date.now() - 31 * DAY);
    if (day < old) return;
    const p = this.project(s.talk.project), row = (this.base.days[day] ??= {});
    row[who] = plus(row[who] ?? none(), d);
    if (p) {
      p.spend[day] = (p.spend[day] ?? 0) + total(d);
      for (const k of Object.keys(p.spend)) if (k < old) delete p.spend[k];
    }
    this.saveBase();
  }
}
