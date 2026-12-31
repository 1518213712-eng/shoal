import { availableParallelism, loadavg } from "node:os";
import type { ChildProcess } from "node:child_process";
import { hire, plainEnv } from "../own";

/** macOS 启动默认档为 3。连接切换可能比 taskpolicy 退出还快，按进程串行收敛到最后一次要求。 */
export class Interactive {
  private active = false;
  private applying = false;
  constructor(private log: (s: string) => void, private child?: ChildProcess) {}

  set(on: boolean) {
    if (on === this.active || process.platform !== "darwin") return;
    this.active = on;
    if (!this.applying) this.apply();
  }

  private apply() {
    if (this.child && (!this.child.pid || this.child.exitCode !== null || this.child.signalCode !== null)) return;
    const on = this.active, tier = on ? "0" : "3";
    this.applying = true;
    const task = hire("/usr/sbin/taskpolicy", ["-l", tier, "-t", tier, "-p", String(this.child?.pid ?? process.pid)],
      { env: plainEnv(), stdio: "ignore", timeout: 3000 });
    task.on("error", () => {});
    task.once("close", code => {
      this.applying = false;
      if (code !== 0) this.log("remote: taskpolicy unavailable");
      if (this.active !== on) this.apply();
    });
  }
}

/** 只在中转时看负载。从拥堵回落并稳定两次才提前拨一次，留够上一轮 ICE 的时间。 */
export class RelayRecovery {
  private timer?: NodeJS.Timeout;
  private busy = false;
  private calm = 0;
  private next = 0;
  constructor(private retry: () => void, private load = () => loadavg()[0]! / availableParallelism()) {}

  offer() { this.next = performance.now() + 15_000; }

  watch(on: boolean) {
    if (!on) {
      clearInterval(this.timer);
      this.timer = undefined;
      this.busy = false;
      this.calm = 0;
      return;
    }
    if (this.timer) return;
    this.offer();
    this.busy = this.load() >= 3;
    this.timer = setInterval(() => {
      const load = this.load();
      if (load >= 3) this.busy = true;
      this.calm = load <= 1.5 ? this.calm + 1 : 0;
      if (!this.busy || this.calm < 2 || performance.now() < this.next) return;
      this.busy = false;
      this.retry();
    }, 5000).unref();
  }
}
