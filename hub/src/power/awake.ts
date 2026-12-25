import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hire, plainEnv } from "../own";
import { requireLive } from "./actions";

export type Hold = (bin: string, args: string[], stopped: () => void) => () => void;

export const start: Hold = (bin, args, stopped) => {
  requireLive();
  const child = hire(bin, args, { env: plainEnv(), stdio: "ignore" });
  child.once("error", () => { /* close 会清掉句柄 */ });
  child.once("close", stopped);
  return () => { child.kill(); };
};

/** 低于这个电量就放开，留一点给用户回来时用。 */
const LOW = 20;
/** left 是电量百分比。没有的都是还不知道，按能用算：宁可多顶一会儿，也别在读到之前先睡过去。 */
export interface Need { want: boolean; ac?: boolean; left?: number }

/** 「随时连得上」：有理由时不让电脑自己睡，屏幕照样可以黑。每个后台一份。 */
export class Awake {
  private readonly file: string;
  private release?: () => void;
  private need: Need = { want: false };
  private closed = false;
  private enabled = true;

  constructor(home: string, private readonly hold: Hold = start) {
    this.file = join(home, "power-awake");
    // 默认开，只有关掉才写。上一版是开了才建一个空文件，所以空的也算开。
    try { this.enabled = readFileSync(this.file, "utf8").trim() !== "off"; } catch { /* 没写过就是开 */ }
  }

  get on() { return this.enabled; }
  get active() { return !!this.release; }

  set(on: boolean) {
    if (typeof on !== "boolean" || this.closed) throw new TypeError("awake");
    if (on) rmSync(this.file, { force: true });
    else writeFileSync(this.file, "off", { mode: 0o600 });
    this.enabled = on;
    this.apply();
  }

  update(need: Need) {
    this.need = need;
    this.apply();
  }

  private apply() {
    const { want, ac, left } = this.need;
    if (this.closed || !this.enabled || !want || (ac !== true && left !== undefined && left < LOW)) {
      this.release?.();
      this.release = undefined;
    } else if (!this.release) {
      const stop = this.hold("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], () => {
        if (this.release === stop) this.release = undefined;
      });
      this.release = stop;
    }
  }

  close() {
    this.closed = true;
    this.apply();
  }
}
