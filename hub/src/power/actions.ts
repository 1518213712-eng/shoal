import type { PowerDo } from "../../../product/desk";
import { t } from "../../../product/i18n";
import { hire, plainEnv } from "../own";

export class PowerError extends Error {}

export function requireLive() {
  if (process.platform !== "darwin" || process.env.NODE_ENV === "test" || process.env.VITEST ||
      process.env.VITEST_WORKER_ID || process.env.NODE_TEST_CONTEXT) throw new Error("power disabled");
}

export type Run = (bin: string, args: string[]) => Promise<string>;

export const execute: Run = (bin, args) => {
  requireLive();
  return new Promise((resolve, reject) => {
    const child = hire(bin, args, { env: { ...plainEnv(), LC_ALL: "C" },
      timeout: bin === "/usr/bin/osascript" ? 120_000 : 5000 });
    let output = "";
    child.stdin.end();
    child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
    child.stderr.resume();
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolve(output) : reject(new Error("power exit " + code)));
  });
};

export type ActionOptions = {
  helper: string;
  /** 要断线了，先告诉连着的设备。 */
  before: () => Promise<void>;
  light: () => Promise<boolean>;
  lock: () => Promise<void>;
  run?: Run;
  wait?: (ms: number) => Promise<void>;
};

export async function perform(what: PowerDo, o: ActionOptions) {
  const run = o.run ?? execute;
  const must = async (work: Promise<unknown>, failure: string) => {
    try { await work; } catch { throw new PowerError(failure); }
  };
  switch (what) {
    case "light":
      if (!await o.light().catch(() => false)) throw new PowerError(t("屏幕没有亮，请再试一次"));
      return;
    case "lock":
      return must((async () => {
        if ((await run(o.helper, ["locked"])).trim() === "yes") return;
        await o.lock();
        await run(o.helper, ["verify-lock"]);
      })(), t("未能确认锁屏，请在电脑上检查锁屏状态"));
    case "dark":
      return must(run("/usr/bin/pmset", ["displaysleepnow"]), t("未能让屏幕熄灭"));
    case "off":
      await o.before();
      await must(run("/usr/bin/osascript", ["-e", 'tell application "System Events" to shut down']), t("系统没有完成请求，请检查自动化权限或等待保存的窗口"));
      // Apple 事件返回只代表请求已送达。若本会话还能回话，不能把它当作已经关机。
      await (o.wait ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms))))(60_000);
      throw new PowerError(t("电脑还在线，可能有应用在等你保存或取消了操作"));
    default: throw new TypeError("PowerDo");
  }
}
