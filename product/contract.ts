// 桌面端支持的额外档位。公共协议的普通档仍是子任务和其他厂商的上限。
import * as Core from "../shared/contract";
import type { RemoteState } from "../shared/remote";
import type { DeskCalls } from "./desk";
import type { TrayLocal, TrayRow } from "./tray";
import type { Trail } from "./trail";
export * from "../shared/contract";
declare module "../shared/contract" {
  interface Project { diskProblem?: string }
}

export type Ask = Core.Ask & { /** 合并询问仍用 job 指向第一件，兼容旧界面。 */ jobs?: string[]; batch?: "failure" | "quota" };

export type SkillScope = "global" | "project";
export interface PublicSkillSelection {
  name: string; who: string; root?: string; scope?: SkillScope; project?: string; hash?: string; sourceVersion?: string; version?: string;
  file?: string; available: boolean; stale?: boolean; status?: "active" | "stale" | "missing" | "revoked"; addedAt?: number; refreshedAt?: number; revokedAt?: number; priority?: "high";
}
export type ShoalBook = Core.SkillBook & { skipped?: number; selected: PublicSkillSelection[]; audit?: PublicSkillSelection[]; sources: Record<string, { who: string; root: string }[]> };

export const validSendId = (sid: unknown): sid is string => typeof sid === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(sid);
export const newSendId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");

export const CODEX_EFFORTS = [...Core.EFFORTS, "ultra", "persistent"] as const;
export type Effort = (typeof CODEX_EFFORTS)[number];
export type WorkerEffort = Core.Effort;
export const workerEffort = (v: unknown): v is WorkerEffort => Core.EFFORTS.some(e => e === v);
export const EFFORTS: readonly Effort[] = Core.EFFORTS;
export const codexOnly = (e: unknown): e is "persistent" | "ultra" => e === "persistent" || e === "ultra";

export type SpeedTier = "fast" | "priority";
export type Model = Omit<Core.Model, "efforts"> & { efforts?: Effort[]; fast?: SpeedTier };
export type Member = Omit<Core.Member, "models"> & {
  models: Model[];
  refreshing?: boolean;
  queued?: boolean;
  refreshError?: { at: number; why: string };
  quotaSite?: import("../shared/web").Site;
};
/** 清单还没到时保留旧设置，实际派活仍须核对当前模型。 */
export function savedWorkerEffort(base: Member | undefined, model: string, effort?: Effort) {
  if (!effort || !base?.models.length) return effort;
  const levels = base.models.find(m => m.id === model)?.efforts;
  if (!levels?.length) return effort;
  if (codexOnly(effort) && (base.kind !== "sub" || base.harness !== "codex")) return;
  return levels.includes(effort) ? effort : undefined;
}
/** 子任务只继承普通档位，fast 也可以显式关掉。 */
export type WorkerSlot = Omit<Core.Slot, "effort"> & { effort?: Effort; fast?: boolean };
export type WorkerLane = Omit<Core.Lane, "team" | "spare"> & { team: WorkerSlot[]; spare: WorkerSlot[] };
export interface WorkerChoice { model?: string; effort?: Effort; fast?: boolean }
/** 只改一件尚未完成的活。null 表示清除这一项，恢复继承。 */
export interface WorkerChange { job: string; model?: string | null; effort?: Effort | null; fast?: boolean | null }
/** 只有桌面窗口读得到。local 是渠道原来的本机地址，target 是用户确认过的目标。 */
/** ultracode 只跟主对话走：开着时 Claude 自己编排工作流。派出去的活和分工表都没有这一项。 */
type Selection<T> = Omit<T, "effort"> & { effort: Effort; fast?: boolean; ultracode?: boolean };
export type Lead = Selection<Core.Lead>;
/** 子 agent 的历史记录保存速度和 Codex 专属档位。公共 effort 字段保持兼容，避免改变派单协议。 */
export type Ses = Core.Ses & { fast?: boolean; codexEffort?: Exclude<Effort, WorkerEffort> };
/** until 是官方恢复时间，retry 是下一次查询的墙上时间。旧任务可能只有 until。 */
export interface QuotaWait { until?: number; retry?: number; source?: string }
export type Talk = Selection<Omit<Core.Talk, "leads" | "ses" | "jobs">> & { leads?: Lead[]; ses: Ses[]; jobs: Job[]; quotaWait?: QuotaWait; pause?: import("./pause").Pause };
export type Note = Exclude<Core.Note, { k: "lead" }> | Selection<Extract<Core.Note, { k: "lead" }>>;
/** 我说的那句带着发送编号：手机凭它认哪一句已经送到，不比文字。旧记录没有。 */
type Mine = Extract<Core.Item, { t: "me" }> & { sid?: string; /** 能插进这一轮，但带着的新模型、强度要到下一轮才用上。 */ later?: true };
export type Item = Exclude<Core.Item, { t: "note" | "me" }> | Mine | (Omit<Extract<Core.Item, { t: "note" }>, "note"> & { note: Note });
export type ItemOf<T extends Item["t"]> = Extract<Item, { t: T }>;
/** Codex 子任务失败后保持在原成员上的信息。它会随任务记录保存，避免恢复时猜测成员或重建成候补。 */
export interface JobBlock {
  who: string;
  model: string;
  session: string;
  effort: Effort;
  fast?: boolean;
  why: Core.Why;
  error?: string;
  at: number;
}
/** 派活记录的桌面扩展字段。旧记录没有这些字段时仍按 Core.Job 读取。 */
export type Job = Core.Job & { hold?: QuotaWait; blocked?: JobBlock; worker?: WorkerChoice; /** 一路上的动静，画航迹、看谁卡住了用。 */ trail?: Trail };

// 只有主对话、模型目录和历史记录携带附加选项。派单和自建成员的协议不变。
export interface Settings extends Core.Settings { preferReuse?: boolean }
/** near：在同一个 Wi‑Fi 里等着记住的 App 和 Mac。here 是眼下这个网络打开了没有，open 是门真的开着；没连着能用的网络时不带。 */
export type Remote = Omit<RemoteState, "phone" | "devices"> & { /** kind 没有的是网页。 */ devices: (RemoteState["devices"][number] & { kind?: "app" | "mac" })[]; near?: { here: boolean; open: boolean }; /** 有几台正显示着配对码，等电脑上输。 */ codes?: number; phone?: NonNullable<RemoteState["phone"]> & { kind?: "app" | "mac"; /** 这台能「允许并记住」：走固定地址的都能，局域网里只有 App 和 Mac 能。 */ keepable?: true } };
export type AppState = Omit<Core.AppState, "members" | "talks" | "settings" | "remote" | "asks"> & { asks: Ask[]; members: Member[]; talks: Talk[]; settings: Settings; remote: Remote };
type Replace<T> = T extends object ? {
  [K in keyof T]: T[K] extends Core.AppState ? AppState : T[K] extends Core.Talk ? Talk :
    T[K] extends Core.Item ? Item : K extends "members" ? Member[] : T[K]
} : T;
export type Push = Exclude<Replace<Core.Push>, { t: "item" }> | { t: "thread-reset"; thread: string }
  /** old：原地换掉旧的一条，不是新来的。只取了末尾一页的界面据此分得清没取到的旧条目。 */
  | { t: "item"; thread: string; item: Item; old?: true }
  /** 同一段对话再推时只发变了的：set 里的字段换掉，drop 里的去掉，jobs 按 id 换掉或接在后面。job.task 不带。 */
  | { t: "talk-part"; id: string; set: Partial<Talk>; drop?: string[]; jobs?: Job[] }
  | { t: "tray"; item: TrayRow } | { t: "tray-gone"; id: string };
/** 正文的一页，按先后排。more：前面还有。lost：before 那条已经不在了，从末尾重新取。 */
export interface ThreadPage {
  items: Item[]; more?: boolean; lost?: boolean;
  /** 还在排队、又不在这一页里的话。 */ wait?: Item[];
  /** 从 from 开始的这一轮，在这一页之前已经走了几步。 */ steps?: { from: number; n: number };
}
type Base = Core.Calls;
/** 在说过的话里搜到的一处。who 是说话的人，你自己是 me；sub 是派出去的哪件活。 */
export interface Found { talk: string; sub?: string; item: string; at: number; who: string; text: string }
type SkillSet = Base["skills.set"][0] & { scope?: SkillScope; project?: string; refresh?: boolean; public?: boolean };
export interface SkillConflict { old: string; next: string; key: string }
type SkillAdd = Base["skills.add"][0] & { replace?: SkillConflict; public?: boolean; scope?: SkillScope; project?: string };
export interface Calls extends TrayLocal, Omit<Base, "member.check" | "talk.stop" | "talk.send" | "talk.plan" | "lanes.set" | "thread" | "talk.unsay" | "settings.set" | "skills.list" | "skills.set" | "skills.add"> {
  "member.check": [{ soft?: boolean; id?: string }, object];
  /** 同一家可能同时排着命令行和桌面应用两件，停的是哪一件要说清。 */
  "tool.stop": [{ who: string; form?: "app" | "cli" }, object];
  "talk.stop": [{ talk: string; waitOnly?: boolean }, object];
  "settings.set": [Partial<Settings>, Base["settings.set"][1]];
  /** aside：有题在等你答，可这句是题弹出来之前就在写的，不是回答。题留着，不收掉。 */
  "talk.send": [Omit<Selection<Base["talk.send"][0]>, "lanes"> & { lanes?: WorkerLane[] | null; aside?: boolean; sid?: string }, Base["talk.send"][1]];
  /** mode：这段对话改成分工或单独，随时能换。 */
  "talk.plan": [Omit<Base["talk.plan"][0], "effort" | "lanes"> & { effort?: Effort; fast?: boolean; ultracode?: boolean; mode?: "split" | "solo"; lanes?: WorkerLane[] | null; jobs?: WorkerChange[] }, Base["talk.plan"][1]];
  "lanes.set": [{ lanes: WorkerLane[] }, Base["lanes.set"][1]];
  "talk.unsay": [Base["talk.unsay"][0], { text: string; files?: string[] }];
  /** more：后面还有没列出来的。talks：看过几段对话。 */
  "talk.find": [{ q: string }, { hits: Found[]; more: boolean; talks: number }];
  "thread": [{ id: string; before?: string; limit?: number }, ThreadPage];
  "skills.list": [{ project?: string; scope?: SkillScope }, ShoalBook];
  "skills.set": [SkillSet, Base["skills.set"][1]];
  "skills.add": [SkillAdd, Base["skills.add"][1] & { conflict?: SkillConflict }];
  // 这台电脑自己的界面用。手机和别的 Mac 走 desk.ts 里同名的那几个，不走这里。
  "power.state": DeskCalls["power.state"];
  "power.awake": DeskCalls["power.awake"];
  /** 上一版装的定时助手：弹一次系统的管理员授权，拆干净。 */
  "power.clean": [object, object];
  /** 远程关机要系统允许一次，趁人在电脑前先问掉。ok 是系统答应了。 */
  "power.allow": [object, { ok: boolean }];
  /** 眼下这个 Wi‑Fi 里，要不要一直等着记住的 App 和 Mac。每个网络各记各的，到了别处不开门。 */
  "remote.near": [{ on: boolean }, object];
  /** 手机上显示的 6 位数字，在电脑上输进来就连上并记住它。none 没有哪台在等这个码，off 眼下没开着门。 */
  "remote.pair": [{ code: string }, { name: string } | { no: "none" | "off" }];
}
// 未读只由完成时间和已读游标决定，与本轮的模型选项无关。
export const unread = Core.unread as (k: Pick<Talk, "state" | "gone" | "seen" | "rounds">) => boolean;

