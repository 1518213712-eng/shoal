import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DeskWindow, WindowCalls } from "../../../product/extras";
import { type Helper, type Event, WindowError } from "./helper";
import { type Display, type Rect, area, portrait, equal, validRect, validSize } from "./layout";

export { WindowsHelper } from "./helper";
type Handlers = { [K in keyof WindowCalls]: (args: WindowCalls[K][0]) => Promise<WindowCalls[K][1]> };
type Info = { token: string; rect: Rect; full: boolean; screens: Display[] };
type Saved = { id: number; token: string; original: Rect; fitted: Rect };
export type View = { id: number; rect: Rect; fitted: boolean };
type Active = View & { screens: Display[]; token: string; watch: number };
type Options = { helper: Helper; home: string; view: (v?: View) => void; error: (e: unknown) => void };

const validID = (n: number) => Number.isInteger(n) && n > 0 && n <= 0xffffffff;
const validToken = (s: string) => typeof s === "string" && /^\d+:\d+:\d+$/.test(s);
const reason = (e: unknown) => e instanceof WindowError ? e.code : "";
function shape(a: object, ...keys: string[]) {
  if (!a || typeof a !== "object" || Array.isArray(a) || Object.keys(a).length !== keys.length ||
      keys.some(k => !Object.hasOwn(a, k)) || ("id" in a && !validID(a.id as number))) throw new TypeError("windows");
}

export class Windows {
  private readonly file: string;
  private readonly helper: Helper;
  private saved: Saved[] = [];
  private current?: Active;
  private serial: Promise<unknown> = Promise.resolve();
  private seq = 0;
  private timer?: NodeJS.Timeout;
  private retry?: NodeJS.Timeout;
  private closed = false;
  readonly ready: Promise<void>;

  constructor(private readonly o: Options) {
    this.file = join(o.home, "windows-restore.json");
    this.helper = o.helper;
    if (existsSync(this.file)) {
      const notes: Saved[] = JSON.parse(readFileSync(this.file, "utf8"));
      if (!Array.isArray(notes) || notes.some(s => !validID(s.id) || !validToken(s.token) ||
          !validRect(s.original) || !validRect(s.fitted))) throw new Error("windows-restore");
      this.saved = notes;
    }
    this.helper.event = e => { void this.queue(() => this.change(e)).catch(o.error); };
    this.helper.lost = () => {
      const active = this.current;
      if (!active) return;
      // 重连只续订观察，不重发可能已经执行过的移动、聚焦命令。
      void this.queue(async () => {
        if (active !== this.current) return;
        try { await this.observe(active); }
        catch (e) { this.clear(true); await this.recover(); throw e; }
      }).catch(o.error);
    };
    this.ready = this.queue(() => this.recover());
  }

  private queue<T>(fn: () => Promise<T>) {
    const op = this.serial.then(() => {
      if (this.closed) throw new WindowError("offline");
      return fn();
    });
    this.serial = op.catch(() => {});
    return op;
  }

  private save(next: Saved[]) {
    if (next.length) {
      const temp = this.file + ".tmp";
      const fd = openSync(temp, "w", 0o600);
      try { writeFileSync(fd, JSON.stringify(next)); fsyncSync(fd); } finally { closeSync(fd); }
      renameSync(temp, this.file);
    } else rmSync(this.file, { force: true });
    this.saved = next;
  }
  private forget(token: string) {
    if (this.saved.some(s => s.token === token)) this.save(this.saved.filter(s => s.token !== token));
  }

  private async inspect(id: number, token?: string) {
    const info = await this.helper.request<Info>({ k: "inspect", id, token });
    if (!validToken(info.token) || !validRect(info.rect) || typeof info.full !== "boolean") throw new WindowError("failed");
    if (token && info.token !== token) throw new WindowError("gone");
    return info;
  }

  private async restore(s: Saved) {
    const { id, token, original, fitted } = s;
    try {
      const info = await this.inspect(id, token);
      // 先比一次，助手写 AX 前还会再比一次，避免覆盖检查期间用户的调整。
      if (!info.full && equal(info.rect, fitted) && !equal(info.rect, original)) {
        const out = await this.helper.request<{ rect: Rect }>({ k: "back", id, token, rect: original, expected: fitted });
        if (!validRect(out.rect) || !equal(out.rect, original)) throw new WindowError("failed");
      }
      this.forget(token);
    } catch (e) {
      if (["changed", "gone", "full"].includes(reason(e))) this.forget(token);
      else if (reason(e) === "hidden") this.deferHidden();
      else throw e;
    }
  }
  // 隐藏和最小化时不拉回前台，等它自己重现后再核对。
  private deferHidden() {
    if (this.retry || !this.saved.length) return;
    this.retry = setTimeout(() => {
      this.retry = undefined;
      void this.queue(() => this.recover()).catch(this.o.error);
    }, 5000);
    this.retry.unref();
  }
  private async recover() {
    for (const s of [...this.saved]) {
      if (this.current?.token === s.token) continue;
      try { await this.restore(s); } catch (e) { this.o.error(e); }
    }
  }

  display() {
    const v = this.current;
    if (!v) return;
    return v.screens.filter(d => area(v.rect, d.frame) > 0)
      .sort((a, b) => area(v.rect, b.frame) - area(v.rect, a.frame))[0]?.id;
  }

  gone = false;
  private clear(gone = false) {
    this.gone = gone;
    clearTimeout(this.timer);
    this.current = undefined;
    this.o.view();
  }
  private announce() {
    if (!this.current) return;
    const { id, rect, fitted } = this.current;
    this.o.view({ id, rect: { ...rect }, fitted });
  }
  private async leave() {
    const old = this.current;
    if (!old) return this.recover();
    this.clear();
    try { await this.helper.request({ k: "unwatch" }); } catch (e) { this.o.error(e); }
    const note = this.saved.find(s => s.token === old.token);
    if (note) await this.restore(note);
  }
  private async change(e: Event) {
    const v = this.current;
    if (!v || e.id !== v.id || e.watch !== v.watch) return;
    if (e.event !== "changed") {
      this.clear(true);
      if (e.event === "closed") this.forget(v.token);
      else this.deferHidden();
      return;
    }
    if (!equal(v.rect, e.rect)) {
      v.fitted = false;
      v.rect = e.rect;
      this.forget(v.token);
      this.announce();
    }
  }
  private async observe(v: Active) {
    const watch = ++this.seq;
    const { rect } = await this.helper.request<{ rect: Rect }>({ k: "watch", id: v.id, token: v.token, watch });
    if (!validRect(rect)) throw new WindowError("failed");
    if (!equal(v.rect, rect)) {
      v.fitted = false;
      this.forget(v.token);
    }
    this.current = { ...v, watch, rect };
    this.announce();
  }

  private async select(id: number, size?: { w: number; h: number }) {
    await this.leave();
    const { rect: original, token, screens, full } = await this.inspect(id);
    if (this.saved.some(s => s.token === token)) throw new WindowError("failed");
    let rect = original;
    if (size) {
      if (full) throw new WindowError("full");
      const fitted = portrait(original, screens, size);
      const note = { id, token, original, fitted };
      this.save([...this.saved, note]);
      try {
        const out = await this.helper.request<{ rect: Rect }>({ k: "fit", id, token, expected: original, rect: fitted });
        if (!validRect(out.rect)) throw new WindowError("failed");
        rect = out.rect;
        // 约束生效后，以应用最终接受的尺寸为准。
        if (!equal(rect, fitted)) this.save(this.saved.map(s => s === note ? { ...s, fitted: rect } : s));
      } catch (e) {
        if (["changed", "gone", "full", "fixed"].includes(reason(e))) this.forget(token);
        else await this.recover();
        throw e;
      }
    } else await this.helper.request({ k: "focus", id, token });
    try { await this.observe({ id, rect, token, screens, fitted: !!size, watch: 0 }); }
    catch (e) { await this.recover(); throw e; }
    this.touch();
    return { w: this.current!.rect.w, h: this.current!.rect.h };
  }

  /** 只由手机输入和有效操作续期，窗口事件、被动推流不续期。 */
  touch() {
    clearTimeout(this.timer);
    const selected = this.current;
    if (!selected) return;
    const timer = this.timer = setTimeout(() => {
      void this.queue(async () => { if (timer === this.timer && this.current?.token === selected.token) await this.leave(); }).catch(this.o.error);
    }, 60_000);
    timer.unref();
  }
  disconnect() { return this.queue(() => this.leave()); }
  close() {
    return this.queue(async () => {
      try { await this.leave(); }
      finally { this.closed = true; clearTimeout(this.retry); this.helper.close(); }
    });
  }

  readonly calls: Handlers = {
    "windows.list": async a => {
      shape(a);
      return this.queue(async () => {
        await this.recover();
        const { list } = await this.helper.request<{ list: DeskWindow[] }>({ k: "list" });
        return { list: list.map(w => this.current?.fitted && this.current.id === w.id ? { ...w, fitted: true as const } : w) };
      });
    },
    "windows.thumb": async a => {
      shape(a, "id");
      return this.queue(() => this.helper.request<{ image?: string }>({ k: "thumb", id: a.id }));
    },
    "windows.focus": async a => {
      shape(a, "id");
      return this.queue(async () => { await this.select(a.id); return {}; });
    },
    "windows.fit": async a => {
      shape(a, "id", "w", "h");
      if (!validSize(a)) throw new TypeError("ratio");
      return this.queue(() => this.select(a.id, a));
    },
    "windows.back": async a => {
      shape(a);
      await this.disconnect();
      return {};
    }
  };
}
