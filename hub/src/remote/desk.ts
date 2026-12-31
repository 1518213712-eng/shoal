import { askJobs } from "../../../product/asks";
import type { NotifyCalls } from "../../../product/extras";
import type { Clip, TrayCalls, TrayFrom } from "../../../product/tray";
import { Carry } from "../carry";
import type { ClipAuto, Given } from "../carry/auto";
import { Refusal } from "../carry/files";
import type { Tray, TrayGuest } from "../tray";
import { PowerError } from "../power/actions";
import { language } from "../language";
import { IMAGE_MAX } from "../carry/link";
import fs from "node:fs";
import path from "node:path";
import { validSendId, codexOnly, CODEX_EFFORTS, LEADS, TALK_MOST, unread, workerEffort, type AppState, type Calls, type Item, type Lang, type Member, type Push, type Step, type Talk, type ThreadPage, type WorkerLane, type WorkerSlot } from "../../../product/contract";
import { FRAME_MAX, OPEN, PAGE, type BackMsg, type CallMsg, type Desk, type DeskCalls, type DeskItem, type DeskLane, type DeskPush, type DeskSlot, type DeskTalk, type JobCount, type LanePick, type OpenCall, type PushMsg } from "../../../product/desk";
import { t } from "../../../product/i18n";
import { keysOf, nth } from "../../../product/names";
import { cleanTerminalText } from "../../../product/prose";
import { DeskFiles, type Uploads } from "./desk-files";
import type { Finder } from "../pool/find";
import { memberName, reading, week } from "./desk-quota";

type State = Pick<AppState, "members" | "projects" | "talks" | "asks" | "settings"> & Partial<Pick<AppState, "lanes" | "days">>;
type Power = Extract<keyof DeskCalls, "wake" | `power.${string}`>;
type Handler<A, B> = (a: A) => B | Promise<B>;
export interface DeskOptions {
  state(): State;
  calls: { [K in Exclude<OpenCall, "talk.find"> | "member.check"]: Handler<Calls[K][0], Calls[K][1]> };
  finder?: Pick<Finder, "find" | "cancel">;
  disconnected?(session: DeskSession): void;
  subscribe(fn: (p: Push) => void): () => void;
  thread(id: string): Item[];
  /** 末尾一页，或 before 前面的一页：不必读完整段对话。 */
  tail?(id: string, o: { before?: string; limit?: number }): Promise<ThreadPage>;
  /** 列表不能为每段对话去读盘。 */
  cached?(id: string): Item[] | undefined;
  root(project: string): string | undefined;
  home: string;
  uploads?: Uploads;
  owner?: string;
  mac: Desk["mac"];
  sent?(project: string, sid: string): string | undefined;
  now(): number;
  log(line: string): void;
  push(msg: PushMsg): void;
  /** from 每次现问：这台设备的名字和编号连上以后才定。 */
  tray?: { tray: Pick<Tray, "remote" | "full" | "thumb" | "drop">; from(): TrayFrom };
  clip?: Pick<ClipAuto, "current" | "put">;
  notify?: <K extends keyof NotifyCalls>(op: K, arg: NotifyCalls[K][0]) => Promise<NotifyCalls[K][1]>;
  opened?(lang?: Lang): void;
  power?: { [K in Power]?: Handler<DeskCalls[K][0], DeskCalls[K][1]> };
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error();
}
function shape(a: object, keys = "") {
  check(a && typeof a === "object" && Object.getPrototypeOf(a) === Object.prototype);
  const allowed = keys ? keys.split(" ") : [];
  check(Object.entries(a).every(([k, v]) => allowed.includes(k) && v !== undefined));
}
const string = (x: unknown, max: number) => typeof x === "string" && x.length > 0 && x.length <= max && !/[\x00-\x1f]/.test(x) && !!x.trim();
const id = (x: unknown) => string(x, 128);
const prose = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= FRAME_MAX && !/\0|\p{Cs}/u.test(x);
const flag = (x: unknown) => x === undefined || typeof x === "boolean";
const bytes = (x: unknown) => Buffer.byteLength(JSON.stringify(x));
const available = (s: State, k: Talk) => k.gone !== "deleted" && s.projects.some(p => !p.quiet && p.id === k.project);
function talk(s: State, key: unknown) {
  const k = s.talks.find(k => k.id === key);
  check(id(key) && k && available(s, k));
  return k;
}
function member(s: State, key: string) {
  const m = s.members.find(m => m.id === key);
  check(id(key) && m && !m.tool);
  return m;
}
function model(m: Member, key: string) {
  check(string(key, 256) && (m.agent?.model === key || m.models.some(x => x.id === key)));
}
function job(k: Talk, key: string) {
  const j = k.jobs.find(j => j.id === key);
  check(id(key) && j && !j.ext && j.state !== "done");
  return j;
}
const parent = (s: State, m?: Member) => m?.agent ? s.members.find(x => x.id === m.agent!.of) : m;
const lead = (s: State, m: Member) => !m.tool && LEADS.some(h => h === parent(s, m)?.harness);

/** 手机能换的只有这两种。要分工，这段的总控得当得了总控。 */
const divides = (s: State, mode: unknown, boss: string) => mode === "solo" || mode === "split" && lead(s, member(s, boss));

/** 这一格真正用的模型：自建成员只有自己那个，没写的按头一个算。和 pool 的 modelOf 一样。 */
const real = (m: Member, model?: string) => m.agent?.model ?? model ?? m.models[0]?.id;
/** 这个模型声明了哪几档。 */
function levels(s: State, m: Member, model?: string) {
  const key = real(m, model);
  return ((parent(s, m) ?? m).models.find(x => x.id === key) ?? m.models.find(x => x.id === key))?.efforts;
}
/** 这位接活时能不能用这个模型、这一档。规矩和 pool 的 supportsWorkerEffort 一样。 */
function fits(s: State, m: Member, { model, effort }: Pick<WorkerSlot, "model" | "effort">) {
  if (model !== undefined && m.agent?.model !== model && !m.models.some(x => x.id === model)) return false;
  if (effort === undefined) return true;
  const base = parent(s, m) ?? m, efforts = levels(s, m, model);
  if (codexOnly(effort)) return base.kind === "sub" && base.harness === "codex" && !!efforts?.includes(effort);
  // Claude 订阅有时不给能力清单，普通档照样能用。
  return workerEffort(effort) && (efforts?.length ? efforts.includes(effort) : base.kind === "sub" && base.harness === "claude");
}
/** 给手机看的一格。它原样发回来必须能过 seats，所以用不了的模型和强度先去掉；工具和不在的成员不给。 */
function seat(s: State, x: WorkerSlot): DeskSlot | undefined {
  const m = s.members.find(m => m.id === x.who && !m.tool);
  if (!m) return;
  const model = (!m.agent || x.model === m.agent.model) && fits(s, m, { model: x.model }) ? x.model : undefined;
  // 档位清单一时没取到时，存着的 Ultra、Persistent 照样给手机看，和 pool 收拾旧表的规矩一样。
  const known = model === x.model && !levels(s, m, model)?.length;
  const effort = known || fits(s, m, { model, effort: x.effort }) ? x.effort : undefined;
  return { who: m.id, ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}
/** 同一位同一个模型只能排一次，不写模型和写明头一个是同一格。 */
const cell = (s: State, x: DeskSlot) => JSON.stringify([x.who, real(member(s, x.who), x.model)]);
/** 以前存下的表里可能有重的，只给头一格，和派活时一样。手机照着发回来才过得了 seats。 */
function table(s: State, lanes: WorkerLane[]): DeskLane[] {
  return lanes.map(({ id, name, hint, team }) => {
    const seen = new Set<string>();
    const rows = team.flatMap(x => seat(s, x) ?? []).filter(x => { const key = cell(s, x), first = !seen.has(key); seen.add(key); return first; });
    return { id, name: short(name, 60), ...(hint ? { hint: short(hint, 140) } : {}), team: rows };
  });
}
/**
 * 手机改的分工。只取 id 和成员、模型、强度，其余都是 own 里的：这些字会进给总控的说明，手机带的一个字都不能要。
 * 有一条不对就整个不收。
 */
function seats(s: State, own: WorkerLane[] | undefined, picks: LanePick[]): WorkerLane[] {
  check(own && Array.isArray(picks) && picks.length && picks.length <= own.length);
  const teams = new Map<string, WorkerSlot[]>();
  for (const pick of picks) {
    shape(pick, "id team");
    const lane = own.find(l => l.id === pick.id);
    check(id(pick.id) && lane && !teams.has(lane.id) && Array.isArray(pick.team) && pick.team.length);
    // 工具排进来的那几格手机看不见，替它留着。
    const tools = lane.team.filter(x => s.members.find(m => m.id === x.who)?.tool);
    check(pick.team.length + tools.length <= TALK_MOST);
    const seen = new Set<string>();
    const team = pick.team.map((x): WorkerSlot => {
      shape(x, "who model effort");
      const { who, model, effort } = x;
      check((model === undefined || string(model, 256)) && id(who));
      const key = cell(s, x);
      check(!seen.has(key));
      seen.add(key);
      // 没动过的那一格整格沿用，手机上显示不全的模型和强度不会因为改了旁边一格就丢。
      const kept = lane.team.find(y => { const z = seat(s, y); return z?.who === who && z.model === model && z.effort === effort; });
      if (kept) return kept;
      check(fits(s, member(s, who), x));
      // 快慢手机不显示，同一位同一个模型就沿用电脑上定的。
      const fast = lane.team.find(y => { const z = seat(s, y); return z?.who === who && z.model === model; })?.fast;
      return { who, ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(fast === undefined ? {} : { fast }) };
    });
    teams.set(lane.id, [...team, ...tools]);
  }
  return own.map(l => ({ ...l, team: teams.get(l.id) ?? l.team }));
}
const short = (x: string, n: number) => x.length <= n ? x : Array.from(x.slice(0, 2 * n)).slice(0, n).join("");

function sidebar(s: State, o: DeskOptions, usage: Map<string, number[]>): Desk {
  const { lang, theme, water } = s.settings;
  // 和桌面左边栏的算法一样：归档的对话不算，一段都没有才看建项目的时间。
  const moved = new Map<string, number>();
  for (const k of s.talks) if (!k.gone) moved.set(k.project, Math.max(moved.get(k.project) ?? k.touched, k.touched));
  return {
    sendId: true, quota: true, mac: o.mac, lang, font: s.settings.font ?? "serif", night: theme === "dark", water: water ?? "tide",
    projects: s.projects.filter(p => !p.quiet).map(({ id, name, boss, pinned, at }) => ({ id, name, boss, pinned, at: moved.get(id) ?? at })),
    members: s.members.filter(m => !m.tool).map(m => ({
      id: m.id, name: memberName(m), face: parent(s, m)?.base ?? "", ready: m.state === "ready", state: m.state,
      lead: lead(s, m) || undefined, wins: m.wins?.map(({ name, left, reset, guess }) => ({ name, left, reset, guess })),
      ...reading(m, parent(s, m), usage.get(m.id)),
      // 自建成员别的模型用不上，给了手机只会让人白选。
      models: (m.agent ? [m.models.find(x => x.id === m.agent!.model) ?? { id: m.agent.model, name: m.agent.model, efforts: undefined }] : m.models)
        .map(({ id, name, efforts }) => ({ id, name, efforts })),
    })),
    talks: [],
    ...(s.lanes ? { lanes: table(s, s.lanes as WorkerLane[]) } : {}),
  };
}

// 与桌面 thread.ts 保持一致，跳过转述开头和标题。
function gist(text: string) {
  const lines = cleanTerminalText(text).split("\n").map((x) => x.replace(/[#*`>|]/g, "").replace(/^\s*[-•]\s*/, "").trim()).filter(Boolean);
  return lines.find((x) => !(/[:：]$/.test(x) && x.length <= 40) && !/^-{3,}$/.test(x)) ?? lines[0] ?? "";
}

type Job = Talk["jobs"][number];
function jobNow(j: Job, question: string | undefined, o: DeskOptions) {
  if (j.cut) return;
  if (j.state === "done") {
    return gist(j.result ?? "") || (j.ext ? t("未收到交回的结果") : undefined);
  }
  if (question) return question;
  // 时刻不在这儿拼：手机和电脑可能不在一个时区，由手机照 hold.until 自己写。
  if (j.hold) return t("等待额度恢复");
  const last = o.cached?.(j.ses)?.at(-1);
  const step = last?.t === "steps" ? last.list.at(-1) : undefined;
  if (step && step.ok === undefined) {
    const verb = { read: t("读取"), edit: t("修改"), run: t("运行"), search: t("搜索"), web: t("查询"), think: t("思考"), tool: t("调用") };
    return verb[step.verb] + " " + cleanTerminalText(step.what);
  }
  return last?.t === "say" && last.live ? t("正在输出") : t("思考中");
}

function describe(s: State, k: Talk, j: Job, key: string, o: DeskOptions, trail = false): DeskTalk["jobs"][number] {
  const m = s.members.find(m => m.id === j.who);
  const ses = k.ses.find(x => x.id === j.ses);
  const ask = s.asks.find(a => a.talk === k.id && askJobs(a).includes(j.id));
  const now = jobNow(j, ask?.title, o), open = !j.cut && j.state !== "done";
  return { id: j.id, who: j.who, thread: ses?.id, ...(ses?.model ? { model: ses.model } : {}),
    effort: ses?.codexEffort ?? ses?.effort, from: j.from, to: j.to, now: now ? short(now, 80) : undefined,
    ...(trail && j.trail ? { trail: j.trail } : {}),
    name: (m ? memberName(m) : j.who) + nth(key), face: parent(s, m)?.base ?? "", title: short(j.title, 60),
    // 停着却没有待确认卡的也算在做：写成交回，人就以为这件完了。
    state: j.cut ? "cut" : !open ? "done" : ask ? "ask" : "work",
    ...(j.cut ? { why: j.cut } : {}), ...(j.pair ? { pair: j.pair } : {}),
    ...(open && !ask && j.hold ? { hold: j.hold.until ? { until: j.hold.until } : {} } : {}) };
}

// 数法和桌面 thread.ts 的 tally 一样；停着却没有待确认卡的，和 describe 一样算在做。
function tally(jobs: Job[], waiting: Set<string | undefined>): JobCount {
  const n: JobCount = { back: 0, work: 0, ask: 0, held: 0, lost: 0 };
  for (const j of jobs) n[j.cut ? "lost" : j.state === "done" ? "back" : waiting.has(j.id) ? "ask" : j.hold ? "held" : "work"]++;
  return n;
}

function jobPage(s: State, k: Talk, o: DeskOptions, before?: string) {
  const sorted = [...k.jobs].sort((a, b) => b.from - a.from);
  const start = before === undefined ? 0 : sorted.findIndex(j => j.id === before) + 1;
  check(before === undefined || id(before) && start > 0);
  const jobs: DeskTalk["jobs"] = [], key = keysOf(k);
  let left = FRAME_MAX - 128;
  for (const j of sorted.slice(start, start + PAGE)) {
    const row = describe(s, k, j, key(j), o, true);
    left -= bytes(row) + 1;
    if (left < 0) break;
    jobs.push(row);
  }
  if (start + jobs.length === sorted.length) return { jobs };
  check(jobs.length);
  return { jobs, more: true };
}

function summary(s: State, k: Talk, o: DeskOptions): DeskTalk {
  const last = o.cached?.(k.id)?.at(-1);
  const boss = s.members.find(m => m.id === k.boss);
  const asks = s.asks.filter(a => a.talk === k.id);
  const waiting = new Set(asks.flatMap(askJobs));
  const busy = (j: Job) => j.state !== "done" || waiting.has(j.id);
  const jobs = [...k.jobs].sort((a, b) => +busy(b) - +busy(a) || b.from - a.from), key = keysOf(k);
  const cut = last?.t === "cut" && !last.done ? last.why : jobs[0]?.cut;
  const state = asks.length ? "ask" : k.quotaWait ? "hold" : k.state !== "done" ? "work" : cut ? "cut" : "done";
  const step = last?.t === "steps" ? last.list.at(-1) : undefined;
  const reason = { you: "已手动停止", lead: "由总控停止", quota: "额度已用尽", net: "网络中断", quit: "应用已退出", login: "需要重新登录", error: "发生错误", plan: "当前套餐不支持" };
  const now = state === "ask" ? asks[0].title : state === "hold" ? t("等待额度恢复") :
    state === "work" ? step && step.ok === undefined ? cleanTerminalText(step.what) : last?.t === "say" && last.live ? t("正在输出") : t("思考中") :
    cut ? t(reason[cut]) : undefined;
  const from = state === "work" || state === "ask" || state === "hold" ? k.rounds.at(-1)?.from : undefined;
  return {
    id: k.id, title: short(k.title, 120), project: k.project, who: k.boss, boss: boss ? memberName(boss) : k.boss,
    face: parent(s, boss)?.base ?? "", model: k.model, effort: k.effort, mode: k.mode, perm: k.perm,
    ...(k.fast ? { fast: true } : {}), ...(k.ultracode ? { ultracode: true } : {}),
    // 单独做时也带着：切回分工还是原来那一份。
    ...(k.lanes ? { lanes: table(s, k.lanes as WorkerLane[]), ...(k.stock ? { stock: true as const } : {}) } : {}),
    state, now: now && short(now, 80), since: state === "work" ? from ?? k.touched : k.touched,
    from, why: state === "cut" ? cut : undefined, count: k.jobs.length ? tally(k.jobs, waiting) : undefined,
    unread: unread(k) || undefined, gone: k.gone === "archived" ? k.gone : undefined, wait: k.quotaWait,
    end: k.end && short(k.end, 140), more: jobs.length > 4 ? jobs.length - 4 : undefined,
    ...(Number.isFinite(k.cap) && k.cap > 0 ? { used: k.used, cap: k.cap } : {}),
    jobs: jobs.slice(0, 4).map(j => describe(s, k, j, key(j), o)),
  };
}

// add.from 按桌面的 UTF-16 下标计算。截断后不再往这条消息续字。
const BODY = 30000;
function clip(text: string, max: number) {
  if (text.length <= max) return text;
  return text.slice(0, max).replace(/[\ud800-\udbff]$/, "") + "…";
}
function limitStep(step: Step) {
  const whole = cleanTerminalText(step.what), log = step.out === undefined ? undefined : cleanTerminalText(step.out);
  const what = clip(whole, 1000), out = log === undefined ? undefined : clip(log, 4000);
  return { step: { ...step, what, out }, cut: what !== whole || out !== log };
}
function limitItem(item: Item, kept: Set<string>): DeskItem {
  const copy: DeskItem = { ...item };
  if (item.t === "memo" && kept.has(item.kept)) copy.on = true;
  if ("text" in copy && copy.text.length > BODY) {
    copy.text = clip(copy.text, BODY);
    copy.cut = true;
  }
  if (copy.t === "steps") {
    let left = FRAME_MAX - 2048;
    const list: Step[] = [];
    for (let i = copy.list.length - 1; i >= 0; i--) {
      const { step, cut } = limitStep(copy.list[i]);
      left -= bytes(step) + 1;
      if (left < 0) { copy.cut = true; break; }
      if (cut) copy.cut = true;
      list.push(step);
    }
    copy.list = list.reverse();
  }
  if (copy.t === "me" && copy.files && bytes(copy) > FRAME_MAX - 2048) { delete copy.files; copy.cut = true; }
  if (copy.t === "team" && copy.jobs.length > 256) { copy.jobs = copy.jobs.slice(0, 256); copy.cut = true; }
  if (copy.t === "picked" && copy.ask.length > 4000) { copy.ask = clip(copy.ask, 4000); copy.cut = true; }
  if (copy.t === "memo" && copy.kept.length > 4000) { copy.kept = clip(copy.kept, 4000); copy.cut = true; }
  return copy;
}
function page(items: Item[], kept: Set<string>, before?: string) {
  let end = before === undefined ? items.length : items.findIndex(x => x.id === before);
  check(end >= 0);
  const result: DeskItem[] = [];
  let left = FRAME_MAX - 256;
  while (end && result.length < PAGE) {
    const row = limitItem(items[end - 1], kept);
    left -= bytes(row) + 1;
    if (left < 0) break;
    result.push(row);
    end--;
  }
  check(!end || result.length);
  return { items: result.reverse(), more: end > 0 };
}
const kept = (s: State, k: Talk) => new Set(s.projects.find(p => p.id === k.project)?.memo.map(m => m.id));
type ThreadPush = Extract<Push, { thread: string }>;
/** 一次读盘。late 是从开始读起收到的全部推送，读完并进这一页；first 是头一页。 */
interface Reading {
  first: boolean;
  late: ThreadPush[];
  size: number;
  /** 攒得太多，或整段被换掉了：合不了，要重读。 */
  lost?: boolean;
}
/**
 * 把读盘期间的推送并进这一页，规矩和 store 一样：带 old 的原地换，不带的接到末尾，改了时间的也是挪到末尾。
 * 快照可能已经包含前面几条，从头再放一遍结果不变。往前翻的页只留还在原处的，挪到末尾的已经另外推过。
 */
function catchUp(items: Item[], late: ThreadPush[], first: boolean) {
  const rows = [...items];
  for (const p of late) {
    if (p.t === "thread-reset") continue;
    const key = p.t === "item" ? p.item.id : p.id, i = rows.findLastIndex(x => x.id === key), row = rows[i];
    if (p.t === "item") {
      if (p.old) { if (row) rows[i] = p.item; continue; }
      if (row) rows.splice(i, 1);
      if (first) rows.push(p.item);
    } else if (!row) continue;
    else if (p.t === "item-gone") rows.splice(i, 1);
    // 行是存储里的那一份，不能就地改。
    else if (p.t === "add" && row.t === "say" && p.from <= row.text.length) rows[i] = { ...row, text: row.text.slice(0, p.from) + p.text };
    else if (p.t === "step" && row.t === "steps") {
      const list = [...row.list], at = list.findIndex(x => x.id === p.step.id);
      list[at < 0 ? list.length : at] = p.step;
      rows[i] = { ...row, list };
    }
  }
  return rows;
}
const reads = new Set<string>([
  "desk.thread", "desk.jobs", "desk.files", "desk.file", "desk.put.at", "talk.find", "file.look", "file.get",
  "power.state", "notify.state", "tray.list", "tray.text", "tray.thumb", "clip.now",
] satisfies CallMsg["do"][]);
const rate = Symbol();
export const methods: ReadonlySet<string> = new Set<string>([...OPEN, "member.check", "desk.open", "desk.close", "desk.thread", "desk.file", "desk.jobs", "desk.files", "desk.put", "desk.put.at", "desk.put.drop",
  "power.state", "power.do", "power.unlock", "power.awake", "wake",
  "notify.state", "notify.web", "notify.app", "notify.set", "notify.test", "notify.off",
  "tray.list", "tray.add", "tray.text", "tray.thumb", "tray.take", "tray.drop", "clip.now", "clip.put", "file.pick", "file.get"] satisfies CallMsg["do"][]);
const unsupported = Symbol();
const modes = ["plan", "ask", "edits", "bypass"];

export class DeskSession {
  private readonly files: DeskFiles;
  private readonly carry: Carry;
  private chunks = new Map<string, Promise<unknown>>();
  private inFlight = 0;
  /** 取过一次中转站的清单，之后有变化才推。 */
  private traying = false;
  lang?: Lang;
  opened = false;
  private last = 0;
  private times: number[] = [];
  private readCounts = new Map<string, number>();
  private summary?: NodeJS.Timeout;
  private closed = false;
  private unsubscribe?: () => void;
  /** memos 是已经送到手机上的记忆条目。没送过的不补发：手机不认得，会接在最后面。 */
  private current?: {
    id: string; talk: string; trails?: string; sent?: number; memos: Map<string, DeskItem & { t: "memo" }>;
    /** 手机手里这一段的编号，按它排的顺序。老手机见到不认识的编号一律接到末尾，所以排对要靠这边。 */
    held: string[];
    /** 从 held 中间挪到末尾或删掉的。front 里的原是最上面那条：手机可能还拿它当翻页的起点。 */
    off: Set<string>; front: Set<string>;
    readings: Set<Reading>;
    /** 回包还没入队，这时来的推送先攒着，不能赶到它前面。 */
    hold?: ThreadPush[];
  };
  private trailTimer?: NodeJS.Timeout;
  private base = new Map<string, string>();
  private rows = new Map<string, string>();
  private refresh?: NodeJS.Timeout;
  private usage = new Map<string, number[]>();
  private nextUsage = 0;
  private usageTimer?: NodeJS.Timeout;
  private batch?: NodeJS.Timeout;
  private pending = new Set<string>();

  constructor(private readonly o: DeskOptions) {
    this.files = new DeskFiles(o.home, o.uploads, o.owner);
    this.carry = new Carry({
      conversation: key => {
        const s = o.state(), k = talk(s, key);
        return { root: this.root(s, k.project), talk: k, thread: id => o.thread(id), pasted: path.join(o.home, "pasted") };
      },
    });
  }

  local<T>(fn: () => T) { return language.run(this.lang, fn); }

  call(raw: unknown) { return this.local(() => this.reply(raw)); }

  // 同一文件的四个在途块串行读写，不能并发更新偏移或摘要。
  private async chunk(m: Extract<CallMsg, { do: "desk.put" | "desk.put.at" | "desk.put.drop" | "file.get" }>) {
    const block = m.do === "desk.put" || m.do === "file.get";
    if (block && this.inFlight >= 4) throw rate;
    const key = m.do === "file.get" ? "get:" + m.arg.ref : "put:" + m.arg.id;
    if (block) this.inFlight++;
    const next = (this.chunks.get(key) ?? Promise.resolve()).then(() => {
      check(!this.closed);
      return this.run(m);
    });
    this.chunks.set(key, next);
    try { return await next; }
    finally {
      if (block) this.inFlight--;
      if (this.chunks.get(key) === next) this.chunks.delete(key);
    }
  }

  private async reply(raw: unknown): Promise<BackMsg> {
    const start = this.o.now(), m = raw as CallMsg;
    const n = Number.isSafeInteger(m?.n) && m.n > 0 ? m.n : 0;
    const name = methods.has(m?.do) ? m.do : "?";
    let back: BackMsg;
    try {
      this.times = this.times.filter(x => start - x < 1000);
      // 一屏照片会同时要几十张小图。每件只解一次，排着队解，不用再按次数拦。
      const chunk = name === "desk.put" || name === "file.get" || name === "tray.thumb";
      const limited = !chunk && this.times.length >= 20;
      if (!chunk && !limited) this.times.push(start);
      check(!this.closed && n > this.last);
      this.last = n;
      if (limited) throw rate;
      shape(m, "t n do arg");
      check(m.t === "call" && name !== "?" && bytes(m) <= FRAME_MAX);
      const data = await (m.do === "desk.put" || m.do === "desk.put.at" || m.do === "desk.put.drop" || m.do === "file.get"
        ? this.chunk(m) : this.run(m));
      back = { t: "back", n, ok: true, data };
      check(!this.closed && bytes(back) <= FRAME_MAX);
    } catch (e) {
      const error = e instanceof Refusal || e instanceof PowerError ? e.message : e === unsupported ? t("这台电脑还不支持") : e === rate ? t("操作太快，请稍后再试") : t("操作失败，请重试");
      back = { t: "back", n, ok: false, error };
    }
    const elapsed = this.o.now() - start;
    if (!back.ok || elapsed > 200 || !reads.has(name)) {
      this.o.log(`${name} ${elapsed}ms ${back.ok ? "ok" : "fail"}`);
    } else if (!this.closed) {
      this.readCounts.set(name, (this.readCounts.get(name) ?? 0) + 1);
      if (!this.summary) {
        this.summary = setTimeout(() => {
          this.summary = undefined;
          this.o.log("reads 10m " + [...this.readCounts].map(([op,n]) => op + "=" + n).join(" "));
          this.readCounts.clear();
        }, 600_000);
        // 官网的演示把这段放进浏览器里跑，那里的计时器没有 unref。
        this.summary.unref?.();
      }
    }
    return back;
  }

  private root(s: State, key: string) {
    check(id(key) && s.projects.some(p => p.id === key && !p.quiet && !p.lost));
    const base = this.o.root(key);
    check(base);
    return base;
  }

  private async run(m: CallMsg) {
    const { do: op, arg: a } = m;
    const o = this.o;
    switch (op) {
      case "desk.close": shape(a); this.stop(); this.traying = false; return {};
      case "member.check": {
        shape(a, "id");
        const s = o.state(), m = member(s, a.id);
        const source = m.agent ? member(s, m.agent.of) : m;
        if (!source.refreshing && !source.queued) await o.calls[op]({ id: m.id });
        return {};
      }
      case "desk.open": {
        shape(a, "lang");
        check(a.lang === undefined || a.lang === "zh" || a.lang === "en");
        this.lang = a.lang;
        const desk = this.local(() => this.open());
        this.opened = true;
        this.local(() => o.opened?.(this.lang));
        return desk;
      }
      case "notify.state": case "notify.test": case "notify.off": case "notify.set": case "notify.web": case "notify.app":
        if (!o.notify) throw unsupported;
        shape(a, op === "notify.set" ? "on" : op === "notify.web" ? "endpoint p256dh auth" : "");
        return o.notify(op, a);
      case "file.pick": return this.carry.calls[op](a);
      case "file.get": return this.carry.calls[op](a);
      case "tray.list": case "tray.add": case "tray.text": case "tray.thumb": case "tray.take": case "tray.drop":
        return this.tray(m);
      case "clip.now": {
        shape(a);
        if (!o.clip) throw unsupported;
        return this.clip(await o.clip.current());
      }
      case "clip.put": {
        if (!o.clip) throw unsupported;
        if (Object.hasOwn(a, "text")) {
          shape(a, "text");
          check("text" in a && prose(a.text));
          return o.clip.put({ text: a.text });
        }
        shape(a, "path");
        check("path" in a && string(a.path, 4096));
        // 写进剪贴板的是解出来的图，传上来的那份用完就删。
        const file = a.path;
        if (!this.files.take(file)) throw new Refusal(t("请先用这台设备重新上传文件"));
        try {
          if (fs.statSync(file).size > IMAGE_MAX) throw new Refusal(t("图片超过 20 MB，请放进中转站"));
          return await o.clip.put({ image: file });
        } finally { fs.rmSync(file, { force: true }); }
      }
      case "desk.thread": {
        shape(a, "id before");
        check(id(a.id) && (a.before === undefined || id(a.before)));
        const s = o.state();
        const k = s.talks.find(k => k.id === a.id || k.ses.some(x => x.id === a.id));
        check(k && available(s, k));
        if (a.before === undefined) {
          this.listen();
          clearTimeout(this.trailTimer);
          this.current = { id: a.id, talk: k.id, trails: this.trails(k, this.row(s, k)), memos: new Map(), held: [], off: new Set(), front: new Set(), readings: new Set() };
        }
        const current = this.current?.id === a.id ? this.current : undefined;
        const reset = () => {
          if (!this.current || this.current === current) this.emit({ t: "thread-reset", thread: a.id });
          return { items: [], more: false };
        };
        // 推送攒得合不了、翻页的起点自己挪走或删掉了、这一页正好全被删掉，就再读一次。
        for (let tries = 0; tries < 4; tries++) {
          while (a.before !== undefined && current?.hold) await new Promise(resolve => setTimeout(resolve, 0));
          const before = a.before !== undefined && current?.front.has(a.before) ? current.held[0] : a.before;
          if (a.before !== undefined && (!before || current?.off.has(before) && current.held[0] !== before)) return reset();
          const read: Reading | undefined = current && o.tail ? { first: a.before === undefined, late: [], size: 0 } : undefined;
          if (read) current!.readings.add(read);
          let done = false;
          try {
            const slice = o.tail && await o.tail(a.id, { before, limit: PAGE });
            const state = slice ? o.state() : s, live = state.talks.find(t => t.id === k.id);
            check(live && available(state, live) && (live.id === a.id || live.ses.some(x => x.id === a.id)));
            done = true;
            if (slice?.lost) return reset();
            if (read?.lost) continue;
            const memo = kept(state, live);
            if (before !== undefined && read?.late.some(p => p.t === "item" ? !p.old && p.item.id === before : p.t === "item-gone" && p.id === before)) continue;
            const result = slice ? page(read ? catchUp(slice.items, read.late, read.first) : slice.items, memo) : page(o.thread(a.id), memo, before);
            // 帧装不下的留给下次，手机用实际收到的第一条续取。
            result.more ||= !!slice?.more;
            if (!result.items.length && result.more) continue;
            if (current && this.current === current) {
              const ids = result.items.map(x => x.id), got = new Set(ids);
              current.held = [...ids, ...(a.before === undefined ? [] : current.held.filter(x => !got.has(x)))];
              current.front.clear();
              for (const item of result.items) this.remember(item);
              if (read) this.seal(current, []);
            }
            return result;
          } finally {
            if (read && current) {
              current.readings.delete(read);
              // 头一页没读出来，这期间没推的补上，手机手里那份才接得住。
              if (!done && read.first && this.current === current) this.seal(current, read.lost || tries ? [{ t: "thread-reset", thread: a.id }] : read.late);
            }
          }
        }
        return reset();
      }
      case "desk.put.at":
      case "desk.put.drop":
        shape(a, "id");
        check(id(a.id));
        if (op === "desk.put.at") return { at: this.files.at(a.id) };
        this.files.drop(a.id);
        return {};
      case "desk.put":
        shape(a, "id name size from data last");
        check(id(a.id) && string(a.name, 255));
        return this.files.put(a);
      case "desk.jobs": {
        shape(a, "talk before");
        const s = o.state();
        return jobPage(s, talk(s, a.talk), o, a.before);
      }
      case "desk.files": {
        shape(a, "talk");
        const s = o.state(), k = talk(s, a.talk);
        return this.files.list(this.root(s, k.project), k, key => o.thread(key));
      }
      case "desk.file": {
        shape(a, "talk path want");
        check(["diff", "text", "image"].includes(a.want));
        const s = o.state(), k = talk(s, a.talk), base = this.root(s, k.project);
        const result = await this.files.read(base, k, a, key => o.thread(key));
        check(talk(o.state(), k.id).project === k.project && o.root(k.project) === base);
        return result;
      }
      case "power.state": shape(a); break;
      case "power.do": shape(a, "do"); check(["light", "lock", "dark", "off"].includes(a.do)); break;
      // 密码不核对内容，只挡明显不是密码的。这个参数哪儿都不许记。
      case "power.unlock": shape(a, "pass"); check(typeof a.pass === "string" && a.pass.length > 0 && a.pass.length <= 256 && !/[\p{Cc}\p{Cs}]/u.test(a.pass)); break;
      case "power.awake": shape(a, "on"); check(typeof a.on === "boolean"); break;
      case "wake":
        shape(a, "macs");
        check(Array.isArray(a.macs) && a.macs.length && a.macs.length <= 16 &&
          a.macs.every(x => typeof x === "string" && /^[a-f0-9][02468ace]([:-])[a-f0-9]{2}(?:\1[a-f0-9]{2}){4}$/i.test(x) &&
            !/^00([:-]00){5}$/.test(x)));
        break;
      default: return language.run(undefined, () => this.desktop(m));
    }
    return this.control(op, a);
  }

  private tray({ do: op, arg: a }: Extract<CallMsg, { do: keyof TrayCalls }>): unknown {
    if (!this.o.tray) throw unsupported;
    const { tray, from } = this.o.tray;
    if (op === "tray.list") {
      shape(a);
      this.traying = true;
      this.listen();
      return tray.remote.list();
    }
    const guest = (): TrayGuest => ({ from: from(), uploaded: file => this.files.take(file), give: (file, options) => this.carry.give(file, options) });
    if (op === "tray.add") {
      if (Object.hasOwn(a, "text")) {
        shape(a, "text");
        check("text" in a && prose(a.text));
        return tray.remote.add({ text: a.text }, guest());
      }
      shape(a, "path");
      check("path" in a && string(a.path, 4096));
      return tray.remote.add({ path: a.path }, guest());
    }
    shape(a, "id");
    check(id(a.id));
    switch (op) {
      case "tray.text": return tray.full(a.id);
      case "tray.thumb": return tray.thumb(a.id);
      case "tray.take": return tray.remote.take(a.id, guest());
      case "tray.drop": return tray.drop(a.id);
    }
  }

  /** 图片换成这次连接里的 ref，设备用 file.get 取。推的和问的都走这里。 */
  clip({ image, ...rest }: Given): Clip {
    return image ? { ...rest, image: this.carry.give(image.file, { name: "clipboard.png" }) } : rest;
  }
  /** 没推出去的那份，ref 收回来。 */
  unclip(c: Clip) { if (c.image) this.carry.drop(c.image.ref); }

  private control<K extends Power>(op: K, a: DeskCalls[K][0]) {
    const handler = this.o.power?.[op];
    if (!handler) throw unsupported;
    return handler(a);
  }

  private async desktop(m: Extract<CallMsg, { do: OpenCall }>) {
    const { do: op, arg: a } = m;
    check(OPEN.includes(op));
    const s = this.o.state(), calls = this.o.calls;
    switch (op) {
      case "talk.send": {
        shape(a, "project to talk mode boss model effort perm text files fast ultracode aside sid lanes");
        check(a.sid === undefined || validSendId(a.sid));
        const base = this.root(s, a.project), boss = member(s, a.boss);
        check(divides(s, a.mode, a.boss));
        model(boss, a.model);
        check(CODEX_EFFORTS.includes(a.effort) && modes.includes(a.perm) && flag(a.fast) && flag(a.ultracode) && flag(a.aside));
        check(typeof a.text === "string" && a.text.length <= 100000 && !a.text.includes("\0"));
        // 新开一段可以先单独做，调过的分工跟着存下，切回来就用它。
        check(a.lanes === undefined || a.mode === "split" || a.to === "new");
        const { lanes: picks, ...rest } = a;
        let own = s.lanes;
        if (a.to === "same") {
          const k = talk(s, a.talk);
          own = k.lanes ?? own;
          check(k.project === a.project && k.boss === a.boss && modes.indexOf(a.perm) <= modes.indexOf(k.perm));
        } else check(a.to === "new" && a.talk === undefined && a.perm !== "bypass");
        check(a.files === undefined || Array.isArray(a.files) && a.files.length <= 20);
        check(a.text.trim() || a.files?.length);
        // 重启后上传凭据已失效，已收的消息只回原对话，不再次打开附件。
        const received = a.sid && this.o.sent?.(a.project, a.sid);
        if (received) return { talk: received };
        const files = a.files && await Promise.all(a.files.map(f => this.files.attachment(base, f)));
        const lanes = picks && seats(s, own as WorkerLane[] | undefined, picks);
        return calls[op]({ ...rest, ...(files ? { files } : {}), ...(lanes === undefined ? {} : { lanes }) });
      }
      case "talk.plan": {
        shape(a, "talk model effort fast ultracode mode jobs lanes");
        const k = talk(s, a.talk);
        check(flag(a.fast) && flag(a.ultracode) && (a.effort === undefined || CODEX_EFFORTS.includes(a.effort)));
        check(a.mode === undefined || divides(s, a.mode, k.boss));
        if (a.model !== undefined) model(member(s, k.boss), a.model);
        if (a.jobs !== undefined) {
          check(Array.isArray(a.jobs) && a.jobs.length && a.jobs.length <= 12);
          const seen = new Set<string>();
          for (const change of a.jobs) {
            shape(change, "job model effort fast");
            const j = job(k, change.job);
            check(!seen.has(j.id) && Object.keys(change).length > 1);
            seen.add(j.id);
            if (change.model != null) model(member(s, j.who), change.model);
            check((change.fast === null || flag(change.fast)) && (change.effort == null || workerEffort(change.effort)));
          }
        }
        check(Object.keys(a).length > 1);
        const { lanes: picks, ...rest } = a;
        check(picks === undefined || (a.mode ?? k.mode) === "split");
        const lanes = picks && seats(s, (k.lanes ?? s.lanes) as WorkerLane[] | undefined, picks);
        return calls[op]({ ...rest, ...(lanes === undefined ? {} : { lanes }) });
      }
      case "talk.unsay": {
        shape(a, "talk item");
        const k = talk(s, a.talk);
        check(id(a.item) && this.o.thread(k.id).some(i => i.id === a.item && i.t === "me" && i.wait));
        return calls[op](a);
      }
      case "talk.stop":
        shape(a, "talk waitOnly"); check(flag(a.waitOnly)); talk(s, a.talk); return calls[op](a);
      case "talk.resume":
        shape(a, "talk"); talk(s, a.talk); return calls[op](a);
      case "talk.move": case "job.stop":
        shape(a, "talk job"); job(talk(s, a.talk), a.job); return calls[op](a);
      case "talk.set":
        shape(a, "id title gone seen");
        talk(s, a.id);
        check(Object.keys(a).length > 1 && (a.title === undefined || string(a.title, 60)) &&
          (a.seen === undefined || a.seen === true) && (a.gone === undefined || a.gone === null || a.gone === "archived"));
        return calls[op](a);
      case "talk.find": {
        shape(a, "q"); check(string(a.q, 200));
        if (!this.o.finder) throw unsupported;
        const allowed = new Set(s.talks.filter(k => available(s, k)).map(k => k.id));
        const result = await this.o.finder.find(a.q, allowed), current = this.o.state();
        // 读盘期间项目可能已被隐藏。
        const visible = new Set(current.talks.filter(k => available(current, k)).map(k => k.id));
        return { ...result, hits: result.hits.filter(h => visible.has(h.talk)) };
      }
      case "file.look": {
        shape(a, "project paths");
        const base = this.root(s, a.project);
        check(Array.isArray(a.paths) && a.paths.length > 0 && a.paths.length <= 100);
        const paths = await this.files.look(base, a.paths), seen = paths.filter(f => f !== undefined);
        const found = seen.length ? (await calls[op]({ project: a.project, paths: seen })).list : [];
        // 桌面的本地媒体口令不能随元数据下发。
        return { list: paths.map(f => {
          const x = f === undefined ? undefined : found.shift();
          return x ? { path: x.path, kind: x.kind, size: x.size } : null;
        }) };
      }
    }
  }
  private listen() {
    this.unsubscribe ??= this.o.subscribe(p => this.local(() => this.changed(p)));
  }

  private emit(p: DeskPush) {
    const msg: PushMsg = { t: "push", p };
    if (!this.closed && this.unsubscribe && bytes(msg) <= FRAME_MAX) this.o.push(msg);
  }

  private row(s: State, k: Talk) {
    return summary(s, k, this.o);
  }

  /** 先让调用方把回包入队，期间新来的推送也排在它后面。 */
  private seal(current: NonNullable<DeskSession["current"]>, first: ThreadPush[]) {
    // 两页挨着读完：前一页的定时器会一起放掉。
    if (current.hold) { current.hold.push(...first); return; }
    current.hold = first;
    setTimeout(() => this.local(() => {
      const list = current.hold ?? [];
      delete current.hold;
      if (this.current !== current || this.closed) return;
      for (const p of list) this.deliver(p);
      const s = this.o.state(), k = s.talks.find(k => k.id === current.talk);
      if (k && available(s, k)) this.memos(s, k);
    }), 0);
  }

  private remember(item: DeskItem) {
    if (item.t === "memo") this.current?.memos.set(item.id, item);
    else this.current?.memos.delete(item.id);
  }

  // 共同记忆改了，条目本身没变，存储不会再推一次。
  private memos(s: State, k: Talk) {
    const { id: thread, memos } = this.current!, now = kept(s, k);
    if (!memos.size) return;
    const known = this.o.tail ? memos.values() : this.o.cached?.(thread) ?? memos.values();
    for (const item of known) {
      if (item.t !== "memo" || !memos.has(item.id) || !!memos.get(item.id)?.on === now.has(item.kept)) continue;
      const row = limitItem(item, now);
      if (!now.has(item.kept)) delete row.on;
      this.remember(row);
      this.emit({ t: "item", thread, item: row });
    }
  }

  private trails(k: Talk, row: DeskTalk) {
    for (const j of row.jobs) {
      const trail = k.jobs.find(x => x.id === j.id)?.trail;
      if (trail) j.trail = trail;
    }
    return JSON.stringify(row.jobs.map(j => j.trail));
  }

  // 列表快照不含航迹。只有当前对话需要补发最后一次变化，状态变化不等计时器。
  private pushRow(s: State, k: Talk) {
    const row = this.row(s, k), json = JSON.stringify(row);
    const changed = this.rows.get(k.id) !== json;
    const current = this.current;
    if (current?.talk === k.id) {
      const trails = this.trails(k, row);
      clearTimeout(this.trailTimer);
      if (!changed) {
        if (current.trails === trails) return;
        const delay = (current.sent ?? -Infinity) + 5000 - this.o.now();
        if (delay > 0) {
          this.trailTimer = setTimeout(() => this.local(() => {
            if (this.current !== current) return;
            const state = this.o.state(), talk = state.talks.find(x => x.id === k.id);
            if (talk && available(state, talk)) this.pushRow(state, talk);
          }), delay);
          return;
        }
      }
      current.trails = trails;
      current.sent = this.o.now();
    } else if (!changed) return;
    this.rows.set(k.id, json);
    this.emit({ t: "talk", talk: row });
  }

  private open() {
    this.stop();
    const s = this.o.state(), desk = this.sidebar(s);
    let left = FRAME_MAX - bytes(desk) - 128;
    check(left >= 0);
    for (const [key, value] of Object.entries(desk)) if (key !== "talks") this.base.set(key, JSON.stringify(value));
    const asking = new Set(s.asks.map(x => x.talk));
    const active = (k: Talk) => k.state === "work" || asking.has(k.id) || !!k.quotaWait;
    const ordered = s.talks.filter(k => available(s, k)).sort((a, b) => +active(b) - +active(a) || b.touched - a.touched);
    for (const k of ordered) {
      if (left >= 0) {
        const row = this.row(s, k), json = JSON.stringify(row);
        left -= Buffer.byteLength(json) + 1;
        if (left >= 0) {
          desk.talks.push(row);
          this.rows.set(k.id, json);
          continue;
        }
      }
      this.pending.add(k.id);
    }
    this.listen();
    this.drain();
    return desk;
  }

  private drain() {
    if (!this.pending.size) return;
    this.batch = setTimeout(() => {
      // 分批期间可能已归档、删除或更名，按当下状态补齐。
      // 首屏溢出的最后一个批次也是一次 talk 推送。
      if (this.refresh) {
        clearTimeout(this.refresh);
        this.refresh = setTimeout(() => this.update(), 250);
      }
      const s = this.o.state(), byId = new Map(s.talks.map(k => [k.id, k]));
      let count = 0;
      for (const key of this.pending) {
        this.pending.delete(key);
        const k = byId.get(key);
        if (!k || !available(s, k)) continue;
        this.pushRow(s, k);
        if (++count === PAGE) break;
      }
      this.drain();
    }, 10);
  }

  private changed(p: Push) {
    if (this.closed || !this.unsubscribe) return;
    if (p.t === "tray" || p.t === "tray-gone") {
      if (!this.traying) return;
      if (p.t === "tray-gone") return this.emit(p);
      // 它在这台电脑上的位置不给出去。
      const { path: _, ...item } = p.item;
      return this.emit({ t: "tray", item });
    }
    if (this.base.size && p.t === "set" && p.days && this.nextUsage > this.o.now()) {
      // 最后一笔用量也要送达。仅用量变化时免去每次重算整张对话列表。
      this.usageTimer ??= setTimeout(() => {
        this.usageTimer = undefined;
        if (!this.refresh) this.update();
      }, this.nextUsage - this.o.now());
      if (Object.keys(p).length === 2) return;
    }
    if (this.base.size && !this.refresh && p.t !== "oops") {
      this.refresh = setTimeout(() => this.update(), 250);
    }
    const current = this.current;
    if (!current) return;
    if (p.t === "talk-gone" && p.id === current.talk || p.t === "talk" && p.talk.id === current.talk && p.talk.gone === "deleted") {
      this.current = undefined;
      return;
    }
    // 正在看的派活状态不能等列表批次，也不能被航迹计时器压住。
    if (this.base.size && p.t === "talk" && p.talk.id === current.talk && !this.pending.has(current.talk)) {
      const s = this.o.state(), k = s.talks.find(k => k.id === current.talk);
      if (k && available(s, k)) this.pushRow(s, k);
      return;
    }
    if (p.t === "project") {
      const s = this.o.state(), k = s.talks.find(k => k.id === current.talk);
      if (k && k.project === p.project.id && !current.hold && available(s, k)) this.memos(s, k);
      return;
    }
    if (!("thread" in p) || p.thread !== current.id) return;
    const s = this.o.state(), k = s.talks.find(k => k.id === current.talk);
    if (!k || !available(s, k) || k.id !== current.id && !k.ses.some(x => x.id === current.id)) {
      this.current = undefined;
      return;
    }
    if (current.readings.size || current.hold) {
      // 存储里的行之后还会接着改，留下的得是这一刻的样子。
      const copy = p.t === "item" || p.t === "step" ? structuredClone(p) : p;
      let first = false;
      for (const read of current.readings) {
        first ||= read.first;
        if (read.lost) continue;
        // 读盘太慢或整段被替换时不再攒，限制积压量。
        if (p.t === "thread-reset" || read.late.length >= 1000 || (read.size += bytes(p)) > FRAME_MAX * 4) Object.assign(read, { lost: true, late: [] });
        else read.late.push(copy);
      }
      if (current.hold) { current.hold.push(copy); return; }
      // 头一页会带上，不用另推。
      if (first) return;
    }
    this.deliver(p);
  }

  /** 推给手机，同时记着它手里变成了什么样。 */
  private deliver(p: ThreadPush) {
    const current = this.current, s = this.o.state(), k = current && s.talks.find(k => k.id === current.talk);
    if (!current || !k) return;
    const { held } = current;
    if (p.t === "thread-reset") { current.held = []; current.off.clear(); current.front.clear(); }
    if (p.t === "item" || p.t === "item-gone") {
      const key = p.t === "item" ? p.item.id : p.id, i = held.lastIndexOf(key);
      // 页外的旧行改了：手机没有它，推过去会接在最后面。翻到那页时自然是新的。
      if (p.t === "item" && p.old && i < 0) return;
      if (i >= 0 && (p.t === "item-gone" || !p.old && i < held.length - 1)) {
        held.splice(i, 1);
        current.off.add(key);
        if (!i) current.front.add(key);
        // 挪到末尾的先撤掉再补：手机见到认识的编号只会原地换。
        if (p.t === "item") this.emit({ t: "item-gone", thread: p.thread, id: key });
      }
      if (p.t === "item" && held.at(-1) !== key && !p.old) held.push(key);
    }
    if (p.t === "item-gone") current.memos.delete(p.id);
    switch (p.t) {
      case "item": {
        const item = limitItem(p.item, kept(s, k));
        this.remember(item);
        return this.emit({ ...p, item });
      }
      case "step": {
        const { step, cut } = limitStep(p.step);
        return this.emit({ ...p, step, cut: cut || undefined });
      }
      case "add": {
        if (p.from > BODY) return;
        const text = clip(p.text, BODY - p.from);
        return this.emit({ ...p, text, cut: text !== p.text || undefined });
      }
      default: return this.emit(p);
    }
  }

  private sidebar(s: State) {
    const now = this.o.now();
    if (now >= this.nextUsage) {
      clearTimeout(this.usageTimer);
      this.usageTimer = undefined;
      this.usage = week(s.days, s.members, now);
      this.nextUsage = now + 60_000;
    }
    return sidebar(s, this.o, this.usage);
  }

  private update() {
    this.refresh = undefined;
    const s = this.o.state(), desk = this.sidebar(s), changed: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(desk)) {
      if (key === "talks") continue;
      const json = JSON.stringify(value);
      if (this.base.get(key) === json) continue;
      changed[key] = value;
      this.base.set(key, json);
    }
    if (Object.keys(changed).length) this.emit({ t: "desk", ...changed });
    const gone = new Set(this.rows.keys());
    for (const k of s.talks) {
      if (!available(s, k) || this.pending.has(k.id)) continue;
      gone.delete(k.id);
      this.pushRow(s, k);
    }
    for (const id of gone) {
      this.rows.delete(id);
      this.emit({ t: "talk-gone", id });
    }
  }

  private stop() {
    this.o.finder?.cancel();
    clearTimeout(this.usageTimer);
    this.usageTimer = undefined;
    this.nextUsage = 0;
    this.usage.clear();
    clearTimeout(this.refresh);
    clearTimeout(this.batch);
    clearTimeout(this.trailTimer);
    this.refresh = this.current = undefined;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.base.clear();
    this.rows.clear();
    this.pending.clear();
  }

  close(gone = false) {
    this.closed = true;
    this.o.disconnected?.(this);
    clearTimeout(this.summary);
    this.stop();
    this.files.close(gone);
    return this.carry.close();
  }
}
