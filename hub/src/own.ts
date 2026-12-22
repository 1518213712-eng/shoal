// 拉起别家程序的唯一入口。管三件事：
// - 先把它和应用的系统权限断开（原因在 native/own/own.c）。助手在哪儿由外壳告诉；单独跑后台开发时没有，那时进程本来也不带应用的权限。
// - 后台退出时一个不留。它们各成一个进程组，后台没了也不会自己停。
// - 后台被强杀时来不及收：把进程号记在文件里，下次起来先清掉上次剩下的。
import { execFileSync, spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import fs from "node:fs";
import type { Readable, Writable } from "node:stream";

const at = process.env.SHARK_OWN;
const live = new Map<ChildProcess, number>();
let file = "";
const note = () => { if (file) try { fs.writeFileSync(file, JSON.stringify([...live].map(([c, born]) => [c.pid, born])), { mode: 0o600 }); } catch { /* 记不下来只是少一道保险 */ } };

type Piped = ChildProcess & { stdin: Writable; stdout: Readable; stderr: Readable };
/** 不经 shell，参数数组直传；detached 让它自成进程组，停止时整组一起停。 */
export function hire(bin: string, args: string[], o: SpawnOptions): Piped {
  const child = (at ? spawn(at, [bin, ...args], { detached: true, ...o }) : spawn(bin, args, { detached: true, ...o })) as Piped;
  if (child.pid) { live.set(child, Date.now()); note(); child.once("close", () => { live.delete(child); try { process.kill(-child.pid!, "SIGKILL"); } catch { /* 组里已经没人了 */ } note(); }); }
  return child;
}

/** 进程组之外的后代：命令行可能给每个命令单开进程组，只杀组会留下正在跑的命令。 */
function offspring(root: number): number[] {
  let table = "";
  try { table = execFileSync("/bin/ps", ["-axo", "pid=,ppid="], { encoding: "utf8" }); } catch { return []; }
  const kids = new Map<number, number[]>(), todo = [root], seen = new Set([root]);
  for (const row of table.split("\n")) {
    const [pid, up] = row.trim().split(/\s+/).map(Number);
    if (pid < 2 || !Number.isSafeInteger(pid) || !Number.isSafeInteger(up)) continue;
    const group = kids.get(up);
    if (group) group.push(pid); else kids.set(up, [pid]);
  }
  for (let i=0;i<todo.length;i++) for (const pid of kids.get(todo[i]!) ?? []) {
    if (!seen.has(pid)) { seen.add(pid); todo.push(pid); }
  }
  return todo.slice(1);
}
const fell = (pid: number) => { for (const p of [...offspring(pid), -pid, pid]) try { process.kill(p, "SIGKILL"); } catch { /* 已经没了 */ } };
export function killTree(child: ChildProcess | undefined): void { if (child?.pid && live.has(child)) fell(child.pid); } // 它自己先退了、留下的命令还占着管道的，也算没完
process.on("exit", () => { for (const c of live.keys()) killTree(c); });

/** 清掉上次剩下的，从现在起记着。进程号会被别的程序重新用上，所以起来的时间也要对得上。 */
export function sweep(path: string): number {
  let n = 0;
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
      if (Math.abs(began - born) < 2500) { fell(pid); n++; }
    }
  } catch { /* 第一次，或者上次好好退出的 */ }
  file = path; note();
  return n;
}

/** 给用不着密钥的小工具（隧道、输入助手）用的环境。 */
export const plainEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/KEY|TOKEN|SECRET|PASS|CREDENTIAL|^SHARK_(?!HOME$)|^TUNNEL_/i.test(k)));
