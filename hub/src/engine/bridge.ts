// 各家都能接「标准输入输出的 MCP 服务」，所以我们的工具（派活、问人、记一条、看全文）和 Claude 的批准都从这里走：
// 给每一轮起一个很小的转发进程，它什么都不懂，只把 MCP 消息原样 POST 给后台；后台认这一轮的口令。
//
// 派活不在工具调用里干等：派出去就返回，结果齐了由后台自动接着说下一轮。
// 各家的工具调用都有自己的超时，干等几十分钟迟早断；而且干等的时候缓存一样会过期，省不下什么。
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plug, Tool } from "./types";

export type Handler = { tools: Tool[]; call(name: string, args: Record<string, unknown>): Promise<string> };

const SCRIPT = fileURLToPath(new URL("./mcp.cjs", import.meta.url));

export class Bridge {
  /** 装到各家配置里的名字。每台机器随机一段：项目自带的 MCP 配置猜不到，顶替不了批准。 */
  readonly server: string;
  private readonly live = new Map<string, Handler>();
  constructor(dir: string, private readonly url: () => string) {
    const run = path.join(dir, "run");
    fs.mkdirSync(run, { recursive: true, mode: 0o700 });
    const idFile = path.join(run, "id");
    let id = "";
    try { id = fs.readFileSync(idFile, "utf8").trim(); } catch { /* 第一次 */ }
    if (!/^[0-9a-f]{8}$/.test(id)) { id = randomBytes(4).toString("hex"); fs.writeFileSync(idFile, id, { mode: 0o600 }); }
    this.server = `pool_${id}`;
  }
  plug(h: Handler): Plug {
    const key = randomBytes(24).toString("hex");
    this.live.set(key, h);
    return {
      server: this.server, command: process.execPath, args: [SCRIPT],
      env: { ELECTRON_RUN_AS_NODE: "1", SP_URL: `${this.url()}/run/mcp`, SP_KEY: key },
      close: () => void this.live.delete(key),
    };
  }
  /** HTTP 那头收到的一条。口令不对返回 undefined。 */
  async serve(key: string | undefined, msg: unknown): Promise<object | undefined> {
    const h = key ? this.live.get(key) : undefined, m = msg as { method?: string; params?: { name?: unknown; arguments?: unknown } };
    if (!h) return undefined;
    if (m?.method === "tools/list") return { result: { tools: h.tools } };
    const name = m?.params?.name, args = m?.params?.arguments;
    if (m?.method !== "tools/call" || typeof name !== "string" || !h.tools.some((x) => x.name === name)) return { error: { code: -32602, message: "no such tool" } };
    try {
      const text = await h.call(name, typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {});
      return { result: { content: [{ type: "text", text }] } };
    } catch (e) {
      return { result: { isError: true, content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }] } };
    }
  }
  /** 权限请求里写的工具名是不是我们自己的。只认整个名字，不认「里面提到了」：命令里带上这几个字不算。 */
  own(name: string | undefined): boolean {
    return !!name && new RegExp(`^(mcp[_.:/-]+)?${this.server}([_.:/-]+\\w+)?$`).test(name);
  }
}
