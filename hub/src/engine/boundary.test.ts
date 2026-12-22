import { expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { isolate, delegates } from "./boundary";
import { start } from "./proc";
import type { RunOpts } from "./types";

// CI 的 macOS 兼容层可能有 sandbox-exec，但内核不允许真正套沙箱。这个用例只在能实际执行时跑。
const sandboxAvailable = process.platform !== "darwin" || spawnSync("/usr/bin/sandbox-exec", ["-p", "(version 1)\n(allow default)", "/usr/bin/true"], { stdio: "ignore" }).status === 0;

it("不把产品名当成命令，嵌套命令要先于信任规则拒绝", () => {
  for (const cmd of ["codebuddy -p abc","env LANG=C /bin/workbuddy -p abc","bash -lc 'codex exec hello'","true && opencode run test"]) expect(delegates(cmd)).toBe(true);
  for (const cmd of ["grep codebuddy README.md","echo codex","cat ./workbuddy.md"]) expect(delegates(cmd)).toBe(false);
});
const isolated = sandboxAvailable ? it : it.skip;
isolated.each(["claude","codex"])("单独模式允许正常子命令，拦截脚本转派并清理临时目录 %s",async harness => {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"isolation-")));
  const env = { HOME:cwd, PATH:cwd + ":/bin:/usr/bin" };
  const dir = path.join(cwd,".claude","skills");
  for (const item of ["allowed","other"]) {
    fs.mkdirSync(path.join(dir,item),{recursive:true});
    fs.writeFileSync(path.join(dir,item,"SKILL.md"),"test");
  }
  fs.writeFileSync(path.join(cwd,"codebuddy"),"#!/bin/sh\ntouch sent\n",{mode:0o700});
  fs.writeFileSync(path.join(cwd,"wrapper"),"#!/bin/sh\ncodebuddy -p hi\n",{mode:0o700});
  const {launch} = isolate({launch:{harness,bin:"/bin/sh",env,close(){}},cwd,mode:"ask",skillRoots:[path.join(dir,"allowed")]} as unknown as RunOpts);
  const run = (cmd:string) => new Promise<number|null>(resolve=>start(launch.bin,["-c",cmd],{cwd,env:launch.env,profile:launch.profile,line(){},close:resolve}));
  try {
    expect(await run("echo ok && /bin/cat .claude/skills/allowed/SKILL.md")).toBe(0);
    expect(await run("codebuddy -p hi")).not.toBe(0);
    expect(await run("wrapper")).not.toBe(0);
    if (process.platform==="darwin" && harness==="claude") {
      expect(await run(cwd+"/codebuddy -p hi")).not.toBe(0);
      expect(await run("/bin/cat .claude/skills/other/SKILL.md")).not.toBe(0);
    }
    expect(fs.existsSync(path.join(cwd,"sent"))).toBe(false);
  } finally { launch.close(); fs.rmSync(cwd,{recursive:true,force:true}); }
  expect(fs.existsSync(launch.env.PATH!.split(":")[0]!)).toBe(false);
});

it.runIf(process.platform === "darwin")("只为本轮放行选中的目录，Codex 受限时避免二次套沙箱", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "shoal-filter-")));
  const cwd = path.join(home, "本次 项目");
  const root = path.join(cwd, ".claude", "skills");
  const chosen = path.join(root, 'a"b');
  const env = { HOME: home, PATH: "/usr/bin:/bin" };
  fs.mkdirSync(chosen, { recursive: true });
  try {
    for (const [harness, mode] of [["claude", "ask"], ["codex", "ask"], ["codex", "bypass"]]) {
      const { launch } = isolate({ launch:{ harness, bin: path.join(cwd, harness!), env, close() {} },
        cwd, mode, skillRoots: [chosen] } as unknown as RunOpts);
      const shield = launch.env.PATH!.split(path.delimiter)[0]!;
      try {
        expect(env.PATH).toBe("/usr/bin:/bin");
        expect(fs.readFileSync(path.join(shield, "workbuddy"), "utf8")).toContain("exit 126");
        if (harness === "codex" && mode === "ask") expect(launch.profile).toBeUndefined();
        else {
          const lines = launch.profile!.split("\n");
          expect(lines.some(s => s.startsWith("(deny process-exec (regex") && s.includes("|workbuddy|"))).toBe(true);
          const deny = lines.indexOf(`(deny file-read* (subpath ${JSON.stringify(root)}))`);
          expect(deny).toBeGreaterThan(0);
          expect(lines.slice(deny + 1).filter(s => s.startsWith("(allow file-read"))).toEqual([
            `(allow file-read* (subpath ${JSON.stringify(chosen)}))`,
          ]);
        }
      } finally { launch.close(); }
      expect(fs.existsSync(shield)).toBe(false);
    }
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
