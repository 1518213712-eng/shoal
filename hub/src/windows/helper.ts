import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { plainEnv } from "../own";
import { t } from "../../../product/i18n";
import { type Rect, validRect } from "./layout";

export function problem(code: string) {
  switch (code) {
    case "permission": return t("请先在电脑上允许群游使用辅助功能");
    case "standard": return t("这个应用没有可操作的标准窗口");
    case "ambiguous": return t("无法区分这些窗口，请先在电脑上把它们分开");
    case "full": return t("请先退出全屏，再排成竖屏");
    case "fixed": return t("这个窗口不允许移动或调整大小");
    case "gone": return t("窗口已关闭，请重新选择");
    case "hidden": return t("窗口已最小化或不在当前桌面");
    case "changed": return t("窗口位置已改变，请重新选择");
    case "timeout": return t("窗口助手没有及时回应，请重试");
    case "offline": return t("窗口助手已断开，请重试");
    default: return t("未能调整窗口，请在电脑上检查窗口状态");
  }
}

export class WindowError extends Error {
  constructor(readonly code: string) { super(problem(code)); }
}
export type Event = { watch: number; id: number; event: "changed" | "closed" | "hidden" | "minimized"; rect: Rect };
export type Message = { k: "list" | "thumb" | "inspect" | "focus" | "fit" | "back" | "watch" | "unwatch";
  id?: number; token?: string; rect?: Rect; expected?: Rect; watch?: number };
export interface Helper {
  request<T>(message: Message): Promise<T>;
  event?: (e: Event) => void;
  lost?: () => void;
  close(): void;
}

function launch(path: string) {
  // 与 sp-input 一样，这是随包签名的本机助手，必须沿用群游的辅助功能和屏幕录制权限。
  // hire 会主动断开这些权限。可执行路径只由本机启动配置提供，绝不接受远程传入。
  return spawn(path, [], { env: plainEnv(), stdio: ["pipe", "pipe", "ignore"] });
}

export class WindowsHelper implements Helper {
  event?: Helper["event"];
  lost?: Helper["lost"];
  private next = 0;
  private child?: ReturnType<typeof launch>;
  private pending = new Map<number, { done: (v: unknown) => void; fail: (e: Error) => void; timer: NodeJS.Timeout }>();
  constructor(private readonly path: string, private readonly timeout = 6000, private readonly start = launch) {}

  private disconnect(child: ReturnType<typeof launch>, code: string, notify = true) {
    if (this.child !== child) return;
    this.child = undefined;
    for (const job of this.pending.values()) {
      clearTimeout(job.timer);
      job.fail(new WindowError(code));
    }
    this.pending.clear();
    child.stdin.end();
    if (child.exitCode === null) child.kill();
    if (notify) this.lost?.();
  }
  private connect() {
    const child = this.child = this.start(this.path);
    const lost = () => this.disconnect(child, "offline");
    child.once("error", lost).once("close", lost);
    child.stdin.on("error", lost);
    child.stdout.on("error", lost);
    createInterface({ input: child.stdout }).on("error", lost).on("line", line => {
      if (this.child !== child) return;
      let v;
      try { v = JSON.parse(line); } catch { return lost(); }
      if (v?.event && ["changed", "closed", "hidden", "minimized"].includes(v.event) && validRect(v.rect)) {
        this.event?.(v);
        return;
      }
      const job = this.pending.get(v?.n);
      if (!job) return;
      this.pending.delete(v.n);
      clearTimeout(job.timer);
      if (v.error) job.fail(new WindowError(v.error));
      else if (v.ok && typeof v.ok === "object") job.done(v.ok);
      else job.fail(new WindowError("failed"));
    });
    return child;
  }
  async request<T>(message: Message): Promise<T> {
    const child = this.child ?? this.connect(), n = ++this.next;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => this.disconnect(child, "timeout"), this.timeout);
      this.pending.set(n, { done: value => resolve(value as T), fail: reject, timer });
      child.stdin.write(JSON.stringify({ n, ...message }) + "\n");
    });
  }
  close() {
    if (this.child) this.disconnect(this.child, "offline", false);
  }
}
