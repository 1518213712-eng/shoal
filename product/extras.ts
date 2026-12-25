// 对话和画面之外的几样：提醒、传文件，还有中转站和剪贴板（在 tray.ts）。
// 设计说明在 docs/pocket.md。和 desk.ts 走同一个 call / back，各自在 can 里报。
import type { ClipCalls, TrayCalls } from "./tray";

/** tray 是中转站加剪贴板。 */
export type ExtraCan = "notify" | "tray";

/** ask 等你点头，done 做完了，cut 断了，quota 额度恢复接着做了，battery 干着活快没电了。 */
export type Reminder = "ask" | "done" | "cut" | "quota" | "battery";
/**
 * 两条路，都是系统自己的弹窗，不经过别家应用。
 * app：App 放到后台也连着，有事推 note，由它在本机弹。web：网页加到主屏幕后走系统的网页推送。
 */
export interface NotifyCalls {
  /** key 是网页订阅推送要用的公钥。way 没有就是还没开。 */
  "notify.state": [object, { key: string; on: Reminder[]; way?: "web" | "app" }];
  "notify.web": [{ endpoint: string; p256dh: string; auth: string }, object];
  "notify.app": [object, object];
  "notify.set": [{ on: Reminder[] }, object];
  /** 10 秒后发一条，留出锁上手机的工夫。 */
  "notify.test": [object, object];
  "notify.off": [object, object];
}

/** 能取走的一个东西。ref 只在这次连接里有效，几分钟后作废，看不出路径。 */
export interface Parcel { name: string; size: number; ref: string }
export interface CarryCalls {
  /** 要把对话里提到的、项目里的文件存到手机，先拿 ref。 */
  "file.pick": [{ talk: string; path: string }, Parcel];
  /** 最后一块带 sum：整个文件的 SHA-256，十六进制。 */
  "file.get": [{ ref: string; from: number }, { data: string; last?: true; sum?: string }];
}
export type ExtraCalls = NotifyCalls & CarryCalls & TrayCalls & ClipCalls;
export type ExtraCall = keyof ExtraCalls;
