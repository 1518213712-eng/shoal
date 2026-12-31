// hub.js 的类型。后台的源码要 Node 的类型，官网这边没有，照它的签名写一份窄的。
import type { AppState, Ask, Item, Member, Push, Talk } from "../../../product/contract";
import type { DeskPush } from "../../../product/desk";
import type { TrayFrom } from "../../../product/tray";
import type { MobileReview } from "../../../product/phone";
import type { PhoneDetail, PhoneTalk } from "../../../shared/remote";
type Calls = Record<string, (a: never) => unknown>;
export class DeskSession {
  constructor(o: { state(): Pick<AppState, "members" | "projects" | "talks" | "asks" | "settings">; calls: Calls; subscribe(fn: (p: Push) => void): () => void; thread(id: string): Item[]; cached(id: string): Item[] | undefined; root(project: string): string | undefined; home: string; mac: { name: string; os: string; app: string }; now(): number; log(line: string): void; push(m: { t: "push"; p: DeskPush }): void; tray?: { tray: object; from(): TrayFrom }; clip?: object; power?: Calls; notify?: (op: string, a: never) => Promise<unknown> });
  call(raw: unknown): Promise<{ ok: boolean; data?: unknown; error?: string }>;
  close(): Promise<void>;
}
type Origin = Pick<MobileReview, "face" | "by" | "task"> & { who: string };
export function origin(a: Ask, members: Member[], talk?: Talk): Origin;
export function mobileReview(a: Ask, who: string, project?: string, from?: Origin): MobileReview;
export function accepts(a: MobileReview, ok: boolean, picks?: string[], keep?: "talk" | "always"): boolean;
interface Source { talks: Talk[]; projects: AppState["projects"]; asks: Ask[]; thread(id: string): Item[] | undefined; member(id: string): Member | undefined; now: number }
export function phoneBoard(o: Source): PhoneTalk[];
export function phoneDetail(o: Source, id: string): PhoneDetail | undefined;
