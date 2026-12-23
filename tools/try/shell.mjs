// 真窗口试跑：用临时主目录和随机端口起 Electron 外壳，看打开的那一两秒到底画了什么。浏览器里预览看不到窗口底色和首帧。
// 窗口全透明、不抢焦点，不碰正式的数据和登录。先 node tools/build.mjs。
// node tools/try/shell.mjs <截图目录> [--theme light] [--water ember] [--lang en] [--late 900，让脚本晚到这么多毫秒] [--shots 24]
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), args = process.argv.slice(2), one = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args[i + 1]; };
const out = args[0] && !args[0].startsWith("--") ? path.resolve(args[0]) : "";
if (!out) throw new Error("要有截图目录");
const temp = await mkdtemp(path.join(tmpdir(), "shoal-shell-")), home = path.join(temp, "home"), user = path.join(temp, "user");
for (const d of [out, home, user]) await mkdir(d, { recursive: true });
await writeFile(path.join(home, "state.json"), JSON.stringify({ settings: { lang: one("lang", "zh"), theme: one("theme", "dark"), water: one("water", "tide"), full: 85, lean: true } }));
const port = await new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const app = spawn(path.join(root, "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"), ["--no-sandbox", "-r", path.join(root, "tools/try/shell-hook.cjs"), path.join(root, "shell/dist/main.cjs")], {
  cwd: root, stdio: ["ignore", "pipe", "ignore"],
  // 主目录也换掉：各家命令行的登录和配置一概读不到
  env: { ...process.env, HOME: user, SHARK_HOME: home, SHARK_PORT: String(port), TRY_OUT: out, TRY_LATE: one("late", "0"), TRY_SHOTS: one("shots", "24") },
});
app.stdout.on("data", (b) => { for (const l of String(b).split("\n")) if (l.startsWith("TRY ")) console.log(l.slice(4)); });
const code = await new Promise((r) => app.once("exit", (c) => r(c ?? 1)));
// 后台发现外壳没了、手里又没活，会自己退；等它退完再删目录
await new Promise((r) => setTimeout(r, 1500)); await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
console.log(code ? "没跑完" : `截图在 ${out}`); process.exit(code);
