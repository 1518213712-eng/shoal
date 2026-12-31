// 起后台。外壳用进程间消息把口令传进来，不放环境变量：同一个用户的进程用 ps 就能看到别人的环境变量，Agent 也能。
// 没有外壳（开发时）用 SHARK_KEY。
//
// 外壳没了（闪退、强制退出、人选了「退出，任务继续」）：活是各家的命令行在做，后台留着就都还在。手里有活就自己留下，做完再走；
// 这期间重新打开应用，由后台把窗口拉起来，口令还是走进程间消息，不落文件。
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { disks } from "./disk";
import { sweep, drain } from "./own";
import { buildOf, leftAt } from "../../shared/hub";
import type { FromShell, GlanceRequest } from "../../product/shell";
import type { WebReport } from "../../shared/web";

await main();

async function main() {
  const { serve } = await import("./server");
  const dir = process.env.SHARK_HOME || path.join(os.homedir(), ".sharkpool"), port = Number(process.env.SHARK_PORT || 4790), root = process.env.SHARK_ROOT || path.resolve(import.meta.dirname, "../..");
  const build = buildOf(process.argv[1] ?? "");
  /** 外壳在的时候日志交给它写；它没了就自己写进同一个文件。 */
  let alone = false;
  for (const s of [process.stdout, process.stderr]) s.on("error", () => undefined);
  const log = (s: string) => { const l = `${new Date().toISOString()} ${s}`; if (!alone) console.log(l); else try { fs.appendFileSync(path.join(dir, "logs", "shark.log"), `${l}\n`, { mode: 0o600 }); } catch { /* 写不了日志不该影响干活 */ } };
  disks.setLogger(log);
  let lastTick = performance.now();
  setInterval(() => {
    const now = performance.now(), delay = now - lastTick - 250;
    lastTick = now;
    if (delay >= 1000) log(`hub main thread delayed ${Math.round(delay)}ms`);
  }, 250).unref();
  type Msg = { t?: string; key?: string; request?: string; paths?: string[] };
  /** 后来拉起来的那个外壳。没有它的时候，外壳就是拉起后台的那一个。 */
  let shell: ChildProcess | undefined;
  const tell = (m: object) => { try { if (shell?.connected) shell.send(m, () => undefined); else if (process.connected) process.send?.(m, undefined, undefined, () => undefined); } catch { /* 它刚好没了 */ } };
  const key = process.send
    ? await new Promise<string>((r) => { process.once("message", (m: Msg) => r(m?.key && m.key.length >= 32 ? m.key : randomBytes(32).toString("hex"))); tell({ t: "key?" }); })
    : process.env.SHARK_KEY || randomBytes(32).toString("hex");
  delete process.env.SHARK_KEY;
  // 异常消息和栈可能带有命令参数、路径或对话正文。
  process.on("uncaughtException", () => log("后台未捕获异常"));
  process.on("unhandledRejection", () => log("后台异步任务异常"));
  try {
    const mark = leftAt(dir); let awake: ChildProcess | undefined, quiet = 0, watch: NodeJS.Timeout | undefined;
    const early: Msg[] = [];
    const buffer = (m: Msg) => early.push(m);
    process.on("message", buffer);
    const h = await serve({ dir, port, key, root, log, wake, onGlance: tell, ...(process.env.SHARK_REAL === "1" ? { clipboard: true as const } : {}), tell: (m) => tell({ t: "settings" in m ? "settings" : "busy" in m ? "work" : "sites" in m ? "web?" : "perm" in m ? "perm" : "remote", ...m }) });
    log(`hub on 127.0.0.1:${h.port}`);
    const left = sweep(path.join(dir, "run", "pids.json")); if (left) log(`cleared ${left} left from last time`);
    fs.rmSync(mark, { force: true });
    tell({ t: "ready", port: h.port });
    void h.carryOn();
    let closing = false;
    const bye = (quit = false) => { if (closing) return; closing = true; const stalled = disks.stalled; disks.close(); clearInterval(watch); awake?.kill(); fs.rmSync(mark, { force: true }); setTimeout(() => process.exit(0), 15000).unref(); void h.close(quit).catch(() => log("后台关闭时发生异常")).then(async () => {
      await drain(stalled ? 1800 : undefined).catch(() => log("无法确认子进程已退出"));
      process.exit(0);
    }); };
    const hear = (m: Msg) => {
      if (m?.t === "inspect" && !closing && m.request && Array.isArray(m.paths) && m.paths.length <= 4 &&
          m.paths.every(f => typeof f === "string" && path.isAbsolute(f))) {
        const paths = m.paths;
        void disks.inspect(paths).then(info => tell({ t: "inspected", request: m.request, files: paths.map(f => info.get(f)) }),
          () => tell({ t: "inspected", request: m.request, files: [] }));
      }
      if (m?.t === "glance" && !closing && (!alone || shell?.connected)) h.glance(m as GlanceRequest);
      if (m?.t === "ping") tell({ t: "pong" });
      if (m?.t === "busy?") tell({ t: "busy", n: h.going() });
      if (m?.t === "bye") bye(true);
      if (!closing && m?.t === "permission-focus") void h.shell({ t: "permission-focus" }).catch(() => log("permission check failed"));
      if (m?.t === "power" || m?.t === "idle" || m?.t === "wake")
        void h.shell(m as FromShell).then(reply => { if (reply) tell(reply); }).catch(() => log("power update failed"));
      if (m?.t === "web") h.web(m as unknown as WebReport);
    };
    /** 外壳没了。没有活就一起走；有就留下，电脑也别睡。 */
    const lost = () => {
      if (closing || alone) return;
      if (!h.going()) return bye();
      alone = true; quiet = 0; h.alone(); log("shell is gone, work goes on");
      fs.writeFileSync(mark, JSON.stringify({ pid: process.pid, port: h.port, build }), { mode: 0o600 });
      awake = spawn("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" }).on("error", () => undefined);
      // 连着三次都没活才走：两件活之间会空一下
      watch = setInterval(() => { quiet = h.going() ? 0 : quiet + 1; if (quiet >= 3 && !shell) { log("all done, hub leaves"); bye(); } }, 5000);
    };
    /** 重新打开应用的那一下：它自己退掉，由这里拉一个新的，口令才好当面交。 */
    function wake(look: boolean) {
      if (!alone || closing) return undefined;
      if (!shell && !look) setTimeout(call, 300);
      return { pid: process.pid, build };
    }
    const call = () => {
      if (shell || closing) return;
      const env: NodeJS.ProcessEnv = { ...process.env, SHARK_ADOPT: "1" };
      for (const k of ["ELECTRON_RUN_AS_NODE", "SHARK_ROOT", "SHARK_OWN", "SHARK_LANG"]) delete env[k];
      // 外壳看见 SHARK_HOME 就当成在测试；正式用的时候是它自己填上的，不能再传回去
      if (env.SHARK_REAL === "1") { delete env.SHARK_HOME; delete env.SHARK_PORT; } delete env.SHARK_REAL;
      const c = (shell = spawn(process.execPath, path.basename(process.execPath) === "Electron" ? [path.join(root, "shell")] : [], { env, detached: true, stdio: ["ignore", "ignore", "ignore", "ipc"] }));
      let on = false; const late = setTimeout(() => { if (!on) { log("window did not come back"); c.kill("SIGKILL"); } }, 20000);
      c.on("error", (e) => { log(`window failed: ${e.message}`); gone(); });
      c.on("message", (m: Msg) => {
        if ((m?.t === "glance" || m?.t === "permission-focus") && (!on || shell !== c)) return;
        if (m?.t !== "hello") return hear(m);
        on = true; clearTimeout(late); clearInterval(watch); awake?.kill(); fs.rmSync(mark, { force: true });
        log("window is back"); tell({ t: "adopt", key, port: h.port, pid: process.pid }); h.back();
      });
      let over = false; const gone = () => { if (over) return; over = true; clearTimeout(late); if (shell === c) shell = undefined; if (on) { alone = false; lost(); } };
      c.on("exit", gone).on("disconnect", gone);
    };
    process.on("SIGTERM", () => bye()).on("SIGINT", () => bye());
    process.on("disconnect", lost);
    process.off("message", buffer);
    process.on("message", hear);
    for (const m of early.splice(0)) hear(m);
    if (process.send && !process.connected) lost();
  } catch (e) {
    const x = e as NodeJS.ErrnoException;
    log(x.code === "EADDRINUSE" ? `port ${port} is taken` : `hub failed: ${x.message}`);
    tell({ t: "failed", why: x.code ?? "error" });
    setTimeout(() => process.exit(1), 50);
  }
}
