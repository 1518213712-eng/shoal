// 装官方客户端：下载 → 核对签名 → 放进「应用程序」。只装写死的官方地址，签名对不上就不装，已经有的不覆盖。
import https from "node:https";
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { t } from "../../../shared/i18n";
import type { Exec } from "./tools";

/** manual：群游替不了用户装（要先同意许可、没有官方直链）。这种不只给一句话，直接把那一家的官方下载页打开。 */
export class SetupError extends Error { constructor(message: string, readonly manual = false) { super(message); } }

export interface AppSource {
  /** 官方地址；有的家按架构分，有的要先查最新版。 */
  resolve: (arch: string, get: (url: string) => Promise<string>) => string | Promise<string>;
  /** 最后从哪些主机下都行（跳转以后也要在里面）；其他的不下。 */
  hosts: readonly string[];
}

export interface AppInstallDeps {
  bundle: RegExp;
  source: AppSource;
  /** 苹果签名的团队编号；查不到就不填，只要求过苹果公证。 */
  teamId?: string;
  arch: string;
  /** 放到哪：第一个能写的。 */
  dirs: string[];
  exec: Exec;
  signal: AbortSignal;
  onProgress: (text: string, percent?: number) => void;
  fetchFn?: typeof fetch;
  /** 测试里调短；平时用下面的默认值。 */
  limits?: Partial<typeof LIMITS>;
}

const MAX_BYTES = 2 * 1024 * 1024 * 1024;
const EXEC_MS = 10 * 60_000;
/** 解析下载地址、查最新版：30 秒；整个下载：10 分钟；60 秒一个新字节都没有就断。 */
const LIMITS = { resolveMs: 30_000, downloadMs: 10 * 60_000, stallMs: 60_000, maxHops: 5 };

export function hostAllowed(url: string, hosts: readonly string[]): boolean {
  try {
    const u = new URL(url);
    return !u.username && !u.password && !u.port && u.protocol === 'https:' && hosts.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

/** codesign -dv 的输出里的团队编号。 */
export function teamOf(output: string): string | undefined {
  return /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(output)?.[1];
}

/** 按文件开头认格式，不信扩展名。dmg 的标记在文件末尾 512 字节。 */
export function kindOf(file: string): 'dmg' | 'zip' | undefined {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    if (head.toString('latin1') === 'PK\u0003\u0004') return 'zip';
    if (size < 512) return undefined;
    const tail = Buffer.alloc(4);
    fs.readSync(fd, tail, 0, 4, size - 512);
    return tail.toString('latin1') === 'koly' ? 'dmg' : undefined;
  } finally {
    fs.closeSync(fd);
  }
}

const mb = (n: number): string => `${Math.round(n / 1024 / 1024)} MB`;

// 宿主可能关闭了 Node 的证书检查，安装包和版本清单始终显式校验证书。
function secureGet(url: string, signal: AbortSignal) {
  return new Promise<Response>((resolve, reject) => {
    https.get(url, { signal, rejectUnauthorized: true }, res => {
      const status = res.statusCode ?? 500;
      const headers = new Headers();
      for (const k of ["location", "content-length"]) if (res.headers[k]) headers.set(k, String(res.headers[k]));
      if (status < 200 || status > 599 || status === 204 || status === 205 || status === 304) {
        res.resume();
        return reject(new Error());
      }
      resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, { status, headers }));
    }).on("error", reject);
  });
}

/** 手动跟随跳转：每一跳都先过主机白名单再请求，不会把请求发到白名单之外的主机。 */
async function fetchChecked(d: AppInstallDeps, url: string, signal: AbortSignal, maxHops: number): Promise<Response> {
  let at = url;
  for (let hop = 0; hop <= maxHops; hop++) {
    if (!hostAllowed(at, d.source.hosts)) throw new SetupError(t("下载地址不在允许的范围内"));
    const res = await (d.fetchFn ? d.fetchFn(at, { redirect: 'manual', signal }) : secureGet(at, signal));
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      await res.body?.cancel().catch(() => undefined);
      if (!next) throw new SetupError(t("下载失败，请检查网络后重试"));
      try {
        at = new URL(next, at).href;
      } catch {
        throw new SetupError(t("下载地址不在允许的范围内"));
      }
      continue;
    }
    if (!hostAllowed(res.url || at, d.source.hosts)) {
      await res.body?.cancel().catch(() => undefined);
      throw new SetupError(t("下载地址不在允许的范围内"));
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new SetupError(t("下载失败，请检查网络后重试"));
    }
    return res;
  }
  throw new SetupError(t("下载地址不在允许的范围内"));
}

async function download(d: AppInstallDeps, dir: string): Promise<string> {
  const limits = { ...LIMITS, ...d.limits };
  const resolveSignal = AbortSignal.any([d.signal, AbortSignal.timeout(limits.resolveMs)]);
  const url = await d.source.resolve(d.arch, async (u) => (await fetchChecked(d, u, resolveSignal, limits.maxHops)).text());
  const stall = new AbortController();
  let watchdog: NodeJS.Timeout | undefined;
  const arm = (): void => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => stall.abort(), limits.stallMs);
  };
  const signal = AbortSignal.any([d.signal, AbortSignal.timeout(limits.downloadMs), stall.signal]);
  arm();
  try {
    const res = await fetchChecked(d, url, signal, limits.maxHops);
    const total = Number(res.headers.get('content-length')) || 0;
    if (!res.body || total > MAX_BYTES) {
      await res.body?.cancel().catch(() => undefined);
      throw new SetupError(t("下载失败，请检查网络后重试"));
    }
    const file = path.join(dir, 'package');
    let got = 0;
    let last = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        arm();
        got += chunk.length;
        if (got > MAX_BYTES) return cb(new SetupError(t("安装包过大")));
        const now = Date.now();
        if (now - last > 300) {
          last = now;
          d.onProgress(t("正在下载 {size}", { size: total ? [mb(got), mb(total)].join(" / ") : mb(got) }));
        }
        cb(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), meter, fs.createWriteStream(file), { signal });
    return file;
  } finally {
    clearTimeout(watchdog);
  }
}

function appIn(dir: string): string | undefined {
  const hits = fs.readdirSync(dir).filter((n) => n.endsWith('.app') && !n.startsWith('.') && fs.lstatSync(path.join(dir, n)).isDirectory());
  return hits.length === 1 ? path.join(dir, hits[0]!) : undefined;
}

async function verify(d: AppInstallDeps, app: string): Promise<void> {
  const signed = await d.exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { timeout: EXEC_MS });
  if (!signed.ok) throw new SetupError(t("应用签名验证未通过"));
  if (d.teamId) {
    const info = await d.exec('/usr/bin/codesign', ['-dv', app], { timeout: 60_000 });
    if (!info.ok || teamOf(`${info.stdout}\n${info.stderr}`) !== d.teamId) throw new SetupError(t("应用签名与官方不符"));
  }
  const ok = await d.exec('/usr/sbin/spctl', ['--assess', '--type', 'execute', app], { timeout: EXEC_MS });
  if (!ok.ok) throw new SetupError(t("应用未通过苹果安全检查"));
}

/** 装好以后应用在哪。失败抛出写给用户看的话。 */
export async function installApp(d: AppInstallDeps): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shark-app-'));
  const mount = path.join(dir, 'mount');
  let mounted = false;
  try {
    let file: string;
    try {
      file = await download(d, dir);
    } catch (err) {
      const said = err instanceof SetupError;
      throw said ? err : new SetupError(t("下载失败，请检查网络后重试"));
    }
    d.onProgress(t("正在核对签名"));
    fs.mkdirSync(mount);
    const kind = kindOf(file);
    if (!kind) throw new SetupError(t("无法识别安装包"));
    const opened =
      kind === 'dmg'
        ? // 有的安装包要先同意许可；不替用户同意，挂不上就让他自己装
        await d.exec('/usr/bin/hdiutil', ['attach', file, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount], { timeout: EXEC_MS })
        : await d.exec('/usr/bin/ditto', ['-x', '-k', file, mount], { timeout: EXEC_MS });
    mounted = kind === 'dmg' && opened.ok;
    const app = opened.ok ? appIn(mount) : undefined;
    if (!app || !d.bundle.test(path.basename(app))) throw new SetupError(t("安装包无法打开或需要同意许可，请前往官网手动安装"), true);
    await verify(d, app);
    d.signal.throwIfAborted();
    d.onProgress(t("正在安装"));
    const name = path.basename(app);
    for (const dest of d.dirs) {
      if (fs.existsSync(path.join(dest, name))) return path.join(dest, name);
    }
    for (const dest of d.dirs) {
      const target = path.join(dest, name);
      try {
        fs.mkdirSync(dest, { recursive: true });
        // 独占创建，不能让 ditto 合并进刚被其他程序装好的应用。
        fs.mkdirSync(target);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new SetupError(t("已安装"));
        continue;
      }
      let copied = false;
      try {
        copied = (await d.exec("/usr/bin/ditto", [app, target], { timeout: EXEC_MS })).ok;
        if (copied) return target;
      } finally {
        if (!copied) fs.rmSync(target, { recursive: true, force: true });
      }
      d.signal.throwIfAborted();
    }
    throw new SetupError(t("无法写入应用程序文件夹"));
  } finally {
    if (mounted) await d.exec("/usr/bin/hdiutil", ["detach", mount, "-force"], { timeout: 60000, cleanup: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
