import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { hire } from "../own";
import { timerInstalled } from "./old";

const source = readFileSync("native/power/manage.sh", "utf8");
const uid = process.getuid!();

// 生产脚本不提供改根路径的开关。只运行改写过常量的副本，且必须在普通用户下。
function fake() {
  expect(uid).toBeGreaterThan(0);
  const root = mkdtempSync(join(tmpdir(), "shoal-test-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  expect(root).toMatch(/^\/[a-zA-Z0-9_.\/-]+$/);
  const etc = root + "/etc", base = etc + "/shoal-power", rules = etc + "/sudoers.d", rule = rules + "/shoal-power", log = root + "/calls";
  mkdirSync(rules, { recursive: true });
  mkdirSync(base);
  for (const dir of [etc, rules, base]) chmodSync(dir, 0o755);
  writeFileSync(base + "/uid", uid + "\n");
  writeFileSync(base + "/timer.lock", "", { mode: 0o600 });
  writeFileSync(rule, "", { mode: 0o440 });
  // 装着的旧助手：规则和标记还在就被叫到，说明先后错了。
  writeFileSync(base + "/timer", `#!/bin/sh
echo "$*" >> "${log}"
[ ! -e "${rule}" ] && [ ! -e "${base}/uid" ] || exit 70
[ ! -e "${root}/busy" ] || exit 75
`, { mode: 0o755 });
  const text = source.replaceAll("/private/etc", etc)
    .replace('= 0 ] || exit 77', '= ' + uid + ' ] || exit 77')
    .replace('= 0:755', '= ' + uid + ':755');
  expect(text).not.toMatch(/=\/private\/etc|\/Applications\//);
  expect(text).toContain("base=" + base + "\n");
  const script = join(root, "manage.sh");
  writeFileSync(script, text, { mode: 0o700 });
  const run = (...args: string[]) => new Promise<number | null>((resolve, reject) => {
    const child = hire(script, args, { cwd: root, env: { PATH: "/usr/bin:/bin", SHARK_HOME: root }, timeout: 5000 });
    child.stdout.resume(); child.stderr.resume();
    child.on("error", reject); child.on("close", resolve);
  });
  return { root, etc, base, rules, rule, log, run, installed: () => timerInstalled(base, uid) };
}
const mac = it.skipIf(process.platform !== "darwin");

mac("拆干净：先撤规则和标记，再取消预约，最后删文件；再拆一次也不出错", async () => {
  const f = fake();
  expect(f.installed()).toBe(true);
  expect(await f.run("uninstall")).toBe(0);
  expect(readFileSync(f.log, "utf8")).toBe("cancel\n");
  expect(existsSync(f.base) || existsSync(f.rule)).toBe(false);
  expect(f.installed()).toBe(false);
  expect(await f.run("uninstall")).toBe(0);
});

mac("取消不了就停下，权限已撤，仍认得出、能再拆", async () => {
  const f = fake();
  writeFileSync(f.root + "/busy", "");
  expect(await f.run("uninstall")).toBe(75);
  expect(existsSync(f.rule)).toBe(false);
  expect(existsSync(f.base + "/timer")).toBe(true);
  expect(f.installed()).toBe(true);
  rmSync(f.root + "/busy");
  expect(await f.run("uninstall")).toBe(0);
  expect(existsSync(f.base)).toBe(false);
});

mac("不再能装，别的参数一律不认", async () => {
  const f = fake();
  for (const args of [["install"], [], ["uninstall", "x"], ["uninstall "], ["cancel"]]) expect(await f.run(...args), JSON.stringify(args)).toBe(64);
  expect(existsSync(f.log)).toBe(false);
  expect(statSync(f.rule).isFile()).toBe(true);
});

mac("目录别人写得进、或者是链接，就不碰", async () => {
  for (const spoil of [
    (f: ReturnType<typeof fake>) => chmodSync(f.base, 0o777),
    (f: ReturnType<typeof fake>) => chmodSync(f.rules, 0o775),
    (f: ReturnType<typeof fake>) => chmodSync(f.etc, 0o777),
    (f: ReturnType<typeof fake>) => { rmSync(f.base, { recursive: true }); mkdirSync(f.root + "/elsewhere", { mode: 0o755 }); symlinkSync(f.root + "/elsewhere", f.base); },
  ]) {
    const f = fake();
    spoil(f);
    expect(await f.run("uninstall")).toBe(77);
    expect(existsSync(f.log)).toBe(false);
    expect(existsSync(f.rule)).toBe(true);
  }
});

it("脚本只认 root 和固定位置", () => {
  expect(source).toContain('[ "$(/usr/bin/id -u)" = 0 ] || exit 77');
  expect(source).toContain('[ ! -L "$1" ] && [ -d "$1" ]');
  expect(source).toContain("= 0:755 ]");
  expect(source).toMatch(/^safe_dir \/private\/etc \|\| exit 77$/m);
  expect(source).toMatch(/^export PATH=\/usr\/bin:\/bin:\/usr\/sbin:\/sbin /m);
  expect(source).toMatch(/^set -eu$/m);
});

it("没装过、别人装的、位置不对的都不算", () => {
  const root = mkdtempSync(join(tmpdir(), "shoal-old-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  expect(timerInstalled(root + "/none", uid)).toBe(false);
  expect(timerInstalled(root, uid + 1)).toBe(false);
  writeFileSync(root + "/uid", String(uid + 1));
  expect(timerInstalled(root, uid)).toBe(false);
  writeFileSync(root + "/uid", String(uid));
  expect(timerInstalled(root, uid)).toBe(true);
  expect(timerInstalled(root + "/uid", uid)).toBe(false);
});
