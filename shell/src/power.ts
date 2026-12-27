import type { FromShell, ToShell } from "../../product/shell";

type Send = (message: FromShell) => void;
type Monitor = Pick<Electron.PowerMonitor, "isOnBatteryPower" | "getSystemIdleState" | "getSystemIdleTime"> & {
  on(event: string, listener: () => void): unknown;
  off(event: string, listener: () => void): unknown;
};
const events = { "on-ac": "ac", "on-battery": "battery", "lock-screen": "lock", "unlock-screen": "unlock", suspend: "suspend", resume: "resume" } as const;

export function reportPower(monitor: Monitor, send: Send) {
  const report = (why: "start" | typeof events[keyof typeof events]) => {
    const message: Extract<FromShell, { t: "power" }> = { t: "power", why };
    // 事件比同一刻查到的缓存更准。查不到的字段留给后台判断。
    try { message.ac = why === "ac" || (why !== "battery" && !monitor.isOnBatteryPower()); } catch {}
    try {
      const state = why === "lock" ? "locked" : why === "unlock" ? "active" : monitor.getSystemIdleState(1);
      if (state !== "unknown") message.locked = state === "locked";
    } catch {}
    if (why === "start") locked = message.locked === true;
    send(message);
  };
  let locked = false, sleeping = false, timer: ReturnType<typeof setInterval> | undefined;
  const track = () => {
    clearInterval(timer);
    if (locked || sleeping) return;
    timer = setInterval(() => {
      try {
        const secs = monitor.getSystemIdleTime();
        if (Number.isSafeInteger(secs) && secs >= 0) send({ t: "idle", secs });
      } catch {}
    }, 20_000);
  };
  const listeners = Object.entries(events).map(([event, why]) => {
    const fn = () => {
      if (why === "lock" || why === "unlock") locked = why === "lock";
      if (why === "suspend" || why === "resume") sleeping = why === "suspend";
      if (why !== "ac" && why !== "battery") track();
      report(why);
    };
    monitor.on(event, fn);
    return () => monitor.off(event, fn);
  });
  report("start");
  track();
  return () => { clearInterval(timer); for (const remove of listeners) remove(); };
}

export class Wake {
  private serial = 0;
  private pending = new Map<number, { id: string; finish: (sent: number) => void }>();
  constructor(private send: Send) {}

  request(id: string, macs: string[]): Promise<{ sent: number }> {
    if (!macs.length) return Promise.resolve({ sent: 0 });
    return new Promise((resolve) => {
      const n = ++this.serial;
      const finish = (sent: number) => {
        clearTimeout(timer);
        this.pending.delete(n);
        resolve({ sent });
      };
      const timer = setTimeout(() => finish(0), 5000);
      this.pending.set(n, { id, finish });
      this.send({ t: "wake", n, macs });
    });
  }
  reply({ n, sent }: ToShell) {
    this.pending.get(n)?.finish(Number.isSafeInteger(sent) && sent > 0 ? sent : 0);
  }
  cancel(id?: string) {
    for (const entry of this.pending.values()) if (!id || entry.id === id) entry.finish(0);
  }
}
