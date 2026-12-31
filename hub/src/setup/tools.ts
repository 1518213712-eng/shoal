import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import type { Harness, Tool } from "../../../shared/contract";
import { t } from "../../../shared/i18n";
import { appDirs, findBin, isBundled } from "../accounts/bins";
import { run } from "../accounts/run";
import { subs } from "../accounts/subscriptions";
import { catalog } from "./catalog";
import { hostAllowed, installApp, SetupError } from "./app-install";
import type { Progress } from "./queue";

export type Exec = (bin: string, args: string[], opts: { timeout: number; cleanup?: boolean; ai?: boolean }) =>
  Promise<{ ok: boolean; stdout: string; stderr: string; timeout?: boolean }>;

export function environment(env: NodeJS.ProcessEnv) {
  delete env.NODE_TLS_REJECT_UNAUTHORIZED;
  const own = [".local", ".kimi-code", ".opencode", ".grok", ".minimax-code", ".zcode"].map(d => join(env.HOME!, d, "bin"));
  env.PATH = [...own, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin", env.PATH].filter(Boolean).join(":");
  return env;
}

export function executor(env: NodeJS.ProcessEnv, stop: AbortSignal): Exec {
  return async (bin, args, { timeout, cleanup, ai }) => {
    const controller = new AbortController();
    const timer = controller.signal;
    const alarm = setTimeout(() => controller.abort(), timeout);
    const signal = cleanup ? timer : AbortSignal.any([stop, timer]);
    const cwd = fs.mkdtempSync(join(os.tmpdir(), "shark-tool-"));
    try {
      const { ok, out, err } = await run({ bin, env: environment({ ...env }), cwd, signal, system: !ai }, args);
      return { ok, stdout: out, stderr: err };
    } catch {
      return { ok: false, stdout: "", stderr: "", timeout: timer.aborted };
    } finally {
      clearTimeout(alarm);
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  };
}

export function appPath(h: Harness, env: NodeJS.ProcessEnv) {
  for (const dir of appDirs(env)) {
    try {
      const hit = fs.readdirSync(dir, { withFileTypes: true }).find(f => f.isDirectory() && catalog[h].bundle.test(f.name));
      if (hit) return join(dir, hit.name);
    } catch { /* 还没有这个目录 */ }
  }
}

export async function inspectTool(path: string | undefined, app: boolean, exec: Exec): Promise<Tool> {
  if (!path) return { has: false };
  const r = app
    ? await exec("/usr/bin/plutil", ["-extract", "CFBundleShortVersionString", "raw", join(path, "Contents/Info.plist")], { timeout: 5000 })
    : await exec(path, ["--version"], { timeout: 5000, ai: true });
  const version = app ? r.ok && r.stdout.trim() : /\d+(?:\.\d+)+/.exec(r.stdout + "\n" + r.stderr)?.[0];
  const bundled = !app && isBundled(path);
  return { has: true, ...(version ? { version } : {}), ...(bundled ? { bundled: true } : {}) };
}

export async function openApp(h: Harness, env: NodeJS.ProcessEnv, exec: Exec) {
  const app = appPath(h, env);
  if (!app) throw new SetupError(t("尚未安装桌面应用"));
  if (!(await exec("/usr/bin/open", ["-a", app], { timeout: 5000 })).ok) throw new SetupError(t("无法打开桌面应用"));
}

export async function install(h: Harness, cli: boolean, update: boolean, env: NodeJS.ProcessEnv, signal: AbortSignal,
  progress: Progress, exec: Exec, fetchFn?: typeof fetch, onVersion?: (version: string) => void) {
  const { install: script, source, teamId, bundle } = catalog[h];
  const bin = findBin(h, env);
  if (!update && (cli ? bin : appPath(h, env))) return t("已安装");
  if (cli && update && (!script || isBundled(bin))) throw new SetupError(t("桌面应用会自行更新"));
  const before = update ? (await inspectTool(bin, false, exec)).version : undefined;
  signal.throwIfAborted();
  progress(t("正在安装"));
  if (cli && script) {
    const r = await exec("/bin/bash", ["-o", "pipefail", "-c", script], { timeout: 900000 });
    if (!r.ok) throw new SetupError(r.timeout ? t("安装超时") : t("安装脚本执行失败"));
  } else if ((cli && !script && !source) || !appPath(h, env)) {
    // 替不了用户装的（没有官方直链、要先同意许可）：直接打开那一家的官方下载页，不只给一句「请去官网」。地址是清单里写死的。
    const site = async () => { await exec("/usr/bin/open", [catalog[h].page ?? subs[h][1]], { timeout: 5000 }); return t("已打开官网下载页，安装后点「重新检查」"); };
    if (!source || (h === "codex" && process.arch === "x64")) return site();
    try { await installApp({ bundle, source, teamId, arch: process.arch, dirs: appDirs(env), exec, signal, onProgress: note => progress(note), fetchFn }); }
    catch (e) { if (e instanceof SetupError && e.manual) return site(); throw e; }
    if (!appPath(h, env)) throw new SetupError(t("尚未安装桌面应用"));
  }
  if (!cli) return t("已安装");
  const after = findBin(h, env);
  if (!after) throw new SetupError(t("安装后未找到命令行"));
  if (!update) return t("已安装");
  const version = (await inspectTool(after, false, exec)).version;
  if (version && !isBundled(after)) onVersion?.(version);
  if (before && version) return before === version ? t("已是最新版本 {version}", { version }) : [before, version].join(" → ");
  return version || t("已安装");
}

export function loginInfo(h: Harness, output: string) {
  const plain = output.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
  const url = plain.match(/https:\/\/[^\s"'<>│|\\]+/g)?.map(s => s.replace(/[).,;]+$/, "")).findLast(s => hostAllowed(s, catalog[h].hosts));
  const code = /\bcode[ :\t]+([A-Z0-9]{4}-?[A-Z0-9]{4})\b/i.exec(plain)?.[1];
  return { url, code };
}
