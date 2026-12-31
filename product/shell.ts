// 外壳（Electron 主进程）和后台之间后加的几句。老的那些（settings、remote、work、key、ready、bye……）照旧，见两边代码。

import type { RemoteStage } from "../shared/remote";

export type RemoteNotice = { stage: RemoteStage; idle: boolean; capture: boolean };
export type PermissionFocus = { t: "permission-focus" };

/** 外壳 → 后台。 */
export type FromShell =
  /** 启动时报一次，之后变了就报。拿不到的不带，后台当作不知道。 */
  | { t: "power"; why: "start" | "ac" | "battery" | "lock" | "unlock" | "suspend" | "resume"; ac?: boolean; locked?: boolean }
  /** 这台电脑多久没人碰了，单位秒。每 20 秒报一次。远程点按也会让它归零，后台要自己分清。 */
  | { t: "idle"; secs: number }
  /** 「我能连谁」里有一台睡着了，替它朝局域网发唤醒包。 */
  | { t: "wake"; n: number; macs: string[] };
/** 后台 → 外壳。 */
export type ToShell = { t: "woke"; n: number; sent: number };

/** 小组件只走本机进程间消息。每次切换开关换序号，主题变化沿用当前序号。 */
export type GlanceAction = "open" | "pending" | "new";
export type GlanceRequest = { t: "glance"; seq: number; enabled: boolean; lang: "zh" | "en"; dark: boolean };
export type GlanceReply = { t: "glance"; seq: number; enabled: boolean; action?: GlanceAction | "remove" };
