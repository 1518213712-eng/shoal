// 所有数据都在 ~/.sharkpool 里，一段对话一个文件，一条线一份底稿加一份续写（segments.ts）。改了先记着，攒半秒写一次；整份写是「先写临时文件再换名」，断电也不会剩半截。
import { t } from "../../../product/i18n";
import type { Cursor } from "../outside/history";
import fs from "node:fs";
import path from "node:path";
import { atId, putRow, removeRow, forgetRows } from "../../../product/positions";
import { randomBytes } from "node:crypto";
import {
  total, validSendId,
  type Ask,
  type Slot,
  type Item,
  type Lane,
  type Project,
  type Push,
  type Settings,
  type Step,
  type Talk,
  type ThreadPage,
  type Tokens,
  type Trust,
} from "../../../product/contract";
import { plus, none } from "../engine/types";
import { backward, Edits, extendLog, load, rewrite, syncFile, verify, WHOLE } from "./segments";
import { CACHE_BYTES, itemBytes, readerBytes, stepBytes, threadBytes, trimReaders, type Reader } from "./thread-cache";

/** 各家自己那边的会话。told：已经告诉过它的分工表、技能和共同记忆，变了才再说一遍。 */
export interface Native {
  required?: string;
  id?: string;
  who: string;
  model: string;
  told?: { lanes: string; memo: string[]; skills?: string; revision?: string; project?: string; computerUse?: string };
  solo?: boolean;
}
/** 一段对话里不给界面看的部分。 */
export type Delivery = Pick<Talk, "model" | "perm" | "effort" | "fast" | "ultracode">;
export interface Back {
  /** 按发送当时的选项排队。新消息换速度或权限，不能把旧消息一起改掉。 */
  deliveries?: Record<string, Delivery>;
  /** 插进这一轮的话带着的新设置：这一轮已经按旧的在跑，下一轮起用它。 */
  next?: Delivery;
  /** 上一次开口时的模式，独立于厂商会话，来回切换不写多余的记录。 */
  lastMode?: Talk["mode"];
  rich?: boolean;
  cursor?: Cursor;
  /** 本地回合会清空文字游标，保留用量基准，防止中断重启后误判为未补算。 */
  beforeTurn?: Cursor["usage"];
  desktop?: string;
  /** 是否在群游里说过话：刚从别处接进来还没在这里发过话的不交给桌面端。 */ here?: boolean;
  previous?: string[];
  /** 别处派出去的活开出来的那段会话：活的 id → 那一家的会话号。 */ workers?: Record<string, string>;
  boss?: Native;
  ses: Record<string, Native>;
  /** 没送到总控手里的话（线上那条 me 的 id）。 */ queue: string[];
  /** 做完了还没告诉总控的活。 */ inbox: string[];
  /** 这一轮从什么时候开始。 */ round: number;
  /** 总控问过、等你答的。 */ open?: string;
  /** 你答了，还没送到它手里。 */ reply?: string;
  /** 你叫停的活：下次说话时顺带告诉总控，不为它单独叫醒。 */ quiet?: string[];
  /** 这一轮送进去的话，听说它读到之前先记着。 */ sent?: string[];
  /** 断点仍有没送到的消息，重启时也要等用户。 */ manual?: boolean;
  /** 总控这一轮还没说完。 */ turning?: boolean;
  /** 总控问的那条原样留着，重新打开还能答。 */ asked?: Ask;
  /** 正在生成配音。 */ speaking?: boolean;
  /** 没有进展的连续自动恢复次数。 */ falls?: number;
  /** 缺省是旧版，空名单表示这次没有可续的子任务。 */ interrupted?: string[];
  /** 没做完的活：活的 id → 怎么接着做。 */ held?: Record<string, Held>;
}
/** 没做完的活，重启后要接着做，得记得派给谁、还能换谁。asked：你已经选了等，再断不重复问。 */
export interface Held {
  perm?: Talk["perm"];
  direct?: boolean;
  skillFiles?: string[];
  slot: Slot;
  spare: Slot[];
  look: boolean;
  writes: string[];
  tried: string[];
  asked?: boolean;
}
export const SEND_HISTORY = 128;
export interface Saved {
  /** 和队列一起提交，只保留本段对话最近的发送编号。 */
  sendIds?: string[];
  talk: Talk;
  back: Back;
}
interface Base {
  /** 上次是人选了「停止并退出」：没做完的不自己接着做。 */ quit?: boolean;
  createdRules?: string[];
  floors: Record<string, number>;
  pending: Record<string, string[]>;
  dropped?: string[];
  seen?: string[];
  settings: Settings;
  lanes?: Lane[];
  projects: Project[];
  trusts: Trust[];
  days: Record<string, Record<string, Tokens>>;
}

export const newId = (p: string) => `${p}-${randomBytes(5).toString("hex")}`;
export const dayOf = (at = Date.now()) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const DAY = 86400000;
const read = <T>(file: string): T | undefined => {
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  // 坏了就改名留着，不覆盖：里面是人的对话
  try {
    return JSON.parse(raw) as T;
  } catch {
    try {
      fs.renameSync(file, `${file}.broken-${Date.now()}`);
    } catch {
      /* 留在原处 */
    }
    return undefined;
  }
};
/** 一段对话的状态每次整份重写。派过很多活的有上百 KB，派活时动静又多，压到每秒 200 KB 左右。 */
const gap = (size: number) => Math.min(10_000, size / 200);
const write = (file: string, v: unknown, durable = false, suffix = "") => {
  const tmp = `${file}.${process.pid}${suffix}.tmp`,
    raw = Buffer.from(JSON.stringify(v));
  fs.writeFileSync(tmp, raw, { mode: 0o600 });
  verify(tmp, raw.length, durable);
  fs.renameSync(tmp, file);
  return raw.length;
};
/** 人看得见的那些变化：做到哪一步、谁停下来了、换了什么。变了要马上说、马上存；剩下的（用量、航迹）可以攒一攒。 */
export const pulse = (k: Talk) =>
  JSON.stringify([
    k.state, k.title, k.gone, k.seen, k.end, k.model, k.effort, k.fast, k.ultracode, k.perm, k.native, k.away, k.pause, k.quotaWait, k.lanes, k.stock,
    k.marks.length, k.marks.at(-1), k.rounds.length, k.rounds.at(-1), k.leads?.length, k.ses.length,
    k.jobs.map((j) => [j.id, j.state, j.cut, j.hold, j.blocked, j.worker, j.who]),
  ]);
const IDLE = 5000,
  PAGE = 120,
  BYTES = 300_000,
  WIDE = 1_000_000;
const weigh = (it: Item): number => {
  if (it.t === "say" || it.t === "me") return 80 + Buffer.byteLength(it.text);
  if (it.t === "steps") return it.list.reduce((n, s) => n + 100 + Buffer.byteLength(s.what) + Buffer.byteLength(s.out ?? ""), 60);
  return 200;
};

function scopeKey(x: Trust) {
  return JSON.stringify([x.project, x.who, x.talk]);
}

export function sameScope(a: Trust, b: Trust) {
  return a.project === b.project && a.who === b.who && a.talk === b.talk;
}

export class Store {
  base: Base;
  private readonly received = new Map<string, string>();
  readonly talks = new Map<string, Saved>();
  private readonly threads = new Map<string, Item[]>();
  private readonly touched = new Map<string, number>();
  private expiry?: NodeJS.Timeout;
  private readonly costs = new Map<string, number>();
  private readonly resident = new Map<string, number>();
  /** 等着写的，和最晚什么时候写。 */
  private readonly dirty = new Map<string, { save: (durable: boolean) => void; due: number }>();
  private readonly wrote = new Map<string, { at: number; size: number; pulse: string }>();
  /** 每条线上次写完以后改了什么、续写里作废了多少。 */
  private readonly edits = new Map<string, Edits>();
  // 半秒刷盘可能先于提交；提交仍要同步这些已经从 dirty 移除的文件。
  private readonly unsynced = new Set<string>();
  private readonly deferred = new Map<string, (() => void)[]>();
  private readonly resetAfterSave = new Set<string>();
  private readonly waste = new Map<string, number>();
  /** 每条线改过几次。从盘上读一页是异步的，读完发现中途改过就重读。 */
  private readonly turns = new Map<string, number>();
  /** 正往前翻的几条线读到了哪儿，接着翻不用从末尾重来。 */
  private readonly readers = new Map<string, Reader>();
  private timer?: NodeJS.Timeout;
  private alarm = 0;
  /** 删掉的。还在路上的写入到了也不算，免得又写回去。 */
  private readonly gone = new Set<string>();
  private frozen = false;
  constructor(
    readonly dir: string,
    readonly push: (p: Push) => void,
    private readonly log: (s: string) => void = () => undefined,
  ) {
    for (const d of ["", "talks", "threads"]) fs.mkdirSync(path.join(dir, d), { recursive: true, mode: 0o700 });
    const at = path.join(dir, "state.json"),
      bak = `${at}.bak`;
    const good = (f: string) => {
      const v = read<Partial<Base>>(f);
      return v && typeof v === "object" && !Array.isArray(v) ? v : undefined;
    };
    let b = good(at);
    // 项目、分工表、设置都在这一个文件里。读得出就留一份备用的，读不出就用上一份
    if (b)
      try {
        write(bak, b);
      } catch (e) {
        this.log(`留不下备用的 state.json：${(e as Error).message}`);
      }
    else if ((b = good(bak))) {
      b.trusts = [];
      this.log("state.json 读不出来，用了上一次打开时的那份");
    }
    else b = {};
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
    // 撤销时主文件写不进，独立留下失效编号。读不到撤销记录时也不能自动放行。
    try {
      const revoked = new Set(fs.readFileSync(path.join(dir,"revoked"),"utf8").split("\n"));
      this.base.trusts = this.base.trusts.filter(x=>!revoked.has(x.id));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") this.base.trusts = [];
    }
    const settings = this.base.settings;
    if (settings.handoff !== undefined) {
      if (settings.handoff === false) (settings.sync ??= {}).claude = "manual";
      delete settings.handoff;
      this.saveBase();
    }
    const old = dayOf(Date.now() - 31 * DAY);
    for (const k of Object.keys(this.base.days)) if (k < old) delete this.base.days[k];
    const projectIds = new Set(this.base.projects.map((p) => p.id));
    const folder = path.join(dir, "talks");
    for (const f of fs.readdirSync(folder)) {
      if (!f.endsWith(".json")) continue;
      const s = read<Saved>(path.join(folder, f));
      if (!s?.talk?.id) continue;
      if (!projectIds.has(s.talk.project)) {
        this.log("对话缺少对应项目，已保留状态和正文文件");
        continue;
      }
      // 删掉的留七天，反悔还来得及
      if (s.talk.gone === "deleted" && Date.now() - s.talk.touched > 7 * DAY) {
        this.erase(s.talk);
        continue;
      }
      if (s.talk.gone === "deleted" || !Array.isArray(s.sendIds)) delete s.sendIds;
      else {
        s.sendIds = s.sendIds.slice(-SEND_HISTORY).filter(validSendId);
        for (const sid of s.sendIds) this.received.set(s.talk.project + "/" + sid, s.talk.id);
      }
      s.talk.rounds ??= [];
      this.talks.set(s.talk.id, s);
    }
  }
  private logOf = (id: string) => path.join(this.dir, "threads", `${id}.log`);
  sent(project: string, sid: string) {
    return this.received.get(project + "/" + sid);
  }
  // 从查重到提交都同步完成，提交失败时延后重写也不能带上这个编号。
  commitSend(s: Saved, sid?: string) {
    if (sid === undefined) return this.commit(s);
    const before = s.sendIds;
    s.sendIds = [...(before ?? []), sid].slice(-SEND_HISTORY);
    let saved = false;
    try {
      saved = this.commit(s);
      if (saved) {
        if (before?.length === SEND_HISTORY) this.received.delete(s.talk.project + "/" + before[0]);
        this.received.set(s.talk.project + "/" + sid, s.talk.id);
      }
      return saved;
    } finally {
      if (!saved) s.sendIds = before;
    }
  }
  private forgetSends(s: Saved) {
    for (const sid of s.sendIds ?? []) this.received.delete(s.talk.project + "/" + sid);
    delete s.sendIds;
  }
  private turn(id: string) {
    this.turns.set(id, (this.turns.get(id) ?? 0) + 1);
    this.readers.delete(id);
  }
  private file = (kind: "talks" | "threads", id: string) => path.join(this.dir, kind, `${id}.json`);
  private erase(t: Talk) {
    for (const id of [t.id, ...t.ses.map((s) => s.id)]) {
      this.unsynced.delete(this.file("threads", id));
      this.unsynced.delete(this.logOf(id));
      this.forget(id);
    }
    for (const f of [this.file("talks", t.id), this.file("threads", t.id), ...t.ses.map((s) => this.file("threads", s.id))]) {
      this.gone.add(f);
      this.dirty.delete(f);
      this.wrote.delete(f);
      fs.rmSync(f, { force: true });
    }
    for (const id of [t.id, ...t.ses.map((s) => s.id)]) {
      this.turn(id);
      fs.rmSync(this.logOf(id), { force: true });
    }
  }
  /** 存一次，之后的改动都不要了。 */
  freeze() {
    this.flush();
    this.frozen = true;
    clearTimeout(this.retryTrust);
    clearTimeout(this.timer);
    clearTimeout(this.expiry);
    this.readers.clear();
  }
  private later(file: string, save: (durable: boolean) => void, from = 0) {
    if (this.frozen || this.gone.has(file)) return;
    this.dirty.set(file, { save, due: Math.min(Math.max(Date.now() + 500, from), this.dirty.get(file)?.due ?? Infinity) });
    this.arm();
  }
  private arm() {
    let due = Infinity;
    for (const d of this.dirty.values()) due = Math.min(due, d.due);
    if (this.timer && due === this.alarm) return;
    clearTimeout(this.timer);
    this.alarm = due;
    this.timer = due < Infinity ? setTimeout(() => this.flush(false), Math.max(0, due - Date.now())) : undefined;
  }
  private saveJson(file: string, v: unknown, durable: boolean, pulse = "") {
    const size = write(file, v, durable, this.writingTrust && v === this.base ? ".base" : "");
    this.dirty.delete(file);
    this.wrote.set(file, { at: Date.now(), size, pulse });
  }
  private saveThread(id: string, durable: boolean) {
    if (this.deferred.has(id)) this.requireThread(id);
    const base = this.file("threads", id),
      log = this.logOf(id),
      items = this.threads.get(id)!,
      edits = this.edits.get(id),
      size = this.costs.get(id) ?? 0,
      waste = this.waste.get(id) ?? 0;
    // 作废的攒多了才合并，平时只写变了的
    const merge = waste > 1 << 20 && waste > (size - waste) / 2;
    let retired = true;
    if (edits && !edits.full && !merge && size > WHOLE) {
      const l = edits.lines(items);
      if (l.text) {
        if (durable && this.unsynced.has(base)) {
          syncFile(base);
          this.unsynced.delete(base);
        }
        this.costs.set(id, size + extendLog(base, log, l.text, durable));
        if (durable) this.unsynced.delete(log);
        else this.unsynced.add(log);
      }
      this.waste.set(id, waste + l.waste);
    } else {
      const result = rewrite(base, log, items, durable);
      this.unsynced.delete(log);
      if (durable) this.unsynced.delete(base);
      else this.unsynced.add(base);
      retired = result.retired;
      this.costs.set(id, result.size);
      this.waste.delete(id);
    }
    this.edits.delete(id);
    if (!retired) this.changes(id).full = true;
    this.dirty.delete(base);
    this.turn(id);
    if (this.resetAfterSave.delete(id)) this.push({ t: "thread-reset", thread: id });
  }
  /** 需要先让界面看见的输入用同步写，避免确认后进程崩溃丢掉记录。 */
  private now(file: string, save: (durable: boolean) => void) {
    if (this.frozen || this.gone.has(file)) return;
    try {
      save(true);
    } catch (e) {
      // 磁盘满之类的不能让后台跟着倒：留在待写里，隔一会儿再试
      this.log(`写不进 ${path.basename(file)}：${(e as NodeJS.ErrnoException).code ?? "IO"}`);
      this.later(file, save);
    }
  }
  /** all：不管到没到时候，全写下去。 */
  flush(all = true) {
    clearTimeout(this.timer);
    this.timer = undefined;
    const now = Date.now(),
      body = (f: string) => path.basename(path.dirname(f)) === "threads";
    let until: number | undefined;
    for (const [f, d] of [...this.dirty].sort(([a], [b]) => +body(b) - +body(a))) {
      // 即使退出时强制写盘，正文写失败也不能把同步游标存到它前面。
      if (!body(f)) {
        const id = path.basename(f, ".json");
        const text = this.talks.has(id) && this.dirty.get(this.file("threads", id));
        if (text) {
          d.due = Math.max(d.due, text.due);
          continue;
        }
      }
      if (!all && d.due > now) continue;
      // 多段对话同时刷盘时，在文件之间让出事件循环。arm 会立即续写到期项，强制落盘仍一次写完。
      if (!all) {
        until ??= performance.now() + 8;
        if (performance.now() >= until) break;
      }
      try {
        d.save(false);
      } catch (e) {
        d.due = now + 3000;
        this.log(`写不进 ${path.basename(f)}：${(e as NodeJS.ErrnoException).code ?? "IO"}`);
      }
    }
    this.trim();
    this.arm();
  }
  private writingTrust = false;
  private trustWrites = Promise.resolve();
  private retryTrust?: NodeJS.Timeout;

  /** 授权先写候选快照。异步写入期间普通设置仍可变，不能用旧快照盖掉更新。 */
  private persistTrust(change?: (base:Base)=>void, valid = () => true,
    check?: () => Promise<boolean>, publish?: () => void) {
    const file = path.join(this.dir, "state.json"), tmp = file + "." + process.pid + ".tmp";
    const task = this.trustWrites.then(async () => {
      this.writingTrust = true;
      let published = false;
      try {
        while (!this.frozen && valid()) {
          const before = JSON.stringify(this.base);
          const next = JSON.parse(before) as Base;
          change?.(next);
          const raw = JSON.stringify(next);
          const handle = await fs.promises.open(tmp, "w", 0o600);
          try {
            await handle.writeFile(raw);
            if ((await handle.stat()).size !== Buffer.byteLength(raw)) throw Error("Incomplete write");
            await handle.sync();
          } finally { await handle.close(); }
          if (check && !await check()) return false;
          // 最后一次检查到放行之间不能插进停止或删除。只在本机数据目录内同步换名。
          if (this.frozen || !valid()) return false;
          if (JSON.stringify(this.base) !== before) continue;
          fs.renameSync(tmp, file);
          change?.(this.base);
          this.dirty.delete(file);
          published = true;
          publish?.();
          return true;
        }
        return false;
      } catch (e) {
        if (published) throw e;
        this.log("写不进 state.json：" + ((e as NodeJS.ErrnoException).code ?? "IO"));
        return false;
      } finally { this.writingTrust = false; }
    });
    this.trustWrites = task.then(() => undefined, () => undefined);
    return task;
  }

  /** 新目录和撤销旧授权必须在同一次换名中生效。 */
  rebind(project:Project, next:Project, publish: () => void) {
    const before = JSON.stringify(project);
    return this.persistTrust(base => {
      const target = base.projects.find(p => p.id === project.id)!;
      Object.assign(target, next);
      delete target.diskProblem;
      delete target.lost;
      if (base.dropped) base.dropped = base.dropped.filter(x => x !== next.path);
      base.trusts = base.trusts.filter(x => x.project !== project.id &&
        (!x.talk || this.talks.get(x.talk)?.talk.project !== project.id));
    }, () => this.project(project.id) === project && JSON.stringify(project) === before &&
      !this.base.projects.some(p => p !== project && p.path === next.path), undefined, publish);
  }

  // 只拦收回前已接收的决定，重启后没有在途请求。
  private readonly withdrawals = new Map<string, number>();
  trustVersion(trust: Trust) {
    return this.withdrawals.get(scopeKey(trust)) ?? 0;
  }

  async grant(trust: Trust, valid: () => boolean, check: () => Promise<boolean>, publish: () => void, version: number) {
    const withdrawn = () => this.trustVersion(trust) !== version;
    if (!await this.persistTrust(base => {
      const prior = base.trusts.find(x => sameScope(x,trust));
      if (prior) trust.id = prior.id;
      base.trusts = base.trusts.filter(x => !sameScope(x,trust));
      base.trusts.push(trust);
    }, () => !withdrawn() && valid(), check, publish)) {
      const text = withdrawn() ? t("授权刚被收回，请重新选择") : valid() ? t("授权未保存，请检查磁盘空间后重试") : t("此请求已处理或已过期");
      this.push({t:"oops", text});
      throw Error(text);
    }
    this.push({t:"set", trusts:this.base.trusts});
  }

  revoke(match: (x: Trust) => boolean) {
    const removed = this.base.trusts.filter(match);
    if (!removed.length) return;
    for (const x of removed) this.withdrawals.set(scopeKey(x),this.trustVersion(x)+1);
    this.base.trusts = this.base.trusts.filter(x=>!match(x));
    return this.persistTrust().then(async saved => {
      if (!saved) {
        try {
          await fs.promises.appendFile(path.join(this.dir,"revoked"), removed.map(x=>x.id+"\n").join(""), {mode:0o600,flush:true});
        } catch { /* 主目录也不可写，继续重试 */ }
        this.retryRevocation();
        const text = t("已暂停免确认，收回尚未保存，正在重试");
        this.push({t:"oops",text});
        throw Error(text);
      }
      this.push({t:"set",trusts:this.base.trusts});
    });
  }

  private retryRevocation() {
    if (this.retryTrust || this.frozen) return;
    this.retryTrust = setTimeout(async () => {
      this.retryTrust = undefined;
      if (await this.persistTrust()) this.push({t:"set",trusts:this.base.trusts});
      else this.retryRevocation();
    },3000).unref();
  }

  saveBase() {
    const file = path.join(this.dir, "state.json");
    this.later(file, (durable) => this.saveJson(file, this.base, durable));
  }

  commitBase() {
    if (this.frozen) return false;
    try {
      this.saveJson(path.join(this.dir, "state.json"), this.base, true);
      return true;
    } catch {
      return false;
    }
  }

  project = (id: string) => this.base.projects.find((p) => p.id === id);
  saveProject(p: Project, durable = false) {
    if (durable) {
      if (!this.commitBase()) return false;
    } else this.saveBase();
    this.push({ t: "project", project: p });
    return true;
  }
  dropProject(id: string) {
    this.base.projects = this.base.projects.filter((p) => p.id !== id);
    const revoked = this.revoke(x => x.project === id || (!!x.talk && this.talks.get(x.talk)?.talk.project === id));
    for (const s of [...this.talks.values()])
      if (s.talk.project === id) {
        this.forgetSends(s);
        this.talks.delete(s.talk.id);
        this.erase(s.talk);
      }
    this.saveBase();
    this.push({ t: "project-gone", id });
    return revoked;
  }
  /** 只去掉群游里的这条记录（比如误接进来的一段），那一家的会话不动。 */
  revokeTalk(id: string) {
    return this.revoke(x=>x.talk===id);
  }
  dropTalk(id: string) {
    void this.revokeTalk(id)?.catch(() => {});
    const s = this.talks.get(id);
    if (!s) return;
    this.forgetSends(s);
    this.talks.delete(id);
    this.erase(s.talk);
    this.push({ t: "talk-gone", id });
  }
  // 排队、交回、没做完的活丢了要重做，不能跟着用量一起攒
  private pulse = ({ talk, back }: Saved) =>
    pulse(talk) + JSON.stringify([back.queue, back.inbox, back.reply, back.open, back.turning, back.manual, back.sent, back.interrupted, back.falls, Object.keys(back.held ?? {})]);
  saveTalk(s: Saved, quiet = false, durable = false) {
    if (this.gone.has(this.file("talks", s.talk.id))) return;
    if (s.talk.gone === "deleted" && s.sendIds?.length) {
      // 删除后可立即复用编号，不能让旧对话在重启后抢回去。
      this.forgetSends(s);
      durable = true;
    }
    this.talks.set(s.talk.id, s);
    const file = this.file("talks", s.talk.id);
    const thread = this.file("threads", s.talk.id);
    const pending = durable && (!s.back.manual || s.back.cursor) && this.dirty.get(thread);
    if (pending) this.now(thread, pending.save);
    const save = (hard: boolean) => this.saveJson(file, s, hard, this.pulse(s));
    if (durable && !(pending && this.dirty.has(thread))) this.now(file, save);
    else {
      const last = this.wrote.get(file);
      this.later(file, save, last && last.pulse === this.pulse(s) ? last.at + gap(last.size) : 0);
    }
    if (!quiet) this.push({ t: "talk", talk: s.talk });
  }

  /**
   * 先正文（这段对话的，和另外给的几条线的）、再项目表、最后才是这段对话的状态，都同步写下去。
   * 有一样没写进去就返回 false，后面的也不写：状态不能跑到正文前面，调用的人据此决定能不能往下走。
   */
  commit(s: Saved, ...threads: string[]): boolean {
    if (this.frozen || this.gone.has(this.file("talks", s.talk.id))) return false;
    for (const id of new Set([s.talk.id, ...threads])) {
      const f = this.file("threads", id);
      if (this.gone.has(f)) return false;
      if (this.deferred.has(id)) {
        this.thread(id);
        if (this.deferred.has(id)) return false;
      }
      const d = this.dirty.get(f);
      if (d) this.now(f, d.save);
      if (this.dirty.has(f)) return false;
      for (const file of [f, this.logOf(id)]) {
        if (!this.unsynced.has(file)) continue;
        try {
          syncFile(file);
          this.unsynced.delete(file);
        } catch {
          return false;
        }
      }
    }
    const state = path.join(this.dir, "state.json");
    this.now(state, hard => this.saveJson(state, this.base, hard));
    if (this.dirty.has(state)) return false;
    this.saveTalk(s, true, true);
    return !this.dirty.has(this.file("talks", s.talk.id));
  }

  cachedThread(id: string) {
    return this.threads.get(id);
  }
  /** 搜索逐条读，不挤占浏览缓存，也不改动坏文件。等待磁盘时可能刚好发生编辑或删除。 */
  async peek(id: string, enough?: (row: Item) => boolean): Promise<Item[] | undefined> {
    if (this.deferred.has(id)) return this.requireThread(id);
    const live = this.threads.get(id);
    if (live) return live;
    const file = this.file("threads", id);
    if (this.gone.has(file)) return;
    const turn = this.turns.get(id),
      out: Item[] = [];
    try {
      for await (const { row } of backward(file, this.logOf(id))) {
        out.push(row);
        if (enough?.(row)) break;
      }
    } catch (e) {
      if (this.gone.has(file)) return;
      if ((e as NodeJS.ErrnoException).code && this.turns.get(id) === turn) throw this.unavailable();
      if (this.turns.get(id) === turn && !this.threads.has(id)) {
        const { items } = this.readBody(id, true);
        return items.length ? items : undefined;
      }
    }
    if (this.gone.has(file)) return;
    if (this.turns.get(id) !== turn) return this.threads.get(id) ?? this.readBody(id, true).items;
    return this.threads.get(id) ?? out.reverse();
  }

  private unavailable() {
    return new Error(t("暂时读不到对话，请重试"));
  }
  private readBody(id: string, look = false) {
    try {
      return load(this.file("threads", id), this.logOf(id), look);
    } catch {
      throw this.unavailable();
    }
  }
  private requireThread(id: string) {
    const items = this.thread(id);
    if (this.deferred.has(id)) throw this.unavailable();
    return items;
  }
  /** 读不全时只排动作。导入也要等原文齐了再判断是增量还是重建。 */
  defer(id: string, retry: () => void) {
    const queue = this.deferred.get(id);
    if (!queue) return false;
    queue.push(retry);
    this.resetAfterSave.add(id);
    this.keep(id);
    return true;
  }
  thread(id: string): Item[] {
    let v = this.threads.get(id);
    const cold = !v;
    if (!v) {
      const file = this.file("threads", id);
      if (this.gone.has(file)) return [];
      let got;
      try {
        got = this.readBody(id);
      } catch {
        if (!this.deferred.has(id)) {
          this.deferred.set(id, []);
          this.log("暂时读不到对话，等待重试");
        }
        // 同步调用方还包括引擎回调。空数组只供本次调用，不进入缓存、分页或写盘。
        return [];
      }
      v = got.items;
      this.readers.delete(id);
      this.resident.set(id, threadBytes(v));
      this.costs.set(id, got.size);
      this.waste.set(id, got.waste);
      if (got.retired) this.changes(id).full = true;
      if (got.full) {
        this.threads.set(id, v);
        this.changes(id).full = true;
        this.keep(id);
      }
    }
    this.touch(id, v);
    const queue = this.deferred.get(id);
    if (queue) {
      this.deferred.delete(id);
      for (const apply of queue) apply();
      v = this.threads.get(id)!;
    }
    if (cold) this.trim(id);
    return v;
  }

  /**
   * 末尾一页；给了 before 就是它前面的一页。不在内存里时从文件末尾往前读，不解析更早的，也不进浏览缓存。
   * want：不管在不在这一页里都要的几条，另放在 wait 里。
   */
  async tail(id: string, o: { before?: string; limit?: number; want?: string[] } = {}): Promise<ThreadPage> {
    if (this.deferred.has(id)) this.requireThread(id);
    const limit = Math.min(1000, Math.max(1, Math.floor(o.limit ?? PAGE) || PAGE)),
      bytes = limit > PAGE ? WIDE : BYTES;
    for (let tries = 0; tries < 3 && !this.threads.has(id); tries++) {
      if (this.gone.has(this.file("threads", id))) return { items: [] };
      const turn = this.turns.get(id) ?? 0;
      try {
        const page = await this.cold(id, turn, limit, bytes, o.before),
          missing = new Set(o.want?.filter((x) => !page.items.some((i) => i.id === x)));
        if (missing.size && page.more) {
          const wait: Item[] = [];
          for await (const { row } of backward(this.file("threads", id), this.logOf(id)))
            if (missing.delete(row.id)) {
              wait.unshift(row);
              if (!missing.size) break;
            }
          if (wait.length) page.wait = wait;
        }
        if ((this.turns.get(id) ?? 0) === turn) return page;
      } catch (e) {
        if ((this.turns.get(id) ?? 0) === turn && (e as NodeJS.ErrnoException).code) throw this.unavailable();
        // 中途改过就重读；没改过是文件本身对不上，交给整份读处理
        if ((this.turns.get(id) ?? 0) === turn) break;
      }
    }
    const l = this.threads.get(id) ?? this.requireThread(id);
    if (this.threads.has(id)) this.touch(id, l);
    let end = l.length;
    if (o.before !== undefined && (end = l.findLastIndex((x) => x.id === o.before)) < 0) return { items: [], lost: true };
    let start = end;
    for (let n = 0; start > 0 && end - start < limit && n < bytes; ) n += weigh(l[--start]!);
    const want = new Set(o.want),
      wait = want.size ? l.slice(0, start).filter((x) => want.has(x.id)) : [];
    return { items: l.slice(start, end), ...(start ? { more: true } : {}), ...(wait.length ? { wait } : {}) };
  }
  private async cold(id: string, turn: number, limit: number, bytes: number, before?: string): Promise<ThreadPage> {
    let r = this.readers.get(id);
    this.readers.delete(id);
    const newest = before !== undefined && r?.newest === before;
    const index = newest ? -1 : r?.page.findIndex(x => x.row.id === before) ?? -1;
    if (r && r.turn === turn && (newest || index >= 0)) {
      // 手机回包有独立的字节上限。上一页没装下的先交回，避免每翻一页都从文件末尾重扫。
      for (let i = r.page.length - 1; i > index; i--) r.pending.push(r.page[i]!);
      r.page = [];
    } else {
      r = { turn, page: [], pending: [], touched: 0, bytes: 0, rows: backward(this.file("threads", id), this.logOf(id)) };
      r.next = (await r.rows.next()).value ?? undefined;
      if (before !== undefined) {
        while (r.next && r.next.row.id !== before) r.next = (await r.rows.next()).value ?? undefined;
        if (!r.next) return { items: [], lost: true };
        r.next = (await r.rows.next()).value ?? undefined;
      }
    }
    for (let n = 0; (r.pending.length || r.next) && r.page.length < limit && n < bytes; ) {
      const row = r.pending.pop() ?? r.next!;
      r.page.push(row);
      n += row.size;
      if (row === r.next) r.next = (await r.rows.next()).value ?? undefined;
    }
    const items = r.page.map(x => x.row).reverse();
    if (!r.next && !r.pending.length) return { items };
    if ((this.turns.get(id) ?? 0) === turn && !this.threads.has(id) && !this.frozen) {
      // 最新一条只可能当游标，不会再补发正文。一页只有一条超长输出时尤其省。
      r.newest = r.page.shift()!.row.id;
      r.bytes = readerBytes(r);
      r.touched = Date.now();
      this.readers.delete(id);
      this.readers.set(id, r);
      trimReaders(this.readers, r.touched - IDLE);
      this.scheduleExpiry();
    }
    return { items, more: true };
  }
  /** 界面要的一页：末尾那页另带页外还在排队的话，和这一轮在页外走了几步。 */
  async view(id: string, o: { before?: string; limit?: number }): Promise<ThreadPage> {
    const s = this.talks.get(id),
      page = await this.tail(id, { ...o, ...(o.before === undefined && s?.back.queue.length ? { want: s.back.queue } : {}) }),
      l = this.threads.get(id),
      from = s?.talk.rounds.at(-1)?.from;
    if (page.more && l && from !== undefined) {
      const first = l.lastIndexOf(page.items[0]!);
      let n = 0;
      for (let i = first - 1; i >= 0; i--) {
        const it = l[i]!;
        if (it.t === "steps" && it.at >= from) n += it.list.length;
      }
      page.steps = { from, n };
    }
    return page;
  }

  private touch(id: string, items: Item[]) {
    this.threads.delete(id);
    this.threads.set(id, items);
    this.touched.set(id, Date.now());
    this.scheduleExpiry();
  }

  // 界面按需拉取正文，没有关闭通知。全池只用一个定时器，空缓存不轮询。
  private scheduleExpiry() {
    if (this.expiry || this.frozen || (!this.threads.size && !this.readers.size)) return;
    this.expiry = setTimeout(() => {
      this.expiry = undefined;
      this.trim();
      this.scheduleExpiry();
    }, IDLE).unref();
  }

  private forget(id: string) {
    this.deferred.delete(id);
    this.resetAfterSave.delete(id);
    this.threads.delete(id);
    this.touched.delete(id);
    this.costs.delete(id);
    this.resident.delete(id);
    this.edits.delete(id);
    this.waste.delete(id);
  }

  private trim(keep?: string) {
    let size = 0;
    for (const n of this.resident.values()) size += n;
    const cutoff = Date.now() - IDLE;
    trimReaders(this.readers, cutoff);
    const over = () => this.threads.size > 24 || size > CACHE_BYTES;
    const oldest = this.threads.keys().next().value;
    if (oldest === undefined || (!over() && this.touched.get(oldest)! > cutoff)) return;
    const active = new Set<string>();
    for (const { talk, back } of this.talks.values()) {
      if (
        talk.state === "done" &&
        !back.queue.length &&
        !back.open &&
        !back.turning &&
        !back.speaking &&
        !talk.jobs.some((j) => j.state !== "done")
      )
        continue;
      active.add(talk.id);
      for (const ses of talk.ses) active.add(ses.id);
    }
    // 刚用过的那条就算自己超了上限也先留着，不然每写一次盘就要把整份再读回来
    const last = [...this.threads.keys()].at(-1)!;
    if (this.touched.get(last)! > cutoff) keep ??= last;
    for (const id of this.threads.keys()) {
      if (!over() && this.touched.get(id)! > cutoff) break;
      if (id === keep || active.has(id) || this.dirty.has(this.file("threads", id))) continue;
      size -= this.resident.get(id) ?? 0;
      this.forget(id);
    }
  }
  private changes(id: string) {
    let e = this.edits.get(id);
    if (!e) this.edits.set(id, (e = new Edits()));
    return e;
  }
  private resize(id: string, delta: number) {
    const size = this.resident.get(id);
    if (size !== undefined) this.resident.set(id, size + delta);
  }
  private keep(id: string, durable = false) {
    const file = this.file("threads", id),
      save = (hard: boolean) => this.saveThread(id, hard);
    this.turn(id);
    if (durable) this.now(file, save);
    else this.later(file, save);
  }
  item(id: string, it: Item, durable = false) {
    const list = this.thread(id);
    if (this.defer(id, () => this.item(id, it))) return;
    const old = putRow(list, it, (old) => old.at !== it.at),
      moved = !old || old.at !== it.at;
    this.resize(id, itemBytes(it) - (old ? itemBytes(old) : 0));
    this.changes(id).remember(it.id, old);
    this.changes(id).row(it.id, moved, !!old);
    this.keep(id, durable);
    if (durable && this.dirty.has(this.file("threads", id))) {
      this.resetAfterSave.add(id);
      this.push({ t: "oops", text: t("对话还没保存，将自动重试") });
      return;
    }
    this.push({ t: "item", thread: id, item: it, ...(moved ? {} : { old: true }) });
  }
  replace(id: string, items: Item[]) {
    if (this.gone.has(this.file("threads", id))) return;
    // 故障期间交来的快照可能只含新增的部分，不能用它删除任何旧行。
    if (this.defer(id, () => {
      const all = this.thread(id).slice();
      for (const item of items) putRow(all, item, old => old.at !== item.at);
      this.replace(id, all);
    })) return;
    forgetRows(items);
    this.resident.set(id, threadBytes(items));
    this.touch(id, items);
    this.changes(id).full = true;
    this.keep(id);
    // 只通知读者重新取这一条线，避免导入历史时广播两遍完整对话。
    this.push({ t: "thread-reset", thread: id });
  }
  unitem(id: string, item: string) {
    const list = this.thread(id);
    if (this.defer(id, () => this.unitem(id, item))) return;
    const old = removeRow(list, item);
    if (old) {
      this.resize(id, -itemBytes(old));
      this.changes(id).remember(item, old);
      this.changes(id).gone(item);
    }
    this.keep(id);
    this.push({ t: "item-gone", thread: id, id: item });
  }
  add(id: string, item: string, text: string) {
    const it = atId(this.thread(id), item);
    if (this.defer(id, () => this.add(id, item, text))) return;
    if (it?.t !== "say") return;
    this.changes(id).remember(item, it);
    const from = it.text.length;
    it.text += text;
    this.resize(id, Buffer.byteLength(text));
    this.changes(id).text(item, from);
    this.keep(id);
    this.push({ t: "add", thread: id, id: item, from, text });
  }
  step(id: string, item: string, step: Step) {
    const it = atId(this.thread(id), item);
    if (this.defer(id, () => this.step(id, item, step))) return;
    if (it?.t !== "steps") return;
    this.changes(id).remember(item, it);
    const old = putRow(it.list, step);
    this.resize(id, stepBytes(step) - (old ? stepBytes(old) : 0));
    this.changes(id).step(item, step.id, !!old);
    this.keep(id);
    this.push({ t: "step", thread: id, id: item, step });
  }
  /** 用掉的 token：记到这段对话、这个项目的这一天、这个成员的这一天。 */
  spend(s: Saved, who: string, d: Tokens, at = Date.now()) {
    if (!d.in && !d.read && !d.write && !d.out) return;
    s.talk.tokens[who] = plus(s.talk.tokens[who] ?? none(), d);
    const day = dayOf(at),
      old = dayOf(Date.now() - 31 * DAY);
    if (day < old) return;
    const p = this.project(s.talk.project),
      row = (this.base.days[day] ??= {});
    row[who] = plus(row[who] ?? none(), d);
    if (p) {
      p.spend[day] = (p.spend[day] ?? 0) + total(d);
      for (const k of Object.keys(p.spend)) if (k < old) delete p.spend[k];
    }
    this.saveBase();
  }
}
