// 打进后台那一份的代码，时间也走屏里这只表。esbuild 的 inject 把没声明过的全局换成这里的。
import { Clock, Lane } from "./clock";
export const clock = new Clock(), back = new Lane(clock);
const Real = globalThis.Date;
class Then extends Real { constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(clock.date()); } static override now() { return clock.date(); } }
export { Then as Date };
export const setTimeout = back.timeout, setInterval = back.interval, clearTimeout = back.clear, clearInterval = back.clear;
const enc = new TextEncoder();
export const Buffer = { byteLength: (s: string) => enc.encode(s).length };
