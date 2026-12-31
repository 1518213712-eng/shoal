import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { hire as launch, killTree, sweep } from "./own";

const inspect = vi.hoisted(()=>vi.fn());
const listProcesses = vi.hoisted(()=>vi.fn());
vi.mock("node:child_process", async (load) => ({ ...await load<typeof import("node:child_process")>(), execFileSync:inspect, execFile:listProcesses }));
// 上一条的进程没关干净，采样定时器就不会重新开始，下一条会偶尔失败。
const closed: Promise<unknown>[] = [];
const hire: typeof launch = (...args) => {
  const child = launch(...args);
  closed.push(new Promise(done => child.once("close", done)));
  return child;
};
afterEach(async ()=>{ vi.restoreAllMocks(); inspect.mockReset(); await Promise.all(closed.splice(0)); });

it("只处理启动时间相符的记录，跳过错乱数据、已重用的 PID 和无法核对的进程",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"shoal-sweep-"));
  const list=path.join(dir,"pids.json");
  const time=Date.UTC(2026,10,1,9,30,0);
  const kill=vi.spyOn(process,"kill").mockReturnValue(true);
  const root=process.pid+310000;
  try {
    fs.writeFileSync(list,JSON.stringify([
      null,[0,time],[process.pid,time],[-1,time],[root+1,time-3600000],[root+2,time],
      [root+3,""],[root,time],[root,time],[root+4,time]
    ]));
    inspect.mockImplementation((bin,args,options)=>{
      if (args[0]==="-axo") return [[root+5,root],[root+6,root+5],[root,root+6],[root+7,root]].map(pair=>pair.join(" ")).join("\n");
      if (args[3]===String(root+2)) throw Error("EPERM");
      if (args[3]===String(root+4)) return "unknown";
      if (bin !== "/bin/ps" || options.env?.TZ !== "UTC") return "";
      return "Sun Nov  1 09:30:00 2026\n";
    });
    expect(sweep(list)).toBe(1);
    expect(kill.mock.calls).toEqual([root+5,root+7,root+6,-root,root].map(pid=>[pid,"SIGKILL"]));
    expect(inspect).toHaveBeenCalledTimes(5);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});


it("同时停止只异步查一次，另组的孙进程也先 TERM 再 KILL", async () => {
  const first = hire("/bin/sleep", ["60"], { stdio: "pipe" });
  const second = hire("/bin/sleep", ["60"], { stdio: "pipe" });
  const stub = process.pid + 400000;
  const kill = vi.spyOn(process, "kill").mockReturnValue(true);
  vi.useFakeTimers();
  try {
    listProcesses.mockImplementation((_bin, _args, _opts, done) =>
      done(null, [[stub, first.pid], [stub + 1, stub], [stub + 2, second.pid]].map(row => row.join(" ") + " 42 Sun Nov 1 09:30:00 2026").join("\n")));
    killTree(first); killTree(second);
    await vi.advanceTimersByTimeAsync(0);
    expect(listProcesses).toHaveBeenCalledTimes(1);
    expect(inspect).not.toHaveBeenCalled();
    expect(kill).toHaveBeenCalledWith(stub + 1, "SIGTERM");
    expect(kill).toHaveBeenCalledWith(stub + 2, "SIGTERM");
    expect(kill).not.toHaveBeenCalledWith(stub + 1, "SIGKILL");
    await vi.advanceTimersByTimeAsync(3000);
    expect(kill).toHaveBeenCalledWith(stub + 1, "SIGKILL");
  } finally {
    vi.useRealTimers();
    kill.mockRestore();
    first.kill("SIGKILL"); second.kill("SIGKILL");
  }
});

it("ps 卡住不回话时，两秒后照样停主进程", async () => {
  const c = hire("/bin/sleep", ["60"], { stdio: "pipe" });
  const kill = vi.spyOn(process, "kill").mockReturnValue(true);
  vi.useFakeTimers();
  try {
    listProcesses.mockImplementation(() => undefined);
    killTree(c);
    await vi.advanceTimersByTimeAsync(1900);
    expect(kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(kill).toHaveBeenCalledWith(-c.pid!, "SIGTERM");
  } finally {
    vi.useRealTimers();
    kill.mockRestore();
    c.kill("SIGKILL");
  }
});

it("强停前重新核对后代身份，不向替代进程或身份不明的进程补发", async () => {
  const c = hire("/bin/sleep", ["60"], { stdio: "pipe" });
  const pid = process.pid + 500000;
  const kill = vi.spyOn(process, "kill").mockReturnValue(true);
  vi.useFakeTimers();
  try {
    let time = "Sun Nov  1 09:30:00 2026";
    listProcesses.mockImplementation((_bin, _args, _opts, done) =>
      done(null, `${pid} ${c.pid} ${pid} ${time}\n${pid+1} ${c.pid}`));
    killTree(c);
    await vi.advanceTimersByTimeAsync(0);
    expect(kill).toHaveBeenCalledWith(pid, "SIGTERM");
    time = "Sun Nov  1 09:30:03 2026";
    await vi.advanceTimersByTimeAsync(3000);
    for (const id of [pid, pid+1]) expect(kill).not.toHaveBeenCalledWith(id, "SIGKILL");
  } finally {
    vi.useRealTimers();
    kill.mockRestore();
    c.kill("SIGKILL");
  }
});

it("工作期间只观察，停止时仍认得已经脱离父进程的后代", async () => {
  vi.useFakeTimers();
  const c = hire("/bin/sleep", ["60"], { stdio: "pipe" });
  const pid = process.pid + 600000;
  const kill = vi.spyOn(process, "kill").mockReturnValue(true);
  try {
    let parent = c.pid;
    listProcesses.mockImplementation((_bin, _args, _opts, done) =>
      done(null, `${pid} ${parent} ${pid} Sun Nov 1 09:30:00 2026`));
    await vi.advanceTimersByTimeAsync(1100);
    expect(kill).not.toHaveBeenCalledWith(pid, "SIGTERM");
    parent = 1;
    killTree(c);
    await vi.advanceTimersByTimeAsync(0);
    expect(kill).toHaveBeenCalledWith(pid, "SIGTERM");
    await vi.advanceTimersByTimeAsync(3000);
    expect(kill).toHaveBeenCalledWith(pid, "SIGKILL");
  } finally {
    vi.useRealTimers();
    kill.mockRestore();
    if (c.exitCode === null && c.signalCode === null) c.kill("SIGKILL");
  }
});
