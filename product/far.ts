// 「我能连谁」：这台 Mac 去连另一台。外壳开一个窗口，装的就是手机那套网页（随应用带的 phone/dist，不从对方下载），
// 预加载脚本把 Far 放在 window.shoalFar。手机浏览器里没有它，网页照旧走地址栏和 localStorage。
import type { Water } from "../shared/waters";
import type { Lang } from "./contract";
import type { PowerState } from "./desk";
import type { Quality } from "./phone";

export type FarStage = "connecting" | "asking" | "live" | "away" | "lost" | "closed";
export interface FarLook { lang: Lang; water?: Water; night: boolean }

/** 网页看到的那一面。 */
export interface Far {
  id: string; name: string;
  /** 对方的网关，形如 https://mac.example.com 或 http://192.168.1.8:51234，结尾不带斜杠。画面和对话都只连它。 */
  base: string;
  /** 记住过就有，用它握手。 */
  device?: { id: string; key: string };
  /** 头一回：配对链接 # 后面那段，用一次就作废。 */
  secret?: string;
  /** 上次在这台 Mac 上选的清晰度，连哪台都用它。窗口每次都是全新的临时存储，网页自己记不住。 */
  quality: Quality;
  keepQuality(quality: Quality): void;
  look: FarLook;
  onLook(fn: (look: FarLook) => void): void;
  /** 对方选了「记住」：交给外壳加密存好。网页自己不落盘。 */
  keep(device: { id: string; key: string }, near?: string): void;
  /** 对方不认这把钥匙了。 */
  lost(): void;
  /** 读到对方的网卡就报一次，它睡着以后叫醒它要用。 */
  nets(nets: PowerState["nets"]): void;
  /** 让这台 Mac 发唤醒包。sent 是发出几个，不代表它醒了。 */
  wake(): Promise<{ sent: number }>;
  /** 给窗口标题和左边栏的小点用。 */
  stage(stage: FarStage): void;
  full(on: boolean): void;
  /** 画面有焦点时独占键盘：⌘C、⌘W、⌘Q 这些不再归这边的菜单，都送给网页。 */
  keys(on: boolean): void;
  /** 这台 Mac 自己的剪贴板。没有就是还不支持，或者用户关了自动对。 */
  clip?: FarClip;
}
/** 图片是 PNG。自己刚写进去的不回报，免得两台来回倒。 */
export type Copied = { text: string } | { image: Uint8Array };
export interface FarClip { onCopy(fn: (c: Copied) => void): void; write(c: Copied): Promise<boolean> }

/** 界面里「我能连谁」的一行。 */
export interface FarMac { id: string; name: string; base: string; /** 对方记住了我，下次直接连。 */ known: boolean; seen?: number; stage?: FarStage; /** 有它才叫得醒。 */ nets?: PowerState["nets"]; /** 这会儿就在同一个 Wi‑Fi 里找到了它。 */ near?: true }
/** 界面找外壳办的事，挂在 window.shark.far。没有它就是在浏览器里开发，入口藏起来。 */
export interface FarShell {
  list(): Promise<FarMac[]>;
  /** link 是另一台 Mac 上复制来的配对链接，或者只是它的地址：只有地址时，打开的窗口里会显示配对码。认不出就抛一句给人看的话。加完直接打开。 */
  add(link: string): Promise<FarMac>;
  open(id: string): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  forget(id: string): Promise<void>;
  wake(id: string): Promise<{ sent: number }>;
  onChange(fn: (list: FarMac[]) => void): void;
}
declare global { interface Window { shoalFar?: Far } }
