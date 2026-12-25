// 上一版的「定时唤醒」要装一个能以 root 运行的助手。这一版没有定时了，这里只管认出它、拆掉它。
import { lstatSync, readFileSync } from "node:fs";
import { t } from "../../../product/i18n";
import { PowerError, execute, type Run } from "./actions";

export function timerInstalled(base = "/private/etc/shoal-power", owner = 0) {
  try {
    const stat = lstatSync(base);
    if (!stat.isDirectory() || stat.uid !== owner) return false;
  } catch { return false; }
  // 拆到一半会先没了这份标记，剩下的仍要拆。写着别人的就不是我装的。
  try { return readFileSync(base + "/uid", "utf8").trim() === String(process.getuid?.()); }
  catch (e) { return (e as NodeJS.ErrnoException).code === "ENOENT"; }
}

// 仅供本机设置页调用。指令固定，不插入任何外部参数。
export async function removeTimer(run: Run = execute) {
  try {
    await run("/usr/bin/osascript", ["-e", String.raw`do shell script "/bin/sh -p /Applications/群游.app/Contents/Resources/power/manage.sh uninstall" with administrator privileges`]);
  } catch { throw new PowerError(t("没有拆掉旧的定时助手，请在电脑上输入管理员密码后再试")); }
}
