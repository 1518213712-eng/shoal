import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { t } from "../../../product/i18n";
import type { Pool } from "../pool/pool";
import type { Remote } from "../remote/remote";
import { PowerError } from "./actions";
import { planArgs } from "./plan";
import { powerService } from "./service";

const now = () => 1_700_000_000_000;
const aligned = Math.floor(now() / 60000) * 60000 + 3 * 86400_000;

it("合法唤醒仅生成非交互 timer 参数", () => {
  expect(planArgs({ do: "wake", at: aligned }, now)).toEqual([
    "-n", expect.stringMatching(/\/timer$/), "wake", expect.stringMatching(/^\d{12}$/),
  ]);
});

it("取消定时不夹带时间参数", () => {
  expect(planArgs({ do: "on", at: null }, now)).toEqual(["-n", expect.stringMatching(/\/timer$/), "cancel"]);
});

const badPlans: [string, unknown][] = [
  ["非整数 at", { do: "wake", at: aligned + 0.5 }],
  ["过去时间", { do: "wake", at: Math.floor(now() / 60000) * 60000 - 60000 }],
  ["未对齐分钟", { do: "wake", at: aligned + 123 }],
  ["超大时间", { do: "wake", at: 8_640_000_000_000_000 }],
  ["2070年以后", { do: "wake", at: new Date("2099-01-01T00:00:00").getTime() }],
  ["非法 do", { do: "poweron; rm -rf /", at: aligned }],
  ["do=restart", { do: "restart", at: aligned }],
  ["at=NaN", { do: "wake", at: NaN }],
  ["at=Infinity", { do: "wake", at: Infinity }],
  ["at 字符串注入", { do: "wake", at: "2030010100 00; reboot" }],
];
it.each(badPlans)("planArgs 拒绝 %s", (_, request) => {
  expect(() => planArgs(request as Parameters<typeof planArgs>[0], now)).toThrow(TypeError);
});

it("连续 2000 分钟的定时参数只含指定动作和十二位数字", () => {
  for (let i = 0; i < 2000; i++) {
    const action = i % 2 ? "wake" : "on";
    const args = planArgs({ do: action, at: aligned + i * 60000 }, now);
    expect(args.slice(2)).toEqual([action, expect.stringMatching(/^\d{12}$/)]);
  }
});

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "attack-power-"));
  onTestFinished(() => fs.rmSync(home, { recursive: true, force: true }));
  const timer = vi.fn(() => false);
  const run = vi.fn(async () => "");
  const pool = { store: { talks: new Map() }, going: () => false, busy: () => false, asks: [] };
  const remote = { away: async () => {}, connected: false, foreground: () => [], devices: () => [], lock: async () => {} };
  const service = powerService({
    home, helper: "", pool: pool as unknown as Pool, remote: remote as unknown as Remote,
    driver: { run, timer, hold: () => () => {}, send: async () => {} },
    report: vi.fn(), battery: vi.fn(),
  });
  onTestFinished(() => service.close());
  return { controls: service.controls, run, timer };
}

it.each(["power.timer", "power.allow"])("远程接口不暴露 %s", key => {
  expect(setup().controls).not.toHaveProperty([key]);
});

it.each(["restart", "off"] as const)("电脑未授权时拒绝远程 %s", async action => {
  await expect(setup().controls["power.do"]({ do: action })).rejects.toThrow(new PowerError(t("请先在电脑上允许群游重启和关机")));
});

it("连续请求重启和关机也不执行系统命令", async () => {
  const { controls, run } = setup();
  for (const action of ["restart", "off"] as const) {
    await expect(controls["power.do"]({ do: action })).rejects.toThrow(new PowerError(t("请先在电脑上允许群游重启和关机")));
  }
  expect(run).not.toHaveBeenCalled();
});

it("未安装定时助手时拒绝远程安排未来的唤醒", async () => {
  const { controls, run, timer } = setup();
  timer.mockClear();
  const at = Math.ceil(Date.now() / 60000) * 60000 + 3600000;
  await expect(controls["power.plan"]({ do: "wake", at })).rejects.toThrow(new PowerError(t("请先在电脑上授权定时")));
  expect(timer).toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

function script(name: string) {
  return fs.readFileSync(new URL("../../../native/power/" + name, import.meta.url), "utf8")
    .replace(/^\s*#.*$/gm, "");
}

const timer = script("timer.sh");
const manage = script("manage.sh");

it("timer.sh 固定 PATH", () => {
  expect(/export PATH=\/usr\/bin:\/bin:\/usr\/sbin:\/sbin/.test(timer)).toBe(true);
});

it("timer.sh set -eu", () => {
  expect(/set -eu/.test(timer)).toBe(true);
});

it("timer.sh 参数只认 on/wake/cancel", () => {
  expect(timer).toContain('if [ "$#" = 1 ] && [ "$1" = cancel ]');
  expect(timer).toMatch(/case "\$1" in\s+on\) kind=poweron ;;\s+wake\) kind=wake ;;\s+\*\) exit 64 ;;/);
});

it("timer.sh 年份白名单限制", () => {
  expect(/20\[0-6\]/.test(timer)).toBe(true);
});

it("manage.sh 要求 root", () => {
  expect(/\[ "\$\(\/usr\/bin\/id -u\)" = 0 \]/.test(manage)).toBe(true);
});

it("manage.sh 核对 /private/etc 非软链接且 0:755", () => {
  expect(manage).toContain('[ ! -L "$1" ] && [ -d "$1" ]');
  expect(manage).toContain('= 0:755 ]');
  expect(/safe_dir \/private\/etc \|\| exit/.test(manage)).toBe(true);
});

it("manage.sh sudoers 经 visudo -cf 校验", () => {
  expect(/visudo -cf/.test(manage)).toBe(true);
});

it("manage.sh 规则只给具体 UID 的 timer", () => {
  expect(manage.includes('#%s ALL=(root) NOPASSWD: NOSETENV: %s/timer')).toBe(true);
  expect(manage.includes('"$user" "$base"')).toBe(true);
});

it("manage.sh 已存在规则时拒绝(不覆盖)", () => {
  expect(/\[ ! -e "\$rule" \] && \[ ! -L "\$rule" \] \|\| exit/.test(manage)).toBe(true);
});
