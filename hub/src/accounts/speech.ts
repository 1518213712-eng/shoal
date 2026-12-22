// 用已添加的 OpenAI 官方密钥生成配音。密钥只在后台这一步用，总控看不到；要不要花这笔钱由 pool.ts 先问过人。
import fs from "node:fs";
import path from "node:path";
import { t } from "../../../shared/i18n";
import type { Channel } from "./api";

export const VOICES = ["alloy", "ash", "ballad", "cedar", "coral", "echo", "fable", "marin", "nova", "onyx", "sage", "shimmer", "verse"];
const MODEL = "gpt-4o-mini-tts", HOST = "api.openai.com", MOST = 40, EACH = 4000, ALL = 20000, LIMIT = 50 * 1024 * 1024, AT_ONCE = 3;
export interface Clip { file: string; text: string; voice: string; style?: string }
export interface Spoken { made: string[]; failed: { file: string; why: string }[] }

/** 只认官方地址：中转站的语音接口各不相同，密钥也不该发到别处。 */
export const canSpeak = (c: Channel) => { const u = URL.parse(c.baseUrl); return c.protocol !== "anthropic" && !!c.apiKey && u?.protocol === "https:" && u.host === HOST && !u.username && !u.password; };

const odd = (why: string): never => { throw new Error(why); };
/** 总控给的清单先验一遍。给模型看的话用英文。 */
export function clipsOf(root: string, raw: unknown): Clip[] {
  const list = Array.isArray(raw) ? raw as Record<string, unknown>[] : [], had = new Set<string>();
  if (!list.length || list.length > MOST) odd(`clips must have 1 to ${MOST} items`);
  const out = list.map((x) => {
    const file = path.normalize(String(x?.file ?? "").trim()), text = String(x?.text ?? "").trim(), voice = String(x?.voice ?? ""), style = String(x?.style ?? "").trim();
    if (path.isAbsolute(file) || !/\.(wav|mp3)$/i.test(file) || file.split(path.sep).some((s) => s.startsWith(".")) || /[\0-\x1f]/.test(file)) odd(`file must be a .wav or .mp3 path relative to the project folder: ${file}`);
    if (had.has(file.toLowerCase())) odd(`the same file is listed twice: ${file}`);
    had.add(file.toLowerCase());
    if (!text || text.length > EACH) odd(`text must have 1 to ${EACH} characters: ${file}`);
    if (!VOICES.includes(voice)) odd(`voice must be one of ${VOICES.join(", ")}`);
    if (style.length > 1500) odd(`style is longer than 1500 characters: ${file}`);
    if (fs.existsSync(path.join(root, file))) odd(`the file already exists, use a new name: ${file}`);
    return { file, text, voice, ...(style ? { style } : {}) };
  });
  if (out.reduce((n, x) => n + x.text.length, 0) > ALL) odd(`all texts together must stay under ${ALL} characters`);
  return out;
}

/** 写之前看真实位置：中间有软链接指到项目外面的不写。 */
function place(root: string, file: string): string {
  const real = fs.realpathSync(root), dir = path.join(real, path.dirname(file));
  let up = dir; while (!fs.existsSync(up)) up = path.dirname(up);
  if (fs.realpathSync(up) !== up) odd(t("保存位置经过软链接，未写入"));
  fs.mkdirSync(dir, { recursive: true });
  if (fs.realpathSync(dir) !== dir) odd(t("保存位置经过软链接，未写入"));
  return path.join(dir, path.basename(file));
}

/** 它边生成边发，wav 文件头里的长度是占位的，播放器会读不出时长。收完了补上真的。 */
export function trueSize(b: Buffer): Buffer {
  if (b.length < 44 || b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WAVE") return b;
  b.writeUInt32LE(b.length - 8, 4);
  for (let at = 12; at + 8 <= b.length;) {
    const n = b.readUInt32LE(at + 4);
    if (b.toString("latin1", at, at + 4) === "data") { b.writeUInt32LE(b.length - at - 8, at + 4); break; }
    at += 8 + n + (n % 2);
  }
  return b;
}

const whyOf = (status: number) => status === 401 || status === 403 ? t("密钥无效，或没有语音接口的权限") : status === 429 ? t("余额不足或请求过于频繁") : t("语音接口请求失败（HTTP {status}）", { status });
async function one(c: Channel, root: string, x: Clip, signal: AbortSignal) {
  const res = await fetch(`https://${HOST}/v1/audio/speech`, {
    method: "POST", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${c.apiKey}` },
    body: JSON.stringify({ model: MODEL, voice: x.voice, input: x.text, ...(x.style ? { instructions: x.style } : {}), response_format: path.extname(x.file).slice(1).toLowerCase() }),
  });
  // 错误正文可能回显密钥，只留状态码
  if (!res.ok || !res.body) { await res.body?.cancel(); odd(whyOf(res.status)); }
  const parts: Uint8Array[] = []; let size = 0;
  for await (const b of res.body as unknown as AsyncIterable<Uint8Array>) { size += b.length; if (size > LIMIT) odd(t("返回的声音文件过大")); parts.push(b); }
  if (!size) odd(t("语音接口没有返回声音"));
  fs.writeFileSync(place(root, x.file), trueSize(Buffer.concat(parts)), { flag: "wx" });
}

/** 一段失败不连累别的；不自动重试，重试也要花钱。 */
export async function speak(c: Channel, root: string, clips: Clip[], signal: AbortSignal): Promise<Spoken> {
  const made = new Set<string>(), failed: Spoken["failed"] = [], rest = [...clips];
  const lane = async () => {
    for (let x = rest.shift(); x; x = rest.shift()) {
      if (signal.aborted) return;
      try { await one(c, root, x, signal); made.add(x.file); }
      catch (e) { if (signal.aborted) return; const m = e as Error & { code?: string }; failed.push({ file: x.file, why: m.code === "EEXIST" ? t("同名文件已存在，未覆盖") : m.name === "TimeoutError" ? t("请求超时") : m instanceof TypeError ? t("无法连接语音接口") : m.message }); }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, lane));
  return { made: clips.map((x) => x.file).filter((f) => made.has(f)), failed };
}
