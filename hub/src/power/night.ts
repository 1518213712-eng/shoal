import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { QuotaWait } from "../../../product/contract";
import type { DeskCalls, PowerState } from "../../../product/desk";
import type { NightCalls } from "../../../product/extras";
import { t } from "../../../product/i18n";
import { PowerError, execute, perform, type ActionOptions } from "./actions";
import { start, type Hold } from "./awake";
import { plan, planArgs } from "./plan";

const minute = 60_000;
type Event = NonNullable<PowerState["plan"]>;
type Request = DeskCalls["power.plan"][0];
type Status = NightCalls["power.night"][1];
type Waiting = QuotaWait & { id: string };
export interface NightInput {
  ac: boolean | undefined;
  timer: boolean;
  awake: boolean;
  connected: boolean;
  used: boolean;
  busy: boolean;
  waits: readonly Waiting[];
}
type Options = Pick<ActionOptions, "before" | "helper" | "run"> & {
  home: string;
  read: () => NightInput;
  report: (error: Error) => void;
  hold?: Hold;
  now?: () => number;
  monotonic?: () => number;
};
type Batch = { at: number; ids: string[] };
type Saved = {
  on: boolean;
  imported?: boolean;
  user?: Event;
  night?: Batch;
  misses: Record<string, number>;
  pending: Batch[];
  active?: boolean;
};

function nextBatch(waits: readonly Waiting[], misses: Saved["misses"], now: number) {
  let next: Batch | undefined;
  for (const { id, until } of waits) {
    if (!until || !Number.isSafeInteger(until) || misses[id] >= 3) continue;
    // 协议只有整分钟，向上取整才能留足一分钟。retry 只是查询时间。
    const at = Math.ceil(until / minute) * minute + minute;
    if (at <= now || (next && at > next.at)) continue;
    try { planArgs({ at, do: "wake" }, () => now); } catch { continue; }
    if (!next || at < next.at) next = { at, ids: [] };
    next.ids.push(id);
  }
  return next;
}

function first({ user, night }: Saved): Event | undefined {
  if (!night || (user && user.at <= night.at)) return user;
  return { at: night.at, do: "wake" };
}

function matches(actual: Event[], wanted?: Event) {
  return wanted ? actual.length === 1 && actual[0].at === wanted.at && actual[0].do === wanted.do : !actual.length;
}

const timerError = () => new PowerError(t("未能更改定时，请检查电脑上的定时权限和已有安排"));

// 每个 hub 一份。Pool 负责重查与续跑，这里只消费完整快照，不改变任务状态。
export class Night {
  private readonly file: string;
  private readonly data: Saved;
  private saved: string | undefined;
  private readonly now: () => number;
  private readonly elapsed: () => number;
  private queue = Promise.resolve();
  private timeout?: ReturnType<typeof setTimeout>;
  private closed = false;
  private actual?: Event[];
  private release?: () => void;
  private allowSleep = false;
  private recent?: { at: number; shared: boolean };
  private quiet?: number;

  constructor(private readonly options: Options) {
    this.file = join(options.home, "power-night.json");
    this.saved = existsSync(this.file) ? readFileSync(this.file, "utf8") : undefined;
    this.data = this.saved ? JSON.parse(this.saved) : { on: false, misses: {}, pending: [] };
    this.now = options.now ?? Date.now;
    this.elapsed = options.monotonic ?? (() => performance.now());
  }

  get user() { return this.data.user && { ...this.data.user }; }

  private save() {
    const text = JSON.stringify(this.data);
    if (text === this.saved) return;
    writeFileSync(this.file + ".new", text, { mode: 0o600, flush: true });
    renameSync(this.file + ".new", this.file);
    this.saved = text;
  }

  private async system(): Promise<Event[]> {
    try {
      const events: Event[] = JSON.parse(await (this.options.run ?? execute)(this.options.helper, ["plans"]));
      if (Array.isArray(events) && events.every(e => Number.isSafeInteger(e.at) && (e.do === "wake" || e.do === "on")))
        return events.sort((a, b) => a.at - b.at);
    } catch { /* 读取失败不能当成没有预约 */ }
    throw timerError();
  }

  private async reconcile(force: boolean) {
    const wanted = first(this.data);
    if (force || !this.actual || !matches(this.actual, wanted)) this.actual = await this.system();
    if (matches(this.actual, wanted) || this.closed) return;
    // IOKit 查询期间可能已经拔电。留给下一份快照重新选最早的预约。
    const latest = this.options.read();
    if (!latest.timer || (wanted && wanted.at !== this.data.user?.at && !latest.ac)) return;
    this.actual = undefined;
    await plan(wanted ?? { at: null, do: "wake" }, this.options.run, this.now);
    this.actual = await this.system();
    if (!matches(this.actual, wanted)) throw timerError();
  }

  private stop() {
    this.release?.();
    this.release = undefined;
    this.allowSleep = false;
    this.quiet = undefined;
    delete this.data.active;
    this.data.pending = [];
    this.recent = undefined;
  }

  private protect() {
    if (this.release) return;
    const stop = (this.options.hold ?? start)("/usr/bin/caffeinate", ["-s", "-w", String(process.pid)], () => {
      if (this.release !== stop) return;
      this.release = undefined;
      this.allowSleep = false;
      this.options.report(new PowerError(t("未能保持电脑唤醒")));
    });
    this.release = stop;
  }

  private armed() {
    const { user, night } = this.data;
    if (!night || (user && user.at < night.at) || !this.actual || !matches(this.actual, first(this.data))) return;
    return { at: night.at, shared: user?.at === night.at };
  }

  // 计时器和 Pool 可能比外壳的 resume 先到。保留刚消费的预约，但只有明确的定时唤醒能授权睡回去。
  resume(reason: "scheduled" | "unknown" | "other") {
    const now = this.now(), input = this.options.read(), armed = this.armed();
    const due = armed && armed.at <= now ? armed : this.recent;
    this.allowSleep = false;
    this.recent = undefined;
    if (!this.closed && this.data.on && input.ac && input.timer && reason !== "other" && due &&
        now >= due.at && now - due.at < 2 * minute) {
      this.protect();
      this.data.active = true;
      this.allowSleep = reason === "scheduled" && !due.shared && !input.used;
    }
    return this.sync(true);
  }

  night({ on }: NightCalls["power.night"][0] = {}) {
    if (on === false) this.allowSleep = false;
    return this.enqueue(async () => {
      if (on !== undefined) {
        if (typeof on !== "boolean") throw new TypeError("night");
        this.data.on = on;
        if (!on) this.data.misses = {};
      }
      return this.update();
    });
  }

  plan(request: Request) {
    return this.enqueue(async () => {
      planArgs(request, this.now);
      if (!this.options.read().timer && request.at !== null) throw timerError();
      this.data.user = request.at === null ? undefined : { at: request.at, do: request.do };
      return this.update();
    });
  }

  sync(force = false) {
    const input = this.options.read();
    if (input.used) this.allowSleep = false;
    if (!input.ac || !input.timer) this.stop();
    return this.enqueue(() => this.update(force));
  }

  private enqueue(work: () => Promise<Status>) {
    const result = this.queue.then(async () => {
      if (this.closed) throw new Error("closed");
      clearTimeout(this.timeout);
      try {
        // 首次升级保留原来由用户单独设置的预约。
        if (!this.data.imported && this.options.read().timer) {
          this.actual = await this.system();
          this.data.user = this.actual[0];
          this.data.imported = true;
        }
        return await work();
      } finally {
        if (!this.closed) {
          const due = first(this.data)?.at;
          const ms = Math.min(30_000, due && due > this.now() ? due - this.now() : Infinity,
            this.quiet === undefined ? Infinity : this.quiet + 2 * minute - this.elapsed());
          this.timeout = setTimeout(() => void this.sync().catch(this.options.report), Math.max(250, ms));
          this.timeout.unref();
        }
      }
    });
    this.queue = result.then(() => {}, () => {});
    return result;
  }

  private track(input: NightInput, now: number) {
    const data = this.data;
    const waits = new Map(input.waits.map(w => [w.id, w]));
    for (const id of Object.keys(data.misses)) if (!waits.has(id)) delete data.misses[id];
    const armed = this.armed();
    if (this.recent && (this.recent.at > now || now - this.recent.at >= 2 * minute)) this.recent = undefined;
    if (armed && data.night && armed.at <= now && now - armed.at < 2 * minute) {
      if (!data.active) this.recent = armed;
      data.pending.push(data.night);
    }
    // 同一批可能跨几次快照才查完。只有原等待还在且已经给出新结果才算一次。
    for (const batch of data.pending) {
      batch.ids = batch.ids.filter(id => {
        const wait = waits.get(id);
        if (!wait || now < batch.at) return false;
        if (wait.until && Math.ceil(wait.until / minute) * minute + minute === batch.at &&
            (!wait.retry || wait.retry <= now)) return true;
        const count = (data.misses[id] ?? 0) + 1;
        data.misses[id] = count;
        if (count === 3) this.options.report(new PowerError(t("连续三次额度仍未恢复，已停止为这项工作叫醒电脑")));
        return false;
      });
    }
    data.pending = data.pending.filter(batch => batch.ids.length);
    data.night = nextBatch(input.waits, data.misses, now);
  }

  private async update(force = false): Promise<Status> {
    const input = this.options.read(), now = this.now(), data = this.data;
    const need = !input.timer ? "timer" : !input.ac ? "power" : undefined;
    if (data.on && !need) {
      if (data.active) this.protect();
      this.track(input, now);
    } else {
      this.stop();
      delete data.night;
    }
    if (data.user && data.user.at <= now) {
      this.allowSleep = false;
      delete data.user;
    }
    if (input.used) this.allowSleep = false;
    if (data.active) {
      if (input.busy || data.pending.length) this.quiet = undefined;
      else this.quiet ??= this.elapsed();
    }
    this.save();
    try {
      if (input.timer) await this.reconcile(force);
      else this.actual = undefined;
    } catch (error) {
      // 下次预约未核实，不能主动睡回去，也不能无限持有断言。
      if (this.quiet !== undefined && this.elapsed() - this.quiet >= 2 * minute) {
        this.stop();
        this.save();
      }
      throw error;
    }
    if (this.quiet !== undefined && this.elapsed() - this.quiet >= 2 * minute && !this.closed)
      await this.finish();
    const status: Status = { on: data.on };
    if (data.on && need) status.need = need;
    if (data.night && this.armed()) status.at = data.night.at;
    return status;
  }

  private async finish() {
    const safe = () => {
      const s = this.options.read();
      return !this.closed && this.allowSleep && s.ac && s.timer && !s.used && !s.awake && !s.connected &&
        !s.busy && !this.data.pending.length && (first(this.data)?.at ?? Infinity) > this.now();
    };
    if (this.options.read().busy) { this.quiet = undefined; return; }
    if (!safe()) { this.stop(); this.save(); return; }
    try {
      await perform("sleep", { ...this.options, before: async what => {
        await this.options.before(what);
        if (!safe()) throw new PowerError(t("未能让电脑睡眠"));
        this.stop();
        this.save();
      } });
    } catch (error) {
      if (this.options.read().busy) this.quiet = undefined;
      else { this.stop(); this.save(); }
      throw error;
    }
  }

  close() {
    this.closed = true;
    clearTimeout(this.timeout);
    this.release?.();
    this.release = undefined;
  }
}
