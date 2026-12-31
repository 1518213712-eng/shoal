// 拉起别家程序的唯一入口。管三件事：
// - 先把它和应用的系统权限断开（原因在 native/own/own.c）。助手在哪儿由外壳告诉；单独跑后台开发时没有，那时进程本来也不带应用的权限。
// - 后台退出时一个不留。它们各成一个进程组，后台没了也不会自己停。
// - 后台被强杀时来不及收：把进程号记在文件里，下次起来先清掉上次剩下的。
import { execFile, execFileSync, spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import fs from "node:fs";
import type { Readable, Writable } from "node:stream";

const at = process.env.SHARK_OWN;
const live = new Map<ChildProcess, number>();
let file = "";
let writing = false, dirty = false;
function note() {
  if (!file) return;
  dirty = true;
  if (writing) return;
  writing = true;
  setImmediate(async () => {
    while (dirty) {
      dirty = false;
      const target = file, tmp = target + "." + process.pid;
      try {
        await fs.promises.writeFile(tmp, JSON.stringify([...live].map(([c, born]) => [c.pid, born])), { mode: 0o600 });
        await fs.promises.rename(tmp, target);
      } catch { /* 记不下来只是少一道保险 */ }
    }
    writing = false;
  });
}

type Piped = ChildProcess & { stdin: Writable; stdout: Readable; stderr: Readable };
/** 不经 shell，参数数组直传；detached 让它自成进程组，停止时整组一起停。 */
export function hire(bin: string, args: string[], o: SpawnOptions, role?: "ai" | "disk"): Piped {
  // 只让模型命令让路。先断开权限，再由 nice 原地执行，连另开进程组的后代也会继承。
  if (role === "ai" && process.platform === "darwin") {
    args = ["-n", "10", bin, ...args];
    bin = "/usr/bin/nice";
  }
  // posix_spawn 会在父进程等 chdir。改由 sh 进目录，再原地换成目标程序。目录和参数都按位置传，不拼成命令。
  // 不用 env -C，macOS 13 自带的 env 没有这个参数。
  if (typeof o.cwd === "string" && o.cwd !== "/" && process.platform !== "win32") {
    args = ["-c", 'cd -- "$0" && exec "$@"', o.cwd, bin, ...args];
    bin = "/bin/sh";
    o = { ...o, cwd: "/" };
  }
  const child = (at ? spawn(at, [bin, ...args], { detached: true, ...o }) : spawn(bin, args, { detached: true, ...o })) as Piped;
  // 文件进程靠 IPC 断开自行退出。卡在内核的进程不能加入 drain。
  if (role === "disk") return child;
  if (child.pid) {
    live.set(child, Date.now());
    known.set(child, new Map());
    watching ??= setInterval(sample, 1000).unref();
    note();
    child.once("exit", () => exited(child));
    child.once("close", () => {
      live.delete(child);
      if (!live.size) { clearInterval(watching); watching = undefined; }
      if (!ending.has(child) && !known.get(child)?.size) known.delete(child);
      note();
    });
  }
  return child;
}

/** 进程组之外的后代：命令行可能给每个命令单开进程组，只杀组会留下正在跑的命令。 */
function snapshot() {
  try { return execFileSync("/bin/ps", ["-axo", "pid=,ppid=,pgid=,lstart="], { encoding: "utf8", env: { LC_ALL: "C", TZ: "UTC" } }); } catch { return ""; }
}
function children(table: string) {
  const kids = new Map<number, number[]>();
  for (const row of table.split("\n")) {
    const [pid, up] = row.trim().split(/\s+/, 2).map(Number);
    if (pid < 2 || !Number.isSafeInteger(pid) || !Number.isSafeInteger(up)) continue;
    const group = kids.get(up);
    if (group) group.push(pid); else kids.set(up, [pid]);
  }
  return kids;
}
function offspring(root: number, kids: Map<number, number[]>): number[] {
  const todo = [root], seen = new Set([root]);
  for (let i=0;i<todo.length;i++) for (const pid of kids.get(todo[i]!) ?? []) {
    if (!seen.has(pid)) { seen.add(pid); todo.push(pid); }
  }
  return todo.slice(1);
}
function signal(pid: number, how: NodeJS.Signals) {
  try { process.kill(pid, how); } catch { /* 已经退出 */ }
}

// 进程表只取身份和亲缘关系，不读命令参数。所有运行中的轮询共享一次查询。
type Family = Map<number, string>;
const known = new Map<ChildProcess, Family>();
const ending = new Set<ChildProcess>();
const pending = new Set<ChildProcess>();
const pipes = new Set<Promise<void>>();
const released = new Set<number>();
function gone(pid: number) {
  try { process.kill(pid, 0); return false; }
  catch (e) { return (e as NodeJS.ErrnoException).code === "ESRCH"; }
}
let watching: NodeJS.Timeout | undefined;
let sampling = false;
function table() {
  return new Promise<string>(resolve => {
    // 机器卡死时 ps 自己也停不下来，execFile 的超时要等它退出才回话。不等它，认不出后代也得先把停止信号发给主进程。
    setTimeout(resolve, 2000, "").unref();
    try {
      execFile("/bin/ps", ["-axo", "pid=,ppid=,pgid=,lstart="],
        { encoding: "utf8", timeout: 1500, maxBuffer: 4 << 20, env: { LC_ALL: "C", TZ: "UTC" } },
        (error, rows) => resolve(error ? "" : rows));
    } catch { resolve(""); }
  });
}
function identities(rows: string) {
  const result = new Map<number, { group: number; born: string }>();
  for (const line of rows.split("\n")) {
    const [id, , group, ...stamp] = line.trim().split(/\s+/);
    const born = stamp.join(" ");
    if (Number(id) > 1) result.set(Number(id), { group: Number(group), born: Number.isFinite(Date.parse(born + " UTC")) ? born : "" });
  }
  return result;
}
const running = (c: ChildProcess) => c.exitCode === null && c.signalCode === null;
function remember(child: ChildProcess, kids: Map<number, number[]>, ids: ReturnType<typeof identities>) {
  const family = known.get(child);
  if (!family || !running(child)) return;
  if (ids.size) for (const [pid, born] of family) {
    if (ids.get(pid)?.born !== born) family.delete(pid);
  }
  for (const pid of offspring(child.pid!, kids)) {
    const stamp = ids.get(pid)?.born;
    if (stamp) family.set(pid, stamp);
  }
}
async function sample() {
  if (sampling || !live.size) return;
  sampling = true;
  const batch = [...live.keys()];
  const rows = await table(), ids = identities(rows), kids = children(rows);
  for (const c of batch) if (!ending.has(c)) remember(c, kids, ids);
  sampling = false;
}

// macOS 上 Node 的管道是一对本地套接字。瞬间脱离父进程的命令可能逃过两次采样，
// 只认仍连在本轮输出上的另一端，双向核对，不能靠名字或相近的 PID 推测。
async function pipeOwners(child: ChildProcess) {
  const fd = (stream: unknown) => (stream as { _handle?: { fd?: number } })?._handle?.fd;
  const streams = [child.stdout, child.stderr];
  const handles = streams.map(fd);
  const fds = handles.filter((n): n is number => n !== undefined && n > 2);
  if (process.platform !== "darwin" || !fds.length) return;
  const output = await new Promise<string>(resolve => {
    execFile("/usr/sbin/lsof", ["-nPl", "-a", "-U", "-d", [1, 2, ...fds].join(",")],
      { encoding: "utf8", timeout: 8000, maxBuffer: 4 << 20 }, (_, rows) => resolve(rows || ""));
  });
  const sockets = output.split("\n").flatMap(row => {
    const m = /\s(\d+)\s+\S+\s+(\d+)\w*\s+unix\s+(0x[\da-f]+)\s+\S+\s+->(0x[\da-f]+)$/i.exec(row);
    return m ? [{ pid: Number(m[1]), fd: Number(m[2]), local: m[3], peer: m[4] }] : [];
  });
  const ours = sockets.filter(s => s.pid === process.pid && streams.some((stream, i) => handles[i] === s.fd && fd(stream) === s.fd));
  const owners = new Set<number>();
  for (const s of sockets) {
    if (s.pid < 2 || s.pid === process.pid || (s.fd !== 1 && s.fd !== 2)) continue;
    if (!ours.some(o => o.peer === s.local && s.peer === o.local)) continue;
    owners.add(s.pid);
  }
  for (const pid of owners) {
    released.add(pid);
    signal(pid, "SIGTERM");
  }
}

function exited(child: ChildProcess) {
  // 正常工作期间只观察。等主命令退出才收同组的后台命令。
  let group = false;
  try { group = process.kill(-child.pid!, "SIGTERM"); } catch { /* 同组已空 */ }
  if (group || known.get(child)?.size) killTree(child);
  const timer = setTimeout(() => {
    if (!live.has(child)) return;
    const scan = pipeOwners(child).finally(() => pipes.delete(scan));
    pipes.add(scan);
  }, 150);
  timer.unref();
  child.once("close", () => clearTimeout(timer));
}

async function collect() {
  const batch = [...pending];
  pending.clear();
  const rows = await table(), ids = identities(rows), kids = children(rows);
  for (const child of batch) {
    const pid = child.pid!, family = known.get(child)!;
    remember(child, kids, ids);
    // 即使父进程刚退出，也能在原进程组里认出留下的成员。
    if (!ids.has(pid) || running(child)) for (const [id, info] of ids) {
      if (id !== pid && info.group === pid && info.born) family.set(id, info.born);
    }
    const current = new Set(running(child) ? offspring(pid, kids) : []);
    for (const [id, born] of family) if (ids.get(id)?.born === born) current.add(id);
    child.stdin?.end();
    for (const id of current) signal(id, "SIGTERM");
    if (running(child)) {
      signal(-pid, "SIGTERM");
      child.kill?.("SIGTERM");
    }
    // 组长已经退出且没有后代时，退出流程不必再等三秒的强杀定时器。
    const timer = setTimeout(() => void force(child), 3000).unref();
    const cleared = () => {
      if (family.size) return;
      clearTimeout(timer);
      ending.delete(child);
      known.delete(child);
    };
    if (live.has(child)) child.once("close", cleared);
    else cleared();
  }
}

async function force(child: ChildProcess) {
  const family = known.get(child)!;
  const ids = identities(await table());
  for (const [pid, born] of family) {
    if (ids.get(pid)?.born === born) signal(pid, "SIGKILL");
    else if (ids.size) family.delete(pid);
  }
  // ChildProcess 在退出事件之后不会再向复用的 PID 发信号。不向失去组长的进程组补发。
  if (running(child)) child.kill?.("SIGKILL");
  ending.delete(child);
  if (!live.has(child)) {
    for (const id of family.keys()) if (gone(id)) family.delete(id);
    if (!family.size) known.delete(child);
  }
}

export function killTree(child: ChildProcess | undefined): void {
  if (!child?.pid || !live.has(child) || ending.has(child)) return;
  ending.add(child);
  if (!pending.size) queueMicrotask(() => void collect());
  pending.add(child);
}

export async function drain(limit = 12000) {
  const deadline = Date.now() + limit;
  while (true) {
    for (const child of live.keys()) if (running(child)) killTree(child);
    if (!live.size && !ending.size && !writing && !pipes.size) {
      for (const pid of released) if (gone(pid)) released.delete(pid);
      if (!known.size && !released.size) return;
      const ids = identities(await table());
      for (const [c, family] of known) {
        if ([...family].some(([pid, born]) => ids.size ? ids.get(pid)?.born === born : !gone(pid))) continue;
        known.delete(c);
      }
      if (!known.size && !released.size) return;
    }
    if (Date.now() >= deadline) throw new Error("Child process cleanup could not be verified");
    await new Promise(resolve => setTimeout(resolve, 80));
  }
}

// exit 事件返回后不会再执行回调。只有启动清场和这里允许同步取快照。
process.on("exit", () => {
  if (!known.size) return;
  const rows = snapshot(), ids = identities(rows), kids = children(rows);
  for (const [child, family] of known) {
    for (const [pid, born] of family) if (ids.get(pid)?.born === born) signal(pid, "SIGKILL");
    if (!running(child)) continue;
    for (const id of offspring(child.pid!, kids)) signal(id, "SIGKILL");
    signal(-child.pid!, "SIGKILL");
    child.kill?.("SIGKILL");
  }
});

/** 清掉上次剩下的，从现在起记着。进程号会被别的程序重新用上，所以起来的时间也要对得上。 */
export function sweep(path: string): number {
  let n = 0, kids: Map<number, number[]> | undefined;
  try {
    const records: unknown = JSON.parse(fs.readFileSync(path,"utf8"));
    const checked = new Set<number>();
    for (const row of Array.isArray(records) ? records : []) {
      if (!Array.isArray(row)) continue;
      const [pid,born] = row;
      if (!Number.isSafeInteger(pid) || pid < 2 || pid === process.pid || !Number.isFinite(born) || checked.has(pid)) continue;
      checked.add(pid);
      // 当前后台自己拉起的进程已经有精确的记录。沙盒里读不到 ps 时仍能安全清理它们。
      let began = [...live.entries()].find(([child]) => child.pid === pid)?.[1] ?? NaN;
      // 固定时区避免夏令时重复的一小时。读取不到启动时间时，不能只凭 pid 终止进程。
      if (!Number.isFinite(began)) try {
        const date = execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], {encoding:"utf8",env:{LC_ALL:"C",TZ:"UTC"}});
        began = Date.parse(date.trim()+" UTC");
      } catch { continue; }
      if (Math.abs(began - born) < 2500) { for (const id of [...offspring(pid, kids ??= children(snapshot())), -pid, pid]) signal(id, "SIGKILL"); n++; }
    }
  } catch { /* 第一次，或者上次好好退出的 */ }
  file = path; note();
  return n;
}

/** 给用不着密钥的小工具（隧道、输入助手）用的环境。 */
export const plainEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/KEY|TOKEN|SECRET|PASS|CREDENTIAL|^SHARK_(?!HOME$)|^TUNNEL_/i.test(k)));
