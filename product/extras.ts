// 口袋群游后加的四样：窗口排成竖屏、提醒、夜里叫醒接着做、文件和剪贴板互传。
// 设计说明在 docs/pocket.md 第八节。和 desk.ts 走同一个 call / back，各自在 can 里报。

export type ExtraCan = "windows" | "notify" | "night" | "clip";

/** 电脑上的一个窗口。id 是系统的窗口号，关了再开会变。 */
export interface DeskWindow {
  id: number; app: string; title: string;
  /** 在哪块屏幕上。w、h 是点，不是像素。 */ display: string; w: number; h: number;
  /** 最前面的那个。 */ front?: true;
  /** 正按手机比例排着。 */ fitted?: true;
}
export interface WindowCalls {
  "windows.list": [object, { list: DeskWindow[] }];
  /** 小图，JPEG 的 base64，长边 320。拿不到就不带。 */
  "windows.thumb": [{ id: number }, { image?: string }];
  "windows.focus": [{ id: number }, object];
  /** 按 w:h 的比例排好，并且只看它。回真正排成了多大：有的应用缩不了那么窄。 */
  "windows.fit": [{ id: number; w: number; h: number }, { w: number; h: number }];
  /** 放回原来的位置和大小，回到看整块屏幕。 */
  "windows.back": [object, object];
}

/** ask 等你点头，done 做完了，cut 断了，quota 额度恢复接着做了，battery 干着活快没电了。 */
export type Reminder = "ask" | "done" | "cut" | "quota" | "battery";
export interface NotifyCalls {
  /** key 是网页订阅推送要用的公钥。way 没有就是还没开。 */
  "notify.state": [object, { key: string; on: Reminder[]; way?: "web" | "bark" }];
  "notify.web": [{ endpoint: string; p256dh: string; auth: string }, object];
  /** Bark 是别人做的提醒应用，App 没有付费开发者账号时靠它收。server 不写就用官方的；encryptionKey 是 Bark 里填的 16 位密钥，有它才带对话名。 */
  "notify.bark": [{ key: string; server?: string; encryptionKey?: string }, object];
  "notify.set": [{ on: Reminder[] }, object];
  "notify.test": [object, object];
  "notify.off": [object, object];
}

export interface NightCalls {
  /** 不带 on 就是只问。at 是约好几点醒；need 是还差什么：timer 要先在电脑上授权定时，power 要接上电源。 */
  "power.night": [{ on?: boolean }, { on: boolean; at?: number; need?: "timer" | "power" }];
}

/** 能取走的一个东西。ref 只在这次连接里有效，几分钟后作废，看不出路径。 */
export interface Parcel { name: string; size: number; ref: string }
export interface CarryCalls {
  /** 电脑剪贴板里现在是什么：文字直接给，图片和文件给 ref，用 file.get 取。 */
  "clip.get": [object, { text?: string; image?: Parcel; files?: Parcel[] }];
  /** 放进电脑的剪贴板。path 是刚用 desk.put 传上来的那个。 */
  "clip.set": [{ text: string } | { path: string }, object];
  /** 要把对话里提到的、项目里的文件存到手机，先拿 ref。 */
  "file.pick": [{ talk: string; path: string }, Parcel];
  /** 最后一块带 sum：整个文件的 SHA-256，十六进制。 */
  "file.get": [{ ref: string; from: number }, { data: string; last?: true; sum?: string }];
}
export type ExtraCalls = WindowCalls & NotifyCalls & NightCalls & CarryCalls;
export type ExtraCall = keyof ExtraCalls;
