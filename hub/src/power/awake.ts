import { existsSync, writeFileSync, rmSync } from "node:fs";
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

// 每个 hub 一份，启动和电源变化时传入最新读数。未知电源按电池处理。
export class Awake {
  private readonly file: string;
  private release?: () => void;
  private ac = false;
  private closed = false;
  private enabled: boolean;

  constructor(home: string, private readonly hold: Hold = start) {
    this.file = join(home, "power-awake");
    this.enabled = existsSync(this.file);
  }

  get on() { return this.enabled; }
  get active() { return !!this.release; }

  set(on: boolean) {
    if (typeof on !== "boolean" || this.closed) throw new TypeError("awake");
    if (on) writeFileSync(this.file, "", { flag: "a", mode: 0o600 });
    else rmSync(this.file, { force: true });
    this.enabled = on;
    this.power(this.ac);
  }

  power(ac: boolean | undefined) {
    this.ac = ac === true;
    if (this.closed || !this.enabled || !this.ac) {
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
    this.power(false);
  }
}
