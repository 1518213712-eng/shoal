import { isDeepStrictEqual } from "node:util";
import { t } from "../../../product/i18n";
import { isObj } from "./text";
import type { Plug, RunEnd, Tool } from "./types";

export const MCP_CHECK_MS = 30_000;
export const MCP_POLL_MS = 250;
export function mcpRejected(error = t("无法核实本轮 MCP 服务和工具，任务未发送")): RunEnd {
  return { ok: false, rejected: true, why: "error", error };
}

function atLeast(version: unknown, major: number, minor: number, patch: number) {
  if (typeof version !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) return false;
  const parts = version.split(".").map(Number);
  if (!parts.every(Number.isSafeInteger)) return false;
  const [a, b, c] = parts;
  return a > major || a === major && (b > minor || b === minor && c >= patch);
}

// Claude Code 从 2.1.296 起才在 initialize 回包里报告实际版本。
export const claudeMcpVersion = (version: unknown) => atLeast(version, 2, 1, 296);

// 0.178.0 的 app-server 协议已包含 threadId 和 runtimeStatus。旧版可能忽略
// threadId，空清单又没有条目可供复核。只读首个产品标记，不能把后缀里的版本当成 CLI。
export function codexMcpVersion(userAgent: unknown) {
  if (typeof userAgent !== "string") return false;
  const product = /^[\w.-]+\/([^\s]+)(?: [^\x00-\x1f\x7f]+)?$/.exec(userAgent);
  return atLeast(product?.[1], 0, 178, 0);
}

function bridgeInfo(info: unknown) {
  return isObj(info) && info.name === "shark-pool" && info.version === "1";
}

// Claude 2.1.352 的 mcp_status 可能只有名称和注解。有说明或输入定义时仍要核对。
// Codex 的工具来自完整定义，不能省略这些字段。
function sameTools(reported: unknown[], expected: Tool[], full: boolean) {
  const left = new Map(expected.map(tool => [tool.name, tool]));
  if (left.size !== expected.length || reported.length !== expected.length) return false;
  for (const tool of reported) {
    if (!isObj(tool) || typeof tool.name !== "string") return false;
    const want = left.get(tool.name);
    if (!want || ((full || "description" in tool) && tool.description !== want.description) ||
        ((full || "inputSchema" in tool) && !isDeepStrictEqual(tool.inputSchema, want.inputSchema))) return false;
    left.delete(tool.name);
  }
  return left.size === 0;
}

type Inventory = "ready" | "pending" | "rejected";

export function claudeMcpStatus(status: unknown, plug: Plug, expected: Tool[]): Inventory {
  if (!isObj(status) || !Array.isArray(status.mcpServers) || status.mcpServers.length !== 1) return "rejected";
  const s = status.mcpServers[0];
  if (!isObj(s) || s.name !== plug.server || s.error != null || s.source !== "dynamic" ||
      (s.scope !== undefined && s.scope !== "dynamic") || (s.transport !== undefined && s.transport !== "stdio")) return "rejected";
  const config = s.config;
  if (!isObj(config) || (config.type !== undefined && config.type !== "stdio") || config.command !== plug.command ||
      !isDeepStrictEqual(config.args, plug.args) || (config.env !== undefined && !isDeepStrictEqual(config.env, plug.env))) return "rejected";
  const pending = s.status === "pending";
  if (!pending && s.status !== "connected") return "rejected";
  if ((!pending || s.serverInfo !== undefined) && !bridgeInfo(s.serverInfo)) return "rejected";
  if (pending && (s.tools === undefined || Array.isArray(s.tools) && !s.tools.length)) return "pending";
  if (!Array.isArray(s.tools) || !sameTools(s.tools, expected, false)) return "rejected";
  return pending ? "pending" : "ready";
}

// 线程级列表才有 runtimeStatus。authStatus 只描述认证方式，本地 stdio 不用 OAuth。
// 即使连接还在启动，也必须翻到末页排除额外服务，下一次查询从头复核。
export async function codexMcpStatus(list: (cursor?: string) => Promise<unknown>, server: string, expected: Tool[]): Promise<Inventory> {
  const cursors = new Set<string>();
  let cursor: string | undefined, found = false, pending = false;
  for (;;) {
    const page = await list(cursor);
    if (!isObj(page) || !Array.isArray(page.data)) return "rejected";
    for (const row of page.data) {
      if (!expected.length || found || !isObj(row) || row.name !== server ||
          row.pluginId !== null || row.httpOrigin !== null || row.httpUrl != null || row.environmentId != null ||
          row.authStatus !== "unsupported" || row.toolsError !== null || !isObj(row.tools)) return "rejected";
      pending = row.runtimeStatus === "starting";
      if (!pending && row.runtimeStatus !== "connected") return "rejected";
      if ((!pending || row.serverInfo !== null) && !bridgeInfo(row.serverInfo)) return "rejected";
      if ((!pending || row.serverCapabilities !== null) &&
          (!isObj(row.serverCapabilities) || !isObj(row.serverCapabilities.tools))) return "rejected";
      if (!Object.entries(row.tools).every(([name, tool]) => isObj(tool) && name === tool.name) ||
          ((!pending || Object.keys(row.tools).length) && !sameTools(Object.values(row.tools), expected, true))) return "rejected";
      found = true;
    }
    if (page.nextCursor === null) {
      if (found !== (expected.length > 0)) return "rejected";
      return pending ? "pending" : "ready";
    }
    if (typeof page.nextCursor !== "string" || !page.nextCursor.trim() || cursors.has(page.nextCursor) || cursors.size >= 100) return "rejected";
    cursor = page.nextCursor;
    cursors.add(cursor);
  }
}
