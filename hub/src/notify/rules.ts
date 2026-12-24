import type { Reminder } from "../../../product/extras";
import type { Notice } from "./message";

export const kinds: readonly Reminder[] = ["ask", "done", "cut", "quota", "battery"];

export interface Situation {
  /** 仅包括仍连着且页面在前台的设备。 */
  foreground: readonly string[];
  locked?: boolean;
  lastInput?: number;
  /** 已答复、已撤销或不再成立的事件传 false。 */
  active: boolean;
  working?: boolean;
  lowBattery?: boolean;
  plugged?: boolean;
}

export function due(event: Notice) {
  return event.at + (event.kind === "ask" ? 20_000 : 0);
}

export function shouldSend(event: Notice, device: string, on: readonly Reminder[], now: number, current: Situation) {
  if (!current.active || now < due(event) || now >= event.expires || !on.includes(event.kind)) return false;
  if (current.foreground.includes(device)) return false;
  if (current.locked === false && current.lastInput !== undefined && now - current.lastInput < 60_000) return false;
  return event.kind !== "battery" || !!(current.working && current.lowBattery && current.plugged === false);
}
