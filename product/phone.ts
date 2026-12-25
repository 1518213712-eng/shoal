import type { HelperIn, HostIn, HostOut, InputMsg, MacMsg, Mod, PhoneAsk, PhoneHello, PhoneMsg } from "../shared/remote";
import type { BackMsg, CallMsg, Can, PushMsg } from "./desk";

/** 超出手机展示预算的请求能拒绝，允许须回到电脑核对完整内容。 */
export interface MobileReview extends PhoneAsk {
  desktopOnly?: true;
  project?: string;
  why?: string;
  /** 谁来问的，用哪家的图标。 */ face?: string;
  /** 派出去的活来问时：by 是派它的人，task 是那件活的标题。卡顶写「Claude 派发给 Codex　写七天天气卡片」，不许按名字去猜。 */
  by?: { name: string; face: string }; task?: string;
  /**
   * 选择题。有 options 就能在手机上选；没有的（要自己写，或者内容太长）回电脑上答。
   * 一律同时标 desktopOnly：手机上还开着的旧网页不认识选项，这样它会显示「在电脑上确认」，不会把题目当成批准。
   */
  question?: true;
  options?: { title: string; why?: string; best?: true }[];
  multi?: true;
}

export type Shape = "arrow" | "hand" | "text";
/** auto 动的时候跟着网速走、停下来补原画；smooth 一直是省流量的小图；sharp 一直按电脑原来的像素传。 */
export type Quality = "smooth" | "sharp" | "auto";
export type Position = { x: number; y: number };
export type Cursor = Position & { seq: number; epoch: number; shape: Shape };
/** epoch 随每次重新采集递增，切回同一块屏也不能复用。after 是最近一次可靠定位的序号。 */
export type PointInput = Position & { epoch: number; seq: number } & (
  | { k: "point" | "drag"; after: number }
  | { k: "settle" }
  /** mods：按着 ⌘、⇧ 点。 */
  | { k: "click"; b: "left" | "right"; n?: 1 | 2 | 3; snap?: boolean; mods?: Mod[] }
  | { k: "down" | "up"; b: "left" | "right"; mods?: Mod[] }
  | { k: "scroll"; phase: "begin" | "change" | "end" | "cancel"; dx: number; dy: number; vx: number; vy: number }
);
/** 键盘上那排媒体键。 */
export type Media = "play" | "next" | "prev" | "louder" | "quieter" | "mute";
/**
 * 实体键盘的一次按下或抬起。code 是 DOM 的 KeyboardEvent.code，说的是键的位置：打出什么字由被控的电脑自己的键盘布局和输入法决定，
 * 所以中文、按住不放、组合键都和坐在它面前一样。again 是按住不放时的重复。
 * 只在 ok.can 里有 keys 时发；手机的软键盘照旧发 text 和 key。
 * 断线、切后台、eyes 为 false、换了一台来接手，电脑都要把还按着的键全部松开，不等客户端说。
 */
export type RawKey = { k: "raw"; code: string; down: boolean; again?: true };
export type Control = InputMsg | PointInput | { k: "media"; key: Media } | RawKey;
export type FromPhone = Exclude<PhoneMsg, { t: "input" | "look" | "ping" | "rest" | "home" }>
  /** 切到后台。tell：App 还会一直连着等提醒，别过十分钟就收掉。 */
  | { t: "rest"; tell?: true }
  | { t: "input"; e: Control }
  | { t: "look"; display?: string; quality?: Quality }
  /**
   * 手机现在要多细的画面。电脑在 ok.can 里报了 crisp 才发；不重开采集，画面不断，epoch 不变。
   * px：整块电脑画面的长边此刻在手机屏幕上占多少个物理像素，放大倍数算在内。换清晰度也走这句。
   */
  | { t: "fit"; px?: number; quality?: Quality }
  | { t: "ping"; at: number; point?: true }
  /** 人在不在看画面。false 停采集，连接、待确认、推送照旧，不算切到后台；true 接着传。连上后直接在对话页，就先发 false。 */
  | { t: "eyes"; on: boolean }
  | CallMsg;
/** App 和另一台 Mac 握手时带 kind。网页不带：它的钥匙存在 http 页面里，同一个 Wi‑Fi 里的人改得了页面，所以局域网里不记网页。 */
export type Hello = PhoneHello & { kind?: "app" | "mac" };
/** 同一个 Wi‑Fi 里找电脑：Bonjour 服务，实例名和 TXT 里的 id 都是 ok 里给的 near，不带电脑名字。 */
export const NEAR = { type: "_shoal._tcp", v: "1" } as const;
export type ToPhone = (Exclude<MacMsg, { t: "home" }> & { can?: Can[]; epoch?: number; local?: boolean; seq?: number; shape?: Shape; /** 这台电脑在局域网里报的随机编号。记住的 App 和 Mac 存下来，地址变了靠它找。 */ near?: string }) | BackMsg | PushMsg
  /** 另一台设备接手了：别自动连回去。只发给用过 desk.open 的，老客户端仍收 closed。 */
  | { t: "no"; why: "moved" };
export type FromCapture = Exclude<HostOut, { t: "input" }>
  & { epoch?: number; local?: boolean } | { t: "input"; e: Control }
  /** 动的时候长边该抓多大、两张至少隔多少毫秒。采集窗口看网速和编码定，后台转给输入助手。 */
  | { t: "pace"; epoch: number; edge: number; gap: number };
/**
 * still 是停着不动时长边最多发多少像素，后台按手机的 fit 算好：留了余量，封顶 STILL_MAX，没算这块屏幕自己有多大。
 * 有它就说明这次连接用过 fit。没有就是老客户端，按老尺寸发。
 */
export type ToCapture = Exclude<HostIn, { t: "start" | "ack" }>
  /** lag：到手机一来一回最少多少毫秒，算吞吐时要扣掉。 */
  | { t: "ack"; n: number; lag?: number }
  | { t: "start"; display: string; quality: Quality; ice: { urls: string }[]; epoch?: number; still?: number }
  | { t: "fit"; quality: Quality; still: number };
export const STILL_MAX = 4096;
/** 后台 → 输入助手，每行一句 JSON。 */
export type ToHelper = HelperIn | PointInput
  | { k: "display"; id: string; epoch?: number; quality: Quality; still: number }
  /** 不重开采集，只换发多大。 */
  | { k: "fit"; epoch: number; quality: Quality; still: number }
  | { k: "pace"; epoch: number; edge: number; gap: number }
  | { k: "stopFrames" }
  | { k: "media"; key: Media }
  | RawKey
  /** 立刻锁屏，屏幕黑着也要能锁。助手回 {k:"locked", ok}。 */
  | { k: "lock" }
  /** 点亮屏幕，真亮了才回 {k:"lit", ok}。 */
  | { k: "light" }
  /** 点亮、把密码打进锁屏、看它解开了没有，回 {k:"unlocked", ok, why?}。密码不写日志、不进回话。 */
  | { k: "unlock"; pass: string };
/** wrong 密码不对，dark 屏幕没亮，denied 没有辅助功能权限，failed 打进去了还锁着。 */
export type UnlockWhy = "wrong" | "dark" | "denied" | "failed";
/** 输入助手 → 后台：一启动说一次，之后变了就说。 */
export interface HelperMac { k: "mac"; dark: boolean; locked?: boolean }
