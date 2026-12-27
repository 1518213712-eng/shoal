// 中转站和剪贴板的内存版：Mac 和手机看的是同一份。行为照 hub/src/tray，东西只在这一页里，关掉就没有。
import type { Parcel } from "../../../product/extras";
import { t } from "../../../product/i18n";
import type { Clip, ClipState, TrayFrom, TrayRow } from "../../../product/tray";
import { disk, Refusal } from "./stub";

export type TrayEvent = { t: "tray"; item: TrayRow } | { t: "tray-gone"; id: string };
const HEAD = 4096, picture = /\.(png|jpe?g|gif|heic|webp)$/i, bytes = (s: string) => new TextEncoder().encode(s);

export class Tray {
  items: TrayRow[] = [];
  auto = true;
  private body = new Map<string, Uint8Array | string>();
  private count = 0;
  private stamp = 0;
  constructor(private readonly o: { now(): number; mac(): string; tell(e: TrayEvent): void }) {}
  private laid = { key: "", touched: true };
  /** 换场就换一份：从旧到新，ago 是多久以前。没人动过就不重摆，夜里那场看见的还是晚上放的那几样；重摆要推出去，界面可能早就取过一次了。 */
  reset(key: string, now: number, list: { name?: string; text?: string; ago: number; from?: TrayFrom }[]) {
    if (!this.laid.touched && this.laid.key === key) return;
    for (const x of [...this.items]) this.drop(x.id);
    for (const x of list) this.put(x.text !== undefined ? { text: x.text } : { name: x.name!, body: bytes(disk.files[x.name!] ?? "") }, x.from, now - x.ago);
    this.laid = { key, touched: false };
  }
  private put(v: { text: string } | { name: string; body: Uint8Array }, from: TrayFrom = { id: "mac", name: this.o.mac(), kind: "mac" }, at = this.o.now()) {
    const id = `t${++this.count}`, first = "text" in v ? v.text.trim().split("\n")[0]!.slice(0, 80) : v.name.split("/").pop()!;
    const item: TrayRow = "text" in v ? { id, kind: "text", name: first, text: v.text.slice(0, HEAD), ...(v.text.length > HEAD ? { cut: true as const } : {}), size: bytes(v.text).length, at, from } : { id, kind: picture.test(first) ? "image" : "file", name: first, size: v.body.length, at, from };
    this.body.set(id, "text" in v ? v.text : v.body); this.items = [item, ...this.items];
    if (this.items.length > 200) this.drop(this.items[200]!.id);
    this.laid.touched = true; this.o.tell({ t: "tray", item }); return { id };
  }
  private find(id: string) { const body = this.body.get(id); if (body === undefined) throw new Refusal(t("这件东西已经不在中转站了")); return body; }
  private drop(id: string) { if (!this.body.delete(id)) return; this.laid.touched = true; this.items = this.items.filter(x => x.id !== id); this.o.tell({ t: "tray-gone", id }); }
  private text = (a: { id: string }) => { const b = this.find(a.id); return { text: typeof b === "string" ? b : "" }; };
  /** 小图由画面自己缩；这里不带，界面照「没有小图」画。 */
  private shared = { "tray.list": () => ({ items: this.items }), "tray.text": this.text, "tray.thumb": () => ({}), "tray.drop": (a: { id: string }) => { this.drop(a.id); return {}; } };
  /** 电脑自己的界面。 */
  mac = {
    ...this.shared,
    "tray.put": (a: { paths?: string[]; text?: string }) => { if (a.text) this.put({ text: a.text }); else throw new Refusal(t("官网里的演示做不到这一步，下载后可以用")); return {}; },
    "tray.copy": (a: { id: string }) => { const b = this.find(a.id); disk.clip = typeof b === "string" ? b : { name: this.items.find(x => x.id === a.id)!.name, bytes: b }; this.stamp++; return {}; },
    "tray.clear": ({ ids }: { ids: string[] }) => { for (const id of ids) this.drop(id); return {}; },
    "clip.state": (): ClipState => ({ on: this.auto, access: "ok" }), "clip.auto": (a: { on: boolean }): ClipState => { this.auto = a.on; return { on: a.on, access: "ok" }; },
  };
  /** 手机那边，接在后台的 DeskSession 上，查参数、截短、推送都由它管。 */
  phone = {
    remote: {
      list: () => ({ items: this.items }),
      add: async (a: { text: string } | { path: string }, guest: { from: TrayFrom }) => this.put("text" in a ? a : { name: a.path, body: disk.sent.get(a.path) ?? new Uint8Array() }, guest.from),
      take: (id: string, guest: { give(file: string, o: { name: string; cleanup(): void }): Parcel }) => { const b = this.find(id), name = this.items.find(x => x.id === id)!.name; disk.sent.set(`tray/${id}`, typeof b === "string" ? bytes(b) : b); return guest.give(`tray/${id}`, { name, cleanup() {} }); },
    },
    full: (id: string) => this.text({ id }), thumb: async () => ({}), drop: (id: string) => { this.drop(id); return {}; },
  };
  clip = {
    current: async (): Promise<Clip> => !this.auto || typeof disk.clip !== "string" || !disk.clip ? { stamp: "" } : { stamp: `c${this.stamp}`, text: disk.clip },
    put: async (a: { text: string } | { image: string }) => { disk.clip = "text" in a ? a.text : { name: "clipboard.png", bytes: disk.sent.get(a.image) ?? new Uint8Array() }; return { stamp: `c${++this.stamp}` }; },
  };
}
