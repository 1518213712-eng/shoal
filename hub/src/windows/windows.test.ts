import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { portrait, type Rect } from "./layout";
import { Windows, type View } from "./index";
import { type Helper, type Message, WindowError, WindowsHelper } from "./helper";

const original = { x: 100, y: 40, w: 800, h: 580 };
const work = { x: 40, y: 24, w: 1400, h: 800 };
const screen = { id: "1", frame: { x: 0, y: 0, w: 1440, h: 900 }, work, scale: 2 };
const target = { x: 540, y: 24, w: 400, h: 800 };
const size = { id: 8, w: 390, h: 780 };

describe("按屏幕可用区域排版", () => {
  it("去掉菜单和程序坞，按点而非像素算，居中", () => {
    expect(portrait(original, [screen], size)).toEqual(target);
    expect(portrait(original, [screen], size, 640)).toEqual({ ...target, x: 420, w: 640 });
    expect(portrait(original, [screen], { w: 2, h: 1 })).toEqual(work);
    expect(portrait(original, [screen], { w: 401, h: 800 })).toMatchObject({ x: 539.5, w: 401 });
  });
  it("负坐标和跨屏取交集最大的显示器", () => {
    const side = { id: "2", frame: { x: -1000, y: -150, w: 1000, h: 800 },
      work: { x: -1000, y: -125, w: 980, h: 700 }, scale: 1 };
    expect(portrait({ ...original, x: -600 }, [screen, side], size)).toEqual({ x: -685, y: -125, w: 350, h: 700 });
  });
  it("没有屏幕或比例有误", () => {
    expect(() => portrait(original, [], size)).toThrow();
    expect(() => portrait(original, [screen], { w: NaN, h: 1 })).toThrow();
    expect(() => portrait(original, [screen], size, -3)).toThrow();
  });
});

class Fake implements Helper {
  event?: Helper["event"];
  lost?: Helper["lost"];
  messages: Message[] = [];
  rect = original;
  token = "100:1234:8";
  full = false;
  error = "";
  watch = 0;
  min = 0;
  before?: (m: Message) => void;
  closed = false;
  close() { this.closed = true; }
  async request<T>(m: Message): Promise<T> {
    this.messages.push(m);
    this.before?.(m);
    if (m.k === "list") return { list: this.error ? [] : [{ id: 8, app: "", title: "", display: "1", ...this.rect }] } as T;
    if (m.k === "unwatch") return {} as T;
    if (this.error) throw new WindowError(this.error);
    if (m.k === "inspect") return { rect: this.rect, token: this.token, screens: [screen], full: this.full } as T;
    if (m.k === "fit" || m.k === "back") {
      if (JSON.stringify(this.rect) !== JSON.stringify(m.expected)) throw new WindowError("changed");
      this.rect = { ...m.rect!, w: Math.max(this.min, m.rect!.w) };
    }
    if (m.k === "watch") this.watch = m.watch!;
    return { rect: this.rect } as T;
  }
  change(rect: Rect, watch = this.watch) {
    this.rect = rect;
    this.event?.({ event: "changed", watch, id: 8, rect });
  }
  get writes() { return this.messages.filter(m => ["fit", "back", "focus"].includes(m.k)).map(m => m.k); }
}

let home: string, file: string, fake: Fake, service: Windows;
const view = vi.fn<(v?: View) => void>(), error = vi.fn();
const boot = () => new Windows({ home, helper: fake, view, error });
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  home = mkdtempSync(join(tmpdir(), "window-test-"));
  file = join(home, "windows-restore.json");
  fake = new Fake();
  service = boot();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  rmSync(home, { recursive: true, force: true });
});

describe("选择和放回", () => {
  it("先落盘，再移动，返回应用允许的宽度，放回后清理", async () => {
    fake.before = m => {
      if (m.k === "fit") expect(JSON.parse(readFileSync(file, "utf8"))).toEqual([{ id: 8, token: fake.token, original, fitted: target }]);
    };
    fake.min = 600;
    expect(await service.calls["windows.fit"](size)).toEqual({ w: 600, h: 800 });
    expect((await service.calls["windows.list"]({})).list[0].fitted).toBe(true);
    expect(view).toHaveBeenLastCalledWith({ id: 8, rect: { ...target, w: 600 }, fitted: true });
    await service.calls["windows.back"]({});
    expect(fake.rect).toEqual(original);
    expect(existsSync(file)).toBe(false);
    expect(view).toHaveBeenLastCalledWith();
  });
  it("写盘失败不碰窗口", async () => {
    rmSync(home, { recursive: true });
    await expect(service.calls["windows.fit"](size)).rejects.toThrow();
    expect(fake.writes).toEqual([]);
  });
  it("只聚焦不改大小，切换先放回，断开放回", async () => {
    await service.calls["windows.fit"](size);
    await service.calls["windows.focus"]({ id: 9 });
    expect(fake.writes).toEqual(["fit", "back", "focus"]);
    expect(existsSync(file)).toBe(false);
    await service.calls["windows.fit"](size);
    await service.disconnect();
    expect(fake.rect).toEqual(original);
    await service.close();
    expect(fake.closed).toBe(true);
  });
  it("手机活动会重新计时，满一分钟放回", async () => {
    await service.calls["windows.fit"](size);
    await vi.advanceTimersByTimeAsync(50_000);
    service.touch();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(fake.rect).toEqual(target);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.rect).toEqual(original);
  });
  it("重启后优先放回，原文件不记录应用名、标题", async () => {
    await service.calls["windows.fit"](size);
    expect(Object.keys(JSON.parse(readFileSync(file, "utf8"))[0])).toEqual(["id", "token", "original", "fitted"]);
    const next = boot();
    await next.calls["windows.list"]({});
    expect(fake.messages.slice(-3).map(m => m.k)).toEqual(["inspect", "back", "list"]);
    expect(fake.rect).toEqual(original);
  });
  it.each(["changed", "reused", "gone", "full"])("重启时保护用户和其他窗口 %s", async mode => {
    await service.calls["windows.fit"](size);
    if (mode === "changed") fake.rect = { ...target, x: 0 };
    if (mode === "reused") fake.token = "101:2:8";
    if (mode === "gone") fake.error = "gone";
    if (mode === "full") fake.full = true;
    await boot().ready;
    expect(fake.writes).toEqual(["fit"]);
    expect(existsSync(file)).toBe(false);
  });
  it("用户动过后即使再挪回来也不还原，旧轮次通知无效", async () => {
    await service.calls["windows.fit"](size);
    fake.change(target, fake.watch - 1);
    fake.change({ ...target, w: 418 });
    fake.change(target);
    await service.disconnect();
    expect(fake.writes).toEqual(["fit"]);
    expect(view).toHaveBeenCalledWith({ id: 8, rect: { ...target, w: 418 }, fitted: false });
  });
  it("还原前一刻用户改动，助手拒绝覆盖", async () => {
    await service.calls["windows.fit"](size);
    fake.before = m => { if (m.k === "back") fake.rect = { ...target, x: 12 }; };
    await service.disconnect();
    expect(fake.rect.x).toBe(12);
    expect(existsSync(file)).toBe(false);
  });
  it("观看中关闭，取消观察并退回整屏", async () => {
    await service.calls["windows.fit"](size);
    fake.event?.({ event: "closed", id: 8, watch: fake.watch, rect: fake.rect });
    await service.calls["windows.list"]({});
    expect(view).toHaveBeenLastCalledWith();
    expect(existsSync(file)).toBe(false);
    expect(fake.writes).toEqual(["fit"]);
  });
  it("最小化时不拉回前台，重现后再核对恢复", async () => {
    await service.calls["windows.fit"](size);
    fake.error = "hidden";
    fake.event?.({ event: "minimized", id: 8, watch: fake.watch, rect: fake.rect });
    await service.disconnect();
    expect(fake.writes).toEqual(["fit"]);
    fake.error = "";
    await vi.advanceTimersByTimeAsync(5000);
    expect(fake.rect).toEqual(original);
  });
  it("调整后订阅前关闭", async () => {
    fake.before = m => { if (m.k === "watch") fake.error = "gone"; };
    await expect(service.calls["windows.fit"](size)).rejects.toThrow("已关闭");
    expect(existsSync(file)).toBe(false);
  });
  it("助手重连后重新观察，不重发调整操作", async () => {
    await service.calls["windows.fit"](size);
    const first = fake.watch;
    fake.lost?.();
    await service.calls["windows.list"]({});
    expect(fake.watch).toBeGreaterThan(first);
    expect(fake.writes).toEqual(["fit"]);
    await service.disconnect();
    expect(fake.rect).toEqual(original);
  });
  it("助手已调整但回执丢失，只恢复一次，不重复排版", async () => {
    fake.before = m => {
      if (m.k === "fit") {
        fake.rect = m.rect!;
        fake.lost?.();
        throw new WindowError("offline");
      }
    };
    await expect(service.calls["windows.fit"](size)).rejects.toThrow("断开");
    expect(fake.writes).toEqual(["fit", "back"]);
    expect(fake.rect).toEqual(original);
    expect(existsSync(file)).toBe(false);
  });
  it("重启发现只写了原位置还没动过，不再执行排版", async () => {
    await service.calls["windows.fit"](size);
    fake.rect = original;
    fake.messages = [];
    await boot().ready;
    expect(fake.writes).toEqual([]);
    expect(existsSync(file)).toBe(false);
  });
  it("助手中断期间用户修改，不再放回", async () => {
    await service.calls["windows.fit"](size);
    fake.rect = { ...target, y: 90 };
    fake.lost?.();
    await service.disconnect();
    expect(fake.writes).toEqual(["fit"]);
    expect(fake.rect.y).toBe(90);
  });
  it("全屏拒绝调整", async () => {
    fake.full = true;
    await expect(service.calls["windows.fit"](size)).rejects.toThrow("退出全屏");
    expect(fake.writes).toEqual([]);
  });
  it.each([["standard", "标准窗口"], ["ambiguous", "区分"], ["permission", "辅助功能"]])("不可操作 %s", async (code, text) => {
    fake.error = code;
    expect((await service.calls["windows.list"]({})).list).toEqual([]);
    await expect(service.calls["windows.fit"](size)).rejects.toThrow(text);
    await expect(service.calls["windows.focus"]({ id: 8 })).rejects.toThrow(text);
    expect(fake.writes).toEqual([]);
  });
  it("非法参数不发给助手", async () => {
    for (const id of [0, -1, 1.2, 2 ** 32, NaN, "1", true]) {
      await expect(service.calls["windows.thumb"]({ id: id as number })).rejects.toThrow();
    }
    for (const a of [{ ...size, h: Infinity }, { ...size, w: 0 }, { ...size, token: fake.token }])
      await expect(service.calls["windows.fit"](a)).rejects.toThrow();
    await expect(service.calls["windows.back"]({ id: 8 })).rejects.toThrow();
    expect(fake.messages).toHaveLength(0);
  });
});

it("真实管道协议的假进程，崩溃与超时后下一次调用重起，丢弃旧回复", async () => {
  const children: (EventEmitter & { stdin: PassThrough; stdout: PassThrough; kill: () => void })[] = [];
  const start = () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: vi.fn() });
    children.push(child);
    return child as never;
  };
  const helper = new WindowsHelper("/test", 50, start);
  const first = helper.request({ k: "list" });
  children[0].emit("close");
  await expect(first).rejects.toThrow("断开");
  const timed = expect(helper.request({ k: "list" })).rejects.toThrow("及时");
  await vi.advanceTimersByTimeAsync(51);
  await timed;
  const last = helper.request({ k: "list" });
  children[0].stdout.write('{"n":3,"ok":{"list":[1]}}\n');
  children[2].stdout.write('{"n":3,"ok":{"list":[]}}\n');
  expect(await last).toEqual({ list: [] });
  expect(children).toHaveLength(3);
  helper.close();
});
