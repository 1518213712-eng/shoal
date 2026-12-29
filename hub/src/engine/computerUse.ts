import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RunOpts } from "./types";

// 只取 MCP 服务表的 command 和 enabled。不要反序列化整份配置或记录配置行。
export async function codexComputerUse(env: NodeJS.ProcessEnv, disabled: boolean): Promise<RunOpts["computerUse"]> {
  const home = env.CODEX_HOME || path.join(env.HOME || os.homedir(), ".codex");
  const servers: string[] = [];
  let name = "", command = "", enabled = true, first = "";
  function finish() {
    if (!name || !enabled || !path.isAbsolute(command) || !command.endsWith("/cua_node/bin/node_repl")) return;
    try {
      fs.accessSync(command, fs.constants.X_OK);
      if (!fs.statSync(command).isFile()) return;
      first ||= command;
      servers.push(name);
    } catch { /* 已卸载或无法执行 */ }
  }
  try {
    const file = await fs.promises.open(path.join(home, "config.toml"), "r");
    try {
      for await (const line of file.readLines()) {
        if (/^\s*\[/.test(line)) {
          finish();
          name = /^\s*\[\s*mcp_servers\s*\.\s*(["']?)([\w-]+)\1\s*\]\s*(?:#.*)?$/.exec(line)?.[2] ?? "";
          command = "";
          enabled = true;
        } else if (name) {
          const flag = /^\s*(["']?)enabled\1\s*=\s*(true|false)\s*(?:#.*)?$/.exec(line);
          if (flag) enabled = flag[2] === "true";
          const cmd = /^\s*(["']?)command\1\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')\s*(?:#.*)?$/.exec(line)?.[2];
          if (cmd) {
            try { command = cmd.startsWith("'") ? cmd.slice(1, -1) : JSON.parse(cmd); }
            catch { command = ""; }
          }
        }
      }
      finish();
    } finally { await file.close(); }
  } catch { return; }
  if (!servers.length) return;
  if (disabled) return { servers };
  const guide = path.resolve(first, "../../lib/node_modules/@oai/sky/docs/skills/oai_sky_lib/macos/SKILL.md");
  return { servers, instructions: computerUseInstructions(servers[0]!, guide) };
}

function computerUseInstructions(server: string, guide: string) {
  const read = fs.statSync(guide, { throwIfNoEntry: false })?.isFile();
  const intro = read ? `Before first use, read ${JSON.stringify(guide)} (explicit exception to the local skills ban). ` : "";
  const example = 'const {sky}=await import("@oai/sky")' + (read ? "" : "; await sky.list_apps({})");
  return `Use Mac Computer Use only on user request or when a GUI is essential. Prefer CLI/API. ${intro}Use MCP server ${server}'s js tool. If missing, search for "${server} js", never "computer use". Run \`${example}\`. After GUI work and before asking users to type or log in, call the same server's js_reset to prevent duplicate keystrokes. Terminal processes lack Accessibility by design. Never request permissions for Shoal or simulate clicks with scripts. timeoutReached means the Mac is busy: wait 10 seconds and retry, up to 3 times. Only if an error names a permission, or it never worked here, ask the user to check Screen Recording and Accessibility for Codex Computer Use in System Settings. Ask the user before sending, publishing, paying, deleting or changing permissions or passwords. Never control Shoal, terminals or system permission dialogs, or click Allow for the user.`;
}
