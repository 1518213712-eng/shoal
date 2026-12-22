// 各家的名字、官方图标、鲨鱼品种和颜色：抄自 app/src/data.ts 的 LOOKS 和 app/src/water.ts 的 DAY，没有另编。
import type { SharkKind } from "../../app/src/ascii-sharks/world";
import claude from "../../app/icons/claude.png";
import openai from "../../app/icons/openai.png";
import antigravity from "../../app/icons/antigravity.png";
import xai from "../../app/icons/xai.svg";
import opencode from "../../app/icons/opencode.png";
import kimi from "../../app/icons/kimi.png";
import qwen from "../../app/icons/qwen.png";
import minimax from "../../app/icons/minimax.svg";
import workbuddy from "../../app/icons/workbuddy.svg";
import headDark from "../../app/person/head-dark.webp";
import headLight from "../../app/person/head-light.webp";

export interface Vendor {
  id: string;
  /** 中文名；千问这种要翻的走 t()。 */
  name: string;
  icon: string;
  kind: SharkKind;
  /** 黑底上的颜色。 */
  night: string;
  /** 白底上太淡的换深一点的同色。 */
  day: string;
}

export const VENDORS: Vendor[] = [
  { id: "claude", name: "Claude", icon: claude, kind: "greathammer", night: "#e07a55", day: "#e07a55" },
  { id: "codex", name: "Codex", icon: openai, kind: "mako", night: "#12ab86", day: "#0f8f70" },
  { id: "antigravity", name: "Antigravity", icon: antigravity, kind: "thresher", night: "#4186f5", day: "#4186f5" },
  { id: "grok", name: "Grok", icon: xai, kind: "classic", night: "#dfe2ea", day: "#4c505c" },
  { id: "opencode", name: "OpenCode", icon: opencode, kind: "tiger", night: "#b5ab94", day: "#857a63" },
  { id: "kimi", name: "Kimi", icon: kimi, kind: "zebra", night: "#27b2ff", day: "#128fd6" },
  { id: "qwen", name: "千问", icon: qwen, kind: "whale", night: "#7466ff", day: "#7466ff" },
  { id: "minimax", name: "MiniMax", icon: minimax, kind: "nurse", night: "#f0416f", day: "#f0416f" },
  { id: "workbuddy", name: "WorkBuddy", icon: workbuddy, kind: "hammerhead", night: "#6be0b0", day: "#1aa67a" },
];

export const vendor = (id: string) => VENDORS.find((v) => v.id === id)!;
export const colorOf = (v: Vendor, night: boolean) => (night ? v.night : v.day);
export const face = (night: boolean) => (night ? headDark : headLight);
export const logo = (v: Vendor, n = 18) => `<img class="logo" data-ai="${v.id}" src="${v.icon}" width="${n}" height="${n}" alt="">`;
