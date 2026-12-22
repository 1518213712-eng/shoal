import https from "node:https";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { arch, tmpdir } from "node:os";
import { join } from "node:path";
import { hire, plainEnv } from "../own";

const MAX = 64 * 1024 * 1024;
const HOSTS = ["github.com", "githubusercontent.com"] as const;
// 2026-12-21 从官方 latest cloudflared-darwin-arm64.tgz 运行
// `codesign --verify --strict` 和 `codesign -dv --verbose=4` 核实所得。
export const CLOUDFLARE_TEAM_ID = "68WVV388M8";
export const cloudflaredUrl = () => `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-${arch() === "arm64" ? "arm64" : "amd64"}.tgz`;
export function allowedDownloadUrl(value: string): boolean {
  try {
    const u = new URL(value);
    const authority = value.slice(value.indexOf("//") + 2).split(/[/?#]/, 1)[0] ?? "";
    return u.protocol === "https:" && !u.username && !u.password && !u.port && !authority.includes(":") && HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch { return false; }
}
export function hasCloudflareSignature(output: string): boolean {
  return output.includes(`TeamIdentifier=${CLOUDFLARE_TEAM_ID}`) && /Authority=Developer ID Application: Cloudflare Inc/.test(output);
}
function get(url: string, signal: AbortSignal): Promise<Response> {
  return new Promise((resolve, reject) => {
    if (!allowedDownloadUrl(url)) return reject(new Error("download-host"));
    const req = https.get(url, { signal, rejectUnauthorized: true }, (res) => {
      const code = res.statusCode ?? 500;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        resolve(new Response(null, { status: code, headers: { location: res.headers.location } }));
        return;
      }
      if (code < 200 || code >= 300) { res.resume(); return reject(new Error("download")); }
      resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, { status: code, headers: { "content-length": String(res.headers["content-length"] ?? "") } }));
    });
    req.once("error", reject);
  });
}
async function checkedResponse(d: InstallDeps, source: string): Promise<Response> {
  let at = source;
  for (let hop = 0; hop < 6; hop++) {
    if (!allowedDownloadUrl(at)) throw new Error("下载地址不在允许的范围内");
    const res = d.fetchFn ? await d.fetchFn(at, { redirect: "manual", signal: d.signal }) : await get(at, d.signal);
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      await res.body?.cancel().catch(() => undefined);
      if (!next) throw new Error("下载失败，请检查网络后重试");
      at = new URL(next, at).href;
      continue;
    }
    if (!res.ok) { await res.body?.cancel().catch(() => undefined); throw new Error("下载失败，请检查网络后重试"); }
    if (res.url && !allowedDownloadUrl(res.url)) { await res.body?.cancel().catch(() => undefined); throw new Error("下载地址不在允许的范围内"); }
    return res;
  }
  throw new Error("下载地址不在允许的范围内");
}
async function command(file: string, args: string[], signal: AbortSignal): Promise<{ ok: boolean; output: string }> {
  return await new Promise((resolve) => {
    const child = hire(file, args, { env: plainEnv(), stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d) => { output += d; }); child.stderr.on("data", (d) => { output += d; });
    const abort = () => child.kill("SIGTERM");
    if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true });
    child.once("error", () => resolve({ ok: false, output }));
    child.once("close", (code) => resolve({ ok: code === 0, output }));
  });
}
export interface InstallDeps { dir: string; signal: AbortSignal; onProgress?: (text: string, percent?: number) => void; url?: string; fetchFn?: typeof fetch; codesign?: (path: string, signal: AbortSignal) => Promise<string>; }
export async function installCloudflared(d: InstallDeps): Promise<string> {
  const temp = mkdtempSync(join(tmpdir(), "shark-cloudflared-"));
  const archive = join(temp, "cloudflared.tgz");
  const partial = join(d.dir, `.cloudflared-${process.pid}-${Date.now()}`);
  try {
    const source = d.url ?? cloudflaredUrl();
    if (!allowedDownloadUrl(source)) throw new Error("下载地址不在允许的范围内");
    d.onProgress?.("正在下载 cloudflared", 0);
    const res = await checkedResponse(d, source);
    if (!res.body) throw new Error("下载失败，请检查网络后重试");
    const size = Number(res.headers.get("content-length") ?? 0);
    if (size > MAX) throw new Error("安装包过大");
    let got = 0;
    const body = res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, ctl) { got += chunk.length; if (got > MAX) throw new Error("安装包过大"); d.onProgress?.("正在下载 cloudflared", size ? got / size : undefined); ctl.enqueue(chunk); } }));
    await pipeline(Readable.fromWeb(body as never), createWriteStream(archive), { signal: d.signal });
    d.signal.throwIfAborted();
    // 先检查清单，再解包，避免带路径穿越或软链接的归档写入目标目录。
    const listing = await command("/usr/bin/tar", ["-tvzf", archive], d.signal);
    if (!listing.ok) throw new Error("安装包无法读取");
    const rows = listing.output.split("\n").filter(Boolean);
    const hit = rows.filter((row) => /\scloudflared$/.test(row));
    if (hit.length !== 1 || rows.some((row) => !/\s(?:cloudflared|\.?\/?cloudflared)$/.test(row) && !/\s(?:README|LICENSE)(?:\.[^\s]+)?$/.test(row))) throw new Error("安装包内容不安全");
    if (hit.some((row) => !row.startsWith("-"))) throw new Error("安装包包含软链接");
    const out = join(temp, "out"); mkdirSync(out);
    const unpack = await command("/usr/bin/tar", ["-xzf", archive, "-C", out, "--no-same-owner", "--no-same-permissions"], d.signal);
    if (!unpack.ok) throw new Error("安装包无法解包");
    const file = join(out, "cloudflared");
    if (!existsSync(file) || !lstatSync(file).isFile()) throw new Error("安装包缺少 cloudflared");
    d.onProgress?.("正在核对签名");
    const meta = d.codesign ? await d.codesign(file, d.signal) : (await command("/usr/bin/codesign", ["--verify", "--strict", file], d.signal)).output;
    if (d.codesign) { if (!hasCloudflareSignature(meta)) throw new Error("cloudflared 签名与官方不符"); }
    else {
      const verify = await command("/usr/bin/codesign", ["--verify", "--strict", file], d.signal);
      const info = await command("/usr/bin/codesign", ["-dv", "--verbose=4", file], d.signal);
      if (!verify.ok || !hasCloudflareSignature(info.output)) throw new Error("cloudflared 签名与官方不符");
    }
    mkdirSync(d.dir, { recursive: true }); chmodSync(file, 0o755); renameSync(file, partial); chmodSync(partial, 0o755); renameSync(partial, join(d.dir, "cloudflared"));
    d.onProgress?.("已准备好 cloudflared", 1);
    return join(d.dir, "cloudflared");
  } finally { rmSync(temp, { recursive: true, force: true }); rmSync(partial, { force: true }); }
}
