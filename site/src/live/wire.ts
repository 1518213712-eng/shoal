// 外面和 iframe 之间说的话。外面把 Host 挂在 iframe 元素上，里面的垫片一进来就取走。
import type { Lane } from "./clock";
import type { FarShell } from "../../../product/far";
import type { ClientSnapshot } from "../../../phone/src/client";
import type { LocalInput } from "../../../phone/src/pointer";
import type { DeskPush } from "../../../product/desk";
import type { Hue } from "../../../shared/waters";

export type Kind = "mac" | "phone";
export type PressType = "down" | "move" | "up" | "cancel";

/** iframe 里头给外面用的把手。 */
export interface Inside {
  /** 一步步来：动画的时间也由外面定。 */
  freeze(): void;
  step(): void;
  /** 接着按真时间放。 */
  free(): void;
  hold(on: boolean): void;
  press(type: PressType, x: number, y: number, touch: boolean): void;
  cursor(x: number, y: number): string;
  active(on: boolean): void;
  bar(text: string): void;
}
export interface MacInside {
  see(talk: string): void;
  home(project: string): void;
  page(p: string): void;
  at(): { page: string; talk: string | null; project: string };
  night(on: boolean): void;
  type(text: string): boolean;
  send(): boolean;
}
export interface PhoneInside {
  /** 重新跟电脑打一遍招呼：换场时手机从头连一次。 */
  look(v: { lang: "zh" | "en"; night: boolean }): void;
  /** 换了语言：把眼前这段重画成新的。 */
  relang(talk: string): void;
  /** 翻到这段对话的最后。 */
  latest(): void;
  pad(): void;
  list(): void;
  open(talk: string): void;
  computer(): void;
  transfer(): void;
}
/** 手机网页看出去的那台电脑。 */
export interface Port {
  snap(): Partial<ClientSnapshot>;
  call(op: string, arg: unknown): Promise<unknown>;
  answer(id: string, ok: boolean, picks?: string[], keep?: "talk" | "always"): boolean;
  input(e: LocalInput): void;
  eyes(on: boolean): void;
  /** 登记：有推送、状态变了、画面来了，往哪儿送。 */
  join(to: { push(p: DeskPush): void; change(): void; frame(jpeg: Uint8Array, size: { w: number; h: number }): void }): void;
}
export interface Host {
  kind: Kind;
  lane: Lane;
  random: () => number;
  first: { lang: "zh" | "en"; water: Hue; night: boolean };
  store: Record<string, string>;
  /** 点进来了没有。没点进来时，里面不许抢焦点。 */
  live(): boolean;
  call(name: string, arg: unknown): Promise<unknown>;
  connect(sink: (text: string) => void): () => void;
  far?: FarShell;
  port?: Port;
  /** 手机那套网页装在另一台 Mac 弹出的窗口里：没有手机的状态栏。 */
  win?: true;
  /** 手机里那块电脑画面的地方，外面往里放一扇一样的窗口。 */
  surface?(el: HTMLElement): void;
  up(inside: Inside): void;
  mac?(inside: MacInside): void;
  phone?(inside: PhoneInside): void;
}
declare global { interface HTMLIFrameElement { shoal?: Host } }
