// 起子进程、按行收 JSON、停的时候整棵树一起停。
import type { ChildProcess } from "node:child_process";
import { hire, killTree } from "../own";

export interface Proc { child: ChildProcess; send(v: unknown): void; stderr(): string; kill(): void }
export function start(bin: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; profile?: string; line(v: Record<string, any>): void; close(code: number | null, error?: string): void }): Proc {
  const child = hire(o.profile ? "/usr/bin/sandbox-exec" : bin, o.profile ? ["-p", o.profile, bin, ...args] : args, { cwd: o.cwd, env: o.env, stdio: "pipe" });
  let buf = "", err = "", over = false;
  const one = (s: string) => { if (!s.startsWith("{")) return; let v: Record<string, any>; try { v = JSON.parse(s); } catch { return; } o.line(v); };
  const end = (code: number | null, error?: string) => { if (over) return; over = true; one(buf.trim()); o.close(code, error); };
  child.stdout!.setEncoding("utf8").on("data", (c: string) => { buf += c; for (let i; (i = buf.indexOf("\n")) >= 0; ) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); one(l); } });
  // 只留最后一段：异常退出时拿来说原因，别把整段日志留在内存里
  child.stderr!.setEncoding("utf8").on("data", (c: string) => { err = (err + c).slice(-6000); });
  child.stdin!.on("error", () => undefined);
  child.on("error", (e) => setImmediate(() => end(null, e.message)));
  child.on("close", (code) => end(code));
  return { child, send: (v) => { if (!over) child.stdin!.write(`${JSON.stringify(v)}\n`); }, stderr: () => err, kill: () => killTree(child) };
}
