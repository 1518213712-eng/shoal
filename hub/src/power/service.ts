import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FromShell, ToShell } from "../../../product/shell";
import type { PowerDo, PowerState } from "../../../product/desk";
import type { UnlockWhy } from "../../../product/phone";
import type { Pool } from "../pool/pool";
import { t } from "../../../product/i18n";
import { PowerError, execute, perform, type Run } from "./actions";
import { Awake, type Hold } from "./awake";
import { removeTimer, timerInstalled } from "./old";
import { powerState } from "./state";
import { createWake } from "./wake";

/** 远程核心给这里用的几样，约定在 docs/pocket.md 第十四节 11。 */
export interface Link {
  /** 有设备连着，或者门开着在等记住的设备。 */ readonly standing: boolean;
  light(): Promise<boolean>;
  lock(): Promise<void>;
  unlock(pass: string): Promise<{ ok: boolean; why?: UnlockWhy }>;
  away(what: "sleep" | "off", undo?: true): Promise<void>;
}
/** timer：旧的定时助手还在不在。 */
export type Driver = { run: Run; timer: () => boolean; hold: Hold; send: Parameters<typeof createWake>[1] };
type Options = {
  home: string; helper: string; pool: Pool; remote: Link; driver?: Driver;
  report(e: Error): void; battery(): void;
};

const TRIES = 5, PAUSE = 10 * 60_000;

export function powerService(o: Options) {
  const { home, helper, pool, remote } = o;
  const run = o.driver?.run ?? execute, timer = o.driver?.timer ?? timerInstalled;
  const marker = join(home, "power-allowed");
  let ac: boolean | undefined, locked: boolean | undefined, left: number | undefined;
  let lastInput: number | undefined, injection = -Infinity, closed = false, told = false, revision = 0;
  let misses = 0, until = 0;
  const awake = new Awake(home, o.driver?.hold);
  const state = powerState({ helper, awake: () => awake.on, run });
  const wake = createWake(state.networks, o.driver?.send);

  /** 有人要连、有活在做、有活在等额度，三样占一样就不能睡。 */
  const wanted = () => remote.standing || !!pool.going() || [...pool.store.talks.values()].some(({ talk: k }) =>
    k.gone !== "deleted" && (!!k.quotaWait || k.jobs.some(j => !j.ext && !j.blocked && j.state !== "done" && !!j.hold)));
  const sync = () => {
    if (closed) return;
    try {
      awake.update({ want: wanted(), ac, left });
      told = false;
    } catch {
      if (!told) o.report(new PowerError(t("未能保持电脑唤醒")));
      told = true;
    }
  };
  // server 已有每分钟一次的 refresh。只有防睡或低电量提醒需要电量，不顺带查网卡和磁盘。
  const refresh = async (event = false) => {
    if (closed) return;
    sync();
    if (!event && !(awake.on && wanted()) && !pool.going()) return;
    const rev = revision;
    const data = await state.battery().catch(() => undefined);
    if (!data || closed || rev !== revision) return;
    if (!event || ac === undefined) ac = data.ac ?? ac;
    if (data.battery) left = data.battery.left;
    sync();
    o.battery();
  };

  // 同一件事不叠着做。关机要等系统一分钟，这期间仍要能点亮屏幕去看是谁拦着。
  const doing = new Set<string>();
  const once = async <T>(key: string, fn: () => Promise<T>) => {
    if (closed || doing.has(key)) throw new PowerError(t("操作太快，请稍后再试"));
    doing.add(key);
    try { return await fn(); } finally { doing.delete(key); state.invalidate(); }
  };
  const refusal: Record<UnlockWhy, () => string> = {
    wrong: () => t("密码不对"),
    dark: () => t("屏幕没有亮，请再试一次"),
    denied: () => t("请先在电脑上允许群游使用辅助功能"),
    failed: () => t("电脑没有接受，请在电脑前解锁"),
  };
  const unlock = async (pass: string) => {
    const wait = until - Date.now();
    if (wait > 0) throw new PowerError(t("试得太多了，{n} 分钟后再试", { n: Math.ceil(wait / 60_000) }));
    let why: UnlockWhy = "failed";
    try {
      const result = await remote.unlock(pass);
      if (result.ok) { misses = 0; return; }
      if (result.why && Object.hasOwn(refusal, result.why)) why = result.why;
    } catch { /* 原来的错误里可能夹着发过去的那句话，不往外带 */ }
    // 没亮、没权限时还没轮到核对密码，不算一次。
    if ((why === "wrong" || why === "failed") && ++misses >= TRIES) { misses = 0; until = Date.now() + PAUSE; }
    throw new PowerError(refusal[why]());
  };

  const local = {
    "power.state": async (desktop = false): Promise<PowerState> => {
      try { return { ...await state.state(desktop), allowed: existsSync(marker) }; }
      catch (e) { throw e instanceof PowerError ? e : new PowerError(t("暂时读不到电源状态，请稍后再试")); }
    },
    "power.awake": async ({ on }: { on: boolean }) => { awake.set(on); await refresh(); return {}; },
  };
  const calls = {
    ...local,
    "power.state": async (): Promise<PowerState> => ({ ...await local["power.state"](true), ...(timer() ? { old: true as const } : {}) }),
    "power.clean": () => once("clean", async () => { await removeTimer(run); return {}; }),
    "power.allow": async () => {
      try {
        await run("/usr/bin/osascript", ["-e", 'tell application "System Events" to get its version']);
        writeFileSync(marker, "", { mode: 0o600 });
        return { ok: true };
      } catch { return { ok: false }; }
    },
  };
  const controls = {
    ...local,
    "power.state": () => local["power.state"](),
    wake: ({ macs }: { macs: string[] }) => wake(macs),
    "power.do": ({ do: what }: { do: PowerDo }) => once(what, async () => {
      if (what === "off" && !existsSync(marker)) throw new PowerError(t("请先在电脑上允许群游关机"));
      try {
        await perform(what, {
          helper, run, light: () => remote.light(), lock: () => remote.lock(),
          before: async () => { await remote.away("off"); if (closed) throw new Error("closed"); },
        });
        return {};
      } catch (e) {
        if (what === "off") await remote.away("off", true).catch(() => {});
        throw e;
      }
    }),
    "power.unlock": ({ pass }: { pass: string }) => once("unlock", async () => {
      if (typeof pass !== "string" || !pass || pass.length > 1024) throw new PowerError(t("密码不对"));
      await unlock(pass);
      return {};
    }),
  };
  /** 睡和醒都只是知会一声。连接多半已经断了，说不出去就算了，更不能让系统等着。 */
  const tell = (undo?: true) => { void (async () => remote.away("sleep", undo))().catch(() => {}); };
  return {
    calls, controls, sync, refresh,
    info: () => ({ plugged: ac, locked, lastInput, lowBattery: ac === false && left !== undefined && left <= 20 }),
    activity(injected: boolean) { if (injected) injection = Date.now(); },
    async shell(m: FromShell): Promise<ToShell | undefined> {
      if (closed) return;
      if (m.t === "wake") {
        const { sent } = await wake(m.macs).catch(() => ({ sent: 0 }));
        return { t: "woke", n: m.n, sent };
      }
      if (m.t === "idle") {
        if (!Number.isFinite(m.secs) || m.secs < 0) return;
        const at = Date.now() - m.secs * 1000;
        // 远程点按也会让系统的空闲时间归零，不能当成有人坐在电脑前。
        if (Math.abs(at - injection) >= 2000) lastInput = at;
        return;
      }
      if (m.why === "suspend") { tell(); return; }
      if (m.why === "resume") tell(true);
      if (m.locked !== undefined) { locked = m.locked; state.lockChanged(locked); }
      if (m.why === "lock" || m.why === "unlock") return;
      revision++;
      state.invalidate();
      ac = m.ac;
      left = undefined;
      if (ac) o.battery();
      await refresh(true);
    },
    close() { closed = true; awake.close(); },
  };
}
