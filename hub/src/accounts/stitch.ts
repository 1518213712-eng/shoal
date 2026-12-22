import fs from "node:fs";
import { join } from "node:path";
import type { Job, Member, Project } from "../../../product/contract";
import { t } from "../../../shared/i18n";
import type { Channel } from "./api";

export const isStitch = (m?: Member) => m?.kind === "api" && m.tool && m.base === "stitch";
export const stitchReady = (m: Member, left: number | null) => m.state === "ready" && (m.spent ?? 0) <= Date.now() && (left ?? 100) >= 5;
const protocolVersion = "2025-06-18";
const limit = 20 * 1024 * 1024;
type Row = Record<string, unknown>;
const object = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
class Failure extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}
const invalid = () => new Failure(t("无法识别 Stitch 的响应格式"));

// 事件流里可能先有进度通知，收到本次请求的结果就关掉，不等服务器断开。
async function reply(res: Response, id?: number): Promise<Row> {
  const reader = res.body?.getReader();
  if (!reader && id === undefined) return {};
  if (!reader) throw invalid();
  const decoder = new TextDecoder();
  let rest = "", size = 0, stream = res.headers.get("content-type")?.includes("text/event-stream");
  try {
    for (;;) {
      const { value, done } = await reader.read();
      size += value?.length ?? 0;
      if (size > limit) throw invalid();
      rest += decoder.decode(value, { stream: !done });
      stream ||= /^\s*(data:|:|event:)/.test(rest);
      if (stream) {
        const lines = rest.split(/\r?\n/);
        rest = done ? "" : lines.pop()!;
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          const frame: unknown = JSON.parse(data);
          if (object(frame) && (frame.id === id || frame.error)) return frame;
        }
      } else if (done) {
        if (id === undefined && !rest.trim()) return {};
        const frame: unknown = JSON.parse(rest);
        if (object(frame) && (frame.id === id || frame.error)) return frame;
      }
      if (done) throw invalid();
    }
  } catch (e) {
    if (e instanceof SyntaxError) throw invalid();
    throw e;
  } finally { void reader.cancel().catch(() => {}); }
}

class Client {
  private session?: string;
  private next = 1;
  constructor(private c: Channel, private signal: AbortSignal) {}

  private async post(method: string, params: Row, generate = false): Promise<Row> {
    const url = URL.parse(this.c.baseUrl);
    if (!url || url.protocol !== "https:" || url.host !== "stitch.googleapis.com" || url.username || url.password || url.search || url.hash)
      throw new Failure(t("Stitch 接口地址必须使用 https://stitch.googleapis.com"));
    const headers: Record<string, string> = {
      "Content-Type": "application/json", Accept: "application/json, text/event-stream", "X-Goog-Api-Key": this.c.apiKey,
    };
    if (this.session) headers["Mcp-Session-Id"] = this.session;
    if (method !== "initialize") headers["MCP-Protocol-Version"] = protocolVersion;
    const id = method === "notifications/initialized" ? undefined : this.next++;
    const signal = AbortSignal.any([this.signal, AbortSignal.timeout(generate ? 360000 : 60000)]);
    const body = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    const res = await fetch(url.href, { method: "POST", headers, body, signal, redirect: "error" });
    if (!res.ok || res.redirected) {
      await res.body?.cancel();
      throw new Failure(t("Stitch 请求失败（HTTP {status}）", { status: res.status }), res.status);
    }
    if (method === "initialize") this.session = res.headers.get("Mcp-Session-Id") ?? undefined;
    const frame = await reply(res, id);
    // 错误正文可能回显密钥或提示词，不能交给总控或记进日志。
    if (frame.error) throw new Failure(t("Stitch 返回了 JSON-RPC 错误"));
    if (id === undefined) return {};
    if (!object(frame.result)) throw invalid();
    if (frame.result.isError) throw new Failure(t("Stitch 工具执行失败"));
    return frame.result;
  }
  async initialize() {
    await this.post("initialize", { protocolVersion, capabilities: {}, clientInfo: { name: "shoal", version: "0.1.0" } });
  }
  async connect() {
    await this.initialize();
    await this.post("notifications/initialized", {});
  }
  async call(name: "create_project" | "generate_screen_from_text", args: Row) {
    return parse(await this.post("tools/call", { name, arguments: args }, name === "generate_screen_from_text"));
  }
}

export async function checkStitch(c: Channel, signal: AbortSignal) {
  try { await new Client(c, signal).initialize(); return "ok"; }
  catch (e) { return e instanceof Failure && (e.status === 401 || e.status === 403) ? "auth" : "net"; }
}

function parse(result: Row) {
  let projectId: string | undefined;
  const screens = new Map<string, { png?: string; html?: string }>(), notes = new Set<string>();
  const link = (v: unknown) => object(v) && typeof v.downloadUrl === "string" ? v.downloadUrl : undefined;
  function visit(v: unknown, output = false) {
    if (typeof v === "string" && /^\s*[\[{]/.test(v)) {
      let nested: unknown;
      try { nested = JSON.parse(v); } catch { return; }
      visit(nested, output);
    } else if (Array.isArray(v)) {
      for (const item of v) visit(item, output);
    } else if (object(v)) {
      if (typeof v.name === "string") projectId ??= /^projects\/(\d+)$/.exec(v.name)?.[1];
      const png = link(v.screenshot), html = link(v.htmlCode ?? v.html_code);
      if (png || html) screens.set(JSON.stringify([png, html]), { png, html });
      if (output && typeof v.text === "string" && v.text.trim()) notes.add(v.text.trim());
      for (const [k, child] of Object.entries(v)) visit(child, output || k === "outputComponents" || k === "output_components");
    }
  }
  visit(result.structuredContent);
  visit(result.content);
  return { projectId, screens: [...screens.values()], text: [...notes].join("\n") };
}

async function download(raw: string, key: string, parent: AbortSignal) {
  const url = URL.parse(raw);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port ||
      !/\.(googleusercontent\.com|usercontent\.google\.com|googleapis\.com|google\.com)$/.test(url.hostname) ||
      raw.includes(key) || decodeURIComponent(url.href).includes(key))
    throw new Failure(t("已拒绝不安全的 Stitch 下载地址"));
  const signal = AbortSignal.any([parent, AbortSignal.timeout(60000)]);
  const res = await fetch(url.href, { redirect: "error", signal });
  const reader = res.body?.getReader();
  if (!reader || !res.ok || res.redirected) {
    await reader?.cancel();
    throw new Failure(t("Stitch 文件下载失败（HTTP {status}）", { status: res.status }));
  }
  const chunks: Uint8Array[] = [];
  try {
    let size = 0;
    if (Number(res.headers.get("content-length")) > limit) throw new Failure(t("Stitch 单个文件不能超过 20 MB"));
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw new Failure(t("Stitch 单个文件不能超过 20 MB"));
      chunks.push(value);
    }
    if (!size) throw new Failure(t("Stitch 返回了空文件"));
    return Buffer.concat(chunks);
  } finally { void reader.cancel().catch(() => {}); }
}

function folder(root: string, title: string) {
  // 项目里预先放的软链接不能把下载引到项目外。
  for (const part of ["design", "design/stitch"]) {
    const path = join(root, part);
    if (!fs.existsSync(path)) fs.mkdirSync(path);
    if (!fs.lstatSync(path).isDirectory()) throw new Failure(t("请检查项目中的 design/stitch 目录，不能使用软链接"));
  }
  const d = new Date(), two = (n: number) => String(n).padStart(2, "0");
  const name = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, "").trim().replace(/[. ]+$/, "") || "screen";
  const base = "design/stitch/" + d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + "-" + two(d.getHours()) + two(d.getMinutes()) + "-" + name;
  for (let n = 1; ; n++) {
    const path = n === 1 ? base : base + "-" + n;
    try { fs.mkdirSync(join(root, path)); return path; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  }
}

const device = (s: string) => /手机|移动端|mobile|iphone|android/i.test(s) ? "MOBILE" : /平板|ipad|tablet/i.test(s) ? "TABLET" : "DESKTOP";

export class Stitch {
  private creating = new Map<string, Promise<string>>();
  private ids(file: string): Record<string, string> {
    if (!fs.existsSync(file)) return {};
    const ids = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!object(ids) || Object.values(ids).some(x => typeof x !== "string" || !/^\d+$/.test(x))) throw invalid();
    return ids as Record<string, string>;
  }
  private async project(file: string, p: Project, client: Client) {
    const known = this.ids(file)[p.id];
    if (known) return known;
    const { projectId } = await client.call("create_project", { title: p.name });
    if (!projectId) throw new Failure(t("Stitch 没有返回可识别的项目编号"));
    // 别的项目可能刚建好，落盘前重读。
    const tmp = file + "." + process.pid + ".tmp";
    const data = JSON.stringify({ ...this.ids(file), [p.id]: projectId });
    try {
      fs.writeFileSync(tmp, data, { mode: 0o600, flag: "wx" });
      fs.renameSync(tmp, file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") fs.rmSync(tmp, { force: true });
      throw e;
    }
    return projectId;
  }

  async draw(dir: string, c: Channel, p: Project, job: Job, signal: AbortSignal) {
    const client = new Client(c, signal);
    let reason = t("无法连接 Stitch");
    try {
      await client.connect();
      reason = t("无法创建或保存 Stitch 项目");
      let pending = this.creating.get(p.id);
      if (!pending) {
        pending = this.project(join(dir, "stitch.json"), p, client).finally(() => this.creating.delete(p.id));
        this.creating.set(p.id, pending);
      }
      const projectId = await pending;
      signal.throwIfAborted();
      reason = t("Stitch 生成超时或连接断开");
      const { screens, text } = await client.call("generate_screen_from_text", { projectId, prompt: job.task, deviceType: device(job.task) });
      if (!screens.length) throw new Failure(t("Stitch 没有返回可识别的截图或网页下载地址"));
      reason = t("无法下载或保存 Stitch 文件");
      const path = folder(p.path, job.title), dest = join(fs.realpathSync(p.path), path);
      for (const [i, screen] of screens.entries()) {
        for (const ext of ["png", "html"] as const) {
          const url = screen[ext];
          if (!url) continue;
          const file = path + "/screen-" + (i + 1) + "." + ext;
          const bytes = await download(url, c.apiKey, signal);
          signal.throwIfAborted();
          // 下载期间目录可能被替换，写入前再核对一次。
          if (fs.realpathSync(join(p.path, path)) !== dest) throw new Failure(t("请检查项目中的 design/stitch 目录，不能使用软链接"));
          fs.writeFileSync(join(p.path, file), bytes, { flag: "wx" });
          job.files.push(file);
        }
      }
      const note = Array.from(text.replaceAll(c.apiKey, "[redacted]").slice(0, 1200)).slice(0, 600).join("");
      return [t("Stitch 项目 {id}", { id: projectId }), ...job.files, note].filter(Boolean).join("\n");
    } catch (e) {
      throw new Error(t("{reason}。未自动重试，请到 Stitch 网页查看进度", { reason: e instanceof Failure ? e.message : reason }));
    }
  }
}
