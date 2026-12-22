// 后台单独留着时的记号（~/.sharkpool/run/hub.json）：重新打开应用时靠它找回还在干活的后台。里面没有口令。
import fs from "node:fs";
import path from "node:path";

export interface Left { pid: number; port: number; /** 后台是哪一版的程序：应用更新过就不接旧的。 */ build: string }
export const leftAt = (home: string) => path.join(home, "run", "hub.json");
export const buildOf = (file: string) => { try { const s = fs.statSync(file); return `${s.size}-${Math.round(s.mtimeMs)}`; } catch { return ""; } };
