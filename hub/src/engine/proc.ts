// 起子进程、按行收 JSON、停的时候整棵树一起停。
import { stripVTControlCharacters } from "node:util";
import { t } from "../../../product/i18n";
import { reason, sanitize } from "./text";
import type { RunEnd } from "./types";
import type { ChildProcess } from "node:child_process";
import { hire, killTree } from "../own";

export interface Proc { child: ChildProcess; send(v: unknown): void; stderr(): string; kill(): void }
export function start(bin: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; profile?: string; activity?(): void; line(v: Record<string, any>): void; close(code: number | null, error?: string, signal?: NodeJS.Signals): void }): Proc {
  const child = hire(o.profile ? "/usr/bin/sandbox-exec" : bin, o.profile ? ["-p", o.profile, bin, ...args] : args, { cwd: o.cwd, env: o.env, stdio: "pipe" }, "ai");
  let buf = "", err = "", over = false;
  const one = (s: string) => { if (!s.startsWith("{")) return; let v: Record<string, any>; try { v = JSON.parse(s); } catch { return; } o.line(v); };
  const end = (code: number | null, error?: string) => { if (over) return; over = true; one(buf.trim()); o.close(code, error, child.signalCode ?? undefined); };
  child.stdout!.setEncoding("utf8").on("data", (c: string) => { o.activity?.(); buf += c; for (let i; (i = buf.indexOf("\n")) >= 0; ) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); one(l); } });
  // 只保留末尾，等数据到齐再清理跨块的颜色指令和凭据。
  child.stderr!.setEncoding("utf8").on("data", (c: string) => { o.activity?.(); err = (err + c).slice(-6000); });
  child.stdin!.on("error", () => undefined);
  child.on("error", (e) => setImmediate(() => end(null, e.message)));
  // 独立进程可能一直占用管道，不能无限等待 close。
  let late: NodeJS.Timeout | undefined, stuck: NodeJS.Timeout | undefined;
  const leave = (code: number | null) => {
    child.stdout?.destroy();
    child.stderr?.destroy();
    child.stdin?.destroy();
    end(code);
  };
  child.once("exit", code => { late = setTimeout(leave, 9000, code).unref(); });
  child.once("close", code => { clearTimeout(late); clearTimeout(stuck); end(code); });
  // 卡在内核里的进程收到强杀也不会马上退出，等它就是让整段对话陪着等。强杀已经发出，它醒来也做不了事。
  const kill = () => {
    killTree(child);
    if (!over) stuck ??= setTimeout(() => { child.kill("SIGKILL"); leave(null); }, 10000).unref();
  };
  const stderr = () => {
    let text = sanitize(stripVTControlCharacters(err)).trim();
    for (const [key, value] of Object.entries(o.env)) {
      if (value && /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i.test(key)) text = text.replaceAll(value, "[redacted]");
    }
    return text.replace(/(authorization|x-api-key)\s*[:=][^\n]*/gi, "$1: [redacted]");
  };
  return { child, send: (v) => { if (!over && child.stdin?.writable) child.stdin!.write(`${JSON.stringify(v)}\n`); }, stderr, kill };
}

// 标准错误还混着启动、同步等日志。只用能归类的错误，原文留给可展开的详情。
export function processFailure(name: string, code: number | null, signal: NodeJS.Signals | undefined,
  stderr: string, explicit?: string): RunEnd {
  const detail = stderr ? { detail: stderr } : {};
  if (signal) return { ok: false, why: "error", signal, error: t("{name} 的进程被外部结束了", { name }), ...detail };
  const diagnostic = stderr.split("\n").filter(line =>
    !/^\s*(?:\d{4}-\d\d-\d\d[T ]|\[?(?:TRACE|DEBUG|INFO|WARN)\b)|failed to record rollout items/i.test(line)
  ).join("\n");
  const r = reason(name, explicit || diagnostic, code, !explicit);
  return { ok: false, why: r.why, error: r.text, ...(r.crowded ? { crowded: true } : {}), ...detail };
}
