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
/** 两路共用采集轮次和操作编号。旧客户端可能只带编号或都不带。 */
type Action = { t: "input"; e: Control; id?: number; epoch?: number };
export type FromPhone = Exclude<PhoneMsg, { t: "input" | "look" | "ping" | "rest" | "home" }>
  /** 切到后台。tell：App 还会一直连着等提醒，别过十分钟就收掉。 */
  | { t: "rest"; tell?: true }
  | Action
  | { t: "look"; display?: string; quality?: Quality }
  /**
   * 手机现在要多细的画面。电脑在 ok.can 里报了 crisp 才发；不重开采集，画面不断，epoch 不变。
   * px：整块电脑画面的长边此刻在手机屏幕上占多少个物理像素，放大倍数算在内。换清晰度也走这句。
   */
  | { t: "fit"; px?: number; quality?: Quality }
  | { t: "ping"; at: number; point?: true }
  /** 接上以后说一声：中转的图可以切成小块送（PARCEL），也想知道画面走的哪条路（route）。老电脑不认识这句，当没听见。 */
  | { t: "able"; parts: true }
  /** 第 n 张图已经收到第 at 个字节。电脑按它回来的快慢决定路上放多少，和「画好了」的 ack 是两回事。 */
  | { t: "got"; n: number; at: number }
  /** 手机这头换了网络：走着中转就马上再试一次直连，不等下一轮。 */
  | { t: "retry" }
  /** 人在不在看画面。false 停采集，连接、待确认、推送照旧，不算切到后台；true 接着传。连上后直接在对话页，就先发 false。 */
  | { t: "eyes"; on: boolean }
  | CallMsg;
/** App 和另一台 Mac 握手时带 kind。网页不带：它的钥匙存在 http 页面里，同一个 Wi‑Fi 里的人改得了页面，所以局域网里不记网页。 */
export type Hello = PhoneHello & { kind?: "app" | "mac" };
/** 同一个 Wi‑Fi 里找电脑：Bonjour 服务，实例名和 TXT 里的 id 都是 ok 里给的 near，不带电脑名字。 */
export const NEAR = { type: "_shoal._tcp", v: "1" } as const;
export type ToPhone = (Exclude<MacMsg, { t: "home" }> & { can?: Can[]; order?: number; epoch?: number; local?: boolean; seq?: number; shape?: Shape; /** 这台电脑在局域网里报的随机编号。记住的 App 和 Mac 存下来，地址变了靠它找。 */ near?: string }) | BackMsg | PushMsg
  /** 画面走的哪条路，只发给说过 able 的。near：在电脑的「连接」页打开「在这个 Wi‑Fi 里随时能连」会更快，只有 App 走得了那扇门。 */
  | { t: "route"; route: Route; near?: true }
  | { t: "applied"; epoch: number; id: number }
  /** 另一台设备接手了：别自动连回去。只发给用过 desk.open 的，老客户端仍收 closed。 */
  | { t: "no"; why: "moved" };
/** 切成小块的图：编号、从第几个字节起、一共多少字节，各 4 字节大端，后面是内容。来了新的编号，没收完的那张就不要了。类型接着 shared/remote.ts 的 FRAME 往下排。 */
export const PARCEL = 2;
/** 为什么在走中转。slow 直连还没通，failed 两边的网络打不通，lost 直连着断了。 */
export type RouteWhy = "slow" | "failed" | "lost";
/** 直连那一对地址各是怎么来的：host 本机的，srflx 从路由器外面看到的，prflx 打洞时才发现的。只说种类，不带地址。 */
export type Route = { link: "direct"; pair?: string } | { link: "relay"; why: RouteWhy;
  /** 两边从外面看是同一个地址，多半在同一个 Wi‑Fi 里。 */ same?: true };
export type FromCapture = Exclude<HostOut, { t: "input" }>
  & { epoch?: number; local?: boolean } | Action
  /** 动的时候长边该抓多大、两张至少隔多少毫秒。采集窗口看网速和编码定，后台转给输入助手。 */
  | { t: "pace"; epoch: number; edge: number; gap: number }
  /** 换了一条路，或者又试了一次直连。mine、theirs 是两边各找到了哪几种地址。 */
  | { t: "route"; route: Route; mine: string; theirs: string; tries: number }
  /** 正在路上的那张大图不用送完了，画面已经变了。 */
  | { t: "cut" }
  /** 一分钟里各段耗时的中位和九成位，毫秒。 */
  | { t: "stats"; link: "direct" | "relay"; frames: number; ms: Record<string, [number, number]> };
/**
 * still 是停着不动时长边最多发多少像素，后台按手机的 fit 算好：留了余量，封顶 STILL_MAX，没算这块屏幕自己有多大。
 * 有它就说明这次连接用过 fit。没有就是老客户端，按老尺寸发。
 */
export type ToCapture = Exclude<HostIn, { t: "start" | "ack" }>
  /** lag：到手机一来一回最少多少毫秒，算吞吐时要扣掉。 */
  /** cut：这一张没送完就停了，手机没见到。parts：手机收得下小块。 */
  | { t: "ack"; n: number; lag?: number; cut?: true; parts?: true }
  /** 人刚点了、打了字：路让给接下来的变化，大图先别发。parts：发到一半也停得下来。 */
  | { t: "hot"; parts: boolean }
  /** 手机没等到直连又要了一次中转：把眼前这张再送一遍，老 App 等不到图会从头重来。 */
  | { t: "again" }
  | { t: "retry" }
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
