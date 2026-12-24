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
  before: (what: PowerDo) => Promise<void>;
  pressLock?: () => Promise<void>;
  run?: Run;
  wait?: (ms: number) => Promise<void>;
};

export async function perform(what: PowerDo, options: ActionOptions) {
  let bin: string, args: string[], failure: string;
  switch (what) {
    case "lock":
      bin = options.helper;
      args = ["verify-lock"];
      failure = t("未能确认锁屏，请在电脑上检查锁屏状态");
      break;
    case "dark":
    case "sleep":
      bin = "/usr/bin/pmset";
      args = [what === "dark" ? "displaysleepnow" : "sleepnow"];
      failure = what === "dark" ? t("未能让屏幕熄灭") : t("未能让电脑睡眠");
      break;
    case "restart":
    case "off":
      bin = "/usr/bin/osascript";
      args = ["-e", what === "restart" ? 'tell application "System Events" to restart' : 'tell application "System Events" to shut down'];
      failure = t("系统没有完成请求，请检查自动化权限或等待保存的窗口");
      break;
    default: throw new TypeError("PowerDo");
  }
  await options.before(what);
  const run = options.run ?? execute;
  try {
    if (what === "lock") {
      if ((await run(bin, ["locked"])).trim() === "yes") return;
      if (!options.pressLock) throw new PowerError(failure);
      await options.pressLock();
    }
    await run(bin, args);
  }
  catch { throw new PowerError(failure); }
  // Apple 事件返回只代表请求已送达。若本会话还能回话，不能把它当作已经关机。
  if (what === "restart" || what === "off") {
    await (options.wait ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms))))(60_000);
    throw new PowerError(t("电脑还在线，可能有应用在等你保存或取消了操作"));
  }
}
