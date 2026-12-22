// 用自己的引擎请一家来只读审查：tsx tools/try/review.ts <哪家> <模型或-> <说明文件> <输出文件>。要改东西、跑别的命令一律拒绝。
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { childEnv, findBin } from "../../hub/src/accounts/bins";
import { geminiFlavor, grokFlavor } from "../../hub/src/engine/acp";
import { Bridge } from "../../hub/src/engine/bridge";
import { startRun } from "../../hub/src/engine/engine";
import type { Harness } from "../../shared/contract";

const [h, model, ask, out] = process.argv.slice(2) as [Harness, string, string, string], bridge = new Bridge(fs.mkdtempSync(path.join(os.tmpdir(), "shark-review-")), () => "http://127.0.0.1:1");
void http; let text = "", steps = 0;
const run = startRun({
  launch: { harness: h, bin: findBin(h, process.env)!, env: childEnv(process.env), flavor: h === "grok" ? grokFlavor("plan") : h === "gemini" ? geminiFlavor : undefined, ...(model !== "-" ? { model } : {}), close() {} },
  name: h, cwd: path.resolve(import.meta.dirname, "../.."), prompt: fs.readFileSync(ask, "utf8"), system: "You are a careful security reviewer. Never modify anything.", effort: "high", mode: "plan", lean: true, tools: [],
  on: {
    session() {}, text: (d) => { text += d; }, think() {}, pause() { text += "\n"; }, step: (_i, v, w) => { steps++; console.log(v, w.slice(0, 120)); }, stepEnd() {}, tokens: (t) => console.log("tokens", JSON.stringify(t)), context() {}, heard() {},
    ask: async (q) => { const ok = q.kind === "run" && /^\s*(rg|grep|cat|sed -n|ls|find|wc|head|tail|nl)\b/.test(q.title) && !/[;&|>`$]|-exec|-delete/.test(q.title); console.log(ok ? "允许" : "拒绝", q.kind, q.title.slice(0, 120)); return { ok }; },
    call: async () => "no tools here",
  },
}, bridge);
const end = await run.done; fs.writeFileSync(out, text); console.log("END", JSON.stringify(end), steps, "步", text.length, "字"); process.exit(0);
