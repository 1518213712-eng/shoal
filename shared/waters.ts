// 水色：桌面、手机、开屏共用的一份颜色，改颜色只改这里。
// 每种水有两个主色：mid 是水，lit 是照进水里的光。两个色相离得远，画面才不是一种颜色的深浅。
// 各家鲨鱼的颜色是数据，不跟着水色变；所以 deep（鱼背后的底）一律很深或很浅，不和鱼抢。

export type Hue = "dawn" | "reef" | "ember" | "abyss" | "ink";
/** tide：跟着时间走，清晨、白天、傍晚、夜里各一种。没写当 tide。 */
export type Water = "tide" | Hue;
export const HUES: readonly Hue[] = ["dawn", "reef", "ember", "abyss", "ink"];
export const WATERS: readonly Water[] = ["tide", ...HUES];
export const isWater = (x: unknown): x is Water => WATERS.includes(x as Water);

/** 界面上的名字，用的时候过一遍 t()。 */
export const WATER_NAMES: Record<Water, string> = { tide: "跟随时间", dawn: "破晓", reef: "珊瑚礁", ember: "落日", abyss: "深海", ink: "墨" };

export const hueAt = (hour: number): Hue => (hour >= 5 && hour < 8 ? "dawn" : hour >= 8 && hour < 16 ? "reef" : hour >= 16 && hour < 19 ? "ember" : "abyss");
export const hueOf = (water: Water | undefined, now = new Date()): Hue => (water && water !== "tide" ? water : hueAt(now.getHours()));

export interface Tint {
  /** 窗口底色。 */ bg: string;
  /** 浮在上面的面板、输入框。 */ panel: string;
  /** 水的底，鱼背后那一层。 */ deep: string;
  /** 水本身，最看得见的那个颜色。 */ mid: string;
  /** 光：水面线、光网、开屏的亮格子。 */ lit: string;
  /** 能点的、选中的、焦点。当字用也看得清。 */ accent: string;
  /** 压在 accent 上面的字。 */ on: string;
}

export const TINTS: Record<Hue, { night: Tint; day: Tint }> = {
  dawn: {
    night: { bg: "#0e0925", panel: "#23183e", deep: "#241455", mid: "#9050ff", lit: "#ffcec5", accent: "#ffb3c9", on: "#370b29" },
    day: { bg: "#fbf6ff", panel: "#fffaff", deep: "#e3d6ff", mid: "#9953ee", lit: "#ff8064", accent: "#81219c", on: "#ffffff" },
  },
  reef: {
    night: { bg: "#03151a", panel: "#0b262c", deep: "#04333c", mid: "#0fa3a6", lit: "#e8ffbf", accent: "#76ebd3", on: "#00231e" },
    day: { bg: "#effbfa", panel: "#fdfffe", deep: "#bcece7", mid: "#18b0af", lit: "#f3c93b", accent: "#00666a", on: "#ffffff" },
  },
  ember: {
    night: { bg: "#140a17", panel: "#261429", deep: "#331036", mid: "#c23a72", lit: "#ff9a62", accent: "#ff9d86", on: "#2e0a08" },
    day: { bg: "#fdf6f7", panel: "#fffdfc", deep: "#f6d2dd", mid: "#e0608c", lit: "#ff8a3c", accent: "#a82450", on: "#ffffff" },
  },
  abyss: {
    night: { bg: "#050918", panel: "#0f1733", deep: "#0a1a5a", mid: "#3a5bff", lit: "#8cf5e6", accent: "#9ab8ff", on: "#07102f" },
    day: { bg: "#f3f5ff", panel: "#fdfdff", deep: "#cbd5ff", mid: "#4c66f7", lit: "#12b39f", accent: "#2a3dbe", on: "#ffffff" },
  },
  ink: {
    night: { bg: "#08090b", panel: "#1a2226", deep: "#0e1416", mid: "#52666c", lit: "#dfe8ea", accent: "#f0f3f6", on: "#0d1014" },
    day: { bg: "#f8fafc", panel: "#fffefa", deep: "#e2e9ee", mid: "#8496a2", lit: "#47606c", accent: "#0d1014", on: "#ffffff" },
  },
};
export const tintOf = (hue: Hue, night: boolean): Tint => TINTS[hue][night ? "night" : "day"];
