// 后台换算代码里碰磁盘、碰进程的几样，在这里换成内存里的。行为照 hub/src/remote/desk-files.ts 和 hub/src/carry。
import type { Item, Lang, Talk } from "../../../product/contract";
import type { DeskCalls } from "../../../product/desk";
import type { Parcel } from "../../../product/extras";
import { setPick, t } from "../../../product/i18n";
import { Sha256 } from "../../../phone/src/digest";

let spoken: Lang | undefined;
export const language = { run<T>(l: Lang | undefined, fn: () => T): T { const was = spoken; spoken = l; try { return fn(); } finally { spoken = was; } }, getStore: () => spoken };
setPick(() => spoken);
export const translated = <T>(a: T) => a;

export class Refusal extends Error {}
export class PowerError extends Error {}
export const IMAGE_MAX = 20 * 1024 * 1024;

/** 那台 Mac 上的东西：项目里的文件，和剪贴板。换场就换一份新的。 */
export const disk = { files: {} as Record<string, string>, clip: "" as string | { name: string; bytes: Uint8Array }, sent: new Map<string, Uint8Array>() };
const text = (s: string) => new TextEncoder().encode(s), refs = new Map<string, Uint8Array>();
let count = 0;
const lend = (name: string, bytes: Uint8Array): Parcel => { const ref = `r${++count}`; refs.set(ref, bytes); return { name, size: bytes.length, ref }; };
const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const edited = (talk: Talk, thread: (id: string) => Item[]) => {
  const all = new Set<string>();
  for (const id of [talk.id, ...talk.jobs.map(j => j.ses)]) for (const i of thread(id)) if (i.t === "steps") for (const s of i.list) if (s.verb === "edit" && s.ok) all.add(s.what);
  return [...all];
};
/** 群游新建的文件，改动就是整份都是加出来的。 */
const added = (s: string) => { const l = s.replace(/\n$/, "").split("\n"); return `@@ -0,0 +1,${l.length} @@\n${l.map(x => `+${x}`).join("\n")}`; };
export class DeskFiles {
  private parts = new Map<string, Uint8Array[]>();
  at(id: string) { return (this.parts.get(id) ?? []).reduce((n, p) => n + p.length, 0); }
  drop(id: string) { this.parts.delete(id); }
  use(name: string) { return disk.sent.has(name); }
  attachment(_base: string, name: string) { return name; }
  look(_base: string, names: string[]) { return names.map(n => n in disk.files || disk.sent.has(n) ? n : undefined); }
  list(_base: string, talk: Talk, thread: (id: string) => Item[]): DeskCalls["desk.files"][1] { return { files: edited(talk, thread).map(path => ({ path })) } as DeskCalls["desk.files"][1]; }
  async read(_base: string, _talk: Talk, a: DeskCalls["desk.file"][0]): Promise<DeskCalls["desk.file"][1]> {
    const s = disk.files[a.path]; if (s === undefined || a.want === "image") throw new Refusal(t("这种文件手机上看不了，可以存到手机"));
    return { text: a.want === "diff" ? added(s) : s };
  }
  async put(a: DeskCalls["desk.put"][0]): Promise<DeskCalls["desk.put"][1]> {
    const raw = atob(a.data), list = a.from ? this.parts.get(a.id) ?? [] : []; list.push(Uint8Array.from(raw, c => c.charCodeAt(0))); this.parts.set(a.id, list);
    if (!a.last) return {};
    const all = new Uint8Array(this.at(a.id)); let n = 0; for (const p of list) { all.set(p, n); n += p.length; }
    this.parts.delete(a.id); const path = `pasted/${a.name}`; disk.sent.set(path, all);
    return { path, sum: new Sha256().update(all).hex() };
  }
  take(file: string) { return disk.sent.has(file) ? { name: file.split("/").pop()! } : undefined; }
  close() { this.parts.clear(); }
}
export class Carry {
  calls = {
    "file.pick": async (a: { path: string }) => { const s = disk.files[a.path]; if (s === undefined) throw new Refusal(t("这次传输请求无效，请重新选择")); return lend(a.path.split("/").pop()!, text(s)); },
    "file.get": async (a: { ref: string; from: number }) => { const all = refs.get(a.ref)!, part = all.subarray(a.from, a.from + 180000), last = a.from + part.length >= all.length; return { data: b64(part), ...(last ? { last: true as const, sum: new Sha256().update(all).hex() } : {}) }; },
  };
  give(file: string, o: { name?: string } = {}): Parcel { return lend(o.name ?? file.split("/").pop()!, disk.sent.get(file) ?? new Uint8Array()); }
  drop(ref: string) { refs.delete(ref); }
  async close() { refs.clear(); }
}
const path = { statSync: (f: string) => ({ size: disk.sent.get(f)?.length ?? 0 }), rmSync() {}, isAbsolute: (s: string) => s.startsWith("/"), join: (...p: string[]) => p.join("/").replace(/\/+/g, "/"), sep: "/" };
export default path;

// 看板只用它判断对话有没有变化，演示数据量小，直接比较整段就不用带上磁盘存储。
export const pulse = (talk: Talk) => JSON.stringify(talk);

// 手机额度看板按 Mac 的本地日期分组，和 hub/src/pool/store.ts 一致。
export const dayOf = (at = Date.now()) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
