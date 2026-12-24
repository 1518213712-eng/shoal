import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FromShell, ToShell } from "../../../product/shell";
import type { PowerDo } from "../../../product/desk";
import type { Pool } from "../pool/pool";
import type { Remote } from "../remote/remote";
import { language } from "../language";
import { t } from "../../../product/i18n";
import { PowerError, execute, perform, type Run } from "./actions";
import { Awake, type Hold } from "./awake";
import { Night, type NightInput } from "./night";
import { timerInstalled, manageTimer } from "./plan";
import { powerState } from "./state";
import { createWake } from "./wake";

export type Driver = { run: Run; timer: () => boolean; hold: Hold; send: Parameters<typeof createWake>[1] };
type Options = {
  home: string; helper: string; pool: Pool; remote: Remote; driver?: Driver;
  report(e: Error): void; battery(): void;
};

export function powerService(o: Options) {
  const { home, helper, pool, remote } = o;
  const run = o.driver?.run ?? execute, timer = o.driver?.timer ?? timerInstalled;
  const marker = join(home, "power-allowed");
  let ac: boolean | undefined, locked: boolean | undefined, left: number | undefined;
  let lastInput: number | undefined, injection = -Infinity, used = true, closed = false;
  let recovered = false, heard = false, revision = 0;
  const awake = new Awake(home, o.driver?.hold);
  const state = powerState({ helper, awake: () => awake.on, timer, run });
  const wake = createWake(state.networks, o.driver?.send);
  const read = (): NightInput => {
    const waits: NightInput["waits"][number][] = [];
    for (const { talk: k } of pool.store.talks.values()) {
      if (k.gone === "deleted") continue;
      if (k.quotaWait) waits.push({ ...k.quotaWait, id: `talk/${k.id}/${k.quotaWait.source ?? ""}` });
      for (const j of k.jobs) if (!j.ext && !j.blocked && j.state !== "done" && j.hold)
        waits.push({ ...j.hold, id: `job/${k.id}/${j.id}/${j.hold.source ?? ""}` });
    }
    return { ac, timer: timer(), awake: awake.on, connected: remote.connected, used, busy: !!pool.going(), waits };
  };
  const before = async (what: PowerDo) => {
    await remote.away(what);
    if (closed) throw new Error("closed");
  };
  const night = new Night({ home, helper, read, before, run, report: o.report, hold: o.driver?.hold });
  const sync = (force = false) => {
    if (heard && recovered && !closed) language.run(undefined, () => void night.sync(force).catch(o.report));
  };
  const refresh = async () => {
    const rev = ++revision;
    state.invalidate();
    const data = await state.snapshot();
    if (closed || rev !== revision) return;
    left = data.battery?.left;
    if (locked === undefined) locked = data.locked;
    o.battery();
  };
  let acting = false;
  const local = {
    "power.state": async () => {
      const data = await state.state();
      data.allowed = existsSync(marker);
      if (night.user) data.plan = night.user; else delete data.plan;
      return data;
    },
    "power.awake": async ({ on }: { on: boolean }) => { awake.set(on); await night.sync(); return {}; },
    "power.night": (a: { on?: boolean }) => night.night(a),
    "power.plan": async (a: Parameters<Night["plan"]>[0]) => {
      if (!timer()) throw new PowerError(t("请先在电脑上授权定时"));
      await night.plan(a);
      await refresh();
      return {};
    },
  };
  const calls = {
    ...local,
    "power.timer": async ({ on }: { on: boolean }) => {
      if (typeof on !== "boolean") throw new TypeError("timer");
      await manageTimer(on ? "install" : "uninstall", run);
      await night.sync(true);
      await refresh();
      return {};
    },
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
    wake: ({ macs }: { macs: string[] }) => wake(macs),
    "power.do": async ({ do: what }: { do: PowerDo }) => {
      if (acting || closed) throw new Error("busy");
      if ((what === "restart" || what === "off") && !existsSync(marker))
        throw new PowerError(t("请先在电脑上允许群游重启和关机"));
      acting = true;
      try {
        await perform(what, { helper, run, before, pressLock: () => remote.lock() });
        state.invalidate();
        return {};
      } catch (e) {
        await remote.away(what, true).catch(() => {});
        throw e;
      } finally { acting = false; }
    },
  };
  return {
    calls, controls, sync, refresh,
    info: () => ({ plugged: ac, locked, lastInput, lowBattery: ac === false && left !== undefined && left <= 20 }),
    recovered() { recovered = true; sync(true); },
    activity(injected: boolean) {
      if (injected) injection = Date.now();
      if (!used) { used = true; sync(); }
    },
    async shell(m: FromShell): Promise<ToShell | undefined> {
      if (closed) return;
      if (m.t === "wake") {
        const { sent } = await wake(m.macs).catch(() => ({ sent: 0 }));
        return { t: "woke", n: m.n, sent };
      }
      if (m.t === "idle") {
        if (!Number.isFinite(m.secs) || m.secs < 0) return;
        const at = Date.now() - m.secs * 1000;
        if (Math.abs(at - injection) >= 2000) {
          lastInput = at;
          if (m.secs < 60) used = true;
        }
        sync();
        return;
      }
      heard = true;
      ac = m.ac;
      left = undefined;
      awake.power(ac);
      locked = m.locked;
      if (locked !== undefined) state.lockChanged(locked);
      if (ac) o.battery();
      if (m.why === "unlock") used = true;
      if (m.why === "resume") {
        used = false;
        void night.resume("unknown").catch(o.report);
      } else sync(m.why === "start");
      await refresh();
    },
    close() { closed = true; awake.close(); night.close(); },
  };
}
