// 真机试引擎：tsx tools/try/engine.ts <哪家> [模型] [模式]。在临时目录里让它写一个文件、用一次我们的工具，看每一步和用量。
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { childEnv, findBin, workerFlavor } from "../../hub/src/accounts/bins";
import { geminiFlavor, grokFlavor } from "../../hub/src/engine/acp";
import { Bridge } from "../../hub/src/engine/bridge";
import { startRun } from "../../hub/src/engine/engine";
import type { Harness, Mode } from "../../shared/contract";

if (process.argv[2] === "zcode") { console.error("ZCode 的命令行没有逐步询问的接口，引擎接不上，不能这样试"); process.exit(1); }
const [h = "claude", model, mode = "ask", text] = process.argv.slice(2);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shark-try-")), cwd = fs.realpathSync(dir);
let port = 0;
const bridge = new Bridge(path.join(dir, "home"), () => `http://127.0.0.1:${port}`);
const server = http.createServer((q, s) => { let b = ""; q.on("data", (c) => (b += c)).on("end", async () => { const r = await bridge.serve(q.headers["x-shark-run"] as string, JSON.parse(b)); s.writeHead(r ? 200 : 403).end(JSON.stringify(r ?? {})); }); });
await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
port = (server.address() as { port: number }).port;
const bin = findBin(h as Harness, process.env)!;
// TRY_ARGS：临时在启动参数最前面（Grok）或最后面（其他）加几个，用来量「关掉这个能省多少」
const extra = (process.env.TRY_ARGS ?? "").split(" ").filter(Boolean);
const base = h === "grok" ? grokFlavor(mode as Mode) : h === "gemini" ? geminiFlavor : undefined;
const other = ["opencode", "kimi", "qwen", "minimax", "workbuddy"].includes(h) ? workerFlavor(h as "kimi") : undefined;
const flavor = other ?? (base && { ...base, args: h === "grok" ? [...extra, ...base.args] : [...base.args, ...extra] });
const go = (prompt: string, session?: string) => {
  let id = session ?? "", out = "";
  const t0 = Date.now(), log = (...a: unknown[]) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
  const run = startRun({
    launch: { harness: h as Harness, bin, env: childEnv(process.env), flavor, ...(model && model !== "-" ? { model } : {}), close() {} },
    name: h, cwd, prompt, session, system: "You are a coding agent. Work in the current folder. Reply briefly in Chinese.", effort: "low", mode: mode as Mode, lean: true,
    tools: [{ name: "remember", description: "Save one short fact that later conversations should know.", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } }],
    on: {
      session: (x) => { id = x; log("session", x); }, text: (d) => { out += d; }, think: () => {}, pause: () => { if (out) log("say", JSON.stringify(out)); out = ""; },
      step: (i, v, w, f) => log("step", v, w, f ?? ""), stepEnd: (i, ok, o) => log("  end", ok, JSON.stringify(o.slice(0, 80))),
      tokens: (t) => log("tokens", JSON.stringify(t)), context: (u, l) => log("ctx", u, l ?? ""), heard: () => log("heard"),
      ask: async (q) => { log("ASK", q.kind, q.title, q.plain ? "[plain]" : "", JSON.stringify((q.detail ?? "").slice(0, 120)), q.extra ?? "", q.why ?? ""); return { ok: !/rm /.test(q.title) }; },
      call: async (n, a) => { log("CALL", n, JSON.stringify(a)); return "saved"; },
    },
  }, bridge);
  return run.done.then((e) => { log("END", JSON.stringify(e), "left:", JSON.stringify(out)); return id; });
};
const id = await go(text ?? "新建 a.txt，内容是 hi；然后运行 `cat a.txt | wc -c`；然后用 remember 工具记一条「a.txt 是测试文件」；最后用一句话说结果。");
if (id && !text) { console.log("---- 接着说"); await go("刚才那个文件叫什么？只回文件名。", id); }
console.log("files:", fs.readdirSync(cwd).filter((x) => x !== "home"));
server.close(); process.exit(0);
