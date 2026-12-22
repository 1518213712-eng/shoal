// 从 Mac 实用工作台读取 API 连接清单（偏好设置 XML plist 里的 apiPool.v1）。
// 清单不含密钥；密钥只在用户点了导入之后才取：优先从工作台自己交过来的收件文件里取（见文件末尾），没有才经 /usr/bin/security 从钥匙串按条读。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Calls } from "../../../product/contract";
import type { ConnectionProtocol } from "./api";

export const BENCH_DOMAIN = "com.calvin.macworkbench";
export const BENCH_SERVICE = "com.calvin.macworkbench.apipool";

export interface BenchItem {
  id: string;
  brand: string;
  name: string;
  baseURL?: string;
  wire?: string;
}

const KNOWN_BRANDS = new Set(["anthropic", "openai", "gemini", "xai", "minimax", "deepseek", "stitch"]);

export function parseBenchPlist(xml: string | undefined): BenchItem[] {
  if (!xml) return [];
  const match = /<key>\s*apiPool\.v1\s*<\/key>\s*<data>([\s\S]*?)<\/data>/.exec(xml);
  if (!match) return [];
  const b64 = match[1]!.replace(/\s+/g, "");
  if (!b64) return [];
  let data: unknown;
  try {
    data = JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
  } catch {
    return [];
  }
  const personal = typeof data === "object" && data !== null && !Array.isArray(data) ? (data as { personal?: unknown }).personal : undefined;
  if (!Array.isArray(personal)) return [];
  const out: BenchItem[] = [];
  for (const row of personal) {
    if (typeof row !== "object" || row === null || Array.isArray(row)) continue;
    const r = row as Record<string, unknown>;
    const id = typeof r.id === "string" ? r.id.trim() : "";
    const name = typeof r.name === "string" ? r.name.trim() : "";
    const brand = typeof r.brand === "string" ? r.brand.trim().toLowerCase() : "";
    if (!id || !name) continue;
    const baseURL = typeof r.baseURL === "string" && r.baseURL.trim() ? r.baseURL.trim() : undefined;
    const wire = typeof r.wire === "string" && r.wire.trim() ? r.wire.trim().toLowerCase() : undefined;
    out.push({ id, brand, name, ...(baseURL ? { baseURL } : {}), ...(wire ? { wire } : {}) });
  }
  return out;
}

/** 仅在 macOS 真实主目录下调用 defaults export，避免测试时误读宿主的真实偏好设置。 */
export function readBenchPlist(env: NodeJS.ProcessEnv): string | undefined {
  if (process.platform !== "darwin") return undefined;
  const home = env.HOME || os.homedir();
  if (home !== os.userInfo().homedir) return undefined;
  try {
    return execFileSync("/usr/bin/defaults", ["export", BENCH_DOMAIN, "-"], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return undefined;
  }
}

export function benchToChannel(item: BenchItem, key: string): { add: Calls["api.add"][0]; protocol?: ConnectionProtocol } {
  if (KNOWN_BRANDS.has(item.brand)) {
    return {
      add: {
        vendor: item.brand,
        key,
        name: item.name,
        ...(item.brand === "minimax" && item.baseURL ? { url: item.baseURL } : {}),
      },
    };
  }
  return {
    add: {
      vendor: "custom",
      key,
      name: item.name,
      ...(item.baseURL ? { url: item.baseURL } : {}),
    },
    protocol: item.wire === "anthropic" ? "anthropic" : "openai",
  };
}

// ---------- 收件文件：工作台自己把密钥交过来 ----------
// 工作台的钥匙串条目只认它自己的签名，别的程序用 security 去读，每条都要用户输一遍钥匙串密码。
// 所以改成由工作台自己读出来，写到 <群游数据目录>/import/bench-keys.json（目录 0700、文件 0600），鲨鱼池在用户点「导入」时从这里取，取完就删。
// 文件里有明文密钥：只认属于当前用户、别人读不了的普通文件；超过一天没人来取就删掉；内容不进日志、返回值、报错。

export interface InboxItem extends BenchItem { key: string }
const inboxFile = (dir: string) => path.join(dir, "import", "bench-keys.json");
const DAY = 86400000;

export function readInbox(dir: string, now: number): InboxItem[] {
  const file = inboxFile(dir);
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > 1048576 || (st.mode & 0o077) !== 0 || (typeof process.getuid === "function" && st.uid !== process.getuid())) return [];
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as { version?: unknown; exportedAt?: unknown; items?: unknown };
    const at = typeof data.exportedAt === "string" ? Date.parse(data.exportedAt) : NaN;
    if (data.version !== 1 || !Number.isFinite(at) || now - at > DAY) { dropInbox(dir); return []; }
    const out: InboxItem[] = [];
    for (const raw of Array.isArray(data.items) ? data.items : []) {
      const it = raw as Record<string, unknown>;
      const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");
      const id = text(it?.id), name = text(it?.name), brand = text(it?.brand), key = text(it?.key);
      if (!id || !name || !brand || !key || /[^!-~]/.test(key) || brand === "opencode") continue;
      out.push({ id, name, brand, key, ...(text(it.baseURL) ? { baseURL: text(it.baseURL) } : {}), ...(text(it.wire) ? { wire: text(it.wire) } : {}) });
    }
    return out;
  } catch {
    return [];
  }
}
export function dropInbox(dir: string) {
  try { fs.unlinkSync(inboxFile(dir)); } catch { /* 本来就没有 */ }
}
/** 取走的从文件里去掉；一条不剩就把文件删了。还没取成的（接口当时连不上）留着下次再试。 */
export function keepInbox(dir: string, left: InboxItem[], exportedAt: number) {
  if (!left.length) return dropInbox(dir);
  const file = inboxFile(dir), tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, exportedAt: new Date(exportedAt).toISOString(), items: left }), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch { try { fs.unlinkSync(tmp); } catch { /* 没写出来 */ } }
}
export function inboxAt(dir: string): number {
  try { const at = Date.parse((JSON.parse(fs.readFileSync(inboxFile(dir), "utf8")) as { exportedAt?: string }).exportedAt ?? ""); return Number.isFinite(at) ? at : Date.now(); } catch { return Date.now(); }
}
