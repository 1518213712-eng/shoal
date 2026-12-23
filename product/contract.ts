// 桌面端支持的额外档位。公共协议的普通档仍是子任务和其他厂商的上限。
import * as Core from "../shared/contract";
import type { Trail } from "./trail";
export * from "../shared/contract";

export type SkillScope = "global" | "project";
export interface PublicSkillSelection {
  name: string; who: string; root?: string; scope?: SkillScope; project?: string; hash?: string; sourceVersion?: string; version?: string;
  file?: string; available: boolean; stale?: boolean; status?: "active" | "stale" | "missing" | "revoked"; addedAt?: number; refreshedAt?: number; revokedAt?: number; priority?: "high";
}
export type ShoalBook = Core.SkillBook & { selected: PublicSkillSelection[]; audit?: PublicSkillSelection[]; sources: Record<string, { who: string; root: string }[]> };

export const CODEX_EFFORTS = [...Core.EFFORTS, "ultra", "persistent"] as const;
export type Effort = (typeof CODEX_EFFORTS)[number];
export type WorkerEffort = Core.Effort;
export const workerEffort = (v: unknown): v is WorkerEffort => Core.EFFORTS.some(e => e === v);
export const EFFORTS: readonly Effort[] = Core.EFFORTS;
export const codexOnly = (e: unknown): e is "persistent" | "ultra" => e === "persistent" || e === "ultra";

export type SpeedTier = "fast" | "priority";
export type Model = Omit<Core.Model, "efforts"> & { efforts?: Effort[]; fast?: SpeedTier };
export type Member = Omit<Core.Member, "models"> & { models: Model[] };
/** 分工表中的子 agent 选项。省略时沿用当前总控回合，fast 也可以显式关掉。 */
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
export type Talk = Selection<Omit<Core.Talk, "leads" | "ses" | "jobs">> & { leads?: Lead[]; ses: Ses[]; jobs: Job[] };
export type Note = Exclude<Core.Note, { k: "lead" }> | Selection<Extract<Core.Note, { k: "lead" }>>;
export type Item = Exclude<Core.Item, { t: "note" }> | (Omit<Extract<Core.Item, { t: "note" }>, "note"> & { note: Note });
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
export type Job = Core.Job & { blocked?: JobBlock; worker?: WorkerChoice; /** 一路上的动静，画航迹、看谁卡住了用。 */ trail?: Trail };

// 只有主对话、模型目录和历史记录携带附加选项。派单和自建成员的协议不变。
export interface Settings extends Core.Settings { preferReuse?: boolean }
export type AppState = Omit<Core.AppState, "members" | "talks" | "settings"> & { members: Member[]; talks: Talk[]; settings: Settings };
type Replace<T> = T extends object ? {
  [K in keyof T]: T[K] extends Core.AppState ? AppState : T[K] extends Core.Talk ? Talk :
    T[K] extends Core.Item ? Item : K extends "members" ? Member[] : T[K]
} : T;
export type Push = Replace<Core.Push> | { t: "thread-reset"; thread: string };
type Base = Core.Calls;
/** 在说过的话里搜到的一处。who 是说话的人，你自己是 me；sub 是派出去的哪件活。 */
export interface Found { talk: string; sub?: string; item: string; at: number; who: string; text: string }
type SkillSet = Base["skills.set"][0] & { scope?: SkillScope; project?: string; refresh?: boolean; public?: boolean };
type SkillAdd = Base["skills.add"][0] & { public?: boolean; scope?: SkillScope; project?: string };
export interface Calls extends Omit<Base, "talk.send" | "talk.plan" | "lanes.set" | "thread" | "talk.unsay" | "settings.set" | "skills.list" | "skills.set" | "skills.add"> {
  "settings.set": [Partial<Settings>, Base["settings.set"][1]];
  /** aside：有题在等你答，可这句是题弹出来之前就在写的，不是回答。题留着，不收掉。 */
  "talk.send": [Omit<Selection<Base["talk.send"][0]>, "lanes"> & { lanes?: WorkerLane[] | null; aside?: boolean }, Base["talk.send"][1]];
  "talk.plan": [Omit<Base["talk.plan"][0], "effort" | "lanes"> & { effort?: Effort; fast?: boolean; ultracode?: boolean; lanes?: WorkerLane[] | null; jobs?: WorkerChange[] }, Base["talk.plan"][1]];
  "lanes.set": [{ lanes: WorkerLane[] }, Base["lanes.set"][1]];
  "talk.unsay": [Base["talk.unsay"][0], { text: string; files?: string[] }];
  /** more：后面还有没列出来的。talks：看过几段对话。 */
  "talk.find": [{ q: string }, { hits: Found[]; more: boolean; talks: number }];
  "thread": [Base["thread"][0], { items: Item[] }];
  "skills.list": [{ project?: string; scope?: SkillScope }, ShoalBook];
  "skills.set": [SkillSet, Base["skills.set"][1]];
  "skills.add": [SkillAdd, Base["skills.add"][1]];
}
// 未读只由完成时间和已读游标决定，与本轮的模型选项无关。
export const unread = Core.unread as (k: Pick<Talk, "state" | "gone" | "seen" | "rounds">) => boolean;

