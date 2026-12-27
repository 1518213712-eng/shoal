// 中转站和剪贴板。每台 Mac 一个中转站，连着它的设备看到的是同一份；剪贴板两边自动对上，谁最后复制算谁的。
// 怎么排、多台设备怎么算，见 docs/pocket.md 第十四节。
import type { Parcel } from "./extras";

export interface TrayFrom { /** 记住的设备是设备号；这台电脑自己是 "mac"；只连这一次的没有。 */ id?: string; name: string; kind: "mac" | "phone" | "web" }
/** 中转站里的一件东西。 */
export interface TrayItem {
  id: string; kind: "file" | "image" | "text";
  /** 文件名；一段字就是它的第一行，最多 80 字。 */ name: string;
  /** 一段字的全文。超过 4096 字只给开头并带 cut，全文用 tray.text 取。 */ text?: string; cut?: true;
  size: number; at: number; from: TrayFrom;
}
/** 手机和另一台 Mac 用的。 */
export interface TrayCalls {
  /** 新的在前，最多 200 件。取过一次之后，有变化就推 tray、tray-gone。 */
  "tray.list": [object, { items: TrayItem[] }];
  /** 放一段字，或者把刚用 desk.put 传上来的文件挪进去。 */
  "tray.add": [{ text: string } | { path: string }, { id: string }];
  "tray.text": [{ id: string }, { text: string }];
  /** 小图，JPEG 的 base64，长边 320。没有就不带。 */
  "tray.thumb": [{ id: string }, { image?: string }];
  /** 要取走：先拿 ref，再用 file.get 一块块取。 */
  "tray.take": [{ id: string }, Parcel];
  "tray.drop": [{ id: string }, object];
}

/** 一份剪贴板。stamp 是这一份的编号，换了内容就换，读不出先后，只能比是不是同一份。 */
export interface Clip {
  stamp: string;
  /** 多久以前复制的，毫秒。后台没一直看着，说不准就没有。 */ ago?: number;
  text?: string; image?: Parcel;
  /** 变了，但不给内容：太大、标了保密、系统不让读、是文件这类不对的东西。 */ none?: "large" | "secret" | "denied" | "other";
}
export interface ClipCalls {
  /** 电脑剪贴板眼下这一份。关了自动对，或者剪贴板是空的，stamp 是空串。 */
  "clip.now": [object, Clip];
  /** 手机这边刚复制的，放进电脑的剪贴板。图片先用 desk.put 传。回新的 stamp，手机记下来，免得又当成电脑的新内容。 */
  "clip.put": [{ text: string } | { path: string }, { stamp: string }];
}

/** 电脑自己界面用的。path 是它在这台电脑上的位置，拖出去要用。 */
export type TrayRow = TrayItem & { path?: string };
export interface ClipState { on: boolean; /** 系统让不让后台读剪贴板。ask：每次都会弹出来问。 */ access: "ok" | "ask" | "denied" | "unknown" }
export interface TrayLocal {
  "tray.list": [object, { items: TrayRow[] }];
  /** 拖进来、选进来的文件，复制一份；或者粘贴的一段字。文件夹先不收。 */
  "tray.put": [{ paths: string[] } | { text: string }, object];
  "tray.text": TrayCalls["tray.text"]; "tray.thumb": TrayCalls["tray.thumb"]; "tray.drop": TrayCalls["tray.drop"];
  /** 用默认应用打开。 */ "tray.open": [{ id: string }, object];
  /** 在访达里显示。 */ "tray.show": [{ id: string }, object];
  /** 放进这台电脑的剪贴板。 */ "tray.copy": [{ id: string }, object];
  "tray.clear": [{ ids: string[] }, object];
  "clip.state": [object, ClipState];
  /** 开的时候读一次剪贴板：系统要问，就趁人在电脑前问掉。 */
  "clip.auto": [{ on: boolean }, ClipState];
}
