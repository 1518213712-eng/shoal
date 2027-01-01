// 手机遥控电脑：两边说的话。加密在 secure.ts，这里只有明文的样子。
//
//   手机浏览器 ──(WebSocket，全程密文)── 隧道 ── 网关（hub/src/remote）──┬── 输入助手（native/input，点鼠标、敲键盘）
//        └──────(WebRTC，能直连就直连：画面 + 输入)────── 采集窗口（shell/capture）┘
//
// 画面优先走 WebRTC（两台设备直连，延迟低）；连不上就由采集窗口截 JPEG，经隧道送（慢一点，但总能用）。

import type { Water } from "./waters";

/** 电脑上这件事走到哪一步了。只给应用自己的窗口看。 */
/** standby：没人连着，但记住的手机随时能连进来（固定地址开着）。 */
export type RemoteStage = "off" | "starting" | "ready" | "asking" | "live" | "error" | "standby";
export interface RemoteState {
  stage: RemoteStage;
  /** tunnel：临时网址，外面的网也能连；lan：只在同一个 Wi‑Fi 里；fixed：自己域名上的固定网址，外面也能连。 */
  via: "tunnel" | "lan" | "fixed";
  /** 二维码的内容，带口令：不写日志，不落盘。 */
  url?: string;
  /** 二维码什么时候作废（毫秒时间戳）。没人扫就自己关掉。 */
  expires?: number;
  phone?: { name: string; since: number; link?: "direct" | "relay"; /** 是哪台记住的手机。 */ device?: string; /** 手机切到后台了：画面暂停，连接和口令留着。 */ idle?: boolean };
  error?: RemoteError;
  perms: { screen: boolean; input: boolean };
  /** 这台电脑上有没有 cloudflared。没有就只能用 lan。 */
  tunnel: boolean;
  /** 当前可供局域网配对使用的地址候选，按网卡优先级排列。 */
  lan?: string[];
  /** cloudflared 登录过 Cloudflare 没有。建固定地址要先登录。 */
  login: boolean;
  /** 固定地址：用户自己域名上的一个网址，一直不变。making 是正在建；error 是没建成，why 是给人看的原因。 */
  fixed?: { host: string; state: "ok" | "making" | "error"; why?: string };
  /** 记住的手机：以后直接连，不用再回电脑前点允许。只有固定地址能记（网址变了，手机就认不出是同一台电脑）。 */
  devices: RemoteDevice[];
  /** 记住的手机随时能连：应用开着就一直等着。关了以后要先在电脑上出二维码。 */
  always: boolean;
}
export interface RemoteDevice { id: string; name: string; added: number; seen?: number; home?: boolean }
export type RemoteError = "no-tunnel" | "tunnel-failed" | "no-lan" | "port" | "capture" | "no-fixed";

/**
 * 手机握手时带上的。token：刚才连过、没关，免得再扫一次、再点一次允许。
 * 记住的手机不用二维码里的口令，用自己那把钥匙封这一帧，并在帧外面（明文）加一个 d：设备号。
 * 电脑不认识这个设备号时回一句明文 {"no":"forgotten"} 再断开；主屏幕已换钥匙也回这句，其他钥匙不对则直接断开。
 * 握手完手机要马上发一帧（ping 就行）：电脑收到这一帧才算它真有钥匙，之前不当它连上了。
 */
export interface PhoneHello { name: string; token?: string; /** 这台手机以前被记住过时的设备号：重新扫码又选了记住，旧的那条就不留了。 */ was?: string }

export interface Display { id: string; name: string; w: number; h: number }
/** 会话密钥建好以后，帧的类型。 */
export const FRAME = { json: 0, jpeg: 1 } as const;

/** 手机 → 电脑。 */
export type PhoneMsg =
  | { t: "home" }
  | { t: "rtc"; sdp?: { type: "offer" | "answer"; sdp: string }; ice?: unknown }
  /** 直连没成（或者断了），改走隧道。 */
  | { t: "relay" }
  | { t: "input"; e: InputMsg }
  /** 收到第 n 张图，可以发下一张。 */
  | { t: "ack"; n: number }
  | { t: "look"; display?: string; quality?: "smooth" | "sharp" }
  /** picks：选择题选了哪几项（选项的原文），ok 这时是 true。多选题一项都不选是 ok: false。 */
  /** keep：允许的同时不再问。talk 只管这一段对话，always 管整个项目；只在 ok 为真、这一条带了 area 时算数。旧电脑不认识它，当「允许一次」。 */
  | { t: "answer"; id: string; ok: boolean; picks?: string[]; keep?: "talk" | "always" }
  /** 手机打开了某段对话的详情（null 是关了）：电脑只给这一段推详情。 */
  | { t: "watch"; talk: string | null }
  | { t: "ping"; at: number }
  /** 手机页面看不见了（切到后台）：电脑先别截屏了，等它回来。 */
  | { t: "rest" }
  | { t: "bye" };

/** 电脑 → 手机。 */
export type MacMsg =
  | { t: "home"; code: string }
  /** 等电脑前的人点「允许」。 */
  | { t: "wait" }
  /** keep：电脑上选了「记住这台手机」。手机把它存起来（localStorage），以后用它握手。 */
  | { t: "ok"; macVersion?: string; press?: true; token: string; mac: string; lang: "zh" | "en"; displays: Display[]; display: string; ice: { urls: string }[]; home?: true; keep?: { id: string; key: string }; /** 电脑上选的水色，手机跟着用；tide 和没带都按手机自己的钟点来。 */ water?: Water }
  /** 有哪几块屏幕变了（或者刚刚才知道）。 */
  | { t: "displays"; list: Display[]; display: string }
  | { t: "no"; why: "denied" | "used" | "expired" | "busy" | "closed" }
  | { t: "rtc"; sdp?: { type: "offer" | "answer"; sdp: string }; ice?: unknown }
  | { t: "look"; display: string; w: number; h: number; link: "direct" | "relay" }
  | { t: "perms"; screen: boolean; input: boolean }
  /** 哪些 agent 停下来等人点头：手机上能直接批。 */
  | { t: "asks"; list: PhoneAsk[] }
  /** 手机上的「进度」：最近的对话谁在做、做到哪。连上时给一次，之后有变化就给（最多一秒一次）。 */
  | { t: "board"; talks: PhoneTalk[] }
  /** 手机正看着的那一段的详情（见 watch）。 */
  | { t: "detail"; talk: PhoneDetail }
  /** 电脑上鼠标真在哪（占这块屏幕的比例）：手机放大时画面跟着它走，不靠自己估。变了才发。 */
  | { t: "cursor"; x: number; y: number }
  | { t: "pong"; at: number };
/**
 * talk：是哪段主对话里问的（手机「进度」里点「去批准」靠它找到这一条）。
 * area：选「不再问」会记到的项目名，有同名项目时后台会带上能区分的目录，手机照着显示。没带就不给那两项（旧电脑不带，或者这件活不在群游的项目里）。
 * busy：电脑已经收下一个答复（不管是哪台设备答的），还在存。手机写「正在处理」、不给按钮，也不算没送到；没存上时会去掉这一项，卡还在，由人重新选。
 */
export interface PhoneAsk { id: string; who: string; title: string; detail?: string; talk?: string; area?: string; busy?: true }

/**
 * 手机「进度」里的一段主对话。只有摘要：标题、谁在做、此刻在干什么、派出去的活、最后一句结论。
 * 手机本来就看得到整块屏幕，这里不比屏幕多给什么；只在连着（live）的时候、经加密通道送。
 * face：用哪家的官方图标（成员的 base：claude、codex、antigravity、grok……）。
 * state：work 正在做；ask 停下来等人点头；cut 中断了；done 做完了。
 */
export type PhoneState = "work" | "ask" | "cut" | "done";
export interface PhoneJob { who: string; face: string; name: string; title: string; state: PhoneState }
export interface PhoneTalk {
  id: string; project: string; title: string;
  face: string; boss: string; model?: string;
  state: PhoneState;
  /** 正在做时：此刻在干什么（「运行 npm test」「思考中」）；等人点头时：问的是什么；中断时：为什么。最多 80 字。 */
  now?: string;
  /** 正在做时：这一回合从什么时候开始；其余：最后一次有动静的时间。 */
  since: number;
  /** 派出去的活，正在做和等人的在前，最多 4 件；more 是还有几件没列。 */
  jobs: PhoneJob[]; more?: number;
  /** 最后一句结论，最多 140 字。 */
  end?: string;
}
/** verb 和桌面端的步骤一样（read、edit、run、search、web、think、tool）；ok 没有就是还在做。 */
export interface PhoneStep { verb: string; what: string; ok?: boolean }
export interface PhoneDetail extends PhoneTalk {
  /** 总控最近几步，最多 6 步。 */
  steps: PhoneStep[];
  /** 全部派出去的活（最多 12 件），做完的带结论（最多 200 字）。 */
  all: (PhoneJob & { result?: string })[];
  /** 总控最后说的那段话：纯文字，最多 1500 字。 */
  last?: string;
}

/** 一下鼠标或键盘。坐标是 0–1，相对正在看的那块屏幕。 */
export type InputMsg =
  | { k: "move"; dx: number; dy: number }
  | { k: "to"; x: number; y: number }
  | { k: "down" | "up"; b: "left" | "right" }
  | { k: "click"; b: "left" | "right"; n?: 1 | 2 | 3 }
  | { k: "scroll"; dx: number; dy: number }
  /** 手机键盘打出来的字，任何语言；输入法选好词才发。 */
  | { k: "text"; s: string }
  /** 物理键位用 KeyboardEvent.code。按住时每 500 毫秒续期，1500 毫秒没续期自动松开。 */
  | { k: "press"; code: string; down: boolean }
  | { k: "key"; key: InputKey; mods?: Mod[] };
export type Mod = "cmd" | "shift" | "alt" | "ctrl";
export const KEYS = ["Enter", "Backspace", "Delete", "Tab", "Escape", "Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"] as const;
/** 上面这些，或者一个字母、数字、符号（配合 cmd 之类用，比如 ⌘C 是 {key:"c", mods:["cmd"]}）。 */
export type InputKey = (typeof KEYS)[number] | (string & {});

/** 采集窗口 ↔ 网关：本机 WebSocket，要应用口令。二进制帧就是一张 JPEG。 */
export type HostIn =
  | { t: "start"; display: string; quality: "smooth" | "sharp"; ice: { urls: string }[] }
  | { t: "rtc"; sdp?: { type: "offer" | "answer"; sdp: string }; ice?: unknown }
  | { t: "relay" }
  | { t: "ack"; n: number }
  | { t: "stop" };
export type HostOut =
  | { t: "ready"; displays: Display[] }
  | { t: "rtc"; sdp?: { type: "offer" | "answer"; sdp: string }; ice?: unknown }
  | { t: "look"; display: string; w: number; h: number; link: "direct" | "relay" }
  /** 从 WebRTC 数据通道收到的输入。 */
  | { t: "input"; e: InputMsg }
  | { t: "failed"; why: string };

/** 输入助手：标准输入一行一个 InputMsg 或下面这些；标准输出一行一个回话。 */
/** wake：有人连上来了，把黑着的屏幕叫醒。 */
export type HelperIn = InputMsg | { k: "display"; id: string } | { k: "status" } | { k: "ask"; what: "input" | "screen" } | { k: "release" } | { k: "wake" } | { k: "where" };
export type HelperOut = { k: "status"; input: boolean; screen: boolean } | { k: "at"; x: number; y: number };
