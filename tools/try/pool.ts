// 真机走一遍：起一个临时后台（数据目录、项目都是临时的），真的让总控派活。tsx tools/try/pool.ts [总控] [模型] [要做的事]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import type { Calls, Call, Push } from "../../product/contract";
import { serve } from "../../hub/src/server";

const [boss = "claude", model = "claude-sonnet-5-5", text = "做两件互不相干的小事，分别派给两个 agent 同时做：一件新建 a.html，写一个标题「早」；另一件新建 b.md，写三行自我介绍。都好了看一眼，一句话告诉我。", perm = "edits"] = process.argv.slice(2);
const home = fs.mkdtempSync(path.join(os.tmpdir(), "shark-home-")), work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "shark-proj-"))), key = "k".repeat(40), t0 = Date.now();
const log = (...a: unknown[]) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6), ...a);
const h = await serve({ dir: home, port: 0, key, root: path.resolve(import.meta.dirname, "../.."), log: (s) => log("hub:", s) });
const url = `127.0.0.1:${h.port}`;
const api = async <K extends Call>(k: K, a: Calls[K][0]): Promise<Calls[K][1]> => { const r = await fetch(`http://${url}/api/${k}`, { method: "POST", headers: { "x-shark-key": key }, body: JSON.stringify(a) }), j = await r.json(); if (!r.ok) throw new Error((j as { error: string }).error); return j as Calls[K][1]; };
log("没口令:", (await fetch(`http://${url}/api/thread`, { method: "POST", body: "{}" })).status);
await h.accounts.check();
log("成员:", h.accounts.members().map((m) => `${m.id}:${m.state}`).join(" "));
const ws = new WebSocket(`ws://${url}/ws`, ["shark", `key.${key}`]);
let state = "";
ws.on("message", (d) => {
  const p = JSON.parse(String(d)) as Push;
  if (p.t === "item" && !(p.item.t === "say" && p.item.live)) log(p.thread.slice(0, 5), JSON.stringify(p.item).slice(0, 300));
  if (p.t === "step" && p.step.ok !== undefined) log(p.thread.slice(0, 5), "步", p.step.verb, p.step.what, p.step.ok);
  if (p.t === "set" && p.asks) for (const a of p.asks) { log("要点头:", a.who, a.kind, a.title, a.detail?.slice(0, 80) ?? ""); void api("answer", a.kind === "choice" ? { id: a.id, do: "choose", picks: [a.options![0]!.title] } : { id: a.id, do: "yes" }).catch(() => undefined); }
  if (p.t === "talk" && p.talk.state !== state) { state = p.talk.state; log("状态", state); if (state === "done") { log("用量", JSON.stringify(p.talk.tokens)); log("活", JSON.stringify(p.talk.jobs.map((j) => [j.who, j.title, j.cut ?? "ok", j.result, j.files, j.tokens]))); setTimeout(async () => { log("文件", fs.readdirSync(work)); await h.close(); process.exit(0); }, 300); } }
});
await new Promise((r) => ws.on("open", r));
const { id } = await api("project.add", { path: work, boss });
await api("talk.send", { project: id, to: "new", mode: "split", boss, model, effort: "low", perm: perm as "edits", text });
setTimeout(() => { log("超时"); void h.close().then(() => process.exit(1)); }, 240000);
