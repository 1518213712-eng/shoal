import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FRAME_MAX } from "../../../product/desk";
import type { CarryCalls, Parcel } from "../../../product/extras";
import { t } from "../../../product/i18n";
import { type Board, failure, invoke, type Policy } from "./clip";
import { invalid, large, openRegular, Refusal, Transfers } from "./files";
import { type Conversation, permitted } from "./project";

export interface CarryOptions {
  board: Board;
  /** 只从当前连接已完成的 desk.put 记录核验，不能用通用附件校验代替。 */
  uploaded(path: string): boolean;
  conversation(talk: string): Conversation | undefined;
  log?(operation: keyof CarryCalls, bytes: number | undefined, ok: boolean): void;
}

type Handlers = { [K in keyof CarryCalls]: (arg: CarryCalls[K][0]) => Promise<CarryCalls[K][1]> };
export const TEXT_MAX = 128 * 1024;
const fits = (data: unknown) =>
  Buffer.byteLength(JSON.stringify({ t: "back", n: Number.MAX_SAFE_INTEGER, ok: true, data })) <= FRAME_MAX;

function shape(arg: object, fields: string[]) {
  if (!arg || typeof arg !== "object" || Array.isArray(arg) || Object.keys(arg).length !== fields.length ||
      !fields.every(key => Object.hasOwn(arg, key))) throw invalid();
}

function validPath(p: string) {
  if (typeof p !== "string" || !p || p.length > 4096 || /\0|\p{Cs}/u.test(p)) throw invalid();
}

/** 每次认证连接新建；仅在用户点击对应操作时调用。 */
export class Carry {
  private transfers = new Transfers();
  private controller = new AbortController();
  private pending?: Promise<unknown>;
  constructor(private readonly options: CarryOptions) {}

  private async record<T>(operation: keyof CarryCalls, run: () => Promise<T>, size: (result: T) => number) {
    let bytes: number | undefined;
    try {
      const result = await run();
      bytes = size(result);
      return result;
    } finally {
      try { this.options.log?.(operation, bytes, bytes !== undefined); } catch { /* 日志不能影响传输 */ }
    }
  }

  readonly calls: Handlers = {
    "clip.get": arg => this.record("clip.get", () => this.clip(async () => {
      shape(arg, []);
      return this.read();
    }), result =>
      Buffer.byteLength(result.text ?? "") + (result.image?.size ?? 0) +
      (result.files?.reduce((n, p) => n + p.size, 0) ?? 0)),
    "clip.set": arg => this.record("clip.set", () => this.set(arg), bytes => bytes).then(() => ({})),
    "file.pick": arg => this.record("file.pick", async () => {
      this.active();
      shape(arg, ["talk", "path"]);
      validPath(arg.path);
      if (typeof arg.talk !== "string" || !arg.talk || arg.talk.length > 256) throw invalid();
      try {
        const { file } = permitted(this.options.conversation(arg.talk), arg.talk, arg.path);
        return this.transfers.add(file, { canonical: true });
      } catch (e) {
        throw e instanceof Refusal ? e : invalid();
      }
    }, p => p.size),
    "file.get": arg => this.record("file.get", async () => {
      this.active();
      shape(arg, ["ref", "from"]);
      return this.transfers.get(arg);
    }, p => Buffer.byteLength(p.data, "base64")),
  };

  private set(arg: CarryCalls["clip.set"][0]) {
    return this.clip(async () => {
      if (arg && typeof arg === "object" && "text" in arg) {
        shape(arg, ["text"]);
        if (typeof arg.text !== "string" || /\p{Cs}/u.test(arg.text)) throw invalid();
        const size = Buffer.byteLength(arg.text);
        if (size > TEXT_MAX) throw new Refusal(t("文字超过 128 KB，请改用文件发送"));
        await invoke(this.options.board, { op: "text", text: arg.text }, this.controller.signal);
        return size;
      }
      shape(arg, ["path"]);
      validPath(arg.path);
      if (this.options.uploaded(arg.path) !== true) throw new Refusal(t("请先用这台设备重新上传文件"));
      const src = openRegular(arg.path, true);
      try {
        const image = /\.(png|jpe?g|gif|heic|avif|webp|bmp|tiff?)$/i.test(arg.path);
        await invoke(this.options.board, image ? { op: "image", path: src.file } : { op: "files", files: [src.file] },
          this.controller.signal, image ? src.fd : undefined);
        return src.size;
      } finally { fs.closeSync(src.fd); }
    });
  }

  status(): Promise<Policy> {
    return this.clip(async () =>
      (await invoke(this.options.board, { op: "status" }, this.controller.signal)).status ?? "unknown");
  }

  private active() {
    if (this.controller.signal.aborted) throw new Refusal(t("连接已断开，请重新连接"));
  }

  private async clip<T>(run: () => Promise<T>) {
    this.active();
    if (this.pending) throw new Refusal(t("剪贴板正在使用，请稍后再试"));
    try {
      this.pending = run();
      const result = await this.pending;
      this.active();
      return result as T;
    } catch (e) {
      throw e instanceof Refusal ? e : failure();
    } finally { this.pending = undefined; }
  }

  private async read(): Promise<CarryCalls["clip.get"][1]> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sp-clip-"));
    const output = path.join(dir, "data");
    const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
    let keep = false;
    try {
      const res = await invoke(this.options.board, { op: "get", output }, this.controller.signal);
      this.active();
      if (res.files) {
        if (res.files.length > 64) throw large();
        const files: Parcel[] = [];
        try {
          for (const file of res.files) files.push(this.transfers.add(file));
          if (!fits({ files })) throw large();
          return { files };
        } catch (e) {
          for (const file of files) this.transfers.drop(file.ref);
          throw e;
        }
      }
      if (res.kind !== "text" && res.kind !== "image") throw failure();
      if (res.kind === "text" && fs.statSync(output).size <= FRAME_MAX) {
        const text = fs.readFileSync(output, "utf8");
        if (fits({ text })) return { text };
      }
      const image = res.kind === "image";
      const parcel = this.transfers.add(output, { name: image ? "clipboard.png" : "clipboard.txt", cleanup });
      keep = true;
      return image ? { image: parcel } : { files: [parcel] };
    } finally { if (!keep) cleanup(); }
  }

  async close() {
    this.controller.abort();
    this.transfers.close();
    await this.pending?.catch(() => {});
  }
}
