// 路径分组只用字符串。stat、realpath 甚至 chdir 都可能无限等待，不能在分组前查设备号。
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { hire } from "./own";
import "./disk-worker";
import { t } from "../../product/i18n";

// 打包后文件进程和主程序是同一个文件，必须在这里拦住主程序：文件进程的监听已经装好（disk-worker），抛错让后面的模块都不执行。
// 只在 hub.mjs 的入口拦过一次，演示后台另打一包就没了拦截，每个文件进程又起一个完整后台，几十秒占满整机的进程名额。
// 不能改成顶层 await：打包后互相引用的模块会彼此等死，正式版的后台起不来。
if (process.argv[2] === "--disk-worker") {
  process.on("uncaughtException", () => undefined);
  throw Error("disk worker");
}

export const volume = (file: string) => /^\/Volumes\/([^/]+)/.exec(path.resolve(file))?.[1] ?? "";
export type Info = { stamp?: string; mode?: number; real: string; dir: boolean; file: boolean; size: number; mtimeMs: number; ino: number; dev: number };
export type Request =
  | { op: "info"; files: string[] }
  | { op: "resolve"; file: string }
  | { op: "read"; file: string; expected: Info; start: number; length: number }
  | { op: "source"; file: string }
  | { op: "copy"; file: string; dest: string; clone?: string; stamp: string }
  | { op: "check"; file: string; rel: string; exact: boolean }
  | { op: "create"; file: string; rel: string; data?: Uint8Array; parent?: string }
  | { op: "probe"; file: string; target?: string };

type Pending = { since: number; q: Request; done(value: unknown): void; fail(error: Error): void };
function channel(timeout: (q: Request, since: number) => void) {
  // 打包后只有一个文件，由文件开头那段拦住。源码运行时直接加载文件进程。
  const entry = fileURLToPath(import.meta.url);
  const args = entry.endsWith(".ts")
    ? ["--import", createRequire(import.meta.url).resolve("tsx"), path.join(path.dirname(entry), "disk-worker.ts")]
    : [entry];
  const child = hire(process.execPath, [...args, "--disk-worker"], {
    cwd: "/", stdio: ["ignore", "ignore", "ignore", "ipc"], serialization: "advanced",
    env: { ELECTRON_RUN_AS_NODE: "1", SHARK_HOME: process.env.SHARK_HOME, HOME: process.env.HOME, PATH: "/usr/bin:/bin" },
  }, "disk");
  const pending = new Map<number, Pending>();
  let id = 0, timer: NodeJS.Timeout | undefined, closed = false;
  function stop(error = Error("Disk process closed")) {
    if (closed) return;
    closed = true;
    control?.stop();
    clearTimeout(timer);
    child.channel?.unref();
    if (child.connected) child.disconnect();
    child.kill("SIGKILL");
    child.unref();
    for (const p of pending.values()) p.fail(error);
    pending.clear();
  }
  let control: ReturnType<typeof channel> | undefined;
  function arm() {
    control?.stop();
    control = undefined;
    clearTimeout(timer);
    const first = pending.values().next().value;
    if (!first) {
      child.unref();
      child.channel?.unref();
      timer = setTimeout(stop, 10000).unref();
    } else timer = setTimeout(async () => {
      if (first.q.op === "probe") return timeout(first.q, first.since);
      // 本机连一个独立的 / 查询也跑不动时，先给调度和唤醒留时间。
      const local = control = channel(() => local.stop());
      try {
        await local.send({ op: "probe", file: "/" });
        if (!closed && pending.values().next().value === first) timeout(first.q, first.since);
      } catch {
        if (!closed && pending.values().next().value === first) arm();
      } finally { local.stop(); }
    }, 5000);
  }
  child.on("error", stop).once("exit", () => stop());
  child.on("message", (m: { id: number; value: unknown; failed?: boolean; code?: string }) => {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    arm();
    if (m.failed) p.fail(Object.assign(Error("Disk operation failed"), { code: m.code }));
    else p.done(m.value);
  });
  return {
    stop, get closed() { return closed; },
    send<T>(q: Request) {
      return new Promise<T>((done, fail) => {
        child.ref();
        child.channel?.ref();
        pending.set(++id, { since: Date.now(), q, done: done as Pending["done"], fail });
        if (pending.size === 1) arm();
        child.send({ id, q }, e => { if (e) stop(e); });
      });
    },
  };
}

type Stalled = { since: number; op: string; file: string; timer: NodeJS.Timeout };
export class Disks {
  private channels = new Map<string, ReturnType<typeof channel>>();
  private slow = new Map<string, Stalled>();
  private listeners = new Set<(name: string) => void>();
  constructor(readonly group = volume, private log = (s: string) => console.log(s)) {}
  setLogger(log: (s: string) => void) { this.log = log; }
  listen(fn: (name: string) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  get stalled() { return this.slow.size > 0; }
  problem(file: string) {
    const name = this.group(file);
    if (this.slow.has(name)) return name ? t("外接硬盘 {name} 没有回应，这里的活先停着", { name }) : t("磁盘没有回应，这里的活先停着");
  }
  private change(name: string, s: Stalled, recovered: boolean) {
    this.log(`disk ${name.replace(/[\r\n]/g, " ") || "local"} ${s.op} ${Date.now() - s.since}ms recovered=${recovered}`);
    for (const fn of this.listeners) fn(name);
  }
  private checks = new Set<() => void>();
  private stall(name: string, target: string, op: string, since: number) {
    if (this.slow.has(name)) return;
    const root = name ? (volume(target) === name ? "/Volumes/" + name : target) : "/";
    const s = { since, op, file: root, timer: setInterval(async () => {
      try {
        await this.request(root, { op: "probe", file: root, target });
        if (this.slow.get(name) !== s) return;
        clearInterval(s.timer);
        this.slow.delete(name);
        this.change(name, s, true);
      } catch { /* 下次再试 */ }
    }, 15000).unref() };
    this.slow.set(name, s);
    this.change(name, s, false);
  }
  // 每轮按卷批量查目录。只用 sh 内建命令，路径按位置传，NUL 分隔以保留换行。
  directories(files: string[] = []) {
    const results = new Map<string, Promise<string | null | undefined>>();
    const groups = new Map<string, string[]>();
    for (const file of new Set(files)) {
      const name = this.group(file);
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name)!.push(file);
    }
    for (const [name, list] of groups) {
      const batch = this.directoriesOn(name, list);
      list.forEach((f, i) => results.set(f, batch.then(rows => rows?.[i])));
    }
    return (file: string) => {
      if (!results.has(file)) results.set(file, this.directoriesOn(this.group(file), [file]).then(rows => rows?.[0]));
      return results.get(file)!;
    };
  }
  private async directoriesOn(name: string, list: string[]): Promise<(string | null)[] | undefined> {
    if (this.slow.has(name)) return;
    const since = Date.now();
    try {
      const child = hire("/bin/sh", ["-c", String.raw`for d do if cd -P "$d"; then printf '%s\0' "$PWD"; else printf '\0'; fi; done`, "folders", ...list.map(f => path.resolve(f))],
        { cwd: "/", stdio: ["ignore", "pipe", "ignore"], env: { PATH: "/usr/bin:/bin" } }, "disk");
      return await new Promise<(string | null)[] | undefined>(resolve => {
        let data = "";
        const stop = () => {
          if (!this.checks.delete(stop)) return;
          clearTimeout(timer);
          child.stdout.destroy();
          child.kill("SIGKILL");
          child.unref();
          resolve(undefined);
        };
        this.checks.add(stop);
        const timer = setTimeout(() => {
          stop();
          this.stall(name, list[data.split("\0").length - 1] ?? list[0], "folders", since);
        }, 5000);
        child.stdout.setEncoding("utf8").on("data", chunk => { data += chunk; }).on("error", stop);
        child.on("error", stop).once("close", code => {
          if (!this.checks.delete(stop)) return;
          clearTimeout(timer);
          const rows = data.split("\0");
          resolve(code === 0 && rows.length === list.length + 1 ? rows.slice(0, -1).map(x => x || null) : undefined);
        });
      });
    } catch { return; }
  }
  private request<T>(file: string, q: Request): Promise<T> {
    const name = this.group(file);
    const problem = this.problem(file);
    if (problem && q.op !== "probe") return Promise.reject(Error(problem));
    let c = this.channels.get(name);
    if (!c || c.closed) {
      const next = channel((first, since) => {
        if (first.op === "probe") return next.stop();
        const target = first.op === "info" ? first.files[0] : first.file;
        this.stall(name, target, first.op, since);
        next.stop(Error(this.problem(target)));
      });
      this.channels.set(name, c = next);
    }
    return c.send<T>(q);
  }
  async inspect(files: string[]) {
    const groups = new Map<string, string[]>();
    for (const f of files) {
      const name = this.group(f);
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name)!.push(f);
    }
    const result = new Map<string, Info | null>();
    await Promise.all([...groups.values()].map(async list => {
      const values = await this.request<(Info | null)[]>(list[0], { op: "info", files: list });
      list.forEach((f, i) => result.set(f, values[i]));
    }));
    return result;
  }
  // 运行中的回合留在原来的调用栈，恢复时不重新入队。停止和退出仍然生效。
  async ready(file: string, cancelled: () => boolean) {
    while (!cancelled()) {
      if (!this.problem(file)) {
        try { return await this.info(file); }
        catch (e) { if (!this.problem(file)) throw e; }
      }
      await new Promise<void>(resolve => setTimeout(resolve, 250).unref());
    }
  }
  async info(file: string) { return (await this.inspect([file])).get(file); }
  source(file: string) {
    return this.request<{ file: boolean; size: bigint; dev: bigint; blocks: bigint; stamp: string }>(file, { op: "source", file });
  }
  copy(file: string, dest: string, stamp: string, clone?: string) {
    return this.request<boolean>(file, { op: "copy", file, dest, stamp, clone });
  }
  check(file: string, rel: string, exact = false) { return this.request<Info>(file, { op: "check", file, rel, exact }); }
  create(file: string, rel: string, data?: Uint8Array, parent?: string) {
    return this.request<string | null>(file, { op: "create", file, rel, data, parent });
  }
  resolve(file: string) { return this.request<string>(file, { op: "resolve", file }); }
  read(file: string, expected: Info, start: number, length: number) {
    return this.request<Buffer>(file, { op: "read", file, expected, start, length });
  }
  close() {
    for (const stop of this.checks) stop();
    for (const c of this.channels.values()) c.stop();
    for (const s of this.slow.values()) clearInterval(s.timer);
    this.channels.clear();
    this.slow.clear();
  }
}
export const disks = new Disks();
export type DirectoryCheck = ReturnType<Disks["directories"]>;
