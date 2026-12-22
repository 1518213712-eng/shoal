// 开发：编译一遍，开着外壳；界面改了自动重编，窗口里按 ⌘R 看新的。数据放 .dev/，不碰 ~/.sharkpool。
import { spawn } from "node:child_process"; import path from "node:path"; import { fileURLToPath } from "node:url"; import { createRequire } from "node:module";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), run = (cmd, args, env) => spawn(cmd, args, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
// 两个小助手（断开系统权限的、点鼠标敲键盘的）是编出来的，头一回没有就先编
for (const n of ["own", "input"]) if (!(await import("node:fs")).existsSync(path.join(root, "native", n, "dist"))) await new Promise((ok) => run("bash", [`native/${n}/build.sh`]).on("exit", ok));
await new Promise((ok, no) => run(process.execPath, ["tools/build.mjs"]).on("exit", (c) => (c ? no(new Error("编译没过")) : ok())));
const watch = run(process.execPath, ["tools/build.mjs", "--watch"]), env = { SHARK_HOME: process.env.SHARK_HOME ?? path.join(root, ".dev"), SHARK_PORT: process.env.SHARK_PORT ?? "4791" };
const app = run(createRequire(import.meta.url)("electron"), ["shell"], env); app.on("exit", () => { watch.kill(); process.exit(0); });
