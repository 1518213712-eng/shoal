import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hire } from "../own";

// 生产脚本不提供改根路径的开关。只运行改写过常量的副本，且必须在普通用户下。
it.skipIf(process.platform !== "darwin")("在假根路径装、用、卸，visudo 仅做语法检查", async () => {
  const uid = process.getuid!();
  expect(uid).toBeGreaterThan(0);
  const root = mkdtempSync(join(tmpdir(), "shoal-test-"));
  try {
    expect(root).toMatch(/^\/[a-zA-Z0-9_.\/-]+$/);
    const etc = root + "/etc", base = etc + "/shoal-power", rule = etc + "/sudoers.d/shoal-power";
    const helper = base + "/timer", log = root + "/calls";
    mkdirSync(etc, { mode: 0o755 });
    writeFileSync(root + "/fake", `#!/bin/sh
set -eu
cd "${root}"
if [ "$1" = -g ]; then
    echo " [0]  wake at 03/04/2040 10:00:00 by 'other'"
    if [ -f event ]; then cat event; fi
    exit 0
fi
printf "<%s>" "$@" >> calls
echo >> calls
if [ "$2" = cancel ]; then rm event; else
    echo " [1]  $2 at $3 by '$4'" | sed 's|/40 |/2040 |' > event
fi
`, { mode: 0o700 });
    for (const name of ["manage.sh", "timer.sh"]) {
      const text = readFileSync("native/power/" + name, "utf8")
        .replaceAll("/private/etc", etc)
        .replaceAll("$(/bin/date +%s)", "1893456000")
        .replace("/usr/bin/lockf -s -t 0 9", `/usr/bin/lockf -s -t 0 9
if [ -f "${root}/pause" ]; then
    echo ready
    read -r proceed
fi`)
        .replace("/usr/bin/pmset", root + "/fake")
        .replace("/Applications/群游.app/Contents/Resources/power", root)
        .replace('= 0 ] || exit 77', '= ' + uid + ' ] || exit 77')
        .replace('= 0:755', '= ' + uid + ':755')
        .replace("$(/usr/bin/stat -f '%u' /dev/console)", "501");
      expect(text).not.toMatch(/\/usr\/bin\/pmset|\/Applications\/|\/dev\/console|=\/private\/etc/);
      expect(text).toContain("base=" + base + "\n");
      if (name === "timer.sh") expect(text).toContain("pm=" + root + "/fake\n");
      else expect(text).toContain("rules=" + etc + "/sudoers.d\n");
      writeFileSync(join(root, name), text, { mode: 0o700 });
    }
    const invoke = (bin: string, ...args: string[]) => new Promise<{ code: number | null; output: string }>((resolve, reject) => {
      if (!bin.startsWith(root + "/")) throw new Error("fake root only");
      const child = hire(bin, args, { cwd: root, env: { PATH: "/usr/bin:/bin", SHARK_HOME: root }, timeout: 3000 });
      let output = "";
      child.stdout.on("data", d => { output += d; });
      child.stderr.on("data", d => { output += d; });
      child.on("error", reject);
      child.on("close", code => resolve({ code, output }));
    });
    const manage = join(root, "manage.sh");
    const install = await invoke(manage, "install");
    expect(install.code, install.output).toBe(0);
    expect(install.output).toContain("parsed OK");
    expect(statSync(rule).mode & 0o777).toBe(0o440);
    expect(statSync(helper).mode & 0o777).toBe(0o755);
    expect(readFileSync(rule, "utf8")).toBe("#501 ALL=(root) NOPASSWD: NOSETENV: " + helper + "\n");
    expect((await invoke(manage, "install")).code).not.toBe(0);
    expect(statSync(base + "/timer.lock").mode & 0o777).toBe(0o600);
    const date = "204003041206";
    for (const args of [[], ["cancel", "now"], ["cancel "], ["off", date], ["wake;", date], ["../on", date],
      ["wake", date, "x"], ["on", "200001011200"], ["on", "204002301200"], ["on", "204002282460"],
      ...[" " + date, date + " ", date + ";id", date + "\n", "../" + date, "2040 3041206", "2040\n3041206",
        "2040;3041206", "2040/3041206", "2040\t3041206", "-123", "207001011200"].map(d => ["wake", d])])
      expect((await invoke(helper, ...args)).code, JSON.stringify(args)).toBe(64);
    expect(existsSync(log)).toBe(false);
    // 持锁时让第一个助手停在内建 read。先强杀，再用同一把锁跑完一次并发竞争。
    for (const kill of [true, false]) {
      writeFileSync(root + "/pause", "");
      const first = hire(helper, ["wake", date], { cwd: root, env: { SHARK_HOME: root }, timeout: 4000 });
      const done = new Promise(resolve => first.once("close", (code, signal) => resolve(signal ?? code)));
      try {
        await new Promise<void>((resolve, reject) => {
          first.stdout.once("data", data => String(data).trim() === "ready" ? resolve() : reject(new Error("lock")));
          first.once("close", () => reject(new Error("early exit")));
          first.once("error", reject);
        });
        rmSync(root + "/pause");
        expect((await invoke(helper, "on", date)).code).toBe(75);
        expect(existsSync(log)).toBe(false);
      } finally {
        if (kill) first.kill("SIGKILL");
        else first.stdin.end("go\n");
      }
      expect(await done).toBe(kill ? "SIGKILL" : 0);
    }
    expect(readFileSync(log, "utf8").trim().split("\n")).toHaveLength(1);
    for (const args of [["on", "204003051206"], ["cancel"], ["cancel"], ["wake", date]]) {
      const result = await invoke(helper, ...args);
      expect(result.code, result.output).toBe(0);
    }
    const uninstall = await invoke(manage, "uninstall");
    expect(uninstall.code, uninstall.output).toBe(0);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([
      "<schedule><wake><03/04/40 12:06:00><org.shoal.power>",
      "<schedule><cancel><wake><03/04/40 12:06:00><org.shoal.power>",
      "<schedule><poweron><03/05/40 12:06:00><org.shoal.power>",
      "<schedule><cancel><poweron><03/05/40 12:06:00><org.shoal.power>",
      "<schedule><wake><03/04/40 12:06:00><org.shoal.power>",
      "<schedule><cancel><wake><03/04/40 12:06:00><org.shoal.power>"
    ]);
    expect(existsSync(base)).toBe(false);
    expect(existsSync(rule)).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 15000);
