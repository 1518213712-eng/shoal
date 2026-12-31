import type { RemoteStage } from "../../shared/remote";
import { Revive } from "./main-reliability";

/** 切页时保留空窗口五秒，停采由后台立即执行。宽限期间崩溃也不重建。 */
export class CaptureLifetime {
  private readonly revive: Revive;
  private timer?: NodeJS.Timeout;
  private alive = false;

  constructor(build: () => void, private destroy: () => void) {
    this.revive = new Revive(() => {
      if (this.alive) return;
      this.alive = true;
      build();
    });
  }

  watch(stage: RemoteStage, idle: boolean, capture: boolean) {
    const front = stage === "live" && !idle;
    if (front && capture) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.revive.want(true);
      return;
    }
    this.revive.want(false);
    if (!front) this.close();
    else if (this.alive && !this.timer) this.timer = setTimeout(() => this.close(), 5000);
  }

  lost() {
    this.alive = false;
    this.revive.lost();
  }

  private close() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.alive) return;
    this.alive = false;
    this.destroy();
  }
}
