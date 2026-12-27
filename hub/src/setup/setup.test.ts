import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Accounts } from "../accounts/accounts";
import { installApp, type AppInstallDeps } from "./app-install";
import { Queue } from "./queue";
import { install, loginInfo, type Exec } from "./tools";

let home: string, env: NodeJS.ProcessEnv;
beforeEach(() => {
  home = fs.mkdtempSync(join(os.tmpdir(), "shark-setup-"));
  env = { HOME: home, SHARK_HOME: home, PATH: home };
  vi.stubEnv("HOME", home);
  vi.stubEnv("SHARK_HOME", home);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});
const ok = { ok: true, stdout: "", stderr: "" };
const signal = () => new AbortController().signal;

it.each([[false, false, "脚本"], [false, true, "超时"], [true, false, "未找到"]] as const)("安装结果 %s 超时 %s", async (success, timeout, why) => {
  const exec = vi.fn<Exec>(async () => ({ ...ok, ok: success, timeout }));
  await expect(install("claude", true, false, env, signal(), vi.fn(), exec)).rejects.toThrow(why);
  expect(exec).toHaveBeenCalledWith("/bin/bash", ["-o", "pipefail", "-c", "curl -fsSL https://claude.ai/install.sh | bash"], { timeout: 900000 });
});
it("更新前后读取版本", async () => {
  fs.writeFileSync(env.SHARK_CLAUDE_BIN = join(home, "version.stub"), "#!/bin/sh\nexit 1", { mode: 0o700 });
  const exec = vi.fn<Exec>().mockResolvedValueOnce({ ...ok, stdout: "2.1.3" }).mockResolvedValueOnce(ok).mockResolvedValue({ ...ok, stdout: "2.1.9" });
  const update = () => install("claude", true, true, env, signal(), vi.fn(), exec);
  expect(await update()).toBe("2.1.3 → 2.1.9");
  expect(await update()).toContain("最新");
});
function pkg(fail = ""): AppInstallDeps {
  return {
    bundle: /^Demo\.app$/, source: { hosts: ["example.invalid"], resolve: () => "https://example.invalid/test" },
    teamId: "1234567890", arch: "arm64", dirs: [join(home, "Applications")], signal: signal(), onProgress: vi.fn(),
    fetchFn: vi.fn(async () => new Response("PK\x03\x04")),
    exec: vi.fn<Exec>(async (_, args) => {
      if (args[0] === "-x") fs.mkdirSync(join(args[3], "Demo.app"));
      return { ...ok, ok: fail !== args[0], stderr: "TeamIdentifier=" + (fail === "team" ? "ABCDEFGHIJ" : "1234567890") };
    }),
  };
}
it.each(["http://example.invalid", "https://example.invalid.evil.test"])("禁止跳转 %s", async url => {
  const d = pkg();
  d.fetchFn = vi.fn(async () => Response.redirect(url));
  await expect(installApp(d)).rejects.toThrow(/下载地址/);
  expect(d.fetchFn).toHaveBeenCalledTimes(1);
  expect(d.exec).not.toHaveBeenCalled();
});
it.each(["--verify", "team", "--assess"])("校验失败不拷贝 %s", async fail => {
  const d = pkg(fail);
  await expect(installApp(d)).rejects.toThrow(/签名|安全/);
  expect(fs.existsSync(d.dirs[0])).toBe(false);
});
it("通过校验才复制，已有的不覆盖", async () => {
  const d = pkg();
  const target = await installApp(d);
  expect(vi.mocked(d.exec).mock.calls.map(c => c[1][0])).toEqual(["-x", "--verify", "-dv", "--assess", expect.stringContaining("Demo.app")]);
  fs.writeFileSync(join(target, "keep"), "ok");
  await installApp(d);
  expect(d.exec).toHaveBeenCalledTimes(9);
  expect(fs.readFileSync(join(target, "keep"), "utf8")).toBe("ok");
});
it("只给官方登录页和设备码", () => {
  expect(loginInfo("claude", "https://claude.ai.fake.test/")).toEqual({});
  expect(loginInfo("claude", "https://auth.claude.ai/test\nUser code: ABCD-1234")).toEqual({ url: "https://auth.claude.ai/test", code: "ABCD-1234" });
});
it("拒绝清单外请求和桌面更新", () => {
  const q = new Queue(vi.fn(), vi.fn());
  const req = { who: "claude", form: "app", step: "update" } as const;
  expect(() => q.add(req)).toThrow(/自行更新/);
  expect(() => q.add({ ...req, who: "constructor" })).toThrow(/订阅/);
  expect(() => q.add({ ...req, step: "shell" as never })).toThrow(/不支持/);
  expect(() => q.add({ ...req, form: "shell" as never })).toThrow(/不支持/);
  expect(q.list()).toEqual([]);
});
it("同一家命令行和桌面应用都排着，停哪一件就是哪一件", async () => {
  const q = new Queue(async (_a, signal) => {
    if (!signal.aborted) await new Promise(resolve => signal.addEventListener("abort", resolve));
    return "done";
  }, vi.fn());
  const cli = q.add({ who: "claude", form: "cli", step: "install" }), app = q.add({ who: "claude", form: "app", step: "install" });
  await Promise.resolve();
  q.stop("claude", "app");
  expect(q.list().map(x => [x.form, x.state])).toEqual([["cli", "run"], ["app", "run"]]);
  q.stop("claude", "cli");
  await expect(cli).rejects.toThrow(/停止/);
  await expect(app).rejects.toThrow(/停止/);
});
it("串行处理、停止、十分钟后清理", async () => {
  vi.useFakeTimers();
  const action = vi.fn<ConstructorParameters<typeof Queue>[0]>(async ({ who }, signal) => {
    if (who === "claude") await new Promise(resolve => signal.addEventListener("abort", resolve));
    return "done";
  });
  const q = new Queue(action, vi.fn());
  const first = q.add({ who: "claude", form: "cli", step: "install" });
  const next = q.add({ who: "codex", form: "cli", step: "install" });
  await Promise.resolve();
  expect(action).toHaveBeenCalledTimes(1);
  q.stop("claude");
  await expect(first).rejects.toThrow(/停止/);
  await next;
  expect(q.list().map(x => x.state)).toEqual(["fail", "ok"]);
  vi.advanceTimersByTime(600000);
  expect(q.list()).toEqual([]);
});
it("打开应用只用清单中匹配的路径", async () => {
  const exec = vi.fn<Exec>(async () => ok);
  const a = new Accounts({ dir: home, env, exec, changed: vi.fn(), log: vi.fn() });
  await expect(a.open("grok")).rejects.toThrow(/尚未安装/);
  const path = join(home, "Applications/Grok Build.app");
  fs.mkdirSync(path, { recursive: true });
  await a.open("grok");
  expect(exec).toHaveBeenCalledWith("/usr/bin/open", ["-a", path], { timeout: 5000 });
  a.stop();
});

it("需要同意许可时不复制，也不传同意参数", async () => {
  const d = pkg("attach");
  d.fetchFn = vi.fn(async () => new Response("koly" + "0".repeat(508)));
  await expect(installApp(d)).rejects.toThrow(/许可/);
  expect(d.exec).toHaveBeenCalledTimes(1);
  expect(vi.mocked(d.exec).mock.calls[0][1]).toEqual(["attach", expect.any(String), "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", expect.any(String)]);
});

it("假安装结束后重新检测，清单外的参数不进入命令", async () => {
  const status = env.SHARK_GROK_BIN = join(home, "status.stub");
  const exec = vi.fn<Exec>(async (bin, args) => {
    if (bin === "/bin/bash") fs.writeFileSync(status, '#!/bin/sh\necho "not logged in"', { mode: 0o700 });
    return { ...ok, stdout: args[0] === "--version" ? "v1.2.3" : "" };
  });
  const a = new Accounts({ dir: home, env, exec, changed: vi.fn(), log: vi.fn() });
  const input = { who: "grok", form: "cli", step: "install", script: "untrusted" } as const;
  await a.setup(input);
  await a.check();
  expect(a.members().find(m => m.id === "grok")?.cli).toEqual({ has: true, version: "1.2.3" });
  expect(exec.mock.calls[0][1]).toEqual(["-o", "pipefail", "-c", "curl -fsSL https://x.ai/cli/unified/install.sh | bash"]);
  expect(a.setups()[0].state).toBe("ok");
  a.stop();
});

it("替不了用户装的桌面应用：直接打开那一家的官方下载页，不真的下载", async () => {
  // Grok 的桌面应用没有官方直链
  const exec = vi.fn<Exec>(async () => ok);
  expect(await install("grok", false, false, env, signal(), vi.fn(), exec)).toContain("官网");
  expect(exec).toHaveBeenCalledTimes(1); expect(exec).toHaveBeenCalledWith("/usr/bin/open", ["https://cursor.com/download"], { timeout: 5000 });
});

it("ZCode 没有官方脚本和直链：装桌面版、装命令行都只打开官网下载页，不跑脚本、不下载", async () => {
  for (const cli of [false, true]) {
    const exec = vi.fn<Exec>(async () => ok);
    expect(await install("zcode", cli, false, env, signal(), vi.fn(), exec)).toContain("官网");
    expect(exec).toHaveBeenCalledTimes(1); expect(exec).toHaveBeenCalledWith("/usr/bin/open", ["https://zcode.z.ai/cn"], { timeout: 5000 });
  }
  // 桌面版已经装着，命令行没有：还是只给下载页，不报「安装后未找到命令行」
  fs.mkdirSync(join(home, "Applications/ZCode.app"), { recursive: true });
  const exec = vi.fn<Exec>(async () => ok);
  expect(await install("zcode", true, false, env, signal(), vi.fn(), exec)).toContain("官网");
  expect(await install("zcode", false, false, env, signal(), vi.fn(), exec)).toBe("已安装");
  expect(exec).toHaveBeenCalledTimes(1);
});

it("桌面应用自带的命令行标 bundled 且更新不跑脚本", async () => {
  const claudeBin = join(home, "Library/Application Support/Claude/claude-code/2.5.0/b1/claude.app/Contents/MacOS/claude");
  fs.mkdirSync(join(claudeBin, ".."), { recursive: true });
  fs.writeFileSync(claudeBin, "#!/bin/sh\nexit 0", { mode: 0o700 });
  const codexBin = join(home, "Applications/Codex.app/Contents/Resources/codex");
  fs.mkdirSync(join(codexBin, ".."), { recursive: true });
  fs.writeFileSync(codexBin, "#!/bin/sh\nexit 0", { mode: 0o700 });
  const openBin = join(home, "Applications/OpenCode.app/Contents/Resources/opencode-cli");
  fs.mkdirSync(join(openBin, ".."), { recursive: true });
  fs.writeFileSync(openBin, "#!/bin/sh\nexit 0", { mode: 0o700 });

  // 这里测的是 APP 内置路径的选择，执行位由三个临时样本的文件模式给出。
  // 部分宿主禁止对这些保留名称做 X_OK 探测，即使它们是空白脚本。
  const fixtures = new Set([claudeBin,codexBin,openBin]);
  const nativeAccess = fs.accessSync;
  const access = vi.spyOn(fs,"accessSync").mockImplementation((p, mode) => {
    if (typeof p==="string" && fixtures.has(p) && mode === fs.constants.X_OK && (fs.statSync(p).mode & 0o100)) return;
    nativeAccess(p,mode);
  });
  const exec = vi.fn<Exec>(async () => ({ ...ok, stdout: "2.5.0" }));
  const a = new Accounts({ dir: home, env, exec, changed: vi.fn(), log: vi.fn() });
  try {
    await a.check();
    for (const id of ["claude", "codex", "opencode"]) {
      expect(a.members().find(m => m.id === id)?.cli).toMatchObject({ has: true, bundled: true });
    }
    exec.mockClear();
    await expect(a.setup({ who: "claude", form: "cli", step: "update" })).rejects.toThrow(/桌面应用会自行更新/);
    await expect(a.setup({ who: "codex", form: "cli", step: "update" })).rejects.toThrow(/桌面应用会自行更新/);
    expect(exec.mock.calls.some(([bin]) => bin === "/bin/bash")).toBe(false);
  } finally {
    access.mockRestore();
    a.stop();
  }
});

it("命令行更新后标记 latest，版本变化或超过 24 小时后清除", async () => {
  let now = Date.parse("2026-12-18T10:00:00Z");
  let ver = "1.0.0";
  fs.writeFileSync(env.SHARK_GROK_BIN = join(home, "status.stub"), "#!/bin/sh\necho 'not logged in'", { mode: 0o700 });
  const exec = vi.fn<Exec>(async (bin, args) => {
    if (bin === "/bin/bash") {
      if (ver === "1.0.0") ver = "1.2.0";
      return ok;
    }
    return { ...ok, stdout: args[0] === "--version" ? ver : "" };
  });
  const a = new Accounts({ dir: home, env, exec, changed: vi.fn(), log: vi.fn(), now: () => now });
  const cli = () => a.members().find(m => m.id === "grok")?.cli;
  try {
    await a.check();
    expect(cli()).toEqual({ has: true, version: "1.0.0" });
    // 版本变化：1.0.0 -> 1.2.0，带 latest
    await a.setup({ who: "grok", form: "cli", step: "update" });
    await a.check();
    expect(cli()).toEqual({ has: true, version: "1.2.0", latest: now });
    // 版本不变：1.2.0 -> 1.2.0，仍带新的 latest
    now += 3600000;
    const confirmedAt = now;
    await a.setup({ who: "grok", form: "cli", step: "update" });
    await a.check();
    expect(cli()).toEqual({ has: true, version: "1.2.0", latest: confirmedAt });
    // 未超过 24 小时仍带 latest
    now = confirmedAt + 86400000;
    expect(cli()?.latest).toBe(confirmedAt);
    // 超过 24 小时不再带 latest
    now = confirmedAt + 86400001;
    expect(cli()?.latest).toBeUndefined();
    // 重新更新后再换版本：不再带 latest
    await a.setup({ who: "grok", form: "cli", step: "update" });
    await a.check();
    expect(cli()?.latest).toBe(now);
    ver = "1.3.0";
    await a.check(true);
    expect(cli()).toEqual({ has: true, version: "1.3.0" });
  } finally {
    a.stop();
  }
});
