// 起一台真后台给手机连：tools/try/stage.ts --door，数据是编的，后台、配对、隧道那一层都是真的。
// 看画面的那几条再给它接上测试画面和真的采集页（eye.ts）。测试从 /ctl 指挥它。主目录和数据目录都是临时的，用完就删。密码和配对码不往外打印。
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { eye } from "./eye";

type Msg = Record<string, any>;
// 交叉验证时只换演示后台，模拟器里仍跑本次编译的 App。
const repo = process.env.SHOAL_HUB_ROOT || path.resolve(import.meta.dirname, "../.."), home = mkdtempSync(path.join(tmpdir(), "shoal-real-"));
const port = 20000 + Math.floor(Math.random() * 9000), key = "s".repeat(40), at = `http://127.0.0.1:${port}`;
const hub = spawn(process.execPath, [path.join(repo, "node_modules/tsx/dist/cli.mjs"), "tools/try/stage.ts", String(port), "--door"], {
  cwd: repo, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOME: home, SHARK_HOME: home },
});
/** 演示数据在它自己的临时目录里，头一行就写着。 */
let data = "";
let said = "", ready = () => {}, gone = false;
const up = new Promise<void>(r => { ready = r; });
for (const s of [hub.stdout, hub.stderr]) s.on("data", (d: Buffer) => { said = (said + d).slice(-20000); data ||= /\S+shark-stage-\w+/.exec(said)?.[0] ?? ""; if (/\?demo#key=/.test(said)) ready(); });
const quit = () => {
  if (gone) return; gone = true;
  void look?.quit();
  try { process.kill(-hub.pid!, "SIGTERM"); } catch { /* 已经退了 */ }
  setTimeout(() => { try { process.kill(-hub.pid!, "SIGKILL"); } catch { /* 已经退了 */ } rmSync(home, { recursive: true, force: true }); process.exit(0); }, 4000);
};
hub.on("exit", () => { if (!gone) { console.error("演示后台提前退出"); process.exit(1); } });

let state: Msg = {};
function listen() {
  const ws = new WebSocket(at.replace("http", "ws") + "/ws", ["shark", "key." + key]);
  ws.on("message", d => {
    const p = JSON.parse(String(d)) as Msg;
    if (p.t === "hello") state = p.state;
    else if (p.t === "set") Object.assign(state, p);
    else if (p.t === "talk") state.talks = [p.talk, ...(state.talks ?? []).filter((k: Msg) => k.id !== p.talk.id)];
    else if (p.remote) state.remote = p.remote;
  }).on("close", () => { if (!gone) setTimeout(listen, 300); }).on("error", () => {});
}
const api = async (name: string, arg: unknown = {}) => {
  const r = await fetch(`${at}/api/${name}`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key, "x-shark-key": key }, body: JSON.stringify(arg) });
  const body = await r.json() as Msg;
  return r.ok ? body : { error: body.error ?? r.status };
};
let look: Awaited<ReturnType<typeof eye>> | undefined;
let restoreHistory: (() => void) | undefined;
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
/** 后台存在盘上的每个文件的指纹。不经过它自己的接口，免得它说什么是什么。 */
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? files(p) : e.isFile() && statSync(p).size < 5e7 ? [hash(readFileSync(p))] : [];
});
const shot = readFileSync(path.join(import.meta.dirname, "screen.jpg")), sim = (...a: string[]) => execFileSync("xcrun", ["simctl", ...a], { stdio: ["pipe", "ignore", "ignore"] });
/** 每次放一张没放过的：结尾多几个字节，看图的软件不理会，指纹不一样。 */
const fresh = () => Buffer.concat([shot, Buffer.from(String(Date.now()))]);

const server = http.createServer(async (req, res) => {
  const q = new URL(req.url!, "http://x").searchParams, get = (k: string) => q.get(k) ?? "";
  let out: unknown = {};
  try {
    switch (q.get("do")) {
      case "code": out = await api("remote.pair", { code: get("v") }); break;
      case "stage": out = await (await fetch(`${at}/stage/${get("what")}?to=${get("to")}`)).json(); break;
      case "api": out = await api(get("name"), JSON.parse(get("arg") || "{}")); break;
      case "photo": { const b = fresh(), f = path.join(home, "phone.jpg"); writeFileSync(f, b); sim("addmedia", process.env.SHOAL_SIM!, f); out = { hash: hash(b) }; break; }
      case "put": { const b = fresh(), f = path.join(home, get("name")); writeFileSync(f, b); out = { hash: hash(b), ...await api("tray.put", { paths: [f] }) }; break; }
      case "pb": execFileSync("xcrun", ["simctl", "pbcopy", process.env.SHOAL_SIM!], { input: get("text") }); break;
      case "has": out = { yes: files(path.join(data, "tray")).includes(get("hash")) }; break;
      case "album": {
        // HOME 是隔离的测试目录，模拟器的相册位置由它自己给出。
        const root = execFileSync("xcrun", ["simctl", "getenv", process.env.SHOAL_SIM!, "SIMULATOR_SHARED_RESOURCES_DIRECTORY"], { encoding: "utf8" }).trim();
        out = { yes: files(path.join(root, "Media/DCIM")).includes(get("hash")) };
        break;
      }
      case "history": {
        // 仅在临时演示后台写入，使用两版都能读取的会话文件。
        const talk = state.talks.find((t: Msg) => t.title === "重构七天预报卡片与接口");
        if (!data || !talk) throw Error("缺少演示对话");
        const rows = Array.from({ length: 45 }, (_, i) => ({ id: "row" + i, t: "say", at: talk.at + i, text: "联调编号 " + i }));
        const file = path.join(data, "threads", talk.id + ".json"), previous = readFileSync(file);
        // 同组的重连测试还要在原对话里核对滚动位置。
        restoreHistory = () => writeFileSync(file, previous);
        writeFileSync(file, JSON.stringify(rows));
        break;
      }
      // 看画面。后台自己的端口是演示那个加一，图是整块的二进制，不从演示的转发那里过
      case "eye": if (get("on") === "1") { look ??= await eye(port + 1, key, data, home); await look.cut(get("cut") === "1"); look.want("still"); look.blink(false); } else { await look?.quit(); look = undefined; restoreHistory?.(); restoreHistory = undefined; } break;
      case "detour": await look!.detour(); break;
      case "break": out = look!.breakLink(get("short") === "1"); break;
      case "hits": out = { hits: look!.hits(), dropped: look!.dropped() }; break;
      case "want": look!.want(get("v")); break;
      case "blink": look!.blink(get("on") === "1"); break;
      case "trace": out = { trace: look!.trace(Number(get("from")) || 0), feed: look!.feed(), now: Date.now() }; break;
      case "encoder": out = await look!.encoder(); break;
      case "shot": look!.shot(get("name")); break;
      case "roll": await look!.roll(); break;
      case "dark": out = await look!.dark(get("area")); break;
      // 主目录、口令一类的不往外给
      default: out = { remote: { stage: state.remote?.stage, phone: state.remote?.phone, devices: state.remote?.devices, codes: state.remote?.codes }, talks: (state.talks ?? []).map((t: Msg) => ({ id: t.id, title: t.title, state: t.state, asking: state.asks?.some((a: Msg) => a.talk === t.id), project: t.project, gone: t.gone })) };
    }
  } catch (e) { out = { error: (e as Error).message }; }
  res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(out));
});
await up;
listen();
// 第一行给界面测试说话，第二行是手机要填的地址
server.listen(0, "127.0.0.1", () => console.log(`http://127.0.0.1:${(server.address() as { port: number }).port}\nhttp://127.0.0.1:${port + 2}`));
process.stdin.resume().on("end", quit);
process.on("SIGTERM", quit).on("SIGINT", quit);
