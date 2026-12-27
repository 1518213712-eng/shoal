// 剪贴板自动对上：谁最后复制算谁的。这台电脑和正连着的那台设备之间由它管；另一台 Mac 的窗口由外壳管，走同一套 Link。
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { FRAME_MAX } from "../../../product/desk";
import { t } from "../../../product/i18n";
import type { Clip, ClipState } from "../../../product/tray";
import { writePrivate } from "../notify/private";
import { Refusal } from "./files";
import { Link, TEXT_MAX, type Fresh, type Held, type LinkOptions } from "./link";

/** 眼下连着的那台，和 remote.ts 的 Who 对得上就行。 */
export interface Near { state: "front" | "back" | "gone"; kind: "phone" | "web" | "mac" }
/** 要给设备的一份。图片还是电脑上的文件，由那次连接换成 ref。 */
export type Given = Omit<Clip, "image"> & { image?: { file: string; size: number } };
export interface AutoOptions extends Pick<LinkOptions, "board" | "invoke" | "watch" | "settle"> {
  /** 数据目录。 */
  home: string;
  peer(): Near | undefined;
  /** 推给在前台的那台。真推出去才是 true。 */
  deliver(clip: Given): boolean;
  /** 要被盖掉、又没给过设备的那份，收进中转站。 */
  rescue(held: Fresh): Promise<void> | void;
  log(line: string): void;
  now?(): number;
}
interface Saved { on: boolean; probe?: "ok" | "no"; salt: string }

/** 开关存在哪儿，外壳也读它。没有就是默认开；有却读不懂，宁可当成关的，也不替人打开。 */
export function clipOn(home: string): boolean {
  try { return JSON.parse(fs.readFileSync(path.join(home, "clip.json"), "utf8")).on === true; }
  catch (e) { return (e as NodeJS.ErrnoException).code === "ENOENT"; }
}
/** 给过设备以后隔了这么久，就算它用上了。更短的，是两边都有新的、设备选了它自己那份。 */
const USED = 30_000, QUERY_MS = 4500;

// 同一个后台的设备事件和剪贴板按数据目录配对，关闭时解绑。
const active = new Map<string, ClipAuto>();
export function clipPeer(home: string, who: Near) { active.get(home)?.peerChanged(who); }

export class ClipAuto {
  private epoch = 0;
  private readonly file: string;
  private readonly saved: Saved;
  readonly link: Link;
  private given?: { count: number; at: number };
  private closed = false;

  constructor(private readonly o: AutoOptions) {
    this.file = path.join(o.home, "clip.json");
    let old: Partial<Saved> = {};
    try { old = JSON.parse(fs.readFileSync(this.file, "utf8")) ?? {}; } catch { /* 头一次，或者坏了 */ }
    this.saved = {
      on: clipOn(o.home), salt: typeof old.salt === "string" && old.salt.length >= 16 ? old.salt : randomBytes(16).toString("base64url"),
      ...(old.probe === "ok" || old.probe === "no" ? { probe: old.probe } : {}),
    };
    this.save();
    this.link = new Link({
      board: o.board, dir: path.join(o.home, "clip"), invoke: o.invoke, watch: o.watch, settle: o.settle, now: o.now,
      probe: this.saved.probe, probed: probe => { this.saved.probe = probe; this.save(); },
      capture: () => {
        const epoch = this.epoch;
        return async count => {
          try { await this.changed(epoch, count); } catch (e) { o.log("clip out failed"); throw e; }
        };
      },
    });
    active.set(o.home, this);
  }
  peerChanged(who?: Near) {
    this.epoch++;
    if (!this.closed && this.saved.on && who?.state === "front" && who.kind !== "web") this.link.start();
    else this.link.pause();
  }
  private save() { try { writePrivate(this.file, JSON.stringify(this.saved)); } catch { this.o.log("clip state not saved"); } }
  private get now() { return (this.o.now ?? Date.now)(); }

  /** 只比得出是不是同一份，看不出先后，也反推不出内容。 */
  private stamp(count: number) {
    return createHash("sha256").update([this.saved.salt, this.link.boot, count].join("|")).digest("base64url").slice(0, 22);
  }

  async state(): Promise<ClipState> {
    // 权限检查也排在写入后面，超时仍要让人能关掉同步。
    let timer: NodeJS.Timeout | undefined;
    try {
      const access = await Promise.race([
        this.link.ready.then(() => this.link.policy()),
        new Promise<"unknown">(resolve => { timer = setTimeout(() => resolve("unknown"), QUERY_MS); }),
      ]);
      return { on: this.saved.on, access };
    } finally { clearTimeout(timer); }
  }

  async auto(on: boolean): Promise<ClipState> {
    if (this.saved.on !== on) {
      this.saved.on = on;
      this.save();
      this.peerChanged(this.o.peer());
    }
    // 人刚点了开关，正坐在电脑前：系统要问就现在问。
    if (on) await this.link.probeNow().catch(() => undefined);
    return this.state();
  }

  private clip(held: Held): Given {
    if ("empty" in held) return { stamp: "" };
    const base = { stamp: this.stamp(held.count), ...(held.at === undefined ? {} : { ago: Math.max(0, this.now - held.at) }) };
    if ("none" in held) return { ...base, none: held.none };
    if ("image" in held) return { ...base, image: { file: held.image, size: held.size } };
    // 引号、换行这些转义以后会变长，一帧装不下的也算太大。
    return Buffer.byteLength(JSON.stringify(held.text)) > FRAME_MAX - 1024 ? { ...base, none: "large" } : { ...base, text: held.text };
  }
  private size = (c: Given) => c.image?.size ?? Buffer.byteLength(c.text ?? "");

  private async changed(epoch: number, count: number) {
    const wanted = () => {
      const who = this.o.peer();
      // 手机浏览器写不了系统剪贴板，读出来也用不上。
      return epoch === this.epoch && !this.closed && this.saved.on && who?.state === "front" && who.kind !== "web";
    };
    if (!wanted()) return;
    const held = await this.link.read();
    if (!wanted() || held.count !== count || held.mine || "empty" in held || this.given?.count === held.count) return;
    const clip = this.clip(held);
    if (!this.o.deliver(clip)) return;
    // 推过去就直接用上了，不会再选。
    this.given = { count: held.count, at: -Infinity };
    this.o.log("clip out " + this.size(clip));
  }

  /** 设备来问眼下这一份。 */
  async current(): Promise<Given> {
    if (this.closed || !this.saved.on || this.o.peer()?.state !== "front") return { stamp: "" };
    const epoch = this.epoch;
    let expired = false;
    let timer: NodeJS.Timeout | undefined;
    const read = async () => {
      await this.link.ready;
      if (expired || epoch !== this.epoch) return { stamp: "" };
      const held = await this.link.read();
      if (expired || epoch !== this.epoch) return { stamp: "" };
      const clip = this.clip(held);
      if (this.given?.count !== held.count) this.given = { count: held.count, at: this.now };
      return clip;
    };
    try {
      return await Promise.race([read(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Refusal(t("剪贴板查询超时，请稍后再试"))), QUERY_MS);
      })]);
    } catch (e) {
      throw e instanceof Refusal ? e : new Refusal(t("暂时读不到电脑的剪贴板，请稍后再试"));
    } finally { expired = true; clearTimeout(timer); }
  }

  /** 设备刚复制的，写进来。 */
  async put(fresh: Fresh): Promise<{ stamp: string }> {
    if (!this.saved.on) throw new Refusal(t("电脑上关掉了剪贴板自动同步"));
    if ("text" in fresh && Buffer.byteLength(fresh.text) > TEXT_MAX) throw new Refusal(t("文字超过 128 KB，请放进中转站"));
    const epoch = this.epoch;
    await this.link.ready;
    if (epoch !== this.epoch || this.closed) throw new Refusal(t("没能放进电脑的剪贴板，请再试一次"));
    let count: number;
    try {
      count = await this.link.write(fresh, async held => {
        if (held.mine || !("sum" in held)) return;
        if (this.given?.count === held.count && this.now - this.given.at > USED) return;
        // 收不进去也不能挡住人粘贴。
        try { await this.o.rescue("text" in held ? { text: held.text } : { image: held.image }); }
        catch { this.o.log("clip keep failed"); }
      });
    } catch { throw new Refusal(t("没能放进电脑的剪贴板，请再试一次")); }
    this.o.log("clip in " + ("text" in fresh ? Buffer.byteLength(fresh.text) : fs.statSync(fresh.image).size));
    return { stamp: this.stamp(count) };
  }

  async close() {
    if (active.get(this.o.home) === this) active.delete(this.o.home);
    this.closed = true;
    this.epoch++;
    await this.link.close();
  }
}
