// 不花钱地走一遍「接 API」：起一个假厂商，用真的命令行、真的本机中转去调它，让它跑一条命令再回话。
// 看三件事：话和步骤都回得来、要动手时来问、真密钥只出现在假厂商收到的请求头里。用法：tsx tools/try/api.ts [哪几家…]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Accounts } from "../../hub/src/accounts/accounts";
import { Bridge } from "../../hub/src/engine/bridge";
import { startRun } from "../../hub/src/engine/engine";
import type { Harness } from "../../shared/contract";

type J = Record<string, any>;
const KEY = `sk-fake-${"k".repeat(30)}`, dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "shark-api-"))), want = process.argv.slice(2);
let good = 0, bad = 0; const seen: string[] = [];
const shell = (tools: J[], of: (t: J) => { name: string; schema: J }) => { for (const x of tools ?? []) { const { name, schema } = of(x); if (!/^(bash|shell|local_shell|exec_command|shell_command|run_shell_command|run_terminal_command)$/i.test(name ?? "")) continue; const p = schema?.properties ?? {}, a: J = {}; for (const k of new Set([...(schema?.required ?? []), "command" in p ? "command" : "cmd"])) a[k] = /^(command|cmd)$/.test(k) ? (p[k]?.type === "array" ? ["bash", "-lc", "echo fake-ok > made.txt"] : "echo fake-ok > made.txt") : p[k]?.type === "boolean" ? false : p[k]?.type === "number" || p[k]?.type === "integer" ? 10000 : "x"; return { name, args: a }; } return undefined; };
const vendor = http.createServer((q, s) => {
  let b = ""; q.on("data", (c) => (b += c)).on("end", () => {
    const key = String(q.headers.authorization ?? q.headers["x-api-key"] ?? "").replace("Bearer ", ""); if (key === KEY) good++; else { bad++; return void s.writeHead(401).end("{}"); }
    seen.push(`${q.method} ${q.url}`);
    if (/\/models(\?|$)/.test(q.url!)) return void s.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "fake-1", display_name: "Fake 1" }] }));
    const r: J = b ? JSON.parse(b) : {}, sse = (l: [string | undefined, J][]) => { s.writeHead(200, { "content-type": "text/event-stream" }); for (const [e, d] of l) s.write(`${e ? `event: ${e}\n` : ""}data: ${JSON.stringify(d)}\n\n`); if (!l[0]?.[0]) s.write("data: [DONE]\n\n"); s.end(); };
    if (q.url!.includes("/messages")) {
      const used = JSON.stringify(r.messages?.at(-1) ?? "").includes("tool_result"), call = used ? undefined : shell(r.tools, (x) => ({ name: x.name, schema: x.input_schema })), blocks: [string, J][] = call
        ? [["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "toolu_1", name: call.name, input: {} } }], ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(call.args) } }]]
        : [["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }], ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "假厂商说完了" } }]];
      const u = { input_tokens: 100, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      if (!r.stream) return void s.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "fake-1", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: u }));
      return sse([["message_start", { type: "message_start", message: { id: `m${seen.length}`, type: "message", role: "assistant", model: "fake-1", content: [], stop_reason: null, usage: u } }], ...blocks, ["content_block_stop", { type: "content_block_stop", index: 0 }], ["message_delta", { type: "message_delta", delta: { stop_reason: call ? "tool_use" : "end_turn" }, usage: { output_tokens: 9 } }], ["message_stop", { type: "message_stop" }]]);
    }
    const used = r.messages?.some((m: J) => m.role === "tool"), call = used ? undefined : shell(r.tools, (x) => ({ name: x.function?.name, schema: x.function?.parameters })), usage = { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105 }, base = { id: "c", object: "chat.completion.chunk", created: 1, model: "fake-1" };
    const msg = call ? { role: "assistant", content: null, tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } }] } : { role: "assistant", content: "假厂商说完了" }, stop = call ? "tool_calls" : "stop";
    if (!r.stream) return void s.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, message: msg, finish_reason: stop }], usage }));
    sse([[undefined, { ...base, choices: [{ index: 0, delta: msg, finish_reason: null }] }], [undefined, { ...base, choices: [{ index: 0, delta: {}, finish_reason: stop }], usage }]]);
  });
});
await new Promise<void>((r) => vendor.listen(0, "127.0.0.1", () => r()));
const at = `http://127.0.0.1:${(vendor.address() as { port: number }).port}`, logs: string[] = [], accounts = new Accounts({ dir, env: process.env, log: (s) => logs.push(s), changed() {} });
let port = 0; const bridge = new Bridge(dir, () => `http://127.0.0.1:${port}`), mcp = http.createServer((q, s) => { let b = ""; q.on("data", (c) => (b += c)).on("end", async () => { const r = await bridge.serve(q.headers["x-shark-run"] as string, JSON.parse(b)); s.writeHead(r ? 200 : 403).end(JSON.stringify(r ?? {})); }); });
await new Promise<void>((r) => mcp.listen(0, "127.0.0.1", () => r())); port = (mcp.address() as { port: number }).port;
const leak = (where: string, text: string) => { if (text.includes(KEY)) { console.log(`  !! 密钥漏到了${where}`); process.exitCode = 1; } };
await accounts.addApi({ vendor: "openrouter", url: `${at}/v1`, key: "sk-wrong-000000000000", model: "fake-1" } as never).then(() => console.log("!! 错的密钥也存了"), (e: Error) => console.log("错的密钥：", e.message));
for (const [h, vendorId] of [["opencode", "openrouter"], ["codex", "openrouter"], ["qwen", "openrouter"], ["claude", "claude"]] as [Harness, string][]) {
  if (want.length && !want.includes(h)) continue;
  const cwd = fs.mkdtempSync(path.join(dir, `work-${h}-`));
  try {
    const { id } = await accounts.addApi({ vendor: vendorId, url: `${at}/v1`, key: KEY, model: "fake-1", harness: h, name: `假 ${h}` } as never);
    leak("成员列表", JSON.stringify(accounts.members()));
    const launch = await accounts.launch(id, "fake-1"); leak("启动参数和环境", JSON.stringify([launch.args, launch.env, launch.flavor]));
    let out = "", asks = 0, ps = ""; const steps: string[] = [], t0 = Date.now();
    const run = startRun({ launch, name: h, cwd, prompt: "随便做点什么", system: "Be brief.", effort: "low", mode: "ask", lean: true, tools: [], on: { session() {}, text: (d) => { out += d; }, think() {}, pause() {}, step: (_i, v, w) => void steps.push(`${v} ${w}`), stepEnd() {}, tokens() {}, context() {}, heard() {}, call: async () => "", ask: async (q) => { asks++; ps = execFileSync("/bin/ps", ["-axEwwo", "command="], { encoding: "utf8", maxBuffer: 1 << 28 }); return { ok: true }; } } }, bridge);
    const end = await Promise.race([run.done, new Promise<{ ok: false; error: string }>((r) => setTimeout(() => { run.stop(); r({ ok: false, error: "90 秒没做完" }); }, 90000))]);
    leak("进程的参数或环境", ps.split("\n").filter((l) => !l.includes("tools/try/api")).join("\n"));
    console.log(`${h}: ${end.ok ? "通" : `没通 ${"error" in end ? end.error : ""}`}，${((Date.now() - t0) / 1000).toFixed(1)} 秒，问了 ${asks} 次，步骤 ${JSON.stringify(steps)}，说了「${out.trim().slice(0, 60)}」，文件 ${fs.existsSync(path.join(cwd, "made.txt")) ? "写出来了" : "没有"}`);
  } catch (e) { console.log(`${h}: 没起来 ${(e as Error).message}`); }
}
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? walk(path.join(d, x.name)) : x.isFile() ? [path.join(d, x.name)] : []));
for (const f of walk(dir)) if (path.basename(f) !== "channels.json") leak(`文件 ${path.relative(dir, f)}`, fs.readFileSync(f, "latin1"));
leak("日志", logs.join("\n")); console.log(`厂商收到：对的密钥 ${good} 次，不对的 ${bad} 次`, [...new Set(seen)].join("，")); accounts.stop(); process.exit();
