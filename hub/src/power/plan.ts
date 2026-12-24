import { lstatSync, readFileSync } from "node:fs";
import type { DeskCalls } from "../../../product/desk";
import { t } from "../../../product/i18n";
import { PowerError, execute, type Run } from "./actions";

const base = "/private/etc/shoal-power";
const rule = "/private/etc/sudoers.d/shoal-power";

export function timerInstalled() {
  try {
    for (const path of [base, base + "/uid", base + "/timer", base + "/timer.lock", rule]) {
      const stat = lstatSync(path);
      if (stat.uid !== 0 || (stat.mode & 0o022) || (path === base ? !stat.isDirectory() : !stat.isFile())) return false;
    }
    return readFileSync(base + "/uid", "utf8").trim() === String(process.getuid?.());
  } catch { return false; }
}

// 仅供本机设置页调用。两段指令固定，不插入任何外部参数。
export async function manageTimer(action: "install" | "uninstall", run: Run = execute) {
  if (action !== "install" && action !== "uninstall") throw new TypeError("timer");
  const script = action === "install"
    ? String.raw`do shell script "/bin/sh -p /Applications/群游.app/Contents/Resources/power/manage.sh install" with administrator privileges`
    : String.raw`do shell script "/bin/sh -p /Applications/群游.app/Contents/Resources/power/manage.sh uninstall" with administrator privileges`;
  try { await run("/usr/bin/osascript", ["-e", script]); }
  catch { throw new PowerError(t("未能更改定时权限，请在电脑上检查管理员授权")); }
}

export function planArgs(request: DeskCalls["power.plan"][0], now = Date.now) {
  const { at, do: kind } = request;
  if (kind !== "wake" && kind !== "on") throw new TypeError("plan");
  const args = ["-n", base + "/timer"];
  if (at === null) args.push("cancel");
  else {
    if (!Number.isSafeInteger(at) || at <= now() || at % 60_000 !== 0) throw new TypeError("at");
    const d = new Date(at), year = d.getFullYear();
    // 拒绝夏令时回拨的重复分钟，避免系统约到另一个时刻。
    if (!(year >= 2000 && year <= 2069) || [30, 60, 120].some(minutes =>
      [-1, 1].some(sign => new Date(at + minutes * sign * 60_000).toString().slice(0, 24) === d.toString().slice(0, 24))))
      throw new TypeError("at");
    const parts = [d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];
    args.push(kind, String(year) + parts.map(value => String(value).padStart(2, "0")).join(""));
  }
  return args;
}

export async function plan(request: DeskCalls["power.plan"][0], run: Run = execute, now = Date.now) {
  const args = planArgs(request, now);
  try { await run("/usr/bin/sudo", args); }
  catch { throw new PowerError(t("未能更改定时，请检查电脑上的定时权限和已有安排")); }
}
