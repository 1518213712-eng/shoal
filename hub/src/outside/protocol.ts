import { acp } from "./events";
import type { Accounts } from "../accounts/accounts";
import { run } from "../accounts/run";
import { geminiFlavor } from "../engine/acp";
import { validId } from "./desktop";
import { parse, text, type Line, type Row } from "./history";
import type { Session } from "./scan";

export const protocol = new Set(["kimi", "qwen", "minimax", "gemini"]);
interface Entry extends Session { cwd: string }

export class Protocol {
  private lists = new Map<string, { until: number; rows: Promise<Entry[]> }>();
  private stop = new AbortController();
  constructor(private accounts: Pick<Accounts, "launch">) {}
  close() { this.stop.abort(); }

  private async request(who: string, cwd: string, sessionId?: string) {
    const launch = await this.accounts.launch(who);
    try {
      const flavor = who === "gemini" ? geminiFlavor : launch.flavor;
      if (!flavor) throw Error();
      const signal = AbortSignal.any([this.stop.signal, AbortSignal.timeout(sessionId ? 30000 : 20000)]);
      const rows: Entry[] = [], lines: Line[] = [], pages = new Set<string>();
      let id = 0, complete = false, method = "";
      await run({ bin: launch.bin, env: { ...launch.env, ...flavor.env }, cwd, signal }, flavor.args, (raw, send, done) => {
        const call = (name: string, params: Row) => {
          method = name;
          send({ jsonrpc: "2.0", id: ++id, method, params });
        };
        if (raw === null) return call("initialize", { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "shark-pool", version: "1" } });
        const msg = parse(raw);
        if (msg.method) {
          if (msg.id != null) return send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
          if (method !== "session/load" || msg.method !== "session/update" || (msg.params?.sessionId && msg.params.sessionId !== sessionId)) return;
          acp(lines, msg.params?.update);
          return;
        }
        if (msg.id !== id) return;
        if (msg.error || !("result" in msg)) return done();
        if (method === "initialize" && flavor.cachedAuth) return call("authenticate", { methodId: flavor.cachedAuth });
        if (method === "initialize" || method === "authenticate")
          return sessionId ? call("session/load", { sessionId, cwd, mcpServers: [] }) : call("session/list", {});
        if (method === "session/list") {
          const page = msg.result;
          if (!Array.isArray(page?.sessions)) return done();
          for (const s of page.sessions) {
            const at = Date.parse(text(s?.updatedAt));
            if (typeof s?.sessionId !== "string" || !validId(s.sessionId) || !Number.isFinite(at)) continue;
            rows.push({ who, cwd: s.cwd, id: s.sessionId, at, title: text(s.title), file: "" });
            if (rows.length >= 500) break;
          }
          const cursor = page.nextCursor;
          if (cursor && rows.length < 500 && pages.size < 500 && !pages.has(cursor)) {
            pages.add(cursor);
            return call("session/list", { cursor });
          }
        }
        complete = true;
        done();
      });
      if (!complete) throw Error();
      return { rows, lines: lines.filter(x => x.t !== "say" && x.t !== "me" || x.text.trim()) };
    } finally { launch.close(); }
  }

  listedAt(who: string) {
    const entry = this.lists.get(who);
    return entry && entry.until - 60000;
  }

  async list(who: string, cwd: string) {
    let cache = this.lists.get(who);
    if (!cache || cache.until <= Date.now()) {
      const rows = this.request(who, cwd).then(r => r.rows);
      cache = { rows, until: Date.now() + 60000 };
      this.lists.set(who, cache);
      rows.catch(() => this.lists.delete(who));
    }
    return (await cache.rows).filter(r => r.cwd === cwd).sort((a, b) => b.at - a.at);
  }

  async load(who: string, cwd: string, id: string) {
    return (await this.request(who, cwd, id)).lines;
  }
}
