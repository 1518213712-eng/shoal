// 调度：谁在说、派给谁、断了怎么办、什么时候叫醒总控。
//
// 一段对话的状态只由 settle() 推进，别处只改数据然后叫它：
//   总控正在说          → 等它说完
//   断了（halt）        → 停在这里，等人说话或者点「接着做」。后到的结果先收着，不自己往下跑
//   有没送到的话        → 开一轮，顺带交上已经做完的结果
//   活全做完、没有在等你答的 → 开一轮，把结果交给总控
//   什么都不剩          → 这一回合结束
// 派活不干等：派出去总控就收工，几件活只叫醒它一次。多叫一次，它的整段上下文就要重读一遍。
import os from "node:os";
import { syncRules } from "../spread";
import { dispatchText, writeDispatch } from "./dispatch";
import { Desktop, link, registered, runCommand, terminal, validId, type RunCommand } from "../outside/desktop";
import { Refresh } from "../outside/refresh";
import { Protocol, protocol } from "../outside/protocol";
import { Scanner, titleOf, type Session } from "../outside/scan";
import { importBatch } from "./import";
import { counted, query, readHistory, type Batch, type Cursor, type HistorySettings } from "../outside/history";
import fs from "node:fs";
import path from "node:path";
import { kindOf } from "../../../shared/files";
import { codexOnly, total, CODEX_EFFORTS, EFFORTS, LEADS, MOST, TALK_MOST, type Ask, type Calls, type Effort, type WorkerEffort, type ItemOf, type Job, type Lane, type Mark, type Member, type Mode, type Project, type Push, type Reply, type Ses, type Settings, type Sync, type Slot, type Talk, type Why, type WorkerLane } from "../../../product/contract";
import { setLang, t } from "../../../product/i18n";
import { modelArg } from "../accounts/quota";
import { shellBin } from "../accounts/bins";
import { harnesses } from "../accounts/subscriptions";
import { isStitch, stitchReady } from "../accounts/stitch";
import type { Accounts } from "../accounts/accounts";
import { clip, firstLine, showPath, str } from "../engine/text";
import { none, plus, type AskAns, type AskReq, type Run, type RunEnd, type RunOpts } from "../engine/types";
import { clipsOf, type Clip } from "../accounts/speech";
import { Skills, skillRead } from "../skills/skills";
import { delegates } from "../engine/boundary";
import { summarize } from "./report";
import { ASK, READ_SKILL, skillList, dispatchNudge, DISPATCH, LEAD, lanesText, laneUpdate, memoUpdate, OPINION, PLAN_ONLY, projectText, REMEMBER, REPORT, resultsText, SOLO, SPEAK, STOP, TITLE, WORKER } from "./prompts";
import { Scribe } from "./scribe";
import { claim, fromFile, near, type Open } from "./workers";
import { quickTier } from "../../../product/speed";
import { dayOf, newId, Store, type Delivery, type Native, type Saved } from "./store";

export type Members = Pick<Accounts, "members" | "left" | "spent" | "launch" | "check"> & Partial<Pick<Accounts, "modelLeft" | "expired" | "barred" | "fresh" | "draw" | "speaker" | "speak">>;
export interface PoolOpts { env?: NodeJS.ProcessEnv; command?: RunCommand; dir: string; accounts: Members; start(o: RunOpts): Run; push(p: Push): void; log?(s: string): void; /** 多久一点动静都没有算卡住（毫秒）。 */ stall?: number; /** 等额度时多久看一次（毫秒）。 */ tick?: number; /** 测试里换成假的。 */ reload?: Refresh }

const MIN = 60000, DAY = 1440 * MIN;
const DISCOVER = new Set(["claude", "codex", "grok", "opencode"]);
/** 本机订阅用各家命令行自己的 MCP 配置，API 账号必须隔离。 */
export const userMcpFor = (m: Member | undefined): boolean => m?.kind === "sub";
/** 没有窗口信息时的默认值，也是子会话估算上限。 */
const WINDOW = 200000;
/** 子 agent 续用旧对话的门槛：缓存还热着（十分钟内用过）可以长一点；凉了整段都要重新写进缓存，不如带着结论新开。 */
const WARM = 100000, COLD = 40000;
const PER_TALK = 6, ALL = 8, RESULT = 400;
const CONTINUE_PROMPT = "You were interrupted. Continue from what is already done. Look at what is already done, then continue the job.";

const delivery = ({ model, effort, perm, fast }: Delivery): Delivery => ({ model, effort, perm, fast: !!fast });
const sameDelivery = (a: Delivery, b: Delivery) =>
  a.model === b.model && a.effort === b.effort && a.perm === b.perm && !!a.fast === !!b.fast;
interface Live { active?: Delivery; ownSteps?: number; run?: Run; starting?: boolean; halt?: Why; jobs: Map<string, Run>; /** 要停的活，和谁要停的。 */ stop: Map<string, Why>; files: Set<string>; /** 插进去了、它还没说读到的话。 */ unheard: string[]; /** 正在生成配音。 */ voice?: AbortController }
export interface RoutingNote { who: string; reused: boolean; alternate?: string; insteadOf?: string; swaps: number }
interface Plan { perm?: Mode; resume?: string; direct?: boolean; skillFiles?: string[]; job: Job; s: Saved; slot: Slot; spare: Slot[]; look: boolean; writes: string[]; started?: boolean; /** 换过人的不再换回去。 */ tried: Set<string>; /** 你选过等恢复：再断就接着等，不重复问。 */ asked?: boolean; /** 应用中途退出前已经派出去的：重新开头时说一声。 */ again?: boolean; /** 停着等额度时，从外面叫它换人。 */ move?: () => void; /** 用户明确继续或应用恢复时，固定原成员和会话。 */ fixed?: boolean }
type QuotaChoice = { do: "wait" | "move" | "stop"; said?: string };
type FailureChoice = "resume" | "move" | "stop";
const isDone = (j: Job) => j.state === "done";
function skillUpdate(old:Native["told"], next:ReturnType<typeof skillList>) {
  if ((old?.skills ?? "") !== next.text) return next.text || "<skills>None enabled.</skills>";
  if (old?.revision && next.revision && old.revision !== next.revision)
    return "<skills>Catalog sources changed. Recheck relevant skills with read_skill before using them.</skills>";
  return "";
}
const bad = (m: string): never => { throw new Error(m); };
type LooseSlot = Omit<Slot, "effort"> & { effort?: Effort; fast?: boolean; codexEffort?: Exclude<Effort, WorkerEffort> };
const looseSlot = (s: unknown): LooseSlot => s as LooseSlot;
const validEffort = (v: unknown): v is Effort => (CODEX_EFFORTS as readonly unknown[]).includes(v);
const slotEffort = (s: unknown): Effort | undefined => {
  const x = looseSlot(s);
  return x.codexEffort ?? x.effort;
};

export class Pool {
  readonly store: Store;
  asks: Ask[] = [];
  private readonly waits = new Map<string, (r: Reply | undefined) => void>();
  private readonly live = new Map<string, Live>();
  /** 等人点头的配音：问题的 id → 要生成的几段。 */
  private readonly voices = new Map<string, Clip[]>();
  private readonly plans = new Map<string, Plan>();
  private readonly o: Required<Omit<PoolOpts, "reload">> & Pick<PoolOpts, "reload">;
  private readonly skills: Skills;
  private readonly scanner: Scanner;
  private readonly desktop?: Desktop;
  /** 说完一轮刷新 Claude 桌面端；桌面端的登记在哪。 */
  private readonly reload?: Refresh;
  private readonly root: string;
  private closing = false;
  /** 上次没做完、等着自动接上的。后台把上次剩下的进程清干净了才接（carryOn）。 */
  private parked?: (() => void)[];
  constructor(o: PoolOpts) {
    this.o = { env: process.env, command: runCommand, log: () => undefined, stall: 8 * MIN, tick: 30000, ...o };
    const { env, command } = this.o;
    this.scanner = new Scanner(env, command, new Protocol(o.accounts), o.dir);
    const home = env.HOME || os.homedir();
    this.skills = new Skills(home, o.dir);
    if (env.SHARK_DESKTOP_AUTO === "1" || (env.SHARK_DESKTOP_AUTO !== "0" && !process.env.VITEST && o.dir === path.join(home, ".sharkpool"))) {
      this.desktop = new Desktop(env.SHARK_DESKTOP_ROOT || path.join(home, "Library/Application Support/Claude/claude-code-sessions"), command);
    }
    // 真去点用户的 Claude 窗口：只在用户自己的数据目录下跑的那一份才做，测试和临时目录一律不做
    this.reload = o.reload ?? (env.SHARK_DESKTOP_AUTO !== "0" && !process.env.VITEST && o.dir === path.join(home, ".sharkpool") ? new Refresh({ home, log: this.o.log }) : undefined);
    void this.reload?.check?.().catch(() => undefined);
    this.root = env.SHARK_DESKTOP_ROOT || path.join(home, "Library/Application Support/Claude/claude-code-sessions");
    this.store = new Store(o.dir, o.push, this.o.log);
    setLang(this.store.base.settings.lang);
    this.recover();
  }
  private get settings(): Settings { return this.store.base.settings; }

  // ---------- 成员 ----------

  private member = (id: string): Member | undefined => this.o.accounts.members().find((m) => m.id === id);
  private nameOf = (id: string) => this.member(id)?.name ?? id;
  /** 这会儿能不能派给它。额度见底的也不派：做到一半断掉，前面的全白费。 */
  usable = (id: string, model?: string): boolean => {
    const m = this.member(id); if (!m || m.tool || m.state !== "ready" || (m.spent ?? 0) > Date.now()) return false;
    // ZCode 的命令行没有逐步批准的接口，群游自己起不了它；排在表里的照样写进各家的规则，由外面的会话去派，这里顺到下一位
    if (m.harness === "zcode" && !m.agent) return false;
    if (m.agent && !this.usable(m.agent.of, m.agent.model)) return false;
    return (this.o.accounts.left(id) ?? 100) >= 5 && (!model || (this.o.accounts.modelLeft?.(id, model) ?? 100) >= 2);
  };
  // 只接受本人为当前模型选的专有档。列表刷新或模型退场后，不能把高耗量任务交给默认模型。
  private leadEffort(m: Member, wanted: string | undefined, model: string, e: Effort | undefined, downgrade = false): Effort {
    if (codexOnly(e)) {
      const base = this.workerBase(m);
      if (wanted !== model || base.kind !== "sub" || base.harness !== "codex" || !base.models.some(x => x.id === model && x.efforts?.includes(e))) {
        if (downgrade) return "medium";
        bad(t("当前模型不支持 {e}，请重新选择推理强度", { e }));
      }
      return e;
    }
    return e && EFFORTS.includes(e) ? e : "medium";
  }
  private leadFast(m: Member, wanted: string | undefined, model: string, fast: unknown) {
    if (fast !== true) return false;
    if (wanted !== model || !quickTier(this.workerBase(m), model)) bad(t("这个模型当前不支持快速模式，请切回标准速度"));
    return true;
  }
  private workerBase(m: Member) { return m.agent ? this.member(m.agent.of) ?? m : m; }
  private workerEntry(m: Member, model: string) {
    const base = this.workerBase(m);
    return { base, entry: base.models.find(x => x.id === model) ?? m.models.find(x => x.id === model) };
  }
  private supportsWorkerEffort(m: Member, model: string, effort: Effort) {
    const { base, entry } = this.workerEntry(m, model), declared = entry?.efforts;
    if (codexOnly(effort)) return base.kind === "sub" && base.harness === "codex" && !!declared?.includes(effort);
    // Claude 订阅有时没有回传能力清单，公开的普通档仍可直接传给它。
    return !declared?.length || declared.includes(effort) || (base.kind === "sub" && base.harness === "claude");
  }
  /** 子任务可继承总控，也可在分工表或任务设置中固定自己的档位。 */
  private workerEffort(m: Member, model: string, fixed: Effort | undefined, inherited: Effort): Effort {
    if (m.agent?.effort) return m.agent.effort;
    if (fixed !== undefined) {
      if (!this.supportsWorkerEffort(m, model, fixed)) bad(t("当前模型不支持 {e}，请重新选择推理强度", { e: fixed }));
      return fixed;
    }
    if (codexOnly(inherited)) return this.supportsWorkerEffort(m, model, inherited) ? inherited : "medium";
    return inherited;
  }
  /** 快速档可以显式关闭。开启时必须由当前模型能力确认，避免把设置静默降级。 */
  private workerFast(m: Member, model: string, fixed: boolean | undefined, inherited: boolean | undefined) {
    const base = this.workerBase(m);
    if (fixed === true && !quickTier(base, model)) bad(t("这个模型当前不支持快速模式，请切回标准速度"));
    return fixed ?? (inherited === true && !!quickTier(base, model));
  }
  /** 执行器参数只发送模型实际声明的普通档位。历史记录仍保留用户选择，便于续聊和界面显示。 */
  private engineEffort(m: Member, model: string, effort: Effort): Effort | undefined {
    const base = m.agent ? this.member(m.agent.of) : m, entry = base?.models.find(x => x.id === model), declared = entry?.efforts;
    if (codexOnly(effort)) return base?.harness === "codex" && declared?.includes(effort) ? effort : declared?.find(x => !codexOnly(x));
    // Claude 的账号探测有时不给模型能力清单，但公开的推理档仍可直接传给订阅模型。
    if (base?.harness === "claude" && base.kind === "sub") return effort;
    if (!declared?.length || declared.includes(effort)) return declared?.length ? effort : undefined;
    return declared.find(x => x === "medium") ?? declared.find(x => !codexOnly(x));
  }
  private leadChoice(s: Saved): Pick<Delivery, "effort" | "fast"> {
    const active = this.lively(s).active;
    return { effort: active?.effort ?? s.talk.effort, fast: !!(active?.fast ?? s.talk.fast) };
  }
  private modelOf = (m: Member, want?: string) => m.agent?.model ?? (want && m.models.some((x) => x.id === want) ? want : m.models[0]?.id) ?? "";
  private cap(m: Member | undefined, model: string) { return m?.models.find((x) => x.id === model)?.ctx ?? WINDOW; }
  /** 外部桌面记录是事实来源，能力清单落后时也要保留实际使用过的参数。 */
  private outsideChoice(m: Member, fallback: string, settings?: HistorySettings) {
    const model = this.modelOf(m, settings?.model ?? fallback);
    // 外部记录已经是实际执行过的参数。能力清单落后时也要保留它，下一次发送再由执行器核验。
    const effort = settings?.effort ?? "medium" as Effort;
    const fast = settings?.fast === true;
    return { model, effort, fast };
  }

  lanes(): Lane[] {
    if (this.store.base.lanes) return this.store.base.lanes;
    // 没改过分工表：按装了什么现排一份
    const here = new Map(this.o.accounts.members().filter((m) => m.kind === "sub" && m.state !== "missing").map((m) => [m.id, m]));
    const slot = (who: string, model?: string): Slot[] => { const m = here.get(who); return m ? [{ who, ...(model && m.models.some((x) => x.id === model) ? { model } : {}) }] : []; };
    const lane = (id: string, name: string, hint: string, how: Lane["how"], order: Slot[][], n = 1): Lane => { const l = order.flat(); return { id, name, hint, how, team: l.slice(0, n), spare: l.slice(n) }; };
    // Claude 每个家族挑同步到的模型表里版本最新的那个，新模型出来不用改这里
    const newest = (family: string) => {
      const ver = (id: string) => /^claude-[a-z]+-([\d-]+)$/.exec(id)?.[1].split("-").map(Number) ?? [];
      const ids = (here.get("claude")?.models ?? []).map((x) => x.id).filter((id) => id.startsWith(`claude-${family}-`) && ver(id).length);
      return ids.sort((a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0); return 0; })[0];
    };
    const haiku = slot("claude", newest("haiku")), sonnet = slot("claude", newest("sonnet")), opus = slot("claude", newest("opus")), gpt = slot("codex"), gem = slot("gemini"), grok = slot("grok"), open = slot("opencode"), kimi = slot("kimi"), qwen = slot("qwen");
    // 名字和说明一律存中文，换语言时由界面翻
    return [
      lane("small", "简单改动", "调整文案、批量重命名", "auto", [open, haiku, gpt, gem, qwen]),
      lane("build", "实现功能", "编写代码、补充测试", "auto", [gpt, sonnet, gem, open, kimi], 2),
      lane("search", "调研搜索", "阅读代码、检索资料", "auto", [gem, sonnet, kimi, gpt]),
      lane("review", "审查找茬", "审查方案与代码问题", "all", [grok, gpt, gem, opus], 2),
      lane("art", "画面美术", "界面、动效、图像生成", "auto", [gem, opus, gpt]),
      lane("hard", "难题架构", "复杂或不确定性高的任务", "auto", [opus, gpt, gem]),
    ];
  }
  /** 一份分工表收拾干净：不认识的成员、重复的去掉，各项截到上限。 */
  private tidy(lanes: Lane[], most = MOST): Lane[] {
    // 出图工具里只有 Stitch 接上了派活的路，能排进车道；别的出图工具照旧排不进
    const ids = new Set(this.o.accounts.members().filter((m) => !m.tool || isStitch(m)).map((m) => m.id)), seen = new Set<string>();
    return (Array.isArray(lanes) ? lanes : []).slice(0, 20).map((l) => {
      if (!str(l?.id) || seen.has(l.id) || !str(l.name?.trim())) return bad(t("该任务分类尚未命名"));
      seen.add(l.id);
      const slots = (v: Slot[], max: number) => {
        const had = new Set<string>();
        return (Array.isArray(v) ? v : [])
          .filter((x) => ids.has(x?.who) && !had.has(`${x.who}/${x.model ?? ""}`) && had.add(`${x.who}/${x.model ?? ""}`))
          .slice(0, max)
          .map((x): Slot => {
            const raw = looseSlot(x), e = slotEffort(raw), out: LooseSlot = { who: x.who, ...(str(x.model) ? { model: x.model } : {}) };
            if (e && validEffort(e)) out.effort = e;
            if (typeof raw.fast === "boolean") out.fast = raw.fast;
            return out as Slot;
          });
      };
      return { id: l.id, name: clip(l.name.trim(), 30), hint: clip(String(l.hint ?? "").trim(), 80), how: l.how === "all" ? "all" : "auto", team: slots(l.team, most), spare: slots(l.spare, 6).filter((x) => !slots(l.team, most).some((y) => y.who === x.who && y.model === x.model)) };
    });
  }
  setLanes(lanes: Lane[] | WorkerLane[]) { this.store.base.lanes = this.tidy(lanes as Lane[]); this.store.saveBase(); this.o.push({ t: "set", lanes: this.lanes() }); this.exportLanes(); }
  spread: ReturnType<typeof syncRules> = [];
  exportLanes(clean = false) {
    if (this.closing) return;
    const lanes = this.lanes(), members = this.o.accounts.members().filter(m => m.kind !== "sub" || !this.settings.hidden?.includes(m.id));
    writeDispatch(this.o.dir, dispatchText(lanes, members, Date.now(), (h) => shellBin(h)));
    if (!this.settings.spread && !clean) return;
    const base = this.store.base, created = new Set(base.createdRules);
    this.spread = syncRules(this.o.env.HOME || os.homedir(), this.o.dir, !!this.settings.spread, lanes, members, created);
    if (created.size !== base.createdRules?.length || base.createdRules.some(file => !created.has(file))) {
      base.createdRules = [...created];
      this.store.saveBase();
    }
    this.o.push({ t: "set", spread: this.spread });
  }
  /** 这段对话用哪份分工：它自己调过的，不然就是分工表。 */
  private lanesOf = (k: Talk): Lane[] => k.lanes ?? this.lanes();
  /** 给一段对话定它自己的分工。和分工表一模一样的不另存：以后分工表改了，它跟着走。只认分工表里有的那几类，类名和说明照分工表的。 */
  private own(k: Talk, lanes: Lane[] | null) {
    if (lanes === null) return void delete k.lanes;
    const base = this.lanes(), mine = this.tidy(lanes, TALK_MOST), l = base.map((b) => { const x = mine.find((y) => y.id === b.id); return x ? { ...b, how: x.how, team: x.team, spare: x.spare } : b; });
    if (JSON.stringify(l) === JSON.stringify(base)) delete k.lanes; else k.lanes = l;
  }
  /** 换模型、强度之前，先把原来的记下：老记录里没有这一项。 */
  private led(k: Talk) { k.leads ??= [{ at: k.at, who: k.boss, model: k.model, effort: k.effort, fast: k.fast }]; }
  /** 任务确认页和任务详情都走同一条路径，改动保存到 job.worker，重启后仍能重建同一份执行配置。 */
  private workerChanges(s: Saved, changes: Calls["talk.plan"][0]["jobs"]) {
    if (!changes?.length) return;
    const k = s.talk;
    for (const change of changes.slice(0, 12)) {
      const job = k.jobs.find((x) => x.id === change.job && !x.ext && !isDone(x));
      if (!job) continue;
      const plan = this.plans.get(job.id);
      if (!plan) continue;
      const m = this.member(job.who) ?? bad(t("未找到该 agent"));
      const next = { ...(job.worker ?? {}) };
      if (change.model !== undefined) {
        if (change.model === null) delete next.model;
        else {
          const model = m.agent?.model === change.model || m.models.some((x) => x.id === change.model);
          if (!model) bad(t("该模型不存在"));
          next.model = change.model;
        }
      }
      if (change.effort !== undefined) {
        if (change.effort === null) delete next.effort;
        else next.effort = change.effort;
      }
      if (change.fast !== undefined) {
        if (change.fast === null) delete next.fast;
        else next.fast = change.fast;
      }
      if (Object.keys(next).length) job.worker = next; else delete job.worker;
      const slot = looseSlot(plan.slot), model = this.modelOf(m, next.model ?? slot.model), fixed = next.effort ?? slotEffort(slot), fastFixed = next.fast ?? slot.fast;
      plan.fixed = Object.keys(next).length > 0 || slot.model !== undefined || fixed !== undefined || fastFixed !== undefined;
      const effort = this.workerEffort(m, model, fixed, k.effort), fast = this.workerFast(m, model, fastFixed, k.fast);
      // 已经在执行的进程继续使用当前参数，新的设置从下一次续跑或重试开始。
      if (!this.lively(s).jobs.has(job.id) || job.blocked) this.open(s, job, m, model, effort, fast);
      if (job.blocked) {
        const block = { ...job.blocked, who: job.who, model, session: s.back.ses[job.ses]?.id ?? job.ses, effort };
        if (fast) block.fast = true; else delete block.fast;
        job.blocked = block;
      }
      this.keep(plan);
    }
  }
  plan(c: Calls["talk.plan"][0]) {
    const s = this.saved(c.talk), k = s.talk;
    if (k.mode === "solo" && c.lanes != null) bad(t("单独对话没有分工表"));
    if (c.model !== undefined || c.effort !== undefined || c.fast !== undefined) {
      const m = this.member(k.boss) ?? bad(t("未找到该 agent"));
      const wanted = c.model ?? k.model, model = this.modelOf(m, wanted);
      const effort = this.leadEffort(m, wanted, model, c.effort ?? (wanted !== k.model && codexOnly(k.effort) ? "medium" : k.effort));
      const fast = this.leadFast(m, wanted, model, c.fast ?? (wanted === k.model && k.fast));
      // 中断后用户选择其他档位再继续，只改最前面这一组，后续队列的授权和计费保持原样。
      const {queue, deliveries} = s.back, first = queue[0] && deliveries?.[queue[0]];
      const live = this.lively(s);
      if (first && deliveries && !live.run && !live.starting && (live.halt || this.store.thread(k.id).some(x => x.t === "cut" && !x.done))) {
        for (const id of queue) {
          const d = deliveries[id];
          if (!d || !sameDelivery(d, first)) break;
          deliveries[id] = { ...d, model, effort, fast };
        }
      }
      this.led(k); Object.assign(k, { model, effort, fast });
    }
    if (c.lanes !== undefined) this.own(k, c.lanes as unknown as Lane[]);
    this.workerChanges(s, c.jobs);
    this.store.saveTalk(s, true); this.refresh(s);
  }
  /** 渠道或自建 agent 删掉了：分工表里也去掉。 */
  forget(who: string) {
    this.store.base.trusts = this.store.base.trusts.filter((x) => x.who !== who);
    if (this.store.base.lanes) for (const l of this.store.base.lanes) { l.team = l.team.filter((x) => x.who !== who); l.spare = l.spare.filter((x) => x.who !== who); }
    this.store.saveBase(); this.o.push({ t: "set", lanes: this.lanes(), trusts: this.store.base.trusts });
  }
  setSettings(v: Partial<Settings>) {
    const s = this.settings;
    if (v.lang === "zh" || v.lang === "en") { s.lang = v.lang; setLang(v.lang); }
    if (v.theme === "dark" || v.theme === "light") s.theme = v.theme;
    if (v.font === "serif" || v.font === "sans" || v.font === "system") s.font = v.font;
    if (Array.isArray(v.hidden)) s.hidden = [...new Set(v.hidden.filter((id): id is string => typeof id === "string" && (harnesses as readonly string[]).includes(id)))];
    if (typeof v.full === "number" && Number.isFinite(v.full)) s.full = Math.min(95, Math.max(60, Math.round(v.full)));
    const wasAuto = s.sync?.claude !== "manual";
    if (typeof v.handoff === "boolean") (s.sync ??= {}).claude = v.handoff ? "auto" : "manual";
    for (const [who, mode] of Object.entries(v.sync ?? {})) {
      if (this.member(who)?.kind === "sub" && (mode === "auto" || mode === "manual")) (s.sync ??= {})[who] = mode;
    }
    if ((wasAuto && s.sync?.claude === "manual") || s.hidden?.includes("claude")) { this.desktop?.stop(); this.reload?.stop(); }
    const changed = typeof v.spread === "boolean" && v.spread !== !!s.spread;
    if (changed) s.spread = v.spread;
    if (changed || Array.isArray(v.hidden)) this.exportLanes(changed && !s.spread);
    if (typeof v.lean === "boolean") s.lean = v.lean;
    if (typeof v.preferReuse === "boolean") s.preferReuse = v.preferReuse;
    this.store.saveBase(); this.o.push({ t: "set", settings: s, lanes: this.lanes() });
  }

  // ---------- 项目和共同记忆 ----------

  private project = (id: string): Project => this.store.project(id) ?? bad(t("未找到该项目"));
  addProject(c: Calls["project.add"][0]): { id: string } {
    return { id: this.makeProject(c).project.id };
  }
  private makeProject(c: Calls["project.add"][0] & { found?: boolean }): { project: Project; created: boolean } {
    const real = this.folder(c.path), had = this.store.base.projects.find((p) => { try { return fs.realpathSync(p.path) === real; } catch { return p.path === real; } });
    if (had) return { project: had, created: false };
    if (!c.found && this.store.base.dropped?.length) {
      this.store.base.dropped = this.store.base.dropped.filter((x) => x !== real);
    }
    const p: Project = { id: newId("p"), name: clip(str(c.name?.trim()) ?? path.basename(real), 60), path: real, ...(str(c.desc?.trim()) ? { desc: clip(c.desc!.trim(), 400) } : {}), boss: this.lead(c.boss), at: Date.now(), memo: [], keep: true, spend: {}, ...(c.found ? { found: true } : {}) };
    for (const x of c.memo ?? []) if (str(x?.trim())) p.memo.push(this.memo(x, p, /^[~/]/.test(x.trim()) && !x.includes("\n")));
    this.store.base.projects.unshift(p); this.store.saveProject(p);
    return { project: p, created: true };
  }
  private lead(id: string): string { const m = this.member(id), h = m?.agent ? this.member(m.agent.of)?.harness : m?.harness; return m && !m.tool && h && LEADS.includes(h) ? id : bad(t("总控仅支持 Claude、GPT、Gemini 或 Grok")); }
  /** 能当项目的文件夹：打得开，范围不能大到整个主目录。 */
  private folder(raw: unknown): string {
    const dir = path.resolve(String(raw ?? ""));
    let real: string; try { real = fs.realpathSync(dir); if (!fs.statSync(real).isDirectory()) throw 0; } catch { return bad(t("无法打开该文件夹")); }
    const homes = [process.env.HOME, this.o.env.HOME].filter((h): h is string => !!h).map((h) => { try { return fs.realpathSync(h); } catch { return path.resolve(h); } });
    // 整个主目录或磁盘当项目，等于什么都让它碰
    if (real === "/" || homes.includes(real) || /^\/(Users|System|Library|Applications|Volumes)\/?$/.test(real)) return bad(t("目录范围过大，请选择具体的项目文件夹"));
    return real;
  }
  /** 项目的文件夹还在不在。挪走的标出来，回来了就摘掉。 */
  folders() {
    for (const p of this.store.base.projects) { const lost = !fs.existsSync(p.path); if (lost !== !!p.lost) { if (lost) p.lost = true; else delete p.lost; this.store.saveProject(p); } }
  }
  setProject(c: Calls["project.set"][0]) {
    const p = this.project(c.id);
    if (c.path !== undefined) {
      // 文件夹挪了地方：重新指过去。共同记忆里记的文件跟着换
      const real = this.folder(c.path), was = p.path;
      if (this.store.base.projects.some((x) => x.id !== p.id && x.path === real)) bad(t("该文件夹已关联其他项目"));
      if (this.store.base.dropped?.length) this.store.base.dropped = this.store.base.dropped.filter((x) => x !== real);
      p.path = real; delete p.lost;
      for (const m of p.memo) if (m.file && (m.text === was || m.text.startsWith(was + path.sep))) { m.text = real + m.text.slice(was.length); m.at = Math.max(Date.now(), m.at + 1); }
    }
    if (c.name !== undefined) p.name = clip(str(c.name.trim()) ?? p.name, 60);
    if (c.desc !== undefined) { const d = c.desc.trim(); if (d) p.desc = clip(d, 400); else delete p.desc; }
    if (c.boss !== undefined) p.boss = this.lead(c.boss);
    for (const k of ["pinned", "quiet", "keep"] as const) if (typeof c[k] === "boolean") p[k] = c[k]!;
    this.store.saveProject(p);
  }
  dropProject(id: string) {
    const p = this.project(id);
    let real: string;
    try { real = fs.realpathSync(p.path); } catch { real = path.resolve(p.path); }
    const dropped = (this.store.base.dropped ??= []);
    if (!dropped.includes(real)) dropped.push(real);
    const seen = (this.store.base.seen ??= []);
    const have = new Set(seen);
    const record = (sid?: string) => { if (sid && !have.has(sid)) { have.add(sid); seen.push(sid); } };
    for (const s of this.store.talks.values()) {
      if (s.talk.project !== id) continue;
      record(s.talk.native);
      for (const n of [s.back.boss, ...Object.values(s.back.ses)]) record(n?.id);
      for (const sid of s.back.previous ?? []) record(sid);
      this.halt(s, "you", false);
    }
    if (seen.length > 5000) seen.splice(0, seen.length - 5000);
    this.asks = this.asks.filter((a) => a.project !== id);
    this.store.dropProject(id);
    this.pushAsks();
  }
  private memo(text: string, p: Project, file = false, from?: string) {
    let v = text.trim();
    if (file) { v = path.resolve(p.path, v.replace(/^~(?=\/)/, process.env.HOME ?? "~")); if (!fs.existsSync(v)) bad(t("未找到文件：{file}", { file: v })); }
    return { id: newId("m"), text: clip(v, 600), at: Date.now(), ...(file ? { file } : {}), ...(from ? { from } : {}) };
  }
  addMemo(c: Calls["memo.add"][0], from?: string): { id: string } {
    const p = this.project(c.project); if (!str(c.text?.trim())) return bad(t("内容不能为空"));
    const m = this.memo(c.text, p, c.file, from), same = p.memo.find((x) => x.text === m.text && !x.off); if (same) return { id: same.id };
    if (p.memo.length >= 200) bad(t("共同记忆已满，请先删除部分条目"));
    p.memo.push(m); this.store.saveProject(p); return { id: m.id };
  }
  setMemo(c: Calls["memo.set"][0]) { const p = this.project(c.project), m = p.memo.find((x) => x.id === c.id) ?? bad(t("未找到该条目")); if (str(c.text?.trim())) { m.text = clip(c.text!.trim(), 600); m.at = Math.max(Date.now(), m.at + 1); } if (typeof c.off === "boolean") m.off = c.off; this.store.saveProject(p); }
  dropMemo(c: Calls["memo.drop"][0]) { const p = this.project(c.project); p.memo = p.memo.filter((x) => x.id !== c.id); this.store.saveProject(p); }

  // ---------- 说话 ----------

  private saved = (id: string | undefined): Saved => (id ? this.store.talks.get(id) : undefined) ?? bad(t("未找到该对话"));
  private subscription(m?: Member) {
    const base = m?.agent ? this.member(m.agent.of) : m;
    return base?.kind === "sub" ? base : undefined;
  }
  where(id: string): Calls["talk.where"][1] {
    const k = this.saved(id).talk, m = this.subscription(this.member(k.boss));
    if (!k.native || !validId(k.native) || !m) return {};
    const cmd = terminal(this.project(k.project).path, m.harness, k.native);
    const app = m.app?.has && (m.harness === "claude" ? "Claude" : m.harness === "codex" ? "ChatGPT" : undefined);
    return { ...(cmd ? { terminal: cmd } : {}), ...(app ? { app } : {}) };
  }
  async show(id: string) {
    const k = this.saved(id).talk, m = this.subscription(this.member(k.boss));
    if (!m || !["claude", "codex"].includes(m.harness)) return bad(t("{name} 的桌面应用不支持打开指定对话", { name: this.nameOf(k.boss) }));
    if (!k.native || !validId(k.native)) return bad(t("未找到该对话"));
    if (!m.app?.has) bad(t("尚未安装桌面应用"));
    if (await this.o.command("/usr/bin/open", [link(m.harness, k.native)]) === undefined) bad(t("无法打开桌面应用"));
    return {};
  }
  /** 这段已经在 Claude 桌面端里了：刷新它一次，那边才看得到这一轮。还没登记的由 handoff 交过去，交的时候它自己会读新的。 */
  private mirror(s: Saved) {
    const id = s.talk.native;
    if (!this.reload || !id || !validId(id) || this.subscription(this.member(s.talk.boss))?.harness !== "claude" || this.settings.hidden?.includes("claude")) return;
    void registered(this.root, id).then((r) => { if (r && !this.closing) this.reload!.want(); }, () => undefined);
  }
  private handoff(s: Saved) {
    const k = s.talk, id = k.native;
    if (!id || !(s.back.here ?? !k.adopted) || s.back.desktop === id || this.subscription(this.member(k.boss))?.harness !== "claude") return;
    this.desktop?.add(id, () => this.store.talks.has(k.id) && !k.gone && k.native === id && k.state === "done" && !k.away,
      () => { s.back.desktop = id; this.store.saveTalk(s, true); });
  }
  private readonly progress = new Map<string, Sync>();
  private readonly checkpoints = new Map<Saved, Promise<void>>();
  private ready(m: Member) { return m.kind === "sub" && m.state === "ready" && m.cli?.has !== false; }
  syncs() { return [...this.progress.values()].map((x) => x.who === "claude" && this.reload?.trusted !== undefined ? { ...x, reload: this.reload.trusted } : x); }
  private report(value: Sync) {
    if (this.closing) return;
    this.progress.set(value.who, value);
    this.o.push({ t: "set", syncs: this.syncs() });
  }
  sync(only?: string) {
    if (this.closing) return;
    const at = Date.now();
    for (const m of this.o.accounts.members()) {
      const who = m.id, last = this.progress.get(who);
      if (!this.ready(m) || last?.state === "run") continue;
      if (only !== undefined ? only !== who : this.settings.sync?.[who] === "manual" ||
          (protocol.has(who) && last && at - last.at < 5 * MIN)) continue;
      this.report({ who, at, state: "run" });
      void this.align(who, at, only !== undefined).then(
        counts => this.report({ who, at, state: "ok", ...counts }),
        () => this.report({ who, at, state: "fail", note: t("无法读取这家命令行的对话记录") }));
    }
  }

  private account(s: Saved, batch: Batch, legacy = false) {
    const k = s.talk;
    if (!batch.usage?.length) return false;
    // 老对话的 end 只由本地回合写入，补历史时排除这些已实时记账的区间。
    const ends = legacy && s.back.here && batch.cursor.kind !== "time" ? this.store.thread(k.id).filter(x => x.t === "end") : [];
    let changed = false;
    for (const d of batch.usage) {
      if (ends.some(e => d.at >= e.at - e.ms && d.at <= e.at)) continue;
      this.store.spend(s, k.boss, d, d.at);
      k.used = Math.min(k.cap, d.in + d.read + d.write);
      changed = true;
    }
    if (changed) this.spent();
    return changed;
  }

  private baseline(s: Saved, who: string) {
    const { cursor, beforeTurn } = s.back;
    if (cursor?.usage || beforeTurn) return cursor?.usage ?? beforeTurn;
    if (who === "opencode") return { pos: 0, cumulative: s.talk.tokens[s.talk.boss] };
    // 旧版在池内新开的会话也有文字游标，它之前的请求已经由引擎记过。
    if (!s.talk.adopted && cursor?.kind === "bytes") return { pos: cursor.pos };
  }

  private async read(row: Session, cwd: string, previous?: Cursor, endOnly = false, baseline = previous?.usage) {
    if (!protocol.has(row.who)) return readHistory(row.who, row.file, row.id, previous, endOnly, baseline);
    const lines = row.replay ?? await this.scanner.acp!.load(row.who, cwd, row.id);
    if (!row.title) row.title = titleOf("", lines.find(x => x.t === "me")?.text);
    const batch = counted(lines, previous);
    // 重放本身有时会刷新更新时间，记到重放完成，避免每轮重新加载。
    batch.cursor.at = row.at;
    batch.cursor.loaded = Date.now();
    return batch;
  }

  private checkpoint(s: Saved) {
    const id = s.talk.native, who = this.subscription(this.member(s.talk.boss))?.id;
    const cwd = this.store.project(s.talk.project)?.path;
    if (!id || !who || !cwd) return;
    // 先废弃旧游标。即使这时退出或记录还没落盘，下次也只定位到末尾。
    delete s.back.cursor;
    const job = Promise.resolve().then(async () => {
      if (this.closing) return;
      const row = protocol.has(who) ? { who, id, title: "", at: 0, file: "" } :
        (await this.scanner.scan(cwd, true, who, { owned: new Set([id]) })).find(r => r.id === id);
      if (!row) return;
      const legacy = !!s.talk.adopted && !s.back.beforeTurn;
      const batch = await this.read(row, cwd, undefined, true, this.baseline(s, who));
      if (this.checkpoints.get(s) === job && s.talk.native === id && !this.closing) {
        const backfill = legacy && !s.talk.gone && this.account(s, batch, true);
        delete s.back.beforeTurn;
        s.back.cursor = batch.cursor;
        this.track(s, row, batch);
        this.store.saveTalk(s, !backfill);
      }
    }).catch(() => {}).finally(() => {
      if (this.checkpoints.get(s) === job) this.checkpoints.delete(s);
    });
    this.checkpoints.set(s, job);
  }

  private async align(who: string, at: number, manual: boolean) {
    // 起点按「哪一家 + 哪个项目」各记各的：后来才加进来的项目，头一轮同样往前看 7 天。
    // 只按家记的话，应用一启动（或者别的项目）先跑过一轮，新项目里前几天开的对话就再也不会自动进来了（2026-12-18 本机实测撞到的）。
    const base = this.store.base, seen: string[] = [];
    const pending = new Set(base.pending[who]), next = new Set<string>();
    const candidates: { project: string; cwd: string; row: Session }[] = [];
    let got = 0, grew = 0, made = 0, failed = false, foundMark: string | undefined;
    if (DISCOVER.has(who)) {
      const canLead = (m?: Member) => {
        if (!m || m.tool || m.state !== "ready" || m.cli?.has === false) return false;
        const h = m.agent ? this.member(m.agent.of)?.harness : m.harness;
        return !!h && LEADS.includes(h);
      };
      const self = this.member(who);
      const boss = (canLead(self) ? self : this.o.accounts.members().find(canLead))?.id;
      if (boss) {
        const mark = "found:" + who, since = base.floors[mark] ?? at - 7 * DAY;
        foundMark = mark;
        const dirs = await this.scanner.folders(who, since);
        const norm = (dir: string) => { try { return fs.realpathSync(dir); } catch { return path.resolve(dir); } };
        const existing = new Set([...base.projects.map(p => norm(p.path)), ...(base.dropped ?? []).map(norm)]);
        for (const { cwd } of dirs) {
          if (this.closing || made >= 12) break;
          if (existing.has(cwd)) continue;
          try {
            const { project, created } = this.makeProject({ path: cwd, boss, found: true });
            existing.add(project.path);
            if (created) made++;
          } catch { /* 建不了的文件夹跳过 */ }
        }
      }
    }
    const open = this.openJobs(who);
    for (const p of base.projects) {
      if (this.closing || p.quiet || !fs.existsSync(p.path)) continue;
      const cwd = p.path, owners = this.owners(true), mark = who + ":" + p.id, floor = base.floors[mark] ?? at - 7 * DAY;
      seen.push(mark);
      const talks = [...this.store.talks.values()].filter(({ talk: k }) =>
        k.project === p.id && k.native && !k.gone && this.subscription(this.member(k.boss))?.id === who);
      const working = this.workingJobs(who);
      const owned = new Set([...talks.map(s => s.talk.native!), ...working.keys()]);
      const eligible = (id: string, time: number) => !owners.has(id) && (time >= floor || pending.has(id));
      const rows = await this.scanner.scan(cwd, true, who, { owned, accept: eligible, deferTitles: true });
      const index = new Map(rows.map(r => [r.id, r]));
      const claimed = await this.claimWorkers(who, cwd, rows, open, owners, eligible, working, id => next.add(id));
      for (const row of rows) if (eligible(row.id, row.at) && !claimed.has(row.id)) {
        if (row.busy) next.add(row.id);
        else candidates.push({ project: p.id, cwd, row });
      }
      for (const s of talks) {
        const k = s.talk, id = k.native!, row = index.get(id);
        const idle = () => !this.closing && !k.gone && (k.state === "done" || !!k.away) && k.native === id &&
          this.store.project(p.id)?.path === cwd && this.store.talks.has(k.id);
        if (!idle()) {
          // 外部桌面端正在回复时也要先同步它刚写下的会话设置，避免窗口一边显示 Persistent、这里还停在中等。
          // 不推进文字游标，等回合结束后再由正常路径导入正文和用量。
          if (row && k.adopted && k.native === row.id && !s.back.round && s.back.cursor?.kind === "bytes") {
            const cursor = s.back.cursor;
            // 老版本游标没有设置快照时，从头只读一次元数据，避免错过回合开始时已经写下的参数。
            const batch = await this.read(row, cwd, cursor.settings ? cursor : undefined).catch(() => undefined);
            if (batch?.settings) {
              const changed = this.syncExternalSettings(s, row, batch);
              cursor.settings = batch.settings;
              s.back.cursor = cursor;
              if (changed) this.store.saveTalk(s, true);
            }
          }
          continue;
        }
        await this.checkpoints.get(s);
        if (!idle()) continue;
        const cursor = s.back.cursor;
        const rebuild = !!k.adopted && !s.back.rich;
        const changed = rebuild || !cursor || !protocol.has(who) || (row && row.at > (cursor.loaded ?? 0));
        const legacy = !!k.adopted && !cursor?.usage && !s.back.beforeTurn;
        const baseline = this.baseline(s, who);
        const batch = row && changed ? await this.read(row, cwd, rebuild ? undefined : cursor, !cursor && !rebuild, baseline).catch(() => {
          failed = true;
          return undefined;
        }) : undefined;
        if (!idle() || cursor !== s.back.cursor || this.checkpoints.has(s)) continue;
        let notify = false;
        if (who !== "claude" && who !== "codex" && who !== "opencode") {
          const away = !!row?.busy && (!protocol.has(who) || !!changed || (k.away === true && row.at === cursor?.at));
          notify = away !== !!k.away;
          if (away) k.away = true; else delete k.away;
        }
        if (batch && row) {
          const follow = cursor && (cursor.usage || cursor.kind !== "count");
          if ((legacy || follow) && this.account(s, batch, legacy)) notify = true;
          delete s.back.beforeTurn;
          s.back.cursor = batch.cursor;
          if (rebuild || cursor && batch.lines.length) {
            importBatch(this.store, s, batch, batch.modified ?? row.at, this.o.accounts.members(), rebuild);
            s.back.rich = true;
            grew++;
            notify = true;
          }
          if (this.track(s, row, batch)) notify = true;
        }
        if (notify || batch && (!!cursor?.usage !== !!batch.cursor.usage || cursor?.pos !== batch.cursor.pos || cursor?.at !== batch.cursor.at || cursor?.kind !== batch.cursor.kind))
          this.store.saveTalk(s, !notify);
      }
    }
    for (const { project, cwd, row } of candidates.sort((a, b) => b.row.at - a.row.at)) {
      if (this.closing) break;
      if (this.store.project(project)?.path !== cwd) continue;
      if (got >= 30) { next.add(row.id); continue; }
      try {
        const result = await this.attach({ project, who, id: row.id }, row);
        if (result.created) got++;
      } catch {
        // 一份坏记录不能挡住同一家其余对话，保留下次重试的机会。
        failed = true;
        next.add(row.id);
      }
    }
    if (this.closing) return { got, grew, made };
    if (who === "claude" && (manual || this.settings.sync?.claude !== "manual")) {
      for (const s of this.store.talks.values()) if (!s.talk.gone && !s.talk.away && s.talk.state === "done" && !this.store.project(s.talk.project)?.quiet) this.handoff(s);
    }
    // 手动刷新可能命中上一分钟的列表，不能跳过缓存期间新开的对话。
    const from = Math.min(at, this.scanner.acp?.listedAt(who) ?? at);
    if (foundMark) base.floors[foundMark] = from;
    for (const mark of seen) base.floors[mark] = from;
    for (const mark of Object.keys(base.floors)) if (!mark.startsWith("found:") && !base.projects.some(p => mark.endsWith(":" + p.id))) delete base.floors[mark];
    base.pending[who] = [...next];
    this.store.saveBase();
    if (failed) throw Error();
    return { got, grew, made };
  }

  /** 别处的总控派给这一家、还没认出是哪段会话的活。 */
  private openJobs(who: string): Open[] {
    const list: Open[] = [];
    for (const { talk: k, back } of this.store.talks.values()) {
      if (k.gone) continue;
      for (const j of k.jobs) if (j.ext && j.who === who && !back.workers?.[j.id])
        list.push({ talk: k.id, job: j.id, who, from: j.from, ...(j.to ? { to: j.to } : {}), task: j.task });
    }
    return list;
  }
  /** 认出了会话、但还没记下做完的活（在后台跑的命令，对话记录里等不到结果）：会话号 → 那件活。 */
  private workingJobs(who: string) {
    const map = new Map<string, { s: Saved; job: Job }>();
    for (const s of this.store.talks.values()) {
      if (s.talk.gone || !s.back.workers) continue;
      for (const job of s.talk.jobs) {
        const id = s.back.workers[job.id];
        if (id && job.who === who && job.state === "work" && !job.to) map.set(id, { s, job });
      }
    }
    return map;
  }
  /**
   * 别处派出去的活开出来的会话：记到那件活上，不单独接成一段对话（workers.ts 说了为什么）。
   * 这次修之前已经单独接进来、在群游里也没说过话的那段，一并去掉（只去掉群游里的这条记录，那一家的会话不动）。
   * 返回认出来的会话号。
   */
  private async claimWorkers(who: string, cwd: string, rows: Session[], open: Open[], owners: Map<string, string>,
    eligible: (id: string, at: number) => boolean, working: Map<string, { s: Saved; job: Job }>, hold: (id: string) => void) {
    const claimed = new Set<string>();
    const lastSay = async (row: Session) => {
      if (!row.replay && protocol.has(who) && this.scanner.acp) row.replay = await this.scanner.acp.load(who, cwd, row.id).catch(() => []);
      return row.replay?.findLast(x => x.t === "say")?.text;
    };
    // 在后台跑的命令，对话记录里只有一句「跑完了」，结论拿它那段会话的最后一句
    const finish = async (s: Saved, job: Job, row: Session) => {
      if (row.busy) return;
      if (job.state === "work" && !job.to) { job.to = Math.max(job.from, row.at); job.state = "done"; }
      if (job.result) return;
      const said = await lastSay(row).catch(() => undefined);
      if (said) {
        job.result = said.slice(0, 400);
        this.store.item(job.ses, { id: newId("i"), at: job.to ?? row.at, t: "say", text: said.slice(0, 40000) });
      }
    };
    for (const row of rows.sort((a, b) => a.at - b.at)) {
      if (this.closing) break;
      const was = working.get(row.id);
      if (was) { await finish(was.s, was.job, row); this.store.saveTalk(was.s); claimed.add(row.id); continue; }
      if (!open.length) continue;
      const owner = owners.get(row.id), dup = owner ? this.store.talks.get(owner) : undefined;
      const loose = !!dup && !!dup.talk.adopted && !dup.back.here && dup.talk.native === row.id && !dup.talk.jobs.length;
      if (owner !== undefined && !loose || !loose && !eligible(row.id, row.at)) continue;
      // 已经接进来的那段记着它第一句的时间，比会话清单里的「最后改动」更准
      const at = loose ? dup!.talk.at : row.at;
      if (!near({ who, at }, open)) continue;
      let first = row.replay?.find(x => x.t === "me")?.text;
      if (!first && !loose && protocol.has(who) && this.scanner.acp && open.some(j => !fromFile(j))) {
        row.replay = await this.scanner.acp.load(who, cwd, row.id).catch(() => []);
        first = row.replay.find(x => x.t === "me")?.text;
      }
      const hit = claim({ who, at, first: first ?? row.title }, open);
      // 还说不准是不是派活开的：这一轮先不接，下一轮再看
      if (hit === "wait") { if (!loose) { claimed.add(row.id); hold(row.id); } continue; }
      const s = hit && this.store.talks.get(hit.talk), job = s?.talk.jobs.find(j => j.id === hit!.job);
      if (!hit || !s || !job) continue;
      open.splice(open.indexOf(hit), 1);
      s.back.workers = { ...s.back.workers, [job.id]: row.id };
      await finish(s, job, row);
      this.store.saveTalk(s);
      if (loose) this.store.dropTalk(dup!.talk.id);
      owners.set(row.id, s.talk.id);
      claimed.add(row.id);
    }
    return claimed;
  }
  private owners(includeSeen = false) {
    const ids = new Map<string, string>();
    for (const { talk, back } of this.store.talks.values()) {
      if (talk.native) ids.set(talk.native, talk.id);
      for (const id of Object.values(back.workers ?? {})) ids.set(id, talk.id);
      for (const n of [back.boss, ...Object.values(back.ses)]) if (n?.id) ids.set(n.id, talk.id);
      for (const id of back.previous ?? []) ids.set(id, talk.id);
    }
    if (includeSeen) for (const id of this.store.base.seen ?? []) if (!ids.has(id)) ids.set(id, "");
    return ids;
  }
  async outside(project: string): Promise<Calls["outside.list"][1]> {
    const cwd = this.project(project).path, known = this.owners();
    const providers = this.o.accounts.members().filter(m => this.ready(m) && protocol.has(m.id));
    const rows = (await Promise.all([this.scanner.scan(cwd), ...providers.map(m =>
      this.scanner.scan(cwd, false, m.id, { accept: id => !known.has(id) }).catch(() => []))])).flat().sort((a, b) => b.at - a.at);
    const owners = this.owners(), counts = new Map<string, number>();
    const list = [];
    for (const { who, id, at, title, busy } of rows) {
      const n = counts.get(who) ?? 0;
      if (owners.has(id) || n >= 30) continue;
      counts.set(who, n + 1); owners.set(id, "");
      list.push({ who, id, at, title, ...(busy ? { busy } : {}) });
    }
    return { list };
  }
  async adopt(c: Calls["talk.adopt"][0]) {
    const { talk } = await this.attach(c);
    return { talk };
  }
  private async attach({ project, who, id }: Calls["talk.adopt"][0], found?: Session) {
    const p = this.project(project), cwd = p.path;
    const existing = () => {
      const owner = this.owners().get(id);
      if (!owner) return;
      if (this.saved(owner).talk.project !== project) bad(t("这段对话不在当前项目文件夹里"));
      return { talk: owner, created: false };
    };
    const old = existing();
    if (old) return old;
    const row = found ?? (await this.scanner.scan(cwd, true, who, { accept: key => key === id })).find(x => x.who === who && x.id === id);
    if (!row) return bad(t("在当前项目文件夹里找不到这段对话"));
    if (row.busy) bad(t("这段对话正在别处回复，请等回复结束后再接过来"));
    const batch = await this.read(row, cwd).catch(() => {
      if (found || protocol.has(who)) bad(t("无法读取这家命令行的对话记录"));
    });
    if (found && !row.title) return { talk: "", created: false };
    const lines = batch?.lines ?? [];
    if (this.closing) throw Error();
    // 读记录期间可能又点了一次，最后一次检查和存盘之间不能让出执行权。
    const duplicate = existing();
    if (duplicate) return duplicate;
    if (this.project(project).path !== cwd || !fs.existsSync(cwd)) bad(t("在当前项目文件夹里找不到这段对话"));
    const m = this.member(who) ?? bad(t("未找到该 agent"));
    if (m.state === "missing" || m.cli?.has === false) bad(m.why || t("请先安装 {name} 的命令行", { name: m.name }));
    if (m.kind !== "sub" || m.state !== "ready") bad(m.why || t("{name} 尚未登录", { name: m.name }));
    const choice = this.outsideChoice(m, row.model ?? "", batch?.settings), model = choice.model, at = lines.find(x => x.at)?.at || row.at;
    const k: Talk = { id: newId("t"), project, boss: who, native: id, adopted: true, title: row.title,
      mode: LEADS.includes(m.harness) ? "split" : "solo", model, effort: choice.effort, fast: choice.fast, perm: "ask", state: "done",
      at, touched: row.at, seen: Date.now(), ses: [], jobs: [], marks: [], rounds: [], used: 0, cap: this.cap(m, model), tokens: {} };
    const s: Saved = { talk: k, back: { rich: !!batch, cursor: batch?.cursor, boss: { who, id, model, solo: true }, ses: {}, queue: [], inbox: [], round: 0 } };
    if (batch) this.account(s, batch);
    if (batch) {
      importBatch(this.store, s, batch, batch.modified ?? row.at, this.o.accounts.members());
      this.track(s, row, batch);
    }
    this.store.saveTalk(s);
    return { talk: k.id, created: true };
  }
  private readonly watching = new Map<Saved, Session>();
  private readonly timer = setInterval(() => void this.follow(), 1000).unref();
  private following = false;

  private status(s: Saved, row: Session) {
    const k = s.talk, age = Date.now() - row.at;
    let changed = false;
    if (!s.back.round && (row.who === "claude" || row.who === "codex" || row.who === "opencode")) {
      const active = !!s.back.cursor?.open && age < 90000;
      if (active !== !!k.away || active !== (k.state === "work")) changed = true;
      const round = k.rounds.at(-1);
      if (active) {
        k.away = true; k.state = "work";
        if (round) delete round.to;
        else k.rounds.push({ from: row.at });
      } else {
        delete k.away; k.state = "done";
        if (round && round.to === undefined) round.to = Math.max(round.from, row.at);
      }
    }
    for (const j of k.jobs) if (j.ext && !j.to) {
      // 没等到完成通知的：对话还热着不代表这件活还在做。派出去两小时没有下文就当它结束了，不然会一直挂在池子里
      const state = age < 30 * MIN && Date.now() - j.from < 120 * MIN ? "work" : "done";
      if (state !== j.state) { changed = true; j.state = state; }
    }
    return changed;
  }

  private syncExternalSettings(s: Saved, source: Session, batch: Batch) {
    // 在别处换了模型、推理强度或速度，跟着记录里最后用的走；池里正在跑的一轮不动
    const sourceModel = batch.settings?.model ?? source.model;
    const m = sourceModel && !s.back.round ? this.member(s.talk.boss) : undefined;
    let changed = false;
    if (m) {
      const model = this.modelOf(m, sourceModel);
      if (model !== s.talk.model) { this.led(s.talk); s.talk.model = model; s.talk.cap = this.cap(m, model); if (s.back.boss) s.back.boss.model = model; changed = true; }
      if (batch.settings?.effort) {
        const effort = batch.settings.effort;
        if (effort !== s.talk.effort) { this.led(s.talk); s.talk.effort = effort; changed = true; }
      }
      if (batch.settings?.fast !== undefined) {
        const fast = batch.settings.fast;
        if (fast !== !!s.talk.fast) { this.led(s.talk); s.talk.fast = fast; changed = true; }
      }
    }
    return changed;
  }

  private track(s: Saved, source: Session, batch: Batch) {
    const row = { ...source, at: batch.modified ?? source.at };
    const changed = this.syncExternalSettings(s, source, batch);
    if (row.file && !row.file.endsWith(".zst")) this.watching.set(s, row);
    return this.status(s, row) || changed;
  }

  private async follow() {
    if (this.closing || this.following) return;
    this.following = true;
    try {
      const recent: [Saved, Session][] = [];
      for (const [s, row] of this.watching) {
        const k = s.talk;
        if (k.gone || !this.store.talks.has(k.id) || k.native !== row.id || this.store.project(k.project)?.quiet) {
          this.watching.delete(s); continue;
        }
        if (s.back.round || this.checkpoints.has(s)) continue;
        if (this.status(s, row)) this.store.saveTalk(s);
        if (Date.now() - row.at > 30 * MIN) this.watching.delete(s);
        if (Date.now() - row.at <= 2 * MIN && this.settings.sync?.[row.who] !== "manual" &&
            (s.back.cursor?.kind === "bytes" || s.back.cursor?.kind === "time"))
          recent.push([s, row]);
      }
      await Promise.allSettled(recent.sort((a, b) => b[1].at - a[1].at).slice(0, 8).map(async ([s, row]) => {
        const cursor = s.back.cursor!, k = s.talk;
        let at = row.at;
        if (cursor.kind === "time") {
          at = query(row.file, "SELECT time_updated FROM session_v2 WHERE id=?", row.id)[0]?.time_updated;
          if (!at || at <= row.at) return;
        } else {
          const stat = await fs.promises.lstat(row.file);
          if (!stat.isFile() || stat.size === cursor.pos && stat.mtimeMs === row.at) return;
        }
        const batch = await readHistory(row.who, row.file, row.id, cursor);
        // 整家同步、本地发话和退出都可能在读盘期间发生。
        if (this.closing || cursor !== s.back.cursor || this.watching.get(s) !== row || k.gone || this.store.project(k.project)?.quiet ||
            k.native !== row.id || !this.store.talks.has(k.id) || this.settings.sync?.[row.who] === "manual") return;
        s.back.cursor = batch.cursor;
        this.account(s, batch);
        if (batch.lines.length) importBatch(this.store, s, batch, batch.modified ?? at, this.o.accounts.members());
        this.track(s, { ...row, at }, batch);
        this.store.saveTalk(s);
      }));
    } finally { this.following = false; }
  }
  private lively(s: Saved): Live { let l = this.live.get(s.talk.id); if (!l) this.live.set(s.talk.id, (l = { jobs: new Map(), stop: new Map(), files: new Set(), unheard: [] })); return l; }
  send(c: Calls["talk.send"][0]): { talk: string } {
    const text = String(c.text ?? "").trim(), files = (c.files ?? []).filter((f) => typeof f === "string" && path.isAbsolute(f));
    if (!text && !files.length) bad(t("尚未输入内容"));
    for (const f of files) if (!fs.existsSync(f)) bad(t("未找到文件：{file}", { file: f }));
    const p = this.project(c.project), m = this.member(c.boss) ?? bad(t("未找到该 agent"));
    if (!fs.existsSync(p.path)) { this.folders(); bad(t("项目文件夹不存在：{dir}", { dir: p.path })); }
    if (m.tool) bad(t("{name} 是出图工具，不能直接接活", { name: m.name }));
    if (c.mode !== "solo" && c.mode !== "split") bad(t("请选择单独或分工"));
    if (c.mode === "split") this.lead(c.boss);
    if (m.state === "login" || m.state === "missing") bad(m.why ?? t("{name} 尚未登录", { name: m.name }));
    const model = this.modelOf(m, c.model), effort = this.leadEffort(m, c.model, model, c.effort, c.to !== "same"), perm: Mode = ["ask", "edits", "plan", "bypass"].includes(c.perm) ? c.perm : "ask", mode = c.mode === "solo" ? "solo" : "split", now = Date.now();
    const fast = this.leadFast(m, c.model, model, c.fast);
    const choice = { model, effort, fast, perm };
    let s: Saved;
    if (c.to === "same") {
      s = this.saved(c.talk);
      if (s.talk.away) bad(t("这段对话正在别处回复，请等那边说完再发"));
      if (s.talk.project !== p.id) bad(t("未找到该对话"));
      // 一段对话的总控定了就不换：换人等于在里面又开了一段，层层套着看不清。要换就新开一段（追问能带着结论过去）
      if (m.id !== s.talk.boss) bad(t("主对话不能更换总控，请新建主对话"));
      if (s.talk.mode !== mode) bad(t("这段对话的分工模式已固定，请新建对话"));
      this.led(s.talk); s.talk.seen = now; delete s.talk.gone;
    } else {
      const title = clip(firstLine(text) || path.basename(files[0] ?? ""), 40);
      s = { talk: { id: newId("t"), project: p.id, title, auto: true, seen: now, mode, boss: m.id, ...choice, state: "work", at: now, touched: now, ses: [], jobs: [], marks: [], rounds: [], used: 0, cap: this.cap(m, model), tokens: {} }, back: { ses: {}, queue: [], inbox: [], round: 0 } };
    }
    if (c.lanes !== undefined && mode === "split") this.own(s.talk, c.lanes as unknown as Lane[]);
    this.store.saveTalk(s, true);
    const l = this.lively(s), item: ItemOf<"me"> & { id: string; at: number } = { id: newId("i"), at: now, t: "me", text, ...(files.length ? { files } : {}) };
    this.mark(s, { at: now, kind: "say", who: "me", text });
    this.resumed(s);
    (s.back.deliveries ??= {})[item.id] = choice;
    s.back.queue.push(item.id); this.begin(s, now);
    // 它问过你、你直接打字回了：那个问题就不用再答
    if (s.back.open) { this.close(s.back.open); delete s.back.open; }
    if (l.run || l.starting) {
      // 不马上送：它下一步动手时才送过去（那时它本来就要停下来看结果），送过去之前用户能撤回、能改
      item.wait = true;
      if (this.hears(s) && l.active && s.back.queue.every(id => sameDelivery(l.active!, s.back.deliveries?.[id] ?? s.talk))) item.soon = true;
      // 这条消息已经展示给用户，连同队列状态先落盘，崩溃后才能恢复发送。
      this.store.saveTalk(s, true, true);
      this.store.item(s.talk.id, item, true);
      this.refresh(s);
    } else {
      this.store.saveTalk(s, true, true);
      this.store.item(s.talk.id, item, true);
      this.settle(s);
    }
    return { talk: s.talk.id };
  }
  /** 总控这一家能不能在一轮做到一半时收话（Claude 走 stdin，GPT 走 turn/steer；别家只能等这一轮说完）。 */
  private hears(s: Saved) {
    const m = this.member(s.talk.boss), h = m?.agent ? this.member(m.agent.of)?.harness : m?.harness;
    return h === "claude" || h === "codex";
  }
  /** 它动了一步：排着的话这时送进去，等这一步的结果出来它就读到。一直不动手、只是说话的，等它说完当下一句发。 */
  private flush(s: Saved) {
    for (const id of [...s.back.queue]) {
      if (!this.me(s, id)?.soon) break;
      this.inject(s, id);
      if (s.back.queue[0] === id) break;
    }
  }
  /** 插进正在说的这一轮。插不进去就留着，这一轮说完马上送。 */
  private inject(s: Saved, id: string) {
    const l = this.lively(s), it = this.me(s, id);
    // 点了停下之后那家还能活一秒多，这时送进去等于丢了
    if (!l.run || l.halt || this.closing || !it?.wait || !s.back.queue.includes(id)) return;
    l.unheard.push(id);
    if (!l.run.say(this.words([it]))) { l.unheard = l.unheard.filter((x) => x !== id); return; }
    s.back.queue = s.back.queue.filter((x) => x !== id); (s.back.sent ??= []).push(id);
    const { wait: _, soon: __, ...rest } = it; this.store.item(s.talk.id, { ...rest, at: Date.now(), mid: true }); this.store.saveTalk(s, true);
  }
  private me(s: Saved, id: string) { const it = this.store.thread(s.talk.id).findLast((x) => x.id === id); return it?.t === "me" ? it : undefined; }
  /** 问到的这些路径里，哪些真是这个项目的对话里发过的附件：只有它们能在项目外被显示出来。 */
  attached(project: string, paths: unknown): string[] {
    const want = new Set((Array.isArray(paths) ? paths : []).slice(0, 100).filter((x): x is string => typeof x === "string" && path.isAbsolute(x) && kindOf(x) === "image")), root = this.store.project(project)?.path;
    if (root) for (const x of want) if (x.startsWith(`${root}/`)) want.delete(x);
    const out: string[] = [];
    for (const s of this.store.talks.values()) {
      if (!want.size) break;
      if (s.talk.project !== project) continue;
      for (const i of this.store.thread(s.talk.id)) if (i.t === "me") for (const f of i.files ?? []) if (want.delete(f)) out.push(f);
    }
    return out;
  }
  private words = (l: ItemOf<"me">[]) => l.map((x) => `${x.text}${x.files?.length ? `\n\nAttached files:\n${x.files.map((f) => `- ${f}`).join("\n")}` : ""}`).join("\n\n");
  unsay(talk: string, item: string): Calls["talk.unsay"][1] {
    const s = this.saved(talk), it = this.me(s, item);
    if (!it?.wait || !s.back.queue.includes(item)) return bad(t("消息已发送，无法撤回"));
    delete s.back.deliveries?.[item];
    s.back.queue = s.back.queue.filter((x) => x !== item); this.store.unitem(talk, item); this.store.saveTalk(s);
    return { text: it.text, ...(it.files?.length ? { files: it.files } : {}) };
  }
  stop(id: string) { this.halt(this.saved(id), "you"); }
  private halt(s: Saved, why: Why, note = true) {
    const l = this.lively(s), was = l.run || l.starting || l.voice || s.talk.jobs.some((j) => !j.ext && !isDone(j)) || s.back.open || this.asks.some((x) => x.talk === s.talk.id);
    if (!was) return;
    l.halt = why; l.run?.stop(); l.voice?.abort();
    for (const a of this.asks.filter((x) => x.talk === s.talk.id)) this.close(a.id);
    delete s.back.open;
    for (const j of s.talk.jobs) if (!j.ext && !isDone(j)) this.stopOne(s, j, why);
    if (note) this.cutItem(s, why, ""); else this.over(s);
    this.settle(s);
  }
  private stopOne(s: Saved, j: Job, why: Why) {
    const l = this.lively(s); l.stop.set(j.id, why);
    const r = l.jobs.get(j.id); if (r) r.stop(); else if (!this.plans.get(j.id)?.started) this.finish(s, j, { ok: false, stopped: true, why });
  }
  /** 只停这一件，别的照做。 */
  stopJob(talk: string, id: string) {
    const s = this.saved(talk), j = s.talk.jobs.find((x) => x.id === id && !x.ext) ?? bad(t("未找到该任务"));
    if (!isDone(j)) this.stopOne(s, j, "you");
  }
  private cutItem(s: Saved, why: Why, text: string) { this.store.item(s.talk.id, { id: newId("i"), at: Date.now(), t: "cut", why, text }); this.mark(s, { at: Date.now(), kind: "cut", who: s.talk.boss, text, why }); this.over(s); }
  private begin(s: Saved, at = Date.now()) {
    if (s.back.round) return;
    // 中断、退出也不能让下次同步把本轮的本地消息读回来。
    this.checkpoints.delete(s);
    if (s.back.cursor?.usage) s.back.beforeTurn = s.back.cursor.usage;
    delete s.back.cursor;
    s.back.here = true;
    s.back.round = at; s.talk.rounds.push({ from: at }); if (s.talk.rounds.length > 200) s.talk.rounds.shift();
  }
  private over(s: Saved) { s.back.round = 0; delete s.back.falls; for (const r of s.talk.rounds) r.to ??= Date.now(); }
  /** 断了之后又接着做了：那条断点标成「已经接上」。 */
  private resumed(s: Saved) { const l = this.lively(s); delete l.halt; for (const it of this.store.thread(s.talk.id)) if (it.t === "cut" && !it.done) this.store.item(s.talk.id, { ...it, done: true }); }
  /** 手动停止后没有 held 记录时，按 job/ses 重建计划。原会话的 native id 和 Ses 参数仍从持久化状态读取。 */
  private originalPlan(s: Saved, job: Job): Plan | undefined {
    const saved = s.back.held?.[job.id];
    if (saved) {
      const { tried, ...rest } = saved;
      return { ...rest, s, job, tried: new Set(tried), fixed: true };
    }
    const ses = s.talk.ses.find(x => x.id === job.ses);
    if (!ses || ses.ext) return;
    const lane = this.lanesOf(s.talk).find(x => x.id === job.lane), slot: Slot = { who: job.who, model: ses.model };
    return {
      s, job, slot, spare: lane ? [...lane.team, ...lane.spare].filter(v => v.who !== slot.who || v.model !== slot.model) : [],
      look: !job.files.length && (job.lane === "review" || job.lane === "search"), writes: [], perm: s.talk.perm,
      tried: new Set([this.slotKey(slot)]), fixed: true,
    };
  }
  resume(id: string) {
    const s = this.saved(id), l = this.lively(s), b = s.back; if (s.talk.away || l.run || l.starting) return;
    // Codex 子任务的失败或用户停止都必须由这个显式入口恢复。沿用原 job/ses，
    // 不重新按分工表挑人，也不把它改成 Claude。
    const blocked = s.talk.jobs.filter(j => !!j.blocked && !isDone(j));
    const stopped = s.talk.jobs.filter(j => !j.ext && isDone(j) && !!j.cut && !!j.ses);
    if (blocked.length) {
      this.resumed(s); this.begin(s);
      for (const job of blocked) {
        const plan = this.plans.get(job.id) ?? this.originalPlan(s, job);
        if (!plan) continue;
        delete job.blocked; delete job.hold;
        job.state = "work"; plan.fixed = true; plan.resume = "continue"; plan.started = true;
        this.plans.set(job.id, plan);
        this.keep(plan); this.launchPlan(plan);
      }
      this.refresh(s); return;
    }
    if (stopped.length) {
      // 先让总控在原会话里看到停止记录，再重开原 job。这样旧会话得到明确的
      // 「从已完成处继续」提示，停止的任务也不会被误当成新一轮派单。
      this.resumed(s); this.begin(s); void this.turn(s, true);
      queueMicrotask(() => {
        for (const job of stopped) {
          const plan = this.plans.get(job.id) ?? this.originalPlan(s, job);
          if (!plan) continue;
          delete job.cut; delete job.to; delete job.result; delete job.hold;
          b.inbox = b.inbox.filter(x => x !== job.id);
          if (b.quiet) b.quiet = b.quiet.filter(x => x !== job.id);
          job.state = "work"; plan.fixed = true; plan.resume = "continue"; plan.started = true;
          this.plans.set(job.id, plan); this.keep(plan); this.launchPlan(plan);
        }
        this.refresh(s);
      });
      return;
    }
    // 没断过、也没有攒着的东西：没什么可接的，不白叫它一次
    if (!l.halt && !b.queue.length && !b.inbox.length && !b.reply && !this.store.thread(id).some((x) => x.t === "cut" && !x.done)) return;
    this.resumed(s); this.begin(s);
    void this.turn(s, true);
  }
  setTalk(c: Calls["talk.set"][0]) {
    const s = this.saved(c.id);
    if (str(c.title?.trim())) { s.talk.title = clip(c.title!.trim(), 60); delete s.talk.auto; }
    if (c.seen === true) s.talk.seen = Date.now();
    if (c.gone === null) delete s.talk.gone; else if (c.gone === "archived" || c.gone === "deleted") { s.talk.gone = c.gone; if (c.gone === "deleted") { this.halt(s, "you", false); s.talk.touched = Date.now(); } }
    this.store.saveTalk(s);
  }
  private mark(s: Saved, m: Mark) { s.talk.marks.push({ ...m, text: clip(firstLine(m.text), 80) }); if (s.talk.marks.length > 300) s.talk.marks.shift(); }

  // ---------- 推进 ----------

  private refresh(s: Saved) {
    const l = this.lively(s), k = s.talk, busy = !!l.voice || k.jobs.some((j) => !j.ext && !isDone(j));
    for (const j of k.jobs) if (!j.ext && !isDone(j)) j.state = this.asks.some((a) => a.job === j.id) ? "wait" : "work";
    k.state = this.asks.some((a) => a.talk === k.id) ? "wait" : l.run || l.starting || busy ? "work" : "done";
    k.touched = Date.now(); this.store.saveTalk(s);
  }
  private settle(s: Saved) {
    if (this.closing) return;
    const l = this.lively(s), b = s.back, busy = !!l.voice || s.talk.jobs.some((j) => !j.ext && !isDone(j));
    if (!l.run && !l.starting && !l.halt && this.store.talks.has(s.talk.id)) {
      // 停着等额度的不算：可能要等几个小时，别的活做完了先交回去
      const going = !!l.voice || s.talk.jobs.some((j) => !j.ext && !isDone(j) && !j.hold);
      if (b.queue.length || b.reply || (b.inbox.length && !going && !b.open)) return void this.turn(s);
      if (!busy && !b.open && b.round) {
        const jobs = s.talk.jobs.filter((j) => j.from >= b.round), files = new Set([...l.files, ...jobs.flatMap((j) => j.files)]);
        this.store.item(s.talk.id, { id: newId("i"), at: Date.now(), t: "end", ms: Date.now() - b.round, jobs: jobs.length, files: files.size });
        this.over(s); l.files.clear();
        this.checkpoint(s);
        void this.o.accounts.fresh?.([...new Set([s.talk.boss, ...jobs.map((j) => j.who)])]);
        if (this.settings.sync?.claude !== "manual") { this.handoff(s); this.mirror(s); }
      }
    }
    this.refresh(s);
  }

  /** 总控说一轮。出了意料之外的错也要收住，不然这段对话一直显示在做，停也停不掉。 */
  private async turn(s: Saved, again = false): Promise<void> {
    const back: { undo?: () => void } = {};
    try { await this.speak(s, again, back); } catch (e) {
      const l = this.lively(s); l.run?.stop(); l.run = undefined; l.starting = false; delete s.back.turning; back.undo?.();
      this.o.log(`turn failed: ${(e as Error).stack ?? e}`); this.cut(s, "error", (e as Error).message);
    }
  }
  private async speak(s: Saved, again: boolean, back: { undo?: () => void }): Promise<void> {
    const l = this.lively(s), b = s.back, k = s.talk, p = this.store.project(k.project);
    if (l.run || l.starting || !p || this.closing) return;
    // 只合并连续且设置完全相同的消息。启动和重试期间也固定这份选择。
    const next = (id: string) => b.deliveries?.[id] ?? k;
    const active = l.active = delivery(b.queue.length ? next(b.queue[0]!) : k);
    Object.assign(k, active);
    l.starting = true; s.back.turning = true; this.refresh(s);
    if (this.o.accounts.members().some((m) => m.state === "checking")) await Promise.race([this.o.accounts.check().catch(() => undefined), new Promise((r) => setTimeout(r, 6000))]);
    // 等的这几秒里可能已经点了停下、删了这段、关了应用
    if (this.closing || l.halt || !this.store.talks.has(k.id)) { l.starting = false; if (this.store.talks.has(k.id)) this.refresh(s); return; }
    const solo = k.mode === "solo", m = this.member(k.boss);
    if (!m) { l.starting = false; this.cut(s, "error", t("{name} 已被移除，请更换总控后继续", { name: k.boss })); return; }
    if (codexOnly(active.effort) || active.fast) {
      try {
        this.leadEffort(m, active.model, active.model, active.effort);
        this.leadFast(m, active.model, active.model, active.fast);
      }
      catch (e) { l.starting = false; this.cut(s, "error", (e as Error).message); return; }
    }
    const split = b.queue.findIndex(id => !sameDelivery(active, next(id)));
    const sent = b.queue.splice(0, split < 0 ? b.queue.length : split), got = b.inbox.splice(0), hush = (b.quiet ?? []).splice(0), reply = b.reply;
    const undo = (back.undo = () => { b.queue.unshift(...sent); b.inbox.unshift(...got); (b.quiet ??= []).unshift(...hush); if (reply) b.reply = reply; delete b.sent; });
    delete b.reply; b.sent = [...sent];
    for (const id of sent) { const it = this.me(s, id); if (it?.wait) { const { wait: _, soon: __, ...rest } = it; this.store.item(k.id, { ...rest, at: Date.now() }); } }
    const said = sent.map((id) => this.me(s, id)).filter((x) => !!x), members = this.o.accounts.members();
    k.cap = this.cap(m, k.model);
    // 这一轮总控用的模型和强度：和上一条不一样才记一条，总览里靠它写「当时用的是哪个」
    const was = k.leads?.at(-1);
    if (!was || was.who !== k.boss || was.model !== active.model || was.effort !== active.effort || !!was.fast !== !!active.fast) {
      (k.leads ??= []).push({ at: was ? Date.now() : k.at, who: k.boss, model: active.model, effort: active.effort, fast: active.fast }); if (k.leads.length > 60) k.leads.splice(1, 1);
      // 对话里也留一行：翻记录的时候看得到是从哪儿换的
      if (was) this.note(k.id, { k: "lead", from: was.who, to: k.boss, model: active.model, effort: active.effort, fast: active.fast });
    }
    const lanesForTurn = solo ? [] : this.lanesOf(k), jobsBefore = k.jobs.length, previousSteps = l.ownSteps ?? 0;
    const nudge = !solo && previousSteps >= 12 && lanesForTurn.some((lane) => [...lane.team, ...lane.spare].some((slot) => this.usable(slot.who, slot.model))) ? dispatchNudge(previousSteps) : "";
    let end: RunEnd = { ok: false, why: "error" }, scribe!: Scribe;
    for (let retry = 0; ; retry++) {
      const fresh = !b.boss?.id || b.boss.who !== k.boss, first = !this.store.thread(k.id).some((x) => x.t === "say");
      if (fresh) {
        b.boss = { who: k.boss, model: k.model }; k.used = 0;
        if (k.native) {
          this.desktop?.remove(k.native);
          (b.previous ??= []).push(k.native);
          delete k.native; this.store.saveTalk(s);
        }
      }
      const nat = b.boss!, lanes = solo ? "" : lanesText(lanesForTurn, members, this.usable, (id, model) => (model ? this.o.accounts.modelLeft?.(id, model) : undefined) ?? this.o.accounts.left(id)), memo = p.memo.filter((x) => !x.off);
      const lean = this.settings.lean, skills = skillList(this.skills.selected());
      const prior = nat.told, beforeSolo = nat.solo, info = projectText(p);
      const memory = memoUpdate(memo, fresh ? undefined : prior?.memo);
      const parts: string[] = [];
      if (fresh) {
        parts.push(info, lanes, memory.text, skills.text, this.digest(s, sent, [...got, ...hush]));
        if (first && (memo.length || k.from)) this.note(k.id, { k: "bring", notes: memo.filter((x) => !x.file).length, files: memo.filter((x) => x.file).length, ...(k.from ? { talk: this.store.talks.get(k.from.id)?.talk.title ?? "" } : {}) }, said[0]?.at);
      } else {
        if (nat.solo !== solo) parts.push(solo ? "From now on do all the work yourself. Do not dispatch." : `From now on you lead a team.\n\n${LEAD}`);
        if (prior?.project && prior.project !== info) parts.push(info);
        if (!solo) parts.push(laneUpdate(prior?.lanes,lanes));
        parts.push(skillUpdate(prior,skills),memory.text);
      }
      nat.solo = solo; nat.told = { lanes, skills: skills.text, revision: skills.revision, memo: memory.keys, project:info };
      const done = [...got, ...hush].map((id) => k.jobs.find((j) => j.id === id)).filter((j): j is Job => !!j);
      if (done.length) parts.push(resultsText(done.map((job) => ({ n: this.num(s, job), job, name: this.nameOf(job.who), ...(job.cut ? { error: job.result ?? job.cut } : {}) }))));
      if (again) parts.push("You were interrupted, and the user wants you to go on. Look at what is already done, then continue from there. Jobs that were stopped may be sent again.");
      if (reply) parts.push(reply);
      const idle = k.jobs.filter((j) => j.hold && !isDone(j));
      if (idle.length) parts.push(`Paused because the agent ran out of quota; they go on by themselves or the user hands them over. Do not redo them: ${idle.map((j) => `${this.num(s, j)} "${j.title}" (${this.nameOf(j.who)})`).join(", ")}`);
      if (nudge) parts.push(nudge);
      if (said.length) parts.push(this.words(said));
      // 标题还是第一句话截出来的：第一轮让它顺手起一个短的
      const naming = first && !!k.auto && !again;
      if (naming) parts.push(TITLE);
      scribe = new Scribe(this.store, k.id);
      const tools = [...(solo ? [] : [DISPATCH, STOP, REPORT]), ASK, ...(this.o.accounts.speaker?.() ? [SPEAK] : []), ...(p.keep ? [REMEMBER] : [])];
      end = await this.run(s, { m, lean, skillFiles: skills.refs.map(x => x.file), ...active, system: `${solo ? SOLO : LEAD}${m.agent ? `\n\n${m.agent.job}` : ""}`, prompt: parts.filter(Boolean).join("\n\n"), nat, tools, scribe, cwd: p.path, used: (n) => { k.used = n; }, hold: (r) => { l.run = r; l.starting = false; if (l.halt) r.stop(); },
        ...(naming ? { title: (v: string) => { const name = clip(v.replace(/^[\s"'「『《#*]+|[\s"'」』》*。.]+$/g, ""), 40); if (name && k.auto) { k.title = name; this.store.saveTalk(s); } } } : {}) });
      // 没有送达就不能把增量记成已读，下次重试还要带上。
      if (!end.ok && !scribe.any) { nat.told = prior; nat.solo = beforeSolo; }
      l.run = undefined; l.starting = true;
      for (const f of scribe.files) l.files.add(f);
      // 插进去的话它没来得及读就结束了：放回去，下一轮开头再说
      b.queue.unshift(...l.unheard.splice(0));
      // 那家的会话找不到了（清理过、坏了）：它一个字没回，就带着结论新开一次
      if (!end.ok && !end.stopped && !end.rejected && end.why === "error" && !scribe.any && !fresh && !retry && !l.halt) { delete nat.id; continue; }
      break;
    }
    l.ownSteps = solo || k.jobs.length !== jobsBefore ? 0 : scribe.count;
    l.starting = false; delete l.active; delete b.sent; delete b.turning;
    if (b.deliveries && (end.ok || scribe.any)) {
      const waiting = new Set(b.queue);
      for (const id of Object.keys(b.deliveries)) if (!waiting.has(id)) delete b.deliveries[id];
      if (!waiting.size) delete b.deliveries;
    }
    if (scribe.last) k.end = clip(firstLine(scribe.last), 300);
    if (!end.ok) {
      if (!scribe.any) undo();
      if (!end.stopped && !l.halt) { if (end.why === "quota") this.o.accounts.spent(k.boss); if (end.why === "login") this.o.accounts.expired?.(k.boss); if (end.why === "plan") this.o.accounts.barred?.(k.boss, t("当前套餐不支持此项")); return this.cut(s, end.why ?? "error", end.error ?? ""); }
    }
    this.settle(s);
  }
  private cut(s: Saved, why: Why, text: string) { this.lively(s).halt = why; this.cutItem(s, why, text); this.settle(s); }
  private note(thread: string, note: ItemOf<"note">["note"], at = Date.now()) { this.store.item(thread, { id: newId("i"), at, t: "note", note }); }
  private num = (s: Saved, j: Job) => `j${s.talk.jobs.indexOf(j) + 1}`;

  /** 起一轮，把事件接到线上。总控和子 agent 都走这里。 */
  private async run(s: Saved, o: { m: Member; lean: boolean; skillFiles?: string[]; model: string; effort: Effort; fast?: boolean; perm: Mode; system: string; prompt: string; nat: Native; tools: RunOpts["tools"]; scribe: Scribe; cwd: string; plan?: Plan; used(n: number): void; hold(r: Run): void; /** 第一行要是标题，摘出来交给它，不进正文。 */ title?(v: string): void }): Promise<RunEnd & { quotaStopped?: boolean; quotaChoice?: QuotaChoice }> {
    const { scribe, plan, nat } = o, job = plan?.job, mine = new Set<string>(); let seen = none();
    const lifetime = new AbortController();
    const of = o.m.agent ? this.member(o.m.agent.of) : o.m;
    // 卡住了要发现得了：那家的进程还在、却几分钟没有一点动静（模型没回、网半断）。跑着命令、等人点头的不算
    const limit = this.o.stall, busy = new Set<string>(); let at = Date.now(), stuck = false, stopping = false, quotaStopped = false, quotaId: string | undefined, quotaChoice: QuotaChoice | undefined, watch: NodeJS.Timeout | undefined, dryWatch: NodeJS.Timeout | undefined;
    const beat = () => { at = Date.now(); };
    const closeQuota = () => { if (quotaId && this.waits.has(quotaId)) this.close(quotaId); };
    // 等第一行：是「Title: …」就摘走，不是就原样放出去。没等到换行就来了别的动静，也先放出去
    let head: string | undefined = o.title ? "" : undefined;
    const settle = (done = false) => {
      if (head === undefined) return;
      const i = head.indexOf("\n");
      if (i < 0 && !done && head.length < 160) return;
      const line = i < 0 ? head : head.slice(0, i), m = /^\s*(?:#+\s*)?\**(?:Title|标题)\**\s*[:：]\s*(.+?)\s*$/i.exec(line), rest = m ? head.slice(i < 0 ? head.length : i + 1).replace(/^\s*\n/, "") : head;
      head = undefined;
      if (m) o.title!(m[1]!);
      if (rest) scribe.text(rest);
    };
    const say = (d: string) => { if (head === undefined) return scribe.text(d); head += d; settle(); };
    try {
      const engineEffort = this.engineEffort(o.m, o.model, o.effort);
      const launch = await this.o.accounts.launch(o.m.id, modelArg(of ?? o.m, o.model, engineEffort));
      const files = o.skillFiles ?? [];
      if (plan && ((!plan.fixed && !this.allowed(plan)) || this.lively(s).stop.has(plan.job.id) || this.closing)) {
        launch.close();
        return { ok: false, why: "error", error: t("分工表中没有其他可用成员") };
      }
      // 订阅账号沿用自己的 MCP 配置，API 账号由引擎隔离。
      const userMcp = userMcpFor(of);
      const r = this.o.start({
        userMcp,
        skillRoots: files.map(f => path.dirname(f)), launch, name: o.m.name, cwd: o.cwd, prompt: o.prompt, system: o.system, ...(engineEffort ? { effort: engineEffort } : {}),
        ...(of?.kind === "sub" && ["claude", "codex"].includes(of.harness) ? { fast: o.fast === true } : {}),
        mode: o.perm, lean: o.lean, tools: [...o.tools, ...(files.length ? [READ_SKILL] : [])], ...(nat.id ? { session: nat.id } : {}),
        on: {
          notice: text => this.o.push({ t: "oops", text }),
          session: (id) => {
            nat.id = id;
            if (!job && nat === s.back.boss && this.subscription(o.m)) {
              if (s.talk.native !== id) s.back.beforeTurn = { pos: 0 };
              s.talk.native = id; this.store.saveTalk(s);
            } else this.store.saveTalk(s, true);
          },
          text: (d) => { beat(); say(d); }, think: beat, pause: () => { if (head) settle(true); scribe.pause(); },
          step: (id, verb, what, file) => {
            // 它先动手、后说话的时候，标题那一行还没来：缓冲里有字才结
            beat(); busy.add(id); if (head) settle(true);
            scribe.step(id, verb, what, file);
            if (!job) this.flush(s);
            if (job) job.steps++;
            // 「只出方案」时它自己写的方案文件不算动了文件
            if (verb === "edit" && file && o.perm !== "plan") { const f = job?.dir ? path.resolve(o.cwd, file) : showPath(file, o.cwd); scribe.files.add(f); if (job && !job.files.includes(f)) job.files.push(f); }
            if (job) this.refresh(s);
          },
          stepEnd: (id, ok, out) => { beat(); busy.delete(id); scribe.stepEnd(id, ok, out); },
          tokens: (x) => {
            // 同一轮上报的是累计值。乱序的小计不能倒扣，分类校准即使总数不变也要记。
            if (Object.values(x).some(n => !Number.isSafeInteger(n) || n < 0) || total(x) < total(seen)) return;
            const d = { in:x.in - seen.in, read:x.read - seen.read, write:x.write - seen.write, out:x.out - seen.out };
            seen = { ...x };
            if (job) job.tokens = plus(job.tokens,d);
            this.store.spend(s,o.m.id,d);
          },
          compact: before => {
            beat(); if (head) settle(true);
            scribe.boundary();
            this.note(scribe.thread, { k: "compact", before });
          },
          context: (n) => { if (n > 0) { o.used(n); this.store.saveTalk(s); } }, heard: () => { if (!job) this.lively(s).unheard.shift(); },
          ask: (q) => { beat(); return this.ask(s, o.m.id, o.perm, q, mine, job, o.skillFiles).finally(beat); },
          call: async (name, args) => {
            beat();
            if (name === READ_SKILL.name) {
              const skill = str(args.name);
              if (!skill) {
                const q = String(args.query ?? "").toLowerCase(), offset = Math.max(0, Number(args.offset) || 0);
                const entries = this.skills.selected().filter(x => files.includes(x.file) && (x.name + " " + x.desc).toLowerCase().includes(q));
                return entries.slice(offset, offset + 16).map(x => x.name + " — " + x.desc.slice(0, 140)).join("\n") + (entries.length > offset + 16 ? "\nNext offset " + (offset + 16) : "") || "No matches.";
              }
              const id = newId("skill");
              scribe.step(id, "read", "SKILL.md · " + firstLine(skill));
              try {
                const { text: body, file, next } = this.skills.readSelected(skill, files, Number(args.offset ?? 0));
                scribe.stepEnd(id, true, "");
                return [file, body, ...(next ? ["Continued. Call read_skill with the same name and offset " + next + "."] : [])].join("\n");
              } catch (err) { scribe.stepEnd(id, false, ""); throw err; }
            }
            if (job) return bad("No such worker tool.");
            return this.tool(s, name, args, nat, files);
          },
        },
      });
      const stop = () => {
        if (stopping) return;
        stopping = true; lifetime.abort(); closeQuota(); r.stop();
      };
      o.hold({ ...r, stop });
      const waiting = () => [...mine].some((id) => this.waits.has(id));
      watch = setInterval(() => {
        if (stopping || Date.now() - at < limit || busy.size || waiting()) return;
        stuck = true; this.o.log(`stalled: ${o.m.id}`); stop();
      }, Math.min(30000, limit / 2));
      const stopForQuota = (choice?: QuotaChoice) => {
        quotaStopped = true; quotaChoice = choice;
        if (job) this.o.accounts.spent(job.who);
        this.o.log(`out of quota: ${o.m.id}`); stop();
      };
      // 额度条见底时先问；有些命令行会闷着重试，安静太久就停下来等恢复
      let looked = 0;
      const checkQuota = () => {
        if (stopping || this.closing) return;
        const dry = this.dry(o.m.id), quiet = Date.now() - at;
        if (dry && plan && !plan.asked && !quotaId) quotaId = this.askQuota(plan, o.m, true, stopForQuota);
        if (busy.size || waiting()) return;
        if (dry && quiet >= limit / 8) stopForQuota();
        else if (!dry && quiet >= limit / 4 && looked !== at) { looked = at; void this.o.accounts.fresh?.([o.m.id]).catch(() => undefined); }
      };
      checkQuota();
      dryWatch = setInterval(checkQuota, Math.min(1000, limit / 8));
      const end = await r.done;
      settle(true);
      if (end.rejected) return end;
      if (quotaStopped && (quotaChoice || !end.ok)) return { ok: false, why: "quota", error: t("{name} 额度已用尽", { name: o.m.name }), quotaStopped, quotaChoice };
      return stuck ? { ok: false, why: "error", error: t("{n} 分钟无响应，已自动停止", { n: Math.max(1, Math.round(limit / MIN)) }) } : end;
    } catch (e) { return { ok: false, why: "error", error: (e as Error).message }; } finally {
      lifetime.abort(); clearInterval(watch); clearInterval(dryWatch); closeQuota();
      // 人都走了，它留下的确认框答了也没用
      for (const id of mine) if (this.waits.has(id)) this.close(id);
      scribe.end(); this.store.saveTalk(s); this.spent();
    }
  }
  private spendTimer?: NodeJS.Timeout;
  private spent() { this.spendTimer ??= setTimeout(() => { this.spendTimer = undefined; this.o.push({ t: "set", days: this.store.base.days }); for (const p of this.store.base.projects) this.o.push({ t: "project", project: p }); }, 300); }

  /**
   * 换新会话时带过去的东西：从记录里直接摘，不花 token 请谁总结。
   * 用户说过的、总控每回合最后的结论、派过的活和结果，从新往旧装到八千字为止。
   */
  private digest(s: Saved, skip: string[], told: string[]): string {
    const of = (id: string, room: number, skip: string[]): string[] => {
      const out: string[] = [], items = this.store.thread(id), k = this.store.talks.get(id)?.talk; let n = 0, said = false;
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i]!; let line = "";
        if (it.t === "me") { if (!skip.includes(it.id)) line = `User: ${clip(it.text, 500)}`; said = false; }
        else if (it.t === "say" && !said) { line = `You: ${clip(it.text, out.length ? 700 : 2500)}`; said = true; }
        else if (it.t === "picked") line = `You asked "${clip(it.ask, 120)}", the user chose: ${clip(it.text, 200)}`;
        else if (it.t === "team") { line = it.jobs.map((x) => k?.jobs.find((j) => j.id === x)).filter((j) => !!j).map((j) => `Job ${k!.jobs.indexOf(j) + 1} ${j.title}: ${!isDone(j) ? "still running, the result comes later" : told.includes(j.id) ? "result below" : clip(j.result ?? j.cut ?? "", 160)}`).join("\n"); said = false; }
        if (!line) continue;
        if (n + line.length > room) break;
        n += line.length; out.unshift(line);
      }
      return out;
    };
    const up = s.talk.from ? of(s.talk.from.id, 4000, []) : [], own = of(s.talk.id, 8000 - up.join("").length, skip);
    return [up.length ? `<earlier note="the conversation this one branches from">\n${up.join("\n\n")}\n</earlier>` : "", own.length ? `<earlier note="this conversation so far, shortened">\n${own.join("\n\n")}\n</earlier>` : ""].filter(Boolean).join("\n\n");
  }

  // ---------- 总控的工具 ----------

  private async tool(s: Saved, name: string, a: Record<string, unknown>, nat: Native, listed?: string[]): Promise<string> {
    const p = this.project(s.talk.project);
    if (this.lively(s).halt || this.closing) return bad("The user stopped this conversation. End your turn.");
    if (name === "remember") {
      if (!p.keep) return bad("The user turned this off.");
      const text = str(a.text) ?? bad("text is empty"), { id } = this.addMemo({ project: p.id, text: clip(firstLine(text), 300) }, s.talk.boss), m = p.memo.find((x) => x.id === id)!;
      nat.told?.memo.push(`${m.id}@${m.at}`);
      this.store.item(s.talk.id, { id: newId("i"), at: Date.now(), t: "memo", text: m.text, kept: m.id });
      return "Saved.";
    }
    if (name === "report") {
      const j = s.talk.jobs[Number(String(a.job ?? "").replace(/\D/g, "")) - 1] ?? bad("No such job."), l = this.store.thread(j.ses).filter((x) => x.at >= j.from && (!j.to || x.at <= j.to) && x.t === "say" && !x.by) as ItemOf<"say">[];
      return clip(l.at(-1)?.text ?? j.result ?? "(no report)", 12000);
    }
    if (name === "stop_job") {
      const j = s.talk.jobs[Number(String(a.job ?? "").replace(/\D/g, "")) - 1]; if (!j || j.ext) return bad("No such job.");
      if (isDone(j)) return "That job had already ended.";
      this.stopOne(s, j, "lead");
      // 等它真停下再回话：它占着的文件这时才放得出来，总控可以接着派
      for (let i = 0; i < 50 && !isDone(j); i++) await new Promise((r) => setTimeout(r, 100));
      return `Stopped.${j.files.length ? ` It had already changed: ${j.files.slice(0, 20).join(", ")}.` : " It had not changed any files."}`;
    }
    if (name === "ask_user") {
      if (s.back.open) return bad("A question is already waiting. End your turn.");
      const q = str(a.question) ?? bad("question is empty"), options = (Array.isArray(a.options) ? a.options : []).filter((x) => str(x?.title)).slice(0, 4).map((x) => ({ title: clip(String(x.title), 60), ...(str(x.why) ? { why: clip(String(x.why), 160) } : {}), ...(x.best === true ? { best: true } : {}) }));
      const ask: Ask = { id: newId("a"), project: p.id, talk: s.talk.id, who: s.talk.boss, at: Date.now(), kind: "choice", title: clip(q, 400), ...(options.length ? { options } : {}), ...(a.multi === true ? { multi: true } : {}) };
      s.back.open = ask.id; s.back.asked = ask; this.asks.push(ask); this.pushAsks(); this.refresh(s);
      return "Asked. The answer comes as your next message. End your turn now.";
    }
    if (name === "speak") {
      // 每次都问，「始终允许」也不跳过：这是花钱的
      if (s.talk.perm === "plan") return bad(PLAN_ONLY);
      const by = this.o.accounts.speaker?.() ?? bad("No OpenAI channel is available.");
      if (s.back.open || this.lively(s).voice) return bad("Something is already waiting. End your turn.");
      const clips = clipsOf(p.path, a.clips), n = clips.reduce((x, c) => x + c.text.length, 0);
      const ask: Ask = { id: newId("a"), project: p.id, talk: s.talk.id, who: s.talk.boss, at: Date.now(), kind: "choice", title: t("使用「{name}」生成 {n} 段配音，共 {c} 字", { name: by, n: clips.length, c: n }), why: t("以下文字会发送给 OpenAI，并按用量计费"),
        detail: clips.map((c) => `${c.file} · ${c.voice}\n${c.text}`).join("\n\n"), options: [{ title: t("生成配音") }, { title: t("不生成") }] };
      this.voices.set(ask.id, clips);
      s.back.open = ask.id; this.asks.push(ask); this.pushAsks(); this.refresh(s);
      return "Asked the user to approve. The result comes as your next message. End your turn now.";
    }
    if (name === "dispatch") return this.dispatch(s, a, listed);
    return bad("No such tool.");
  }

  private dispatch(s: Saved, a: Record<string, unknown>, listed?: string[]): string {
    if (s.talk.mode === "solo") return bad("The user wants you to do this yourself.");
    const list = (Array.isArray(a.jobs) ? a.jobs : []) as Record<string, unknown>[], lanes = this.lanesOf(s.talk), p = this.project(s.talk.project);
    if (!list.length) return bad("jobs is empty");
    const out: string[] = [], made: Plan[] = [], lead = this.leadChoice(s);
    // 派活前再看一次，上一句话之后用户可能关掉了某项技能。
    const enabled = list.some(x => x?.skills !== undefined) ? this.skills.selected() : [];
    const available = new Map(enabled.filter(x => !listed || listed.includes(x.file)).map(x => [x.name, x.file]));
    for (const x of list.slice(0, 6)) {
      const title = clip(firstLine(str(x.title) ?? ""), 60), task = str(x.task), lane = lanes.find((l) => l.id === x.lane || l.name === x.lane);
      const no = (m: string) => out.push(`NOT SENT "${title || "untitled"}": ${m}`);
      if (!title || !task) { no("title and task are required."); continue; }
      if (!lane) { no(`unknown lane. Lanes: ${lanes.map((l) => l.id).join(", ")}.`); continue; }
      if (x.skills !== undefined && (!Array.isArray(x.skills) || x.skills.some(n => typeof n !== "string"))) { no("skills must be an array of skill names."); continue; }
      const skills = [...new Set<string>(x.skills ?? [])], missing = skills.filter(n => !available.has(n));
      if (missing.length) { no(`Unknown, disabled or unlisted skill for the lead: ${JSON.stringify(missing)}.`); continue; }
      const skillFiles = skills.map(n => available.get(n)!);
      // who 可以是「codex」，也可以带模型「codex@gpt-6.3-astra」（同一家在这一类里排了两个模型时）
      const [wid, wmodel] = str(x.who) ? String(x.who).split("@") : [];
      const ok = (l: Slot[]) => l.filter((v) => this.usable(v.who, v.model)), own = wid ? this.member(wid) : undefined, spare = ok(lane.spare);
      const design = isStitch(own);
      if (design && skills.length) { no("Stitch cannot read local skills. Include the instructions in task."); continue; }
      // 活可以派到别的文件夹：在群游里加过的项目随便派；没加过的，只有人选了「全部自动」才行，别的档位本来就要一步步点头
      let dir = p.path;
      if (!design && str(x.folder)) {
        try { dir = this.folder(path.resolve(p.path, x.folder as string)); } catch { no("folder must be an existing folder, not the whole home folder or disk."); continue; }
        if (dir !== p.path && s.talk.perm !== "bypass" && !this.at(dir)) { no("that folder is not a project in this app. Ask the user to add it as a project first."); continue; }
      }
      const writes = (!design && Array.isArray(x.writes) ? x.writes : []).filter((f): f is string => typeof f === "string" && !!f.trim()).map((f) => path.relative(dir, path.resolve(dir, f.trim())));
      if (writes.some((f) => f.startsWith(".."))) { no("writes must stay inside the folder the job runs in. For another folder, set folder to its absolute path."); continue; }
      const clash = [...this.plans.values()].find((q) => !q.look && q.writes.some((f) => writes.some((g) => overlap(path.resolve(this.rootOf(q), f), path.resolve(dir, g)))));
      if (clash) { no(`job ${clash.s === s ? this.num(s, clash.job) : "in another conversation"} "${clash.job.title}" is writing the same files. Send it after that one is done.`); continue; }
      const loads = new Map<string,number>();
      const account = (who:string) => this.member(who)?.agent?.of ?? who;
      for (const q of this.plans.values()) {
        const key = account(q.slot.who);
        loads.set(key, (loads.get(key) ?? 0) + 1);
      }
      const load = (v:Slot) => loads.get(account(v.who)) ?? 0;
      let team: Slot[], tied: Slot[] = [];
      if (str(x.who)) {
        const inLane = [...lane.team, ...lane.spare].find((v) => v.who === wid && (!wmodel || v.model === wmodel));
        if (!own || (!inLane && !own.agent?.call)) { no(`${String(x.who)} is not in this lane.`); continue; }
        if (design && s.talk.perm === "plan") { no(PLAN_ONLY); continue; }
        if (design ? !this.o.accounts.draw || !stitchReady(own, this.o.accounts.left(own.id)) : !this.usable(own.id, inLane?.model)) { no(`${own.name} is not available now.`); continue; }
        team = [inLane ?? { who: own.id }];
      } else if (lane.how === "all") { const t1 = ok(lane.team); const key = (v: Slot) => `${v.who}/${this.modelOf(this.member(v.who)!, v.model)}`, had = new Set(t1.map(key)); team = [...t1, ...spare.filter((v) => !had.has(key(v))).slice(0, lane.team.length - t1.length)]; }
      // 挑一个：手上活最少的；一样闲就按表里的先后
      else {
        const available = ok(lane.team);
        const candidates = (available.length ? available : spare).sort((v,w) => load(v) - load(w));
        team = candidates.slice(0,1);
        tied = candidates.slice(1).filter(v => load(v) === load(team[0]!));
      }
      if (!team.length) { no("nobody in this lane is available now. Do it yourself or use another lane."); continue; }
      const pair = team.length > 1 ? newId("x") : undefined,
        requested = x.effort === undefined ? undefined : (validEffort(x.effort) ? x.effort : "medium"),
        requestedFast = typeof x.fast === "boolean" ? x.fast : undefined;
      for (const [i, first] of team.entries()) {
        const job: Job = { id: newId("j"), ses: "", who: first.who, lane: lane.id, ...(dir === p.path ? {} : { dir }), title, state: "work", task, ...(skills.length ? { skills } : {}), steps: 0, files: [], ...(pair ? { pair } : {}), from: Date.now(), tokens: none() };
        // 同一件事派给几个人，只让第一个动手，其他人出主意：都动手就互相覆盖了
        const look = i > 0 || (!writes.length && (x.writes !== undefined || lane.id === "review" || lane.id === "search"));
        // 强度：自建 agent 用它自己定死的；分工里给这一位写了的照写的；都没有才是总控这次定的
        // 只在首选组的同负载订阅间比较。不切到付费 API、候补或后台新开的会话。
        const auto = !wid && lane.how === "auto";
        const warm = (v: Slot) => {
          const person = this.member(v.who)!;
          const free = this.reusable(s,job,person,this.modelOf(person,v.model));
          if (!free || !s.back.ses[free.id]?.id || Date.now() - free.at >= 10 * MIN) return;
          return free;
        };
        const compare = auto && tied.length > 0 && !warm(first);
        const alternative = compare ? tied.find(warm) : undefined;
        const reuse = compare && this.settings.preferReuse && lane.team.includes(first) && this.member(first.who)?.kind === "sub"
          ? tied.find(candidate => {
            if (this.member(candidate.who)?.kind !== "sub" || !lane.team.includes(candidate)) return false;
            const free = warm(candidate);
            if (!free || free.used >= COLD) return false;
            const prev = s.talk.jobs.findLast(j=>j.ses === free.id);
            return !!prev && isDone(prev) && !prev.cut && prev.lane === job.lane;
          }) : undefined;
        const slot = team[i] = reuse ?? first;
        const rawSlot = looseSlot(slot), fixedEffort = slotEffort(rawSlot) ?? requested, fixedFast = rawSlot.fast ?? requestedFast;
        const m = this.member(slot.who)!, model = this.modelOf(m, slot.model);
        const effort = this.workerEffort(m, model, fixedEffort, lead.effort);
        const fast = this.workerFast(m, model, fixedFast, lead.fast);
        const worker: Job["worker"] = {
          ...(slot.model ? { model } : {}),
          ...(fixedEffort !== undefined ? { effort: fixedEffort } : {}),
          ...(fixedFast !== undefined ? { fast: fixedFast } : {}),
        };
        if (Object.keys(worker).length) job.worker = worker;
        this.open(s, job, m, model, effort, fast);
        if (auto) {
          const route: RoutingNote = { who:m.id, reused:!!s.back.ses[job.ses]?.id, swaps:0, ...(reuse ? {insteadOf:first.who} : alternative ? {alternate:alternative.who} : {}) };
          Object.assign(job,{route});
        }
        s.talk.jobs.push(job);
        const plan: Plan = { job, s, slot, perm: this.lively(s).active?.perm ?? s.talk.perm, direct: !!own?.agent?.call && ![...lane.team, ...lane.spare].some(v => v.who === slot.who), ...(skills.length ? { skillFiles } : {}), spare: [...lane.team, ...lane.spare].filter((v) => !team.some((w) => w.who === v.who && w.model === v.model)), look, writes, tried: new Set([this.slotKey(slot)]), ...(Object.keys(worker).length ? { fixed: true } : {}) };
        // 出图只接受明确指定的派活，不排命令行的队，也不走断线重试和替补。
        // 出图任务没有 Plan/keep 路径，也要先保存 job 才能在汇总通知后恢复。
        this.store.saveTalk(s, true, true);
        if (design) this.draw(s, p, job);
        else { this.plans.set(job.id, plan); this.keep(plan); }
        made.push(plan);
        out.push(`${this.num(s, job)} "${title}" -> ${m.name}${look ? " (opinion only)" : ""}`);
      }
    }
    if (made.length) {
      // 任务配置已落盘，这条汇总记录也要在通知界面前写好。
      this.store.item(s.talk.id, { id: newId("i"), at: Date.now(), t: "team", jobs: made.map((x) => x.job.id) }, true);
      this.refresh(s); this.pump();
    }
    return `${out.join("\n")}\n${made.length ? "Results come as your next message. End your turn now." : "Nothing was sent."}`;
  }

  // ---------- 子 agent ----------

  private reusable(s: Saved, job:Job, m:Member, model:string) {
    const k = s.talk, cap = Math.round(Math.min(WINDOW, this.cap(m, model)) * 0.85), now = Date.now();
    const busy = new Set(k.jobs.filter(j => !j.ext && !isDone(j) && j !== job).map(j=>j.ses));
    const required = job.skills?.join("\n") ?? "";
    return k.ses.filter(x => (s.back.ses[x.id]?.required ?? "") === required && !x.ext &&
      x.who === m.id && x.model === model && x.dir === job.dir && !busy.has(x.id) &&
      x.used < Math.min(cap,now - x.at < 10*MIN ? WARM : COLD)).sort((a,b)=>b.at-a.at)[0];
  }
  /** 给这件活找一段对话：能续就续，装满了或者凉透了就带着结论新开。 */
  private open(s: Saved, job: Job, m: Member, model: string, effort: Effort, fast: boolean) {
    const k = s.talk, cap = Math.round(Math.min(WINDOW, this.cap(m, model)) * 0.85), now = Date.now();
    for (const x of k.ses) if (!x.ext && x.who === m.id && x.model === model) {
      x.cap = cap; x.full = x.used >= cap;
    }
    // 旧会话中可能还留着工具结果和技能正文，只有派单范围相同才续用。
    const free = this.reusable(s,job,m,model);
    const plain = codexOnly(effort) ? "medium" : effort;
    const ses: Ses = free ?? { id: newId("s"), who: m.id, n: k.ses.filter((x) => x.who === m.id).length + 1, model, effort: plain, ...(codexOnly(effort) ? { codexEffort: effort } : {}), fast, used: 0, cap, at: now, ...(job.dir ? { dir: job.dir } : {}) };
    if (!free) k.ses.push(ses);
    ses.at = now; ses.cap = cap; ses.effort = plain; if (codexOnly(effort)) ses.codexEffort = effort; else delete ses.codexEffort; ses.fast = fast; job.ses = ses.id; job.who = m.id;
  }
  private draw(s: Saved, p: Project, job: Job) {
    const l = this.lively(s), controller = new AbortController();
    this.store.item(job.ses, { id: newId("i"), at: Date.now(), t: "say", text: job.task, by: s.talk.boss });
    const done = this.o.accounts.draw!(p, job, controller.signal).then<RunEnd, RunEnd>((result) => {
      if (controller.signal.aborted) return { ok: false };
      job.result = result;
      this.store.item(job.ses, { id: newId("i"), at: Date.now(), t: "say", text: result });
      return { ok: true };
    }, (e: Error) => ({ ok: false, why: "error", error: e.message }));
    l.jobs.set(job.id, { done, say: () => false, stop: () => controller.abort() });
    void done.then(end => this.finish(s, job, controller.signal.aborted ? { ok: false, stopped: true, why: l.stop.get(job.id) ?? "you" } : end));
  }
  private pump() {
    if (this.closing || this.parked) return;
    for (const p of this.plans.values()) {
      const on = [...this.plans.values()].filter((x) => x.started && !x.job.hold);
      if (on.length >= ALL) return;
      if (p.started || on.filter((x) => x.s === p.s).length >= PER_TALK) continue;
      p.started = true;
      this.launchPlan(p);
    }
  }
  private launchPlan(p: Plan, held = false) {
    void this.work(p, held).catch((e: Error) => { this.o.log(`job failed: ${e.stack ?? e}`); if (!isDone(p.job)) this.finish(p.s, p.job, { ok: false, why: "error", error: e.message }); });
  }
  private async work(plan: Plan, held = false): Promise<void> {
    const { s, job } = plan, k = s.talk, p = this.store.project(k.project), l = this.lively(s);
    // 旧版记录可能把未指定写入范围的审查、检索任务记成可编辑。
    const look = plan.look || (!plan.writes.length && (job.lane === "review" || job.lane === "search"));
    const half = () => (job.files.length ? `This job was started and stopped halfway. Already changed: ${job.files.slice(0, 20).join(", ")}. Check those first, then finish the job.` : "");
    let end: RunEnd = { ok: false, why: "error" }, scribe!: Scribe | undefined, again = plan.resume ?? "", nets = 0, choice: QuotaChoice | undefined;
    delete plan.resume;
    while (p && !l.stop.has(job.id)) {
      // 已经开跑的先结束。队列、失败重试和恢复都按此刻的分工重新检查。
      if (!held && !plan.fixed && !this.allowed(plan)) {
        if (this.swap(plan, "error")) { again = half(); continue; }
        end = { ok: false, why: "error", error: t("分工表中没有其他可用成员") }; break;
      }
      const m = this.member(job.who), ses = k.ses.find((x) => x.id === job.ses)!, nat: Native = (s.back.ses[ses.id] ??= { who: job.who, model: ses.model });
      if (!m) { end = { ok: false, why: "error", error: t("未找到该 agent") }; break; }
      if (held) {
        held = false;
        const to = choice && choice.do !== "wait" ? choice : await this.hold(plan, m, ses.model);
        choice = undefined;
        if (to.do === "stop" || l.stop.has(job.id)) { end = { ok: false, why: "quota", error: [t("{name} 额度已用尽", { name: m.name }), to.said ? t("用户说：{text}", { text: to.said }) : ""].filter(Boolean).join("\n") }; break; }
        if (to.do === "move" && !this.swap(plan, "quota", true)) { end = { ok: false, why: "quota", error: t("{name} 额度已用尽", { name: m.name }) }; break; }
        // 等待时名额已交还。与尚未启动的活走同一条队列，停止和退出仍可取消。
        plan.resume = to.do === "go" && nat.id ? "continue" : half();
        plan.started = false;
        this.keep(plan);
        this.pump();
        return;
      }
      if (plan.again) { delete plan.again; again = [nat.id ? "You may have started this job already: the app was closed in between. Look at what is done, then continue from there." : "", half()].filter(Boolean).join("\n"); }
      const target = job.dir ? this.at(job.dir) : p;
      const skills = skillList(this.skills.selected()), files = skills.refs.map(x => x.file);
      if (plan.skillFiles?.some((f, i) => !skills.refs.some(x => x.file === f && x.name === job.skills?.[i]))) {
        end = { ok: false, why: "error", error: t("没有这个技能") }; break;
      }
      const fresh = !nat.id, memo = (target?.memo ?? []).filter((x) => !x.off), parts: string[] = [];
      const prior = nat.told;
      const info = projectText(target ?? { ...p, name:path.basename(job.dir ?? p.path), desc:"", path:job.dir ?? p.path });
      const memory = memoUpdate(memo,fresh ? undefined : prior?.memo);
      parts.push(skillUpdate(fresh ? undefined : prior, skills));
      if (fresh) {
        const before = k.jobs.filter((j) => j !== job && isDone(j) && j.result && j.who === job.who && j.dir === job.dir).slice(-3);
        parts.push(info, memory.text, before.length ? `<earlier note="what you reported before in this conversation">\n${before.map((j) => `- ${j.title}: ${j.result}`).join("\n")}\n</earlier>` : "");
      } else parts.push(prior?.project && prior.project !== info ? info : "", memory.text);
      if (plan.skillFiles?.length) parts.push(["Read these SKILL.md files first and follow the parts relevant to this job.", ...plan.skillFiles.map(file => "- " + file)].join("\n"));
      nat.required = job.skills?.join("\n");
      nat.told = { lanes: "", skills: skills.text, revision:skills.revision, memo:memory.keys, project:info };
      const jobPrompt = [`<job title="${job.title}">`, job.task, plan.writes.length && !look ? `You may change only: ${plan.writes.join(", ")}` : "", look ? (plan.writes.length ? OPINION : "Read only. Do not modify files.") : "", "</job>"].filter(Boolean).join("\n");
      parts.push(again === "continue" ? `${jobPrompt}\n${CONTINUE_PROMPT}` : [jobPrompt, again].filter(Boolean).join("\n"));
      if (again !== "continue" && !this.store.thread(ses.id).some((x) => x.t === "say" && x.by && x.at >= job.from && x.text === job.task && job.who === ses.who && !fresh)) this.store.item(ses.id, { id: newId("i"), at: Date.now(), t: "say", text: job.task, by: k.boss });
      scribe = new Scribe(this.store, ses.id);
      const ran = await this.run(s, {
        m, lean: this.settings.lean, skillFiles: files, model: ses.model, effort: ses.codexEffort ?? ses.effort, fast: ses.fast, perm: look ? "plan" : plan.perm ?? k.perm, system: `${WORKER}${m.agent ? `\n\n${m.agent.job}` : ""}`, prompt: parts.filter(Boolean).join("\n\n"), nat, tools: [], scribe, cwd: job.dir ?? p.path, plan,
        used: (n) => { ses.used = n; if (n >= ses.cap) ses.full = true; }, hold: (r) => { l.jobs.set(job.id, r); if (l.stop.has(job.id)) r.stop(); },
      });
      end = ran;
      if (!end.ok && !scribe.any) nat.told = prior;
      l.jobs.delete(job.id); ses.at = Date.now();
      if (end.ok || end.stopped || end.rejected || l.stop.has(job.id) || this.closing) break;
      const why = end.why ?? "error";
      // Codex 的失败必须停在原成员上，不能因为网络、登录、启动或模型错误自动换人。
      // 额度走下面的显式询问路径，其他失败在这里落盘并等用户明确选择。
      if (why !== "quota" && this.isCodexJob(plan)) {
        if (why === "login") this.o.accounts.expired?.(job.who);
        if (why === "plan") this.o.accounts.barred?.(job.who, t("当前套餐不支持此项"));
        const choice = await this.codexFailure(plan, end, scribe?.last);
        if (choice === "resume") {
          again = nat.id ? "continue" : half();
          continue;
        }
        if (choice === "move" && this.swap(plan, why, true)) {
          again = half();
          continue;
        }
        break;
      }
      // 那边的会话找不到了，或者网断了一下：同一位再来一次
      if (why === "error" && !scribe.any && !fresh && !nets) { nets++; delete nat.id; again = half(); continue; }
      if (why === "net" && nets++ < 2) { await new Promise((r) => setTimeout(r, 2000 * nets)); if (nat.id && scribe.any) again = "continue"; continue; }
      if (why === "quota") { if (!ran.quotaStopped) this.o.accounts.spent(job.who); choice = ran.quotaChoice; held = true; continue; }
      if (why === "login") this.o.accounts.expired?.(job.who);
      if (why === "plan") this.o.accounts.barred?.(job.who, t("当前套餐不支持此项"));
      if (!this.swap(plan, why)) break;
      again = half();
    }
    this.finish(s, job, l.stop.has(job.id) ? { ok: false, stopped: true, why: l.stop.get(job.id)! } : end, scribe?.last);
  }
  private slotKey(v: Slot) {
    const member = this.member(v.who);
    return JSON.stringify([v.who, member ? this.modelOf(member, v.model) : v.model]);
  }
  private candidates(plan: Plan) {
    const lane = this.lanesOf(plan.s.talk).find(x => x.id === plan.job.lane);
    return lane ? [...lane.team, ...lane.spare] : [];
  }
  private allowed(plan: Plan) {
    return plan.s.talk.mode !== "solo" && (plan.direct && !!this.member(plan.slot.who)?.agent?.call ||
      this.candidates(plan).some(v => this.slotKey(v) === this.slotKey(plan.slot)));
  }
  /** 判断这件活是否仍由 Codex 负责。不能只看当前 lane，失败后 lane 可能已被用户编辑。 */
  private isCodexJob(plan: Plan) {
    const m = this.member(plan.job.who), ses = plan.s.talk.ses.find(x => x.id === plan.job.ses);
    return m?.harness === "codex" || ses && this.member(ses.who)?.harness === "codex";
  }
  /** Codex 失败时保存原始执行配置并等待用户确认，期间不占用执行名额。 */
  private async codexFailure(plan: Plan, end: RunEnd, last?: string): Promise<FailureChoice> {
    const { s, job } = plan, l = this.lively(s), ses = s.talk.ses.find(x => x.id === job.ses), m = this.member(job.who);
    if (!ses || !m) return "stop";
    const error = clip([end.error, last ? `${t("断开前的最后输出：{text}", { text: last })}` : ""].filter(Boolean).join("\n"), RESULT) || undefined;
    job.blocked = { who: job.who, model: ses.model, session: s.back.ses[ses.id]?.id ?? ses.id, effort: ses.codexEffort ?? ses.effort, ...(ses.fast ? { fast: true } : {}), why: end.why ?? "error", ...(error ? { error } : {}), at: Date.now() };
    job.hold = {};
    this.keep(plan); this.refresh(s);
    const resume = t("继续由 {name} 执行", { name: m.name }), next = this.nextOf(plan, end.why ?? "error"), move = next ? t("改派给 {name}", { name: next.m.name }) : t("交回总控处理");
    const ask: Ask = { id: newId("a"), project: s.talk.project, talk: s.talk.id, job: job.id, by: s.talk.boss, who: job.who, at: Date.now(), kind: "choice",
      title: t("{name} 的任务已中断：「{title}」", { name: m.name, title: job.title }),
      why: [t("原成员：{name}", { name: m.name }), t("失败原因：{reason}", { reason: error ?? end.why ?? "error" })].join("\n"),
      options: [{ title: resume, why: t("保留原会话、模型和推理设置") }, ...(next ? [{ title: move, why: t("只有明确选择后才改派") }] : [{ title: move, why: t("没有可用候补，交回总控处理") }]) ] };
    let wake!: (choice: FailureChoice) => void;
    const done = new Promise<FailureChoice>(r => { wake = r; });
    l.jobs.set(job.id, { done: done.then(() => ({ ok: false })), say: () => false, stop: () => wake("stop") });
    this.waits.set(ask.id, r => {
      if (!r) return wake("stop");
      if (r.picks?.includes(resume)) return wake("resume");
      if (r.picks?.includes(move)) return wake(next ? "move" : "stop");
      wake("stop");
    });
    this.asks.push(ask); this.pushAsks(); this.refresh(s);
    try {
      const choice = await done;
      if (choice === "resume") { delete job.blocked; plan.fixed = true; }
      return choice;
    }
    finally {
      if (this.waits.has(ask.id)) this.close(ask.id);
      l.jobs.delete(job.id);
      if (!this.closing) { delete job.hold; this.refresh(s); }
    }
  }
  /** 重启后把 Codex 失败的选择题摆回来，继续和改派都必须由用户明确选择。 */
  private restoreCodexFailureAsk(plan: Plan) {
    const { s, job } = plan, block = job.blocked;
    if (!block || this.asks.some(a => a.job === job.id)) return;
    const m = this.member(block.who) ?? this.member(job.who);
    if (!m) return;
    const next = this.nextOf(plan, block.why), resume = t("继续由 {name} 执行", { name: m.name });
    const move = next ? t("改派给 {name}", { name: next.m.name }) : t("交回总控处理");
    const ask: Ask = {
      id: newId("a"), project: s.talk.project, talk: s.talk.id, job: job.id, by: s.talk.boss, who: block.who, at: Date.now(), kind: "choice",
      title: t("{name} 的任务已中断：「{title}」", { name: m.name, title: job.title }),
      why: [t("原成员：{name}", { name: m.name }), t("失败原因：{reason}", { reason: block.error ?? block.why })].join("\n"),
      options: [{ title: resume, why: t("保留原会话、模型和推理设置") }, { title: move, why: next ? t("只有明确选择后才改派") : t("没有可用候补，交回总控处理") }],
    };
    this.waits.set(ask.id, r => {
      if (r?.picks?.includes(resume)) return void this.resume(s.talk.id);
      if (r?.picks?.includes(move) && next) {
        this.resumed(s); this.begin(s); delete job.blocked; delete job.hold; plan.started = true;
        if (this.swap(plan, block.why, true)) this.launchPlan(plan);
        return;
      }
      this.finish(s, job, { ok: false, why: block.why, ...(block.error ? { error: block.error } : {}) });
    });
    this.asks.push(ask); this.pushAsks();
  }
  /** 登录、额度按账户排除，单一模型失败仍能换同一家的另一档。 */
  private nextOf(plan: Plan, why: Why = "quota") {
    if (plan.s.talk.mode === "solo") return;
    const { job, s } = plan;
    const slot = this.candidates(plan).find(v => {
      if ((why !== "error" && v.who === job.who) || plan.tried.has(v.who) || plan.tried.has(this.slotKey(v)) || !this.usable(v.who, v.model)) return false;
      return !job.pair || !s.talk.jobs.some(j => j !== job && j.pair === job.pair && j.who === v.who &&
        s.talk.ses.find(x => x.id === j.ses)?.model === this.modelOf(this.member(v.who)!, v.model));
    }), m = slot && this.member(slot.who);
    return slot && m ? { slot, m } : undefined;
  }
  private swap(plan: Plan, why: Why, confirmed = false): boolean {
    // Codex 的候补只在用户明确选择「改派」后才能使用。自动重试、额度恢复和状态刷新都不能绕过这里。
    if ((plan.fixed || this.isCodexJob(plan)) && !confirmed) return false;
    const { s, job } = plan, next = this.nextOf(plan, why); if (!next) return false;
    const { slot, m } = next, from = job.who, old = s.talk.ses.find((x) => x.id === job.ses)!;
    const route = (job as Job & {route?:RoutingNote}).route;
    if (route) route.swaps++;
    if (why !== "error") plan.tried.add(from);
    plan.tried.add(this.slotKey(slot)); plan.slot = slot; delete plan.direct; delete plan.asked;
    const rawSlot = looseSlot(slot), model = this.modelOf(m, slot.model), oldEffort = old.codexEffort ?? old.effort;
    const requestedEffort = job.worker?.effort ?? slotEffort(rawSlot), supportedEffort = requestedEffort === undefined || this.supportsWorkerEffort(m, model, requestedEffort);
    const effort = this.workerEffort(m, model, supportedEffort ? requestedEffort : undefined, oldEffort);
    if (job.worker?.effort && !supportedEffort) delete job.worker.effort;
    const requestedFast = job.worker?.fast ?? rawSlot.fast, supportedFast = requestedFast !== true || !!quickTier(m, model);
    const fast = this.workerFast(m, model, supportedFast ? requestedFast : undefined, old.fast);
    if (job.worker?.fast === true && !supportedFast) delete job.worker.fast;
    if (job.worker?.model !== undefined) job.worker.model = model;
    if (job.worker && !Object.keys(job.worker).length) delete job.worker;
    this.open(s, job, m, model, effort, fast);
    delete job.blocked;
    for (const th of [old.id, job.ses, s.talk.id]) this.note(th, { k: "swap", from, to: m.id, why });
    this.keep(plan); this.refresh(s); return true;
  }
  /** 这个文件夹是群游里的哪个项目。 */
  private at = (dir: string) => this.store.base.projects.find((p) => { try { return fs.realpathSync(p.path) === dir; } catch { return p.path === dir; } });
  /** 「始终允许」管的是哪个项目：活在哪个文件夹干就算哪个；那个文件夹不是群游里的项目，就不记。 */
  private area = (s: Saved, job?: Job) => (job?.dir ? this.at(job.dir)?.id : s.talk.project);
  private rootOf = (q: Plan) => q.job.dir ?? this.project(q.s.talk.project).path;
  /** 没做完的活怎么接着做，随时记着：应用说没就没的时候来不及再记。 */
  private keep(p: Plan) {
    (p.s.back.held ??= {})[p.job.id] = { perm: p.perm, direct: p.direct, skillFiles: p.skillFiles, slot: p.slot, spare: p.spare, look: p.look, writes: p.writes, tried: [...p.tried], ...(p.asked ? { asked: true } : {}) };
    // 派活的配置是恢复所需的最小记录，向界面报告前必须落盘。
    this.store.saveTalk(p.s, true, true);
  }
  /** 官方给的额度条见底了。只看它，不看 spent() 记的那半小时：那是别的活撞出来的。 */
  private dry = (id: string) => {
    const now = Date.now();
    return !!this.member(id)?.wins?.some((w) => w.left <= 0 && (w.reset === undefined || w.reset > now));
  };
  /** 见底的那几条里最晚恢复的；官方没给就说不准。 */
  private backAt(id: string): number | undefined {
    const l = (this.member(id)?.wins ?? []).filter((w) => w.left < 5).map((w) => w.reset ?? 0);
    return l.length && l.every((x) => x > Date.now()) ? Math.max(...l) : undefined;
  }
  private askQuota(plan: Plan, m: Member, running: boolean, answer: (choice: QuotaChoice) => void): string {
    const { s, job } = plan, next = this.nextOf(plan), until = running ? this.backAt(job.who) : job.hold?.until;
    const stay = t("等额度恢复后继续"), other = next ? t("改派给 {name}", { name: next.m.name }) : t("交回总控处理");
    const ask: Ask = {
      id: newId("a"), project: s.talk.project, talk: s.talk.id, job: job.id, by: s.talk.boss, who: job.who, at: Date.now(), kind: "choice",
      title: t(running ? "{name} 额度已用尽，「{title}」仍在进行" : "{name} 额度已用尽，「{title}」做到一半停下了", { name: m.name, title: job.title }),
      why: running ? t("未选择时继续执行，中断后再等待额度恢复") : t("未选择时默认等待，额度恢复后自动继续"),
      options: [
        { title: stay, why: until ? t("预计 {at} 恢复，届时由它接着做", { at: when(until) }) : t("恢复时间未知，每半小时重试一次") },
        { title: other, why: !next ? t("分工表中没有其他可用成员") : next.m.kind === "api" ? t("按分工表的顺序接手，按用量计费") : t("按分工表的顺序接手，从已完成的部分继续") },
      ],
    };
    this.waits.set(ask.id, (r) => {
      if (!r) return;
      if (r.picks?.includes(stay)) { plan.asked = true; this.keep(plan); answer({ do: "wait" }); }
      else if (r.picks?.includes(other)) answer({ do: next ? "move" : "stop" });
      // 自己打字说了怎么办：连话一起交回总控，由它安排
      else answer({ do: "stop", ...(str(r.text?.trim()) ? { said: clip(r.text!.trim(), 1000) } : {}) });
    });
    this.asks.push(ask); this.pushAsks(); this.refresh(s);
    return ask.id;
  }
  /** 额度用完：停在这儿问你。没回答之前额度恢复了就自己接着做，所以不在电脑前也不会一直停着。 */
  private async hold(plan: Plan, m: Member, model: string): Promise<{ do: "go" | "move" | "stop"; said?: string }> {
    const { s, job } = plan, l = this.lively(s);
    let wake!: (v: { do: "go" | "move" | "stop"; said?: string }) => void; const woke = new Promise<{ do: "go" | "move" | "stop"; said?: string }>((r) => { wake = r; });
    l.jobs.set(job.id, { done: woke.then(() => ({ ok: false })), say: () => false, stop: () => wake({ do: "stop" }) });
    plan.move = () => wake({ do: "move" });
    const mark = () => { const until = this.backAt(job.who); if (job.hold && job.hold.until === until) return false; job.hold = until ? { until } : {}; return true; };
    mark(); this.keep(plan); this.refresh(s); this.pump(); this.settle(s);
    let id: string | undefined, timer: NodeJS.Timeout | undefined;
    try {
      // 刚断的那一刻手里的额度是旧的，问一次新的才说得出几时恢复；问不到也不耽误
      await Promise.race([this.o.accounts.fresh?.([job.who]).catch(() => undefined), woke, new Promise((r) => setTimeout(r, 6000))]);
      if (this.closing || l.stop.has(job.id)) return { do: "stop" };
      mark();
      if (!plan.asked) id = this.askQuota(plan, m, false, (choice) => {
        if (choice.do !== "wait") wake({ do: choice.do, said: choice.said });
      });
      this.refresh(s);
      let asked = Date.now();
      timer = setInterval(() => {
        if (!this.member(job.who)) return wake({ do: "stop" });
        if (this.usable(job.who, model)) return wake({ do: "go" });
        if (Date.now() - asked > 10 * MIN) { asked = Date.now(); void this.o.accounts.fresh?.([job.who]).catch(() => undefined); }
        if (mark()) this.refresh(s);
      }, this.o.tick);
      return await woke;
    } finally {
      clearInterval(timer); if (id && this.waits.has(id)) this.close(id);
      plan.move = undefined; l.jobs.delete(job.id);
      // 应用正在退出：留着记录，下次打开接着等
      if (!this.closing) { delete job.hold; this.refresh(s); }
    }
  }
  /** 等着等着改主意了：现在就换人。 */
  move(talk: string, id: string) {
    const s = this.saved(talk), plan = this.plans.get(id); if (plan?.s !== s || !plan.move) return;
    if (!this.nextOf(plan)) return bad(t("分工表中没有其他可用成员"));
    plan.move();
  }
  private finish(s: Saved, job: Job, end: RunEnd, last?: string) {
    const l = this.lively(s); this.plans.delete(job.id); l.jobs.delete(job.id); l.stop.delete(job.id); delete s.back.held?.[job.id];
    job.state = "done"; job.to = Date.now();
    const text = last?.trim();
    if (end.ok) job.result ??= text ? summarize(text, RESULT) : t("已完成，无返回说明");
    else { job.cut = end.why ?? "error"; job.result = clip([end.error, text ? `${t("断开前的最后输出：{text}", { text })}` : ""].filter(Boolean).join("\n"), RESULT) || undefined; if (!job.result) delete job.result; if (job.ses) this.store.item(job.ses, { id: newId("i"), at: Date.now(), t: "cut", why: job.cut, text: end.error ?? "", done: true }); }
    if (end.ok) this.store.item(job.ses, { id: newId("i"), at: Date.now(), t: "end", ms: job.to - job.from, jobs: 0, files: job.files.length });
    // 你叫停的不算「做完了」：不为它叫醒总控，等你下次说话时顺带告诉它。总控自己停的它当场就知道了
    if (job.cut !== "lead") (end.stopped ? (s.back.quiet ??= []) : s.back.inbox).push(job.id);
    this.pump(); this.settle(s);
  }

  // ---------- 要人点头的 ----------

  private pushAsks() { this.o.push({ t: "set", asks: this.asks }); }
  private close(id: string, r?: Reply) { this.voices.delete(id); this.asks = this.asks.filter((a) => a.id !== id); const w = this.waits.get(id); this.waits.delete(id); this.pushAsks(); w?.(r); }
  private async ask(s: Saved, who: string, perm: Mode, q: AskReq, mine: Set<string>, job?: Job, skillFiles?: string[]): Promise<AskAns> {
    const p = s.talk.project, area = this.area(s, job), l = this.lively(s), base = { project: p, talk: s.talk.id, ...(job ? { job: job.id, by: s.talk.boss } : {}), who };
    // 总控自己断了，派出去的活还在做，它们要问的照样问你
    if (this.closing || (job ? l.stop.has(job.id) || isDone(job) : l.halt)) return { ok: false };
    const wait = (a: Omit<Ask, "id" | "at">) => new Promise<Reply | undefined>((r) => { const ask: Ask = { ...a, id: newId("a"), at: Date.now() }; mine.add(ask.id); this.asks.push(ask); this.waits.set(ask.id, r); this.pushAsks(); this.refresh(s); });
    if (q.questions) {
      const answers: Record<string, string> = {};
      for (const x of q.questions) { const r = await wait({ ...base, kind: "choice", title: clip(x.question, 400), options: x.options.slice(0, 6), ...(x.multi ? { multi: true } : {}) }); if (!r || r.do !== "choose") return { ok: false }; answers[x.question] = [...(r.picks ?? []), r.text].filter(Boolean).join(", "); }
      return { ok: true, answers };
    }
    if (q.kind === "run" && delegates(q.title)) return { ok: false, say: "Nested agents are disabled. Only use the provided dispatch tool when available." };
    if (q.kind === "tool" && q.readFile && skillFiles?.length && skillRead(q.readFile, skillFiles)) {
      return { ok: skillRead(q.readFile, this.skills.selected().map(x => x.file)) };
    }
    if (q.kind === "tool" && q.readFile && this.skills.nativePath(q.readFile, job?.dir ?? this.project(p).path))
      return { ok:false, say:"This skill is not in the Shoal selection. Use read_skill to find enabled skills." };
    // 「只出方案」压过一切放行
    if (perm === "plan") return { ok: false, say: PLAN_ONLY };
    if (perm === "bypass" || (perm === "edits" && q.kind === "edit" && q.plain)) return { ok: true };
    if (this.store.base.trusts.some((x) => x.project === area && x.who === who)) return { ok: true };
    const r = await wait({ ...base, kind: q.kind, title: q.title, ...(q.detail ? { detail: q.detail } : {}), ...(q.extra ? { extra: q.extra } : {}), ...(q.why ? { why: q.why } : {}) });
    if (!r) return { ok: false };
    const ok = r.do === "yes" || r.do === "always";
    return { ok, ...(!ok && str(r.text?.trim()) ? { say: `The user did not allow this and said: ${r.text!.trim()}` } : {}) };
  }
  answer(r: Reply) {
    const a = this.asks.find((x) => x.id === r.id); if (!a) return;
    const s = this.saved(a.talk), text = [...(r.picks ?? []).filter((x) => a.options?.some((y) => y.title === x)), r.text?.trim()].filter(Boolean).join("；");
    if (a.kind === "choice" ? r.do !== "choose" && r.do !== "no" : r.do === "choose") return bad(t("不支持此回复方式"));
    if (r.do === "choose" && !text) return bad(t("请选择至少一项"));
    this.mark(s, { at: Date.now(), kind: "ask", who: a.who, text: a.title, reply: a.kind === "choice" ? text || t("未选择") : r.do === "no" ? t("拒绝") : r.do === "always" ? t("本项目始终允许") : t("允许一次"), ...(a.job ? { job: a.job } : {}) });
    const area = (x: Ask) => this.area(this.saved(x.talk), this.saved(x.talk).talk.jobs.find((j) => j.id === x.job)), here = area(a);
    if (r.do === "always" && here) { this.store.base.trusts.push({ id: newId("y"), project: here, who: a.who, at: Date.now() }); this.store.saveBase(); this.o.push({ t: "set", trusts: this.store.base.trusts }); }
    if (a.kind === "choice") this.store.item(a.job ? s.talk.jobs.find((j) => j.id === a.job)!.ses : a.talk, { id: newId("i"), at: Date.now(), t: "picked", who: a.who, ask: a.title, text: text || t("未选择，由其自行决定") });
    const open = s.back.open === a.id, clips = this.voices.get(a.id);
    this.close(a.id, r);
    // 「都允许」：它这会儿排着的其他几条也一起放行
    if (r.do === "always") for (const x of this.asks.filter((y) => area(y) === here && y.who === a.who && y.kind !== "choice")) {
      const at = this.saved(x.talk); this.mark(at, { at: Date.now(), kind: "ask", who: x.who, text: x.title, reply: t("本项目始终允许"), ...(x.job ? { job: x.job } : {}) });
      this.close(x.id, { id: x.id, do: "yes" }); if (at !== s) this.refresh(at);
    }
    if (open) {
      // 它问完就断了的，你既然答了就接着往下
      delete s.back.open; this.resumed(s);
      if (clips && r.do === "choose" && r.picks?.includes(a.options![0]!.title)) return void this.voiced(s, clips);
      s.back.reply = text ? `Answer to "${a.title}": ${text}` : `No answer to "${a.title}". Decide yourself.`; this.begin(s);
      this.settle(s);
    } else this.refresh(s);
  }
  /** 点了头才到这儿。做完把文件交回总控，它接着往下。 */
  private async voiced(s: Saved, clips: Clip[]) {
    const l = this.lively(s), root = this.project(s.talk.project).path, stop = l.voice = new AbortController();
    s.back.speaking = true; this.begin(s); this.refresh(s);
    let said: string;
    try {
      const r = await this.o.accounts.speak!(root, clips, stop.signal);
      for (const f of r.made) l.files.add(f);
      said = [`The user approved. ${r.made.length} of ${clips.length} voice clips were written.`, ...r.made.map((f) => `- ${path.join(root, f)}`), ...(r.failed.length ? ["Failed (do not retry without asking):", ...r.failed.map((f) => `- ${f.file}: ${f.why}`)] : []), "The voice is AI-generated; say so to the user when the audio is meant to be published."].join("\n");
    } catch (e) { said = `No voice clips were made: ${(e as Error).message}`; }
    l.voice = undefined;
    if (this.closing) return;
    delete s.back.speaking; s.back.reply = [s.back.reply, stop.signal.aborted ? "The user stopped the voice generation. Some files may already exist." : said].filter(Boolean).join("\n\n"); this.settle(s);
  }
  dropTrust(id: string) { this.store.base.trusts = this.store.base.trusts.filter((x) => x.id !== id); this.store.saveBase(); this.o.push({ t: "set", trusts: this.store.base.trusts }); }

  // ---------- 起来和退出 ----------

  /**
   * 上次没做完的。人选了「停止并退出」：标成断了，等人点接着做。
   * 应用自己没了（闪退、断电、更新）：各家的会话都还在，自动接上；一个回合里连着三次还没做完就不再试，免得一开就崩、没完没了。
   */
  private recover() {
    const quit = !!this.store.base.quit; if (quit) { delete this.store.base.quit; this.store.saveBase(); }
    for (const s of this.store.talks.values()) {
      const k = s.talk, asked = s.back.open && s.back.asked?.id === s.back.open ? s.back.asked : undefined; delete s.back.open; delete s.back.asked;
      const reopen = () => { if (asked) { s.back.open = asked.id; s.back.asked = asked; this.asks.push(asked); } };
      k.cap = this.cap(this.member(k.boss), k.model);
      if (k.away && !s.back.round) { k.state = "done"; delete k.away; this.over(s); }
      const native = s.back.boss?.who === k.boss && this.subscription(this.member(k.boss)) ? s.back.boss.id : undefined;
      if (native !== k.native) { s.back.beforeTurn = { pos: 0 }; delete s.back.cursor; delete k.away; if (native) k.native = native; else delete k.native; this.store.saveTalk(s, true); }
      // 送出去了、后面却什么动静都没有的话：它多半没读到，退出前的最后一刻说的
      if (s.back.sent) { const l = this.store.thread(k.id); s.back.queue.unshift(...s.back.sent.filter((id) => { const i = l.findIndex((x) => x.id === id); return i >= 0 && !s.back.queue.includes(id) && !l.slice(i + 1).some((x) => x.t === "say" || x.t === "steps"); })); delete s.back.sent; }
      if (k.state === "done" && !s.back.queue.length) { if (s.back.inbox.length) this.lively(s).halt = "quit"; continue; }
      // 只剩一个问题在等你答：原样摆回来
      if (asked && !k.away && !s.back.queue.length && !s.back.reply && !s.back.turning && k.jobs.every((j) => j.ext || isDone(j))) { reopen(); k.state = "wait"; continue; }
      // 只剩等额度的：退出没打断什么，接着等
      const rest = k.jobs.filter((j) => !j.ext && !isDone(j)), held = s.back.held;
      if (held && rest.length && rest.every((j) => j.hold && held[j.id]) && !rest.some(j => j.blocked) && !s.back.queue.length && !s.back.reply && !s.back.inbox.length && !s.back.turning) {
        reopen();
        for (const j of rest) { const { tried, ...h } = held[j.id]!, plan: Plan = { ...h, s, job: j, tried: new Set(tried), started: true, fixed: true }; this.plans.set(j.id, plan); queueMicrotask(() => this.launchPlan(plan, true)); }
        continue;
      }
      // 失败后等用户确认的 Codex 任务恢复为可见的待确认状态，不能随应用重启自动启动。
      if (held && rest.some(j => j.blocked) && !s.back.queue.length && !s.back.reply && !s.back.inbox.length && !s.back.turning) {
        for (const j of rest) {
          const h = held[j.id];
          if (!h) continue;
          const { tried, ...restPlan } = h, plan: Plan = { ...restPlan, s, job: j, tried: new Set(tried), fixed: true };
          this.plans.set(j.id, plan);
          this.restoreCodexFailureAsk(plan);
          j.state = "wait";
        }
        k.state = "wait"; this.store.saveTalk(s, true); continue;
      }
      for (const id of [k.id, ...k.ses.map((x) => x.id)]) for (const it of this.store.thread(id)) {
        if (it.t === "say" && it.live) { const { live: _, ...rest } = it; this.store.item(id, rest); }
        if (it.t === "steps") for (const x of it.list) if (x.ok === undefined) this.store.step(id, it.id, { ...x, ok: false });
      }
      delete s.back.cursor;
      const turning = s.back.turning, cut = (l: Job[]) => { for (const j of l) { delete j.hold; delete held?.[j.id]; Object.assign(j, { state: "done", cut: "quit", to: k.touched }); s.back.inbox.push(j.id); } }; delete s.back.turning;
      if (!quit && !k.away && (s.back.falls ?? 0) < 3) {
        s.back.falls = (s.back.falls ?? 0) + 1;
        // 出图不重来：那边可能还在生成，再要一次就是再花一次钱
        cut(rest.filter((j) => !held?.[j.id])); reopen();
        for (const j of rest) if (!isDone(j)) {
          const { tried, ...h } = held![j.id]!, plan: Plan = { ...h, s, job: j, tried: new Set(tried), fixed: true, ...(j.hold ? { started: true } : { again: true }) }; this.plans.set(j.id, plan);
          if (j.hold) (this.parked ??= []).push(() => this.launchPlan(plan, true));
        }
        if (s.back.speaking) { delete s.back.speaking; s.back.reply = [s.back.reply, "The app was closed while voice clips were being made. Some files may exist. Do not make them again without asking."].filter(Boolean).join("\n\n"); }
        (this.parked ??= []).push(() => { this.note(k.id, { k: "back" }); this.begin(s); if (turning && !asked) void this.turn(s, true); else this.settle(s); });
        k.state = "work"; this.store.saveTalk(s, true); continue;
      }
      cut(rest); delete s.back.held; delete s.back.speaking;
      this.lively(s).halt = "quit"; k.state = "done"; this.cutItem(s, "quit", ""); this.store.saveTalk(s, true);
    }
  }
  /** 上次剩下的进程清干净了：把没做完的接上。 */
  carryOn() { const l = this.parked; this.parked = undefined; if (!l || this.closing) return; for (const fn of l) fn(); this.pump(); }
  /** 还有没做完的几段，等人点头的也算：外壳没了，后台靠它决定要不要留下。停着等额度、等你答的不算，存着就行。 */
  going = () => [...this.store.talks.values()].filter((s) => { const l = this.live.get(s.talk.id); return !!(l?.run || l?.starting || l?.voice) || (!!this.parked && s.talk.state === "work") || (!s.talk.away && !l?.halt && s.talk.jobs.some((j) => !j.ext && !isDone(j) && !j.hold)); }).length;
  /** 正在干活的有几段。 */
  busy = () => [...this.store.talks.values()].filter((s) => { const l = this.live.get(s.talk.id); return s.talk.state === "work" && !s.talk.away && (!!(l?.run || l?.starting || l?.voice) || s.talk.jobs.some((j) => !j.ext && !isDone(j) && !j.hold)); }).length;
  /** 这条线是不是真有：主对话，或者某段对话里的子 agent。 */
  known = (id: string) => this.store.talks.has(id) || [...this.store.talks.values()].some((s) => s.talk.ses.some((x) => x.id === id));
  /** 退出：先把现在的样子存下来，再停。停的时候陆续回来的「被叫停了」不记，下次打开才知道哪些没做完。quit：是人要停的，下次打开等他点，不自己接着做。 */
  shut(quit = true) {
    if (this.closing) return;
    if (quit) { this.store.base.quit = true; this.store.saveBase(); }
    this.closing = true; clearInterval(this.timer); this.scanner.acp?.close(); this.desktop?.stop(); this.store.freeze();
    for (const id of [...this.waits.keys()]) this.close(id);
    for (const l of this.live.values()) { l.run?.stop(); l.voice?.abort(); for (const r of l.jobs.values()) r.stop(); }
  }
}
/** 今天的只写几点，别的日子带上日期。 */
const when = (at: number) => { const d = new Date(at), hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; return dayOf(at) === dayOf() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`; };
const overlap = (a: string, b: string) => a === b || a === "" || b === "" || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
