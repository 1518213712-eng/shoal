// SHARK_HOME 指向空的临时目录。重复启动同一目录模拟崩溃重启，--ui 同时展示两种等待。
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomBytes } from "node:crypto";
import { serve } from "../../hub/src/server";
import type { Accounts } from "../../hub/src/accounts/accounts";
import type { Member } from "../../product/contract";
import type { RunEnd } from "../../hub/src/engine/types";

const dir = fs.realpathSync(process.env.SHARK_HOME!);
if (!dir.startsWith(fs.realpathSync(os.tmpdir()) + "/")) throw Error("需要临时目录");
process.env.HOME = dir;
const ui = process.argv.includes("--ui");
const file = path.join(dir, "reset");
const work = path.join(dir, "weather");
fs.mkdirSync(work, { recursive: true });
const members: Member[] = (["claude", "codex"] as const).map(id => ({
  id, kind: "sub", base: id, name: id === "claude" ? "Claude" : "Codex",
  harness: id, state: "ready", models: [{ id: "default", name: "Default" }],
}));
let reset = fs.existsSync(file) ? Number(fs.readFileSync(file)) : 0;
function read(id: string) {
  const m = members.find(m => m.id === id)!;
  m.wins = [{ name: "5h", left: reset && Date.now() >= reset ? 90 : 0, reset: id === "claude" ? reset : undefined }];
  m.quota = { via: "cli", at: Date.now() };
}
if (reset) read("claude");
const key = randomBytes(24).toString("hex");
const hub = await serve({
  dir, root: dir, port: 0, key, env: { HOME: dir, SHARK_HOME: dir, SHARK_DESKTOP_AUTO: "0" },
  log(line) { if (line.startsWith("quota ")) console.log(Date.now(), line); },
  fake: {
    command: async () => "",
    accounts: () => ({
      members: () => members, vendors: () => [], setups: () => [], town: () => [], webSites: () => [],
      spent(id: string, until: number) { members.find(m => m.id === id)!.spent = until; },
      left: (id: string) => members.find(m => m.id === id)?.wins?.[0].left ?? null,
      check: async () => {}, fresh: async (ids: string[]) => { if (reset) ids.forEach(read); },
      launch: async (id: string) => ({ harness: id, bin: "/usr/bin/false", env: {}, close() {} }),
      stop() {},
    }) as unknown as Accounts,
    start(o) {
      const done = new Promise<RunEnd>(resolve => setTimeout(() => {
        if (o.session) {
          if (o.session !== "quota-session" || Date.now() < reset) throw Error("恢复时间或原会话不对");
          console.log("original session");
          o.on.text("已完成检查。");
          resolve({ ok: true });
        } else {
          o.on.session("quota-session");
          o.on.text("已检查首页布局，正在核对窄屏下的日期和温度显示。");
          reset ||= Date.now() + (ui ? 3600000 : 16000);
          fs.writeFileSync(file, String(reset));
          read(o.launch.harness);
          resolve({ ok: false, why: "quota" });
        }
      }, 100));
      return { done, say: () => false, stop() {} };
    },
  },
});
await hub.carryOn();
if (!hub.pool.store.talks.size) {
  const project = hub.pool.addProject({ path: work, boss: "claude", name: "天气应用" }).id;
  for (const m of members.slice(0, ui ? 2 : 1)) hub.pool.send({
    project, to: "new", mode: "split", boss: m.id, model: "default", effort: "medium", perm: "ask",
    text: m.id === "claude" ? "检查首页的七日天气卡片" : "检查窄屏下的日期显示",
  });
}
if (ui) {
  fs.writeFileSync(path.join(dir, "url"), `http://127.0.0.1:${hub.port}/#key=${key}`, { mode: 0o600 });
  process.once("SIGTERM", async () => { await hub.close(false); process.exit(); });
} else {
  const start = Date.now();
  while (Date.now() - start < 60000 && [...hub.pool.store.talks.values()].some(s => s.talk.state !== "done"))
    await new Promise(r => setTimeout(r, 100));
  const talk = [...hub.pool.store.talks.values()][0].talk;
  const ok = talk.state === "done" && hub.pool.store.thread(talk.id).filter(i => i.t === "end").length === 1;
  console.log("done", ok);
  await hub.close(false);
  process.exitCode = ok ? 0 : 1;
}
