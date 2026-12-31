// 手机 App、手机网页、另一台 Mac 怎么用这台电脑上的群游。设计说明在 docs/pocket.md。
// 三个端说同一种话：对话这一摊直接沿用桌面端的调用（contract.ts 的 Calls），只放行这里列的；
// 画面、鼠标键盘、待确认仍走 shared/remote.ts 和 phone.ts。全程在 shared/secure.ts 的加密通道里。
import type { PhoneJob, PhoneState } from "../shared/remote";
import type { Water } from "../shared/waters";
import type { Calls, Effort, Item, Lang, Member, Mode, Push, QuotaWait, Why, Win } from "./contract";
import type { ExtraCalls, ExtraCan, Reminder } from "./extras";
import type { Clip, TrayItem } from "./tray";
import type { Trail } from "./trail";

/** 电脑在 ok 里报自己会什么。没报的是老版本：客户端把那个入口藏起来，不报错。 */
export type Can = "desk" | "files" | "point" | "power" | "wake" | /** 收得下实体键盘的按下和抬起。 */ "keys" | /** 点得亮、解得开锁，会推 mac。没有它是老版本。 */ "unlock" | /** 收得下 fit，能一直传到电脑原来的像素。没有它是老版本。 */ "crisp" | ExtraCan;

/** 桌面端已有、参数和返回原样沿用的。不在这里的一律拒绝。 */
export const OPEN = [
  "talk.send", "talk.unsay", "talk.stop", "talk.resume", "talk.move", "talk.plan", "talk.set", "talk.find", "job.stop", "file.look",
] as const satisfies readonly (keyof Calls)[];
export type OpenCall = (typeof OPEN)[number];

/** 派出去的一件活。thread 是点开看它自己过程时用的线。 */
export interface DeskJob extends PhoneJob {
  id: string; thread?: string; model?: string; effort?: Effort;
  /** 开工和交回的时间：计时、同一条时间轴上的航迹都靠它。 */ from?: number; to?: number;
  /** 此刻在干什么；交回了是结论的第一句。最多 80 字。 */ now?: string;
  /** 没做完就断了：为什么。这时 state 是 cut。 */ why?: Why;
  /** 额度用完，停在那儿等恢复；until 是预计恢复的时刻，说不准就没有。state 仍是 work，老客户端照「在做」显示。 */ hold?: { until?: number };
  /** 同一件事派给了几个人时，一样的 pair。 */ pair?: string;
  /** 一路上的动静，和桌面画同一道航迹。只在 desk.jobs 和正开着的那段对话的推送里带，左边栏的列表不带。 */ trail?: Trail;
}
/** 派出去的活各有几件：交回、在做、等你确认、等额度、没做完。和桌面的数法一样。 */
export interface JobCount { back: number; work: number; ask: number; held: number; lost: number }
/** 分工里的一格。不写模型或强度就是由总控决定。去重时没写模型的按那位的头一个模型算，和写明了它的是同一格。 */
export interface DeskSlot { who: string; model?: string; effort?: Effort }
/** 一类活派给谁。name 和 hint 只给人看，客户端改分工时不许带回来。 */
export interface DeskLane { id: string; name: string; hint?: string; team: DeskSlot[] }
/** 客户端改分工只说「哪一类、哪几位」，其余一律用电脑自己的。没提到的几类不动。 */
export interface LanePick { id: string; team: DeskSlot[] }
/** 左边栏里的一段对话。比桌面的 Talk 少得多：几百段一起推，只带列表用得着的。 */
export interface DeskTalk {
  id: string; project: string; title: string;
  /** face 是用哪家的官方图标；boss 是总控的名字，who 是它的成员 id。 */
  face: string; boss: string; who: string; model?: string; effort?: Effort; perm: Mode;
  /** 接着说时原样回传，已有对话不能切换分工模式。 */
  mode?: "solo" | "split";
  /** 电脑上开着的两样。客户端发话时原样带回，不然发一句就把它关了。 */ fast?: true; ultracode?: true;
  /** 这段对话自己的分工，单独做时也带；没带就是照分工表。 */ lanes?: DeskLane[];
  /** lanes 是照分工表记下的，人没在这段对话里调过，手机不标「已调整」。老版本的电脑不带，照旧跟分工表比。 */ stock?: true;
  /** hold：在等额度恢复，不用你做什么。 */
  state: PhoneState | "hold";
  /** 此刻在干什么；等你时是问的什么；断了时是为什么。最多 80 字。 */
  now?: string;
  /** 正在做：这一回合从什么时候开始；其余：最后一次有动静的时间。 */
  since: number;
  /** 这一回合从什么时候开始。做完或断了才不带；等你点头、等额度时也带着。计时看它，排序看 since。 */ from?: number;
  /** 断了：为什么。 */ why?: Why;
  unread?: true; gone?: "archived"; wait?: QuotaWait;
  jobs: DeskJob[]; more?: number;
  /** 全部的活按状态数，一件都没有就不带。jobs 只有前四件，数字一律看这里。 */ count?: JobCount;
  end?: string;
  /** 总控自己的上下文用了多少、一共多少，输入框里那个用量圈。还不知道总量就都不带。 */ used?: number; cap?: number;
}
export interface DeskMember {
  kind?: "sub" | "api"; plan?: string; spent?: number;
  money?: { left?: number; unit?: string; at?: number; note?: string };
  quota?: { at?: number; need?: boolean; none?: boolean };
  refreshing?: boolean; refreshError?: { at?: number; why?: string };
  /** 电脑当地最近七天，含今天，从旧到新。 */
  days?: number[];
  id: string; name: string; face: string; ready: boolean; /** ready 为假时是哪一种：没登录、没装、正在检查、用不了。 */ state?: Member["state"]; /** 能当总控。 */ lead?: true;
  wins?: Win[]; /** 头一个是没写模型时用的。自建成员只有自己那个。 */ models: { id: string; name: string; efforts?: Effort[] }[];
}
export interface Desk {
  sendId?: boolean;
  quota?: boolean;
  mac: { name: string; os: string; app: string };
  /** 电脑上选的语言、水色、明暗。客户端没自己改过就跟着用。 */
  lang: Lang; water?: Water; night: boolean; /** 回复正文用哪套字体，没带当 serif，和桌面设置里那一项一样。 */ font?: "serif" | "sans" | "system";
  projects: { id: string; name: string; boss: string; pinned?: boolean; /** 最近一次有动静的时间：置顶的在前，其余新的在前，和桌面一样。 */ at?: number }[];
  talks: DeskTalk[]; members: DeskMember[];
  /** 分工表，每段对话的默认值。没带的是老版本（0.3.4 和更早）：客户端不显示分工面板，也不许发 lanes 和 talk.plan 的 mode，多一样它整句不收。 */ lanes?: DeskLane[];
}
/**
 * 正文或步骤被截短时带 cut，原始 id 和 add 的 from 不变。
 * on 只在 memo 上带：这一条还在共同记忆里。
 * 我说的那句（me）带 sid，就是发送时交的编号：手机只凭它认送到。0.3.4 和更早的电脑不带。
 */
export type DeskItem = Item & { cut?: true; on?: true };
/** 变了哪块推哪块。正文沿用桌面的 item、add、step，只推正开着的那一段。 */
export type DeskPush =
  | ({ t: "desk" } & Partial<Omit<Desk, "talks">>)
  | { t: "talk"; talk: DeskTalk } | { t: "talk-gone"; id: string }
  /** 不带 old 的接到末尾，挪到末尾的会先来一条 item-gone；带 old 的原地换，手里没有就不理。 */
  | { t: "item"; thread: string; item: DeskItem; old?: true }
  | (Extract<Push, { t: "item-gone" | "add" | "step" | "thread-reset" }> & { cut?: true })
  /** 电脑马上要睡或关机：接下来断线是正常的，照这个说，别写「连不上」。undo 是没做成，还连着。restart 只有老版本会发。 */
  | { t: "away"; do: "sleep" | "restart" | "off"; undo?: true }
  /** 屏幕黑没黑、锁没锁，画面断没断。连上时说一次，之后变了就说。lost 是采不到画面，电脑自己在重试，连接不受影响。 */
  | { t: "mac"; dark: boolean; locked?: boolean; picture?: "lost" }
  | { t: "tray"; item: TrayItem } | { t: "tray-gone"; id: string }
  /** 电脑上刚复制的。 */
  | { t: "clip"; clip: Clip }
  /** App 在后台连着时才发：由它在本机弹一条提醒。同一个 id 只弹一次。talk 是点开落在哪段对话。 */
  | { t: "note"; id: string; kind: Reminder | "test"; title: string; body: string; talk?: string };

/** 只放点得回来的，外加关机。真睡着、重启都要有人到电脑前才回得来，所以没有。 */
export type PowerDo = /** 点亮屏幕 */ "light" | "lock" | /** 只熄屏，电脑醒着 */ "dark" | "off";
export interface PowerState {
  laptop: boolean; ac: boolean; battery?: { left: number; charging: boolean };
  locked?: boolean; dark?: boolean; /** 开机时间。 */ up: number;
  /** 开着磁盘加密：重启、开机后要有人输一次密码，群游才跑得起来。 */ vault: boolean;
  /** 「随时连得上」：屏幕可以黑，电脑不睡。默认开。 */ awake: boolean;
  /** 在电脑上允许过群游关机。没允许过，远程的关机换成「要在电脑上点一次」。 */ allowed?: boolean;
  /** 上一版装的定时助手还在这台电脑上。只有电脑自己的界面要管它。 */ old?: true;
  /** 叫醒它要用的网卡地址。客户端记下来，它睡着以后还用得上。 */ nets: { name: string; mac: string; wired: boolean }[];
}

/** 只给远程用的。 */
export interface DeskCalls {
  "member.check": [{ id: string }, object];
  /** 回一份左边栏要的全部，之后有变化就推。lang 是客户端自己选的语言：之后给它的状态、报错、待确认都用它说，换了语言再叫一次。 */
  "desk.open": [{ lang?: Lang }, Desk];
  "desk.close": [object, object];
  /** 一段对话或一件活的内容，从新往旧一页页取；before 是手里最早那条的 id。取第一页就算打开了它。
   * 读这一页期间的变化已经并在里面，之后的才推；推送不会赶到回包前面。 */
  "desk.thread": [{ id: string; before?: string }, { items: DeskItem[]; more: boolean }];
  /**
   * 看这段对话里的一个文件：改过的、话里提到过的项目文件，和自己发的附件，跟 file.pick 能存的一样。diff 只有改过的才有。
   * 太长只给开头，cut 为 true。image 是 JPEG data URL。不在了、看不了的，error 里直说。
   */
  "desk.file": [{ talk: string; path: string; want: "diff" | "text" | "image" }, { text?: string; image?: string; cut?: boolean }];
  /** 手机上的照片、文件一块一块送过来；data 用标准 base64，size 和 from 数原始字节，最后一块回存好的路径，发话时放进 files。 */
  "desk.put": [{ id: string; name: string; size: number; from: number; data: string; last?: true }, { path?: string; /** 最后一块带：电脑收到的整个文件的 SHA-256，十六进制。 */ sum?: string }];
  /** 断线重连后问这一份收到了多少字节，从那儿接着传；没有就是 0。只认同一次配对或同一台记住的设备，留 10 分钟。 */
  "desk.put.at": [{ id: string }, { at: number }];
  /** 不传了：收到一半的删掉；刚收完、还没发进对话也没放进中转站的也删掉。 */
  "desk.put.drop": [{ id: string }, object];
  /** 这段对话派出去的全部活，新的在前，一页最多 PAGE 件，连航迹在内不超过一帧。before 是手里最后那件的 id。 */
  "desk.jobs": [{ talk: string; before?: string }, { jobs: DeskJob[]; more?: true }];
  /** 这段对话改过的全部文件，最近改的在前，最多 500 个。path 能直接给 desk.file 和 file.pick。 */
  "desk.files": [{ talk: string }, { files: { path: string; add?: number; del?: number; gone?: true }[]; more?: true }];
  "power.state": [object, PowerState];
  "power.do": [{ do: PowerDo }, object];
  /** 屏幕先点亮，再把登录密码打进锁屏里。密码只在这一次用，电脑不存、不记日志。没解开就回一句给人看的原因。 */
  "power.unlock": [{ pass: string }, object];
  "power.awake": [{ on: boolean }, object];
  /** 替客户端叫醒同一个局域网里的另一台 Mac。sent 是发出去几个包，不代表它醒了。 */
  "wake": [{ macs: string[] }, { sent: number }];
}
/**
 * 手机改分工：只收成员、模型和强度，null 是恢复默认。文字带不进来，免得有人往给总控的说明里塞话。
 * mode 只认 split 和 solo，已有的对话随时能换；这段的总控当不了总控时不能换成 split。
 * 一类里同一位同一个模型只能有一格，重了整个不收。
 * 单独做的不收分工，只有新开一段例外：先存着，切到 split 时用它。
 */
type Picking<K extends "talk.send" | "talk.plan"> = [Omit<Calls[K][0], "lanes"> & { lanes?: LanePick[] | null }, Calls[K][1]];
export type RemoteCalls = Omit<Pick<Calls, OpenCall>, "talk.send" | "talk.plan"> & { "talk.send": Picking<"talk.send">; "talk.plan": Picking<"talk.plan"> } & DeskCalls & ExtraCalls;
export type RemoteCall = keyof RemoteCalls;

/** 客户端 → 电脑。n 每次连接从 1 数起，回话带同一个 n。 */
export type CallMsg = { [K in RemoteCall]: { t: "call"; n: number; do: K; arg: RemoteCalls[K][0] } }[RemoteCall];
/** 电脑 → 客户端。error 是给人看的一句话，不带路径和内部细节。 */
export type BackMsg = { t: "back"; n: number; ok: true; data: unknown } | { t: "back"; n: number; ok: false; error: string };
export interface PushMsg { t: "push"; p: DeskPush }

/** 一帧明文最多这么大。超了由网关截短正文，不拆包。 */
export const FRAME_MAX = 256 * 1024;
/** 一页几条。 */
export const PAGE = 40;
