import fs from "node:fs/promises";
import path from "node:path";
import { hire, plainEnv } from "../own";

export type RunCommand = (file: string, args: string[]) => Promise<string | undefined>;
export const runCommand: RunCommand = (file, args) => new Promise((resolve) => {
  const child = hire(file, args, { env: plainEnv(), stdio: ["ignore", "pipe", "ignore"], timeout: 5000 });
  let out = "";
  child.stdout.setEncoding("utf8").on("data", (s) => { out += s; });
  child.once("error", () => resolve(undefined));
  child.once("close", (code) => resolve(code === 0 ? out.trim() : undefined));
});

export const validId = (id: string) => /^[a-z0-9][a-z0-9._-]*$/i.test(id);
const commands = new Map(Object.entries({
  claude: "claude --resume", codex: "codex resume", grok: "grok --resume", opencode: "opencode --session",
  kimi: "kimi --session", qwen: "qwen --resume", workbuddy: "codebuddy --resume", gemini: "agy --conversation", minimax: "mcode --session", zcode: "zcode --resume",
}));
export function terminal(dir: string, who: string, id: string) {
  const cmd = commands.get(who);
  if (cmd && validId(id)) return "cd '" + dir.replaceAll("'", "'\\''") + "' && " + cmd + " " + id;
}
export const link = (who: string, id: string) => who === "claude" ? "claude://resume?session=" + id : "codex://threads/" + id;

const bundle = "com.anthropic.claudefordesktop";
const info = "/usr/bin/lsappinfo";
const dirs = (root: string) => fs.readdir(root, { withFileTypes: true }).catch(() => []);
export async function registered(root: string, id: string) {
  for (const account of await dirs(root)) if (account.isDirectory()) {
    const base = path.join(root, account.name);
    for (const org of await dirs(base)) if (org.isDirectory()) {
      const dir = path.join(base, org.name);
      for (const f of await dirs(dir)) {
        if (!f.isFile() || !/^local_.*\.json$/.test(f.name)) continue;
        if (f.name === "local_" + id + ".json") return true;
        try {
          if (JSON.parse(await fs.readFile(path.join(dir, f.name), "utf8"))?.cliSessionId === id) return true;
        } catch { /* 可能还没写完 */ }
      }
    }
  }
  return false;
}

interface Pending { ready(): boolean; finish(): void; tries: number }
export class Desktop {
  private queue = new Map<string, Pending>();
  private timer?: NodeJS.Timeout;
  private working = false;
  constructor(private root: string, private run: RunCommand, private delay = 3000) {}
  add(id: string, ready: () => boolean, finish: () => void) {
    if (!validId(id) || this.queue.has(id)) return;
    this.queue.set(id, { ready, finish, tries: 0 });
    this.arm();
  }
  remove(id: string) { this.queue.delete(id); }
  stop() { clearTimeout(this.timer); this.timer = undefined; this.queue.clear(); }
  private arm() {
    if (!this.queue.size || this.timer || this.working) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.working = true;
      void this.tick().catch(() => undefined).finally(() => { this.working = false; this.arm(); });
    }, this.delay);
    this.timer.unref();
  }
  private async front() {
    const asn = await this.run(info, ["front"]);
    return asn && /bundleID="([A-Za-z0-9.-]+)"/i.exec(await this.run(info, ["info", "-only", "bundleid", asn]) ?? "")?.[1];
  }
  private async tick() {
    const next = [...this.queue].find(([, task]) => task.ready());
    if (!next) return;
    const [id, task] = next;
    const current = () => this.queue.get(id) === task;
    const done = () => { if (this.queue.get(id) === task) { this.queue.delete(id); task.finish(); } };
    if (await registered(this.root, id)) return done();
    const running = () => this.run(info, ["find", "bundleid=" + bundle]);
    if (!current() || !await running() || !current()) return;
    const front = await this.front();
    const raw = await this.run("/usr/sbin/ioreg", ["-r", "-d", "1", "-k", "HIDIdleTime"]);
    const idle = Number(/"HIDIdleTime" = (\d+)/.exec(raw ?? "")?.[1] ?? 0) / 1e6;
    if (!front || idle < (front === bundle ? 10000 : 3000) || !await running() || !current() || !task.ready()) return;
    task.tries++;
    let ok = false;
    try {
      if (await this.run("/usr/bin/open", [link("claude", id)]) !== undefined) {
        for (let i = 0; i < 20 && current(); i++) {
          await new Promise((r) => setTimeout(r, Math.min(500, this.delay)));
          if (!current()) return;
          if (await registered(this.root, id)) { ok = true; break; }
        }
      }
      if (front !== bundle && current() && await this.front() === bundle && current()) await this.run("/usr/bin/open", ["-b", front]);
    } finally {
      if (ok || task.tries >= 3) done();
    }
  }
}
