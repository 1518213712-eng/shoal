import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, copyFile, lstat, realpath, rename, rm } from "node:fs/promises";
import path from "node:path";

/** 外壳里不靠 Electron 的判断，单独放出来让断开、超时、重建和进程复用都能测。 */
export type BusyReply = { t?: string; n?: unknown };
export type BusyStatus = { known: boolean; count?: number };

export function busyStatus(reply: BusyReply | undefined): BusyStatus {
  const n = reply?.t === "busy" ? reply.n : undefined;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 ? { known: true, count: n } : { known: false };
}

export function shouldPromptForBusy(status: BusyStatus): boolean {
  return !status.known || (status.count ?? 0) > 0;
}

export function restartAllowed(leaving: boolean): boolean {
  return !leaving;
}

export function forceKillAllowed(alive: boolean, isOurHub: boolean): boolean {
  return alive && isOurHub;
}

export type SendIpc = (message: object, callback: (error?: Error | null) => void) => void;

export function safeSend(send: SendIpc, message: object, onError: (error: Error) => void): boolean {
  try {
    send(message, (error) => { if (error) onError(error); });
    return true;
  } catch (error) {
    onError(error instanceof Error ? error : new Error(String(error)));
    return false;
  }
}

/** 采集窗口没了隔多久再开。最后一档一直用：窗口一开就崩时，不能把电脑拖进死循环。 */
const DELAYS = [1000, 2000, 5000, 10_000];
/** 有人连着就一直有一个采集窗口：崩了、被关了都重新建。撑过一分钟才算好了，下次从头隔起。 */
export class Revive {
  private wanted = false;
  private alive = false;
  private tries = 0;
  private born = 0;
  private timer?: NodeJS.Timeout;
  constructor(private readonly build: () => void) {}

  want(on: boolean) {
    if (on === this.wanted) return;
    this.wanted = on;
    clearTimeout(this.timer);
    this.tries = 0;
    this.alive = false;
    if (on) this.start();
  }
  lost() {
    if (!this.wanted || !this.alive) return;
    this.alive = false;
    if (Date.now() - this.born > 60_000) this.tries = 0;
    this.timer = setTimeout(() => this.start(), DELAYS[Math.min(this.tries++, DELAYS.length - 1)]);
  }
  private start() {
    this.alive = true;
    this.born = Date.now();
    this.build();
  }
}

/** 界面只能拖出中转站里真有的普通文件。链接不认：它能指到别处去。 */
export async function trayFile(home: string, value: unknown): Promise<string | undefined> {
  if (typeof value !== "string" || value.length > 4096 || !path.isAbsolute(value)) return;
  try {
    if (!(await lstat(value)).isFile()) return;
    const root = await realpath(path.join(home, "tray")), real = await realpath(value);
    return real.startsWith(root + path.sep) ? real : undefined;
  } catch { return; }
}

/** 存储面板里预填的名字：只留一段，去掉控制字符和看不见的字符；扩展名丢了就照文件补上。 */
export function saveName(value: unknown, file: string): string {
  const base = (typeof value === "string" ? value : "").split(/[/\\]/).pop()!
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}:]/gu, " ").replace(/^[\s.]+/, "").trim();
  const ext = path.extname(file), stem = base.toLowerCase().endsWith(ext.toLowerCase()) ? base.slice(0, base.length - ext.length) : base;
  return stem ? Array.from(stem).slice(0, 80).join("").trim() + ext : path.basename(file);
}
/** 先写在旁边再换上去：抄到一半出错，用户原来那份还在。 */
export async function copyOut(file: string, dest: string): Promise<void> {
  const part = path.join(path.dirname(dest), `.${randomUUID()}.part`);
  try {
    await copyFile(file, part, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    // 中转站里的只给本人看，存出来的是一份普通文件
    await chmod(part, 0o644);
    await rename(part, dest);
  } catch (e) { await rm(part, { force: true }); throw e; }
}
