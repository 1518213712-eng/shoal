// 同步做得到哪一步，按家写死。界面和后台都看这一张表，不各猜各的。
// 依据：各家官方文档和 2026-12-18 在本机用各家命令行实测的结果（见 docs/design.md「三处同步」）。
import type { Harness } from "./contract";

export interface Reach {
  /** 别处（终端、桌面应用）开的对话，群游列得出、接得进来。 */
  pull: boolean;
  /** 终端里能接着同一段说。 */
  cli: boolean;
  /**
   * 桌面应用看不看得到群游里的对话。
   * link：群游把它交过去（Claude 说完一轮自动登记；ChatGPT 点一下用官方链接打开）。
   * same：桌面应用和命令行共用一份记录，不用交。
   * none：那一家的桌面应用不读命令行的对话，官方没给办法。
   * unknown：官方没写，本机也没法验证，界面上不承诺。
   */
  app: "link" | "same" | "none" | "unknown";
}

export const REACH: Record<Harness, Reach> = {
  claude: { pull: true, cli: true, app: "link" },
  codex: { pull: true, cli: true, app: "link" },
  // 桌面应用和命令行各存各的（~/.gemini/antigravity 和 antigravity-cli）；官方文档：命令行能导入桌面应用的对话，导入的是一份副本
  gemini: { pull: true, cli: true, app: "none" },
  // Grok Build 桌面端（原 Cursor）：官方文档没写两边通不通；官方论坛上有用户反映经协议开的本机会话在桌面端看不到
  grok: { pull: true, cli: true, app: "unknown" },
  opencode: { pull: true, cli: true, app: "unknown" },
  kimi: { pull: true, cli: true, app: "unknown" },
  qwen: { pull: true, cli: true, app: "unknown" },
  minimax: { pull: true, cli: true, app: "unknown" },
  workbuddy: { pull: true, cli: true, app: "unknown" },
  // ZCode 桌面版读不读命令行的会话库，官方文档没写，本机也没装，界面上不承诺
  zcode: { pull: true, cli: true, app: "unknown" },
};
