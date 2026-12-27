// 群游里说完一轮，替用户把 Claude 桌面端重新加载一次，那边才看得到这一轮（用户 2026-12-19 要的：命令行、群游、桌面端三处自动对齐）。
// 桌面端只在窗口加载时读会话记录，别处往同一段里写的它不会自己读，也没有哪条 claude:// 链接能让它重读（百工镇 2026-12-16 看过它的程序、实测过）。
// 能用的只有它菜单里快捷键是 ⌘R 的那一项：经系统的辅助功能去点，窗口在后台也行，不抢焦点、不模拟按键。
// 按快捷键找，不按名字：它的界面有好几种语言。只点这一项，弹出来的提示不替用户点，点过就不重来。
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { plainEnv } from "../own";

export const CLAUDE_BUNDLE = "com.anthropic.claudefordesktop";

/** argv：check（有没有权限）、press <pid>。输出一行 JSON。 */
const SCRIPT = `
ObjC.import('Foundation');
ObjC.bindFunction('AXIsProcessTrustedWithOptions', ['bool', ['id']]);
ObjC.bindFunction('AXUIElementCreateApplication', ['id', ['int']]);
ObjC.bindFunction('AXUIElementCopyAttributeValue', ['int', ['id', 'id', 'id*']]);
ObjC.bindFunction('AXUIElementPerformAction', ['int', ['id', 'id']]);
function run(argv) {
  const trusted = !!$.AXIsProcessTrustedWithOptions($({ AXTrustedCheckOptionPrompt: false }));
  if (!trusted || argv[0] !== 'press') return JSON.stringify({ trusted: trusted });
  const get = (el, key) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(key), r) === 0 ? r[0] : undefined; };
  const text = (el, key) => { const v = get(el, key); return v === undefined ? undefined : ObjC.deepUnwrap(v); };
  const kids = (el) => { const v = get(el, 'AXChildren'); const out = []; if (v) for (let i = 0; i < v.count; i++) out.push(v.objectAtIndex(i)); return out; };
  const bar = get($.AXUIElementCreateApplication(parseInt(argv[1], 10)), 'AXMenuBar');
  if (bar) for (const top of kids(bar)) for (const menu of kids(top)) for (const item of kids(menu)) {
    if (text(item, 'AXMenuItemCmdChar') !== 'R' || Number(text(item, 'AXMenuItemCmdModifiers')) !== 0) continue;
    return JSON.stringify({ trusted: true, pressed: $.AXUIElementPerformAction(item, $('AXPress')) === 0 });
  }
  return JSON.stringify({ trusted: true, pressed: false });
}`;

/** 跑一条命令，拿到输出。不经 own：辅助功能的权限是给「群游」的，断开了 osascript 就没有权限。 */
export type Exec = (file: string, args: string[], ms: number) => Promise<string | undefined>;
export const exec: Exec = (file, args, ms) => new Promise((done) => {
  execFile(file, args, { env: plainEnv(), timeout: ms, maxBuffer: 1 << 20 }, (err, out) => done(err ? undefined : String(out)));
});

export interface RefreshOpts {
  /** 用户主目录：桌面端的日志在它下面。 */
  home: string;
  exec?: Exec;
  log?(s: string): void;
  /** 用户停手多久才点（毫秒）；正看着 Claude 时等更久。测试里调短。 */
  idle?: number; idleInClaude?: number; tick?: number; verify?: number;
}

export class Refresh {
  /** 最近一次看到的辅助功能权限；还没看过是 undefined。 */
  trusted?: boolean;
  private due = false;
  private working = false;
  private generation = 0;
  private checking?: Promise<boolean | undefined>;
  private timer?: NodeJS.Timeout;
  private readonly x: Exec;
  constructor(private readonly o: RefreshOpts) { this.x = o.exec ?? exec; }

  /** 有新内容写进去了：等用户停手就刷一次。攒着的几次并成一次。 */
  want() { this.due = true; this.arm(); }
  stop() { this.generation++; this.due = false; clearTimeout(this.timer); this.timer = undefined; }
  /** 设置页要看有没有权限：用户刚在系统设置里打开，下一次就看得到。 */
  check() {
    return this.checking ??= this.script("check").then(() => this.trusted).finally(() => { this.checking = undefined; });
  }

  private async script(...args: string[]): Promise<{ trusted?: boolean; pressed?: boolean }> {
    const out = await this.x("/usr/bin/osascript", ["-l", "JavaScript", "-e", SCRIPT, ...args], 10_000);
    try { const r = JSON.parse(out ?? "") as { trusted?: boolean; pressed?: boolean }; this.trusted = r.trusted === true; return r; } catch { return {}; }
  }
  private arm() {
    if (this.timer || this.working || !this.due) return;
    this.timer = setTimeout(() => {
      this.timer = undefined; this.working = true;
      void this.run().catch((e) => { this.due = false; this.o.log?.(`desktop refresh: ${(e as Error).message}`); })
        .finally(() => { this.working = false; this.arm(); });
    }, this.o.tick ?? 1500);
    this.timer.unref();
  }
  private async pid() {
    const asn = /ASN:0x[0-9a-f]+-0x[0-9a-f]+/i.exec(await this.x("/usr/bin/lsappinfo", ["find", `bundleid=${CLAUDE_BUNDLE}`], 5000) ?? "")?.[0];
    if (!asn) return undefined;
    const pid = /pid"?\s*=\s*(\d+)/.exec(await this.x("/usr/bin/lsappinfo", ["info", "-only", "pid", asn], 5000) ?? "")?.[1];
    return pid ? Number(pid) : undefined;
  }
  private async front() {
    const asn = await this.x("/usr/bin/lsappinfo", ["front"], 5000);
    return asn ? /bundleID"?\s*=\s*"([A-Za-z0-9.-]+)"/i.exec(await this.x("/usr/bin/lsappinfo", ["info", "-only", "bundleid", asn.trim()], 5000) ?? "")?.[1] : undefined;
  }
  private async idleMs() {
    const raw = await this.x("/usr/sbin/ioreg", ["-r", "-d", "1", "-k", "HIDIdleTime"], 5000);
    return Number(/"HIDIdleTime" = (\d+)/.exec(raw ?? "")?.[1] ?? 0) / 1e6;
  }
  private async run() {
    const generation = this.generation;
    const pid = await this.pid();
    if (generation !== this.generation) return;
    // 没开着：下次打开时它自己会读，不用刷
    if (!pid) return void (this.due = false);
    const front = await this.front();
    if ((await this.idleMs()) < (front === CLAUDE_BUNDLE ? this.o.idleInClaude ?? 10_000 : this.o.idle ?? 3000) || !this.due || generation !== this.generation) return;
    // 先落下再点：点过就算一次，不管成没成都不重来，免得叠出好几个提示框
    this.due = false;
    const from = await this.size();
    if (generation !== this.generation) return;
    const { trusted, pressed } = await this.script("press", String(pid));
    if (!trusted) return this.o.log?.("desktop refresh: no accessibility permission");
    if (!pressed) return this.o.log?.("desktop refresh: reload item not found");
    this.o.log?.(await this.reloaded(from) ? "desktop refresh: reloaded" : "desktop refresh: pressed, no reload seen");
    if (front && front !== CLAUDE_BUNDLE && generation === this.generation && await this.front() === CLAUDE_BUNDLE && generation === this.generation) await this.x("/usr/bin/open", ["-b", front], 5000);
  }
  private file() { return path.join(this.o.home, "Library", "Logs", "Claude", "main.log"); }
  private async size() { return (await fs.stat(this.file()).catch(() => undefined))?.size ?? 0; }
  /** 它重新加载时会在自己的日志里记一句。只看点完以后新写的那一截，也只找这一句。 */
  private async reloaded(from: number) {
    const until = Date.now() + (this.o.verify ?? 5000);
    do {
      await new Promise((r) => setTimeout(r, Math.min(500, this.o.verify ?? 500)));
      const fh = await fs.open(this.file(), "r").catch(() => undefined);
      if (!fh) return false;
      try {
        const size = (await fh.stat()).size, start = size < from ? 0 : from, buf = Buffer.alloc(Math.min(size - start, 1_000_000));
        await fh.read(buf, 0, buf.length, start);
        if (/Reloading current URL|in place of the current URL/.test(buf.toString("utf8"))) return true;
      } finally { await fh.close(); }
    } while (Date.now() < until);
    return false;
  }
}
