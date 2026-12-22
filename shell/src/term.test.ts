import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, expect, it } from "vitest";
import { fits, keep } from "./term";

let dir: string;
beforeEach(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "term '$x-"))); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const run = (cmd: string) => { const at = keep(path.join(dir, "term"), cmd, dir); return { at, out: spawnSync("/bin/zsh", [at], { env: { HOME: dir, ZDOTDIR: dir, PATH: "/usr/bin:/bin" }, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" }).stdout }; };

it("在项目文件夹里原样运行，先显示命令，跑完删掉自己", () => {
  const cmd = `# 说明\necho "it's $((1+1))" > 'a b.txt'\npwd`, { at, out } = run(cmd);
  expect(out.startsWith(`${cmd}\n\n${dir}`)).toBe(true);
  expect(fs.readFileSync(path.join(dir, "a b.txt"), "utf8")).toBe("it's 2\n");
  expect(fs.existsSync(at)).toBe(false);
});
it("引号没写完也不会带出后面的内容", () => { expect(run("echo 'x").out).toContain("echo 'x"); });
it("只有自己能读能跑", () => { expect(fs.statSync(keep(path.join(dir, "term"), "ls", dir)).mode & 0o777).toBe(0o700); });
it("藏着看不见的字符、空的、过长的不接", () => {
  for (const v of ["", "  ", "ls\rrm", "ls \u202e x", "ls\u200b", "\x1b[8mrm", "x".repeat(8001), 3, undefined]) expect(fits(v)).toBe(false);
  expect(fits("cd a && \\\n\tls 中文")).toBe(true);
});
