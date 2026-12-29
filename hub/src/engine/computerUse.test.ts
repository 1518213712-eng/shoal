import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { codexArgs, runCodex } from "./codex";
import { codexComputerUse } from "./computerUse";
import { start, type Proc } from "./proc";
import type { RunOpts } from "./types";

vi.mock("./proc", () => ({ start: vi.fn() }));
const plug = { server: "pool_test", command: "fake", args: [], env: {}, close() {} };
let home: string, bin: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "shoal-cua-"));
  bin = path.join(home, "ChatGPT.app/Contents/Resources/cua_node/bin/node_repl");
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, "", { mode: 0o700 });
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));
const config = (s: string) => fs.writeFileSync(path.join(home, "config.toml"), s);

async function check(worker = false, userMcp = true, session?: string) {
  const env = { CODEX_HOME: home };
  const computerUse = await codexComputerUse(env, worker);
  const ask = vi.fn(async () => ({ ok: false }));
  const opts: RunOpts = {
    launch: { harness: "codex", bin: "fake", env, args: ["tail"], close() {} },
    name: "test", cwd: home, prompt: "test", system: "base", lean: false, mode: "ask",
    tools: [], userMcp, computerUse, session, on: { session() {}, ask } as unknown as RunOpts["on"],
  };
  const base = [
    ...(userMcp ? [] : ["-c", "mcp_servers={}"]),
    ...["plugins", "apps", "browser_use", "browser_use_external", "computer_use", "multi_agent", "in_app_browser"]
      .flatMap(name => ["-c", `features.${name}=false`]),
    "-c", "features.skip_host_skill_discovery=true", "-c", "allow_login_shell=false", "tail",
  ];
  expect(codexArgs({ ...opts, computerUse: undefined }, plug)).toEqual(base);
  const responses: unknown[] = [];
  let args: string[] = [], instructions = "", line!: Parameters<typeof start>[2]["line"];
  vi.mocked(start).mockImplementationOnce((_bin, argv, io) => {
    args = argv.slice(1);
    line = io.line;
    return {
      kill() {},
      send({ method, params, id, result }: any) {
        if (!method) return responses.push(result);
        if (!id) return;
        if (method === (session ? "thread/resume" : "thread/start")) instructions = params.developerInstructions;
        const reply = method.startsWith("thread/")
          ? { thread: { id: "old" }, approvalPolicy: "untrusted", sandbox: { type: "workspaceWrite" } }
          : method === "skills/list" ? { data: [{ skills: [] }] } : { turn: { id: "turn" } };
        queueMicrotask(() => line({ id, result: reply }));
      },
    } as unknown as Proc;
  });
  const run = runCodex(opts, plug);
  await new Promise(resolve => setImmediate(resolve));
  for (const app of computerUse?.servers.includes("node_repl") ? ["local.sharkpool", "com.apple.Notes"] : []) {
    line({ id: app, method: "mcpServer/elicitation/request", params: {
      serverName: "node_repl", mode: "form", message: "Allow Computer Use?", requestedSchema: { type: "object", properties: {} },
      _meta: { connector_id: "computer-use", tool_params: { app } },
    } });
  }
  await new Promise(resolve => setImmediate(resolve));
  line({ method: "turn/completed", params: { turn: { status: "completed" } } });
  expect(await run.done).toMatchObject({ ok: true });
  return { args, base, instructions, computerUse, responses, ask };
}

it("新旧总控线程共用稳定说明，拒绝自身及用户否决的应用", async () => {
  config(`[mcp_servers.node_repl]\ncommand = "${bin}"\n[mcp_servers.node_repl.env]\nenabled = false`);
  for (const session of [undefined, "old"]) {
    const r = await check(false, true, session);
    expect(r.args).toEqual(r.base);
    expect(r.instructions).toBe("base");
    expect(r.computerUse?.instructions).toContain('await import("@oai/sky")');
    expect(r.ask).toHaveBeenCalledOnce();
    expect(r.responses).toEqual(Array(2).fill({ action: "decline", content: null, _meta: null }));
  }
});

it("按命令认改名的服务，工人关闭每个入口，API 仍清空", async () => {
  config(`[mcp_servers."mac-apps"]\nenabled = true\ncommand = '${bin}' # Mac\n[mcp_servers.second]\ncommand = "${bin}"`);
  expect((await check()).computerUse?.instructions).toContain('"mac-apps js"');
  const worker = await check(true);
  expect(worker.args).toEqual(["-c", "mcp_servers.mac-apps.enabled=false", "-c", "mcp_servers.second.enabled=false", ...worker.base]);
  expect(worker.instructions).toBe("base");
  const api = await check(false, false);
  expect(api.args).toEqual(api.base);
  expect(api.args.slice(0, 2)).toEqual(["-c", "mcp_servers={}"]);
  expect(api.instructions).toBe("base");
});

it("缺配置、同名其他命令、用户关闭或命令不存在均不改参数和说明", async () => {
  for (const entry of [undefined, 'command = "/bin/false"', `command = "${bin}"\nenabled = false # off`, `"enabled" = false\ncommand = "${bin}"`, `command = "${home}/missing/cua_node/bin/node_repl"`]) {
    if (entry) config("[mcp_servers.node_repl]\n" + entry);
    for (const worker of [false, true]) {
      const r = await check(worker);
      expect(r.computerUse).toBeUndefined();
      expect(r.args).toEqual(r.base);
      expect(r.instructions).toBe("base");
    }
  }
});

it("用法文件按命令路径定位，缺文件时直接给最小调用", async () => {
  config(`[mcp_servers.mac]\ncommand = "${bin}"`);
  const guide = path.join(home, "ChatGPT.app/Contents/Resources/cua_node/lib/node_modules/@oai/sky/docs/skills/oai_sky_lib/macos/SKILL.md");
  for (const present of [false, true]) {
    if (present) {
      fs.mkdirSync(path.dirname(guide), { recursive: true });
      fs.writeFileSync(guide, "");
    }
    const text = (await codexComputerUse({ CODEX_HOME: home }, false))!.instructions!;
    expect(text.split(/\s+/).length).toBeLessThanOrEqual(155);
    // 超时是电脑忙，先重试。以前一超时就让用户去查权限
    expect(text).toContain("timeoutReached means the Mac is busy: wait 10 seconds and retry");
    expect(text).not.toContain("If connection fails, ask the user");
    expect(text).toContain("After GUI work and before asking users to type or log in, call the same server's js_reset to prevent duplicate keystrokes.");
    expect(text).toContain('search for "mac js", never "computer use"');
    expect(text).toContain('const {sky}=await import("@oai/sky")');
    if (present) {
      expect(text).toContain(guide);
      expect(text).toContain("explicit exception");
    } else {
      expect(text).not.toContain("SKILL.md");
      expect(text).toContain("await sky.list_apps({})");
    }
  }
});
