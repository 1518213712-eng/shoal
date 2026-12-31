import os from "node:os";
import { syncRules } from "../../spread";
import { Desktop, runCommand, type RunCommand } from "../../outside/desktop";
import { Refresh } from "../../outside/refresh";
import { Protocol } from "../../outside/protocol";
import { Scanner, type Session } from "../../outside/scan";
import path from "node:path";
import {
  CODEX_EFFORTS,
  type Ask,
  type Effort,
  type WorkerEffort,
  type Job,
  type Member,
  type Mode,
  type Push,
  type Reply,
  type Settings,
  type Sync,
  type Slot,
  type Why,
} from "../../../../product/contract";
import { setLang, t } from "../../../../product/i18n";
import type { Accounts } from "../../accounts/accounts";
import { type Run, type RunOpts } from "../../engine/types";
import { type Clip } from "../../accounts/speech";
import { Skills } from "../../skills/skills";
import { skillList } from "../prompts";
import { dayOf, Store, type Delivery, type Native, type Saved } from "../store";

export type Members = Pick<Accounts, "members" | "left" | "spent" | "launch" | "check"> &
  Partial<Pick<Accounts, "modelLeft" | "modelWindows" | "expired" | "barred" | "fresh" | "draw" | "speaker" | "speak">>;
export interface PoolOpts {
  env?: NodeJS.ProcessEnv;
  command?: RunCommand;
  dir: string;
  accounts: Members;
  start(o: RunOpts): Run;
  quotaStarted?(talk: string, job?: string): void;
  push(p: Push): void;
  log?(s: string): void;
  /** 多久一点动静都没有算卡住（毫秒）。 */ stall?: number;
  /** 等额度时多久看一次（毫秒）。 */ tick?: number;
  /** 测试里换成假的。 */ reload?: Refresh;
}

export const MIN = 60000,
  DAY = 1440 * MIN;
export const DISCOVER = new Set(["claude", "codex", "grok", "opencode"]);
/** 本机订阅用各家命令行自己的 MCP 配置，API 账号必须隔离。 */
export const userMcpFor = (m: Member | undefined): boolean => m?.kind === "sub";
/** 没有窗口信息时的默认值，也是子会话估算上限。 */
export const WINDOW = 200000;
/** 子 agent 续用旧对话的门槛：缓存还热着（十分钟内用过）可以长一点；凉了整段都要重新写进缓存，不如带着结论新开。 */
export const WARM = 100000,
  COLD = 40000;
export const PER_TALK = 6,
  ALL = 8,
  RESULT = 400;
export const CONTINUE_PROMPT =
  "You were interrupted. Continue from what is already done. Look at what is already done, then continue the job.";

export const delivery = ({ model, effort, perm, fast, ultracode }: Delivery): Delivery => ({
  model,
  effort,
  perm,
  fast: !!fast,
  ultracode: !!ultracode,
});
export const sameDelivery = (a: Delivery, b: Delivery) =>
  a.model === b.model && a.effort === b.effort && a.perm === b.perm && !!a.fast === !!b.fast && !!a.ultracode === !!b.ultracode;
/** 正在做的这一轮能不能收这句话。换模型、强度、快慢都能收，新设置从下一轮算起；权限变了、要新开 ultracode 的不行，那等于临时改了这一轮的放行范围。 */
export const fitsTurn = (active: Delivery, next: Delivery) => active.perm === next.perm && (!next.ultracode || !!active.ultracode);
// 额度等待和重试也会占用 Run 的位置，只有真正启动过的引擎才有目录身份。
export const runFolders = new WeakMap<Run, {dev:number; ino:number; mine:Set<string>}>();

export interface Live {
  stable?: NodeJS.Timeout;
  retries: Map<string, number>;
  /** 说不清原因、一个字没回就断了的次数。 */ odd?: number;
  waits: Map<string, { cancel(): void; retry(): void }>;
  active?: Delivery;
  dispatchOff?: boolean;
  /** 只属于当前引擎进程，旧进程的目录查询可能晚于下一轮返回。 */
  dispatching?: { signal: AbortSignal; count: number };
  ownSteps?: number;
  /** 只在同一次请求的手动停止与继续之间保留，工具调用编号只在原进程内去重。 */
  guidance?: { steps: number; nextCheck: number; attempts: number; confirmed: number };
  priorJobs?: Set<string>;
  run?: Run;
  starting?: boolean;
  halt?: Why;
  cancelQuota?: (reason: string) => void;
  jobs: Map<string, Run>;
  /** 要停的活，和谁要停的。 */ stop: Map<string, Why>;
  files: Set<string>;
  /** 插进去了、它还没说读到的话。 */ unheard: string[];
  /** 正在生成配音。 */ voice?: AbortController;
}
export interface RoutingNote {
  who: string;
  reused: boolean;
  alternate?: string;
  insteadOf?: string;
  swaps: number;
}
// held 在交回时删除。返工还需要当时的授权范围和实际强度，不能从改过的文件或后来复用的会话推断。
declare module "../store" {
  interface Held {
    handoff?: string;
    previousHandoff?: string;
  }
  interface Back {
    briefs?: Record<string, { writes: string[]; look: boolean; effort: Effort; source?: string }>;
  }
}
export interface Plan {
  /** 待交接。空串表示已切会话但没有步骤，不能按原地续做处理。 */
  handoff?: string;
  /** 已交接的内容只在下一次换人时合并。 */
  previousHandoff?: string;
  sleeping?: boolean;
  /** 同 Live.odd。 */ odd?: number;
  quotaAsk?: { running: boolean; answer(choice: QuotaChoice): void };
  quotaReady?: boolean;
  stopMessage?: string;
  perm?: Mode;
  resume?: string;
  direct?: boolean;
  skillFiles?: string[];
  job: Job;
  s: Saved;
  slot: Slot;
  spare: Slot[];
  look: boolean;
  writes: string[];
  started?: boolean;
  /** 换过人的不再换回去。 */ tried: Set<string>;
  /** 你选过等恢复：再断就接着等，不重复问。 */ asked?: boolean;
  /** 应用中途退出前已经派出去的：重新开头时说一声。 */ again?: boolean;
  /** 停着等额度时，从外面叫它换人。 */ move?: () => void;
  /** 用户明确继续或应用恢复时，固定原成员和会话。 */ fixed?: boolean;
}
export type QuotaChoice = { do: "wait" | "move" | "stop"; target?: string; said?: string };

export const isDone = (j: Job) => j.state === "done";
export function skillUpdate(old: Native["told"], next: ReturnType<typeof skillList>) {
  if ((old?.skills ?? "") !== next.text) return next.text || "<skills>None enabled.</skills>";
  if (old?.revision && next.revision && old.revision !== next.revision)
    return "<skills>Catalog sources changed. Recheck relevant skills with read_skill before using them.</skills>";
  return "";
}
export const bad = (m: string): never => {
  throw new Error(m);
};
export type LooseSlot = Omit<Slot, "effort"> & { effort?: Effort; fast?: boolean; codexEffort?: Exclude<Effort, WorkerEffort> };
export const looseSlot = (s: unknown): LooseSlot => s as LooseSlot;
export const validEffort = (v: unknown): v is Effort => CODEX_EFFORTS.some(e => e === v);
export const slotEffort = (s: unknown): Effort | undefined => {
  const x = looseSlot(s);
  const effort = x.codexEffort ?? x.effort;
  return validEffort(effort) ? effort : undefined;
};

/** 今天的只写几点，别的日子带上日期。 */
export const when = (at: number) => {
  const d = new Date(at),
    hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return dayOf(at) === dayOf() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
};
export const overlap = (a: string, b: string) => a === b || a === "" || b === "" || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
export class PoolState {
  spread: ReturnType<typeof syncRules> = [];
  readonly store: Store;
  asks: Ask[] = [];
  readonly waits = new Map<string, (r: Reply | undefined) => void>();
  // 删除项目后，运行态随最后一个还在收尾的回调一起释放。
  readonly live = new WeakMap<Saved, Live>();
  /** 等人点头的配音：问题的 id → 要生成的几段。 */
  readonly voices = new Map<string, Clip[]>();
  readonly quotaChecks = new Map<string, Promise<void>>();
  readonly autoLeads = new Set<Saved>();
  pumping = false;
  readonly plans = new Map<string, Plan>();
  readonly o: Required<Omit<PoolOpts, "reload">> & Pick<PoolOpts, "reload">;
  readonly skills: Skills;
  readonly scanner: Scanner;
  readonly desktop?: Desktop;
  /** 说完一轮刷新 Claude 桌面端；桌面端的登记在哪。 */
  readonly reload?: Refresh;
  readonly root: string;
  closing = false;
  /** 上次没做完、等着自动接上的。后台把上次剩下的进程清干净了才接（carryOn）。 */
  parked?: (() => void)[];
  readonly progress = new Map<string, Sync>();
  readonly checkpoints = new Map<Saved, Promise<void>>();
  readonly watching = new Map<Saved, Session>();
  timer?: NodeJS.Timeout;
  following = false;
  spendTimer?: NodeJS.Timeout;
  // 用户输入必须在提交后才能广播。同步写入期间没有其他回合穿插。
  private staged?: Push[];
  stage(save: () => boolean) {
    const pushes: Push[] = [];
    this.staged = pushes;
    let ok: boolean;
    try { ok = save(); } finally { delete this.staged; }
    if (ok) for (const p of pushes) this.o.push(p);
    return ok;
  }
  constructor(o: PoolOpts) {
    this.o = { env: process.env, command: runCommand, quotaStarted: () => {}, log: () => undefined, stall: 5 * MIN, tick: 2000, ...o };
    const { env, command } = this.o;
    this.scanner = new Scanner(env, command, new Protocol(o.accounts), o.dir);
    const home = env.HOME || os.homedir();
    this.skills = new Skills(home, o.dir);
    if (
      env.SHARK_DESKTOP_AUTO === "1" ||
      (env.SHARK_DESKTOP_AUTO !== "0" && !process.env.VITEST && o.dir === path.join(home, ".sharkpool"))
    ) {
      this.desktop = new Desktop(
        env.SHARK_DESKTOP_ROOT || path.join(home, "Library/Application Support/Claude/claude-code-sessions"),
        command,
      );
    }
    // 真去点用户的 Claude 窗口：只在用户自己的数据目录下跑的那一份才做，测试和临时目录一律不做
    this.reload =
      o.reload ??
      (env.SHARK_DESKTOP_AUTO !== "0" && !process.env.VITEST && o.dir === path.join(home, ".sharkpool")
        ? new Refresh({ home, log: this.o.log })
        : undefined);
    void this.reload?.check?.().catch(() => undefined);
    this.root = env.SHARK_DESKTOP_ROOT || path.join(home, "Library/Application Support/Claude/claude-code-sessions");
    this.store = new Store(o.dir, p => this.staged ? this.staged.push(p) : o.push(p), this.o.log);
    setLang(this.store.base.settings.lang);
  }
  get settings(): Settings {
    return this.store.base.settings;
  }
}

export function lively(ctx: PoolState, s: Saved): Live {
  const current = ctx.live.get(s);
  if (current) return current;
  const live: Live = { retries: new Map(), waits: new Map(), jobs: new Map(), stop: new Map(), files: new Set(), unheard: [] };
  ctx.live.set(s, live);
  return live;
}

export function getSaved(ctx: PoolState, id: string | undefined): Saved {
  return (id ? ctx.store.talks.get(id) : undefined) ?? bad(t("未找到该对话"));
}
